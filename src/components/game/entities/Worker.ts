import * as Phaser from "phaser";
import {
  FRAME_HEIGHT,
  SHEET_COLUMNS,
  makeAnims,
  makeWorkAnims,
  type Direction,
} from "../config/animations";
import { EMOTE_SHEET_KEY, EMOTE_ANIMS } from "../config/emotes";
import type { Point, WorkSpot } from "../config/workplaces";
import { AgentPlate, type PlateContent } from "./AgentPlate";
import { ChatBubble } from "./ChatBubble";
import type { Pathfinder, PathPoint } from "../utils/Pathfinder";
import { buildSpriteFrames } from "../utils/MapHelpers";
import {
  WANDER_INITIAL_MIN,
  WANDER_INITIAL_MAX,
  EMOTE_Y_OFFSET,
  BUBBLE_Y_OFFSET,
} from "@/lib/constants";

// Sub-modules
import type { WorkerCtx, WorkerStatus, QueuedTask, POI } from "./worker/types";
import {
  BODY_WIDTH,
  BODY_HEIGHT,
  BODY_OFFSET_X,
  BODY_OFFSET_Y,
  updateMovement,
  navigateTo as movNavigateTo,
  navigateHome as movNavigateHome,
  isAtHomePose as movIsAtHomePose,
} from "./worker/movement";
import {
  resetWanderClock,
  scheduleWander as idleScheduleWander,
  stopIdleActivity as idleStopIdleActivity,
} from "./worker/idle";
import {
  assignTask as taskAssignTask,
  completeTask as taskCompleteTask,
  failTask as taskFailTask,
  abortTask as taskAbortTask,
  enqueueTask as taskEnqueueTask,
} from "./worker/task";
import {
  playPose,
  goToWork as dutyGoToWork,
  callOn as dutyCallOn,
  endDuty as dutyEndDuty,
} from "./worker/duty";

export { resetWanderClock };
export type { WorkerStatus, POI };

const PAPER_KEY = "work-paper";

/** A sheet of paper that a character carries to a colleague. */
export function makePaper(scene: Phaser.Scene): Phaser.GameObjects.Image {
  if (!scene.textures.exists(PAPER_KEY)) {
    const drawing = scene.make.graphics({}, false);
    drawing.fillStyle(0x3a3a50).fillRect(0, 0, 18, 22);
    drawing.fillStyle(0xfffdf5).fillRect(2, 2, 14, 18);
    drawing.fillStyle(0x9a8f7d);
    for (const [row, width] of [[5, 10], [8, 8], [11, 10], [14, 6]]) drawing.fillRect(4, row, width, 1);
    drawing.generateTexture(PAPER_KEY, 18, 22);
    drawing.destroy();
  }
  return scene.add.image(0, 0, PAPER_KEY).setDepth(23);
}

export class Worker implements WorkerCtx {
  sprite: Phaser.Physics.Arcade.Sprite;
  bubble: ChatBubble;
  readonly seatId: string;
  readonly label: string;
  readonly spriteKey: string;
  readonly homeX: number;
  readonly homeY: number;
  readonly scene: Phaser.Scene;
  readonly initialFacing: Direction;

  // Movement state (exposed for sub-modules via WorkerCtx)
  facing: Direction;
  moveTarget: { x: number; y: number } | null = null;
  currentPath: PathPoint[] = [];
  pathIndex = 0;
  isReturningHome = false;
  faceTarget: { x: number; y: number } | null = null;
  arrivalFacing: Direction | null = null;
  onArrival: (() => void) | null = null;
  stuckFrames = 0;
  lastX = 0;
  lastY = 0;
  pathfinder: Pathfinder | null = null;

  // Idle / wander state
  canWander = true;
  isWandering = false;
  pois: POI[] = [];
  wanderTimer: Phaser.Time.TimerEvent | null = null;
  activityTimer: Phaser.Time.TimerEvent | null = null;
  interactionLocked = false;

  // Task state
  _status: WorkerStatus = "idle";
  assignedRunId: string | null = null;
  currentTaskMessage: string | null = null;
  taskQueue: QueuedTask[] = [];
  taskVisualTimer: Phaser.Time.TimerEvent | null = null;

  // Work for the agent team
  onDuty = false;
  hurry = false;
  workAnim: string | null = null;
  paused = false;
  teamTask: { taskId: string | null; running: boolean } | null = null;

  // Internal
  private plate: AgentPlate | null = null;
  private paper: Phaser.GameObjects.Image | null = null;
  private nameTag: Phaser.GameObjects.Text;
  private taskStatusText: Phaser.GameObjects.Text;
  private statusDot: Phaser.GameObjects.Arc;
  private emoteSprite: Phaser.GameObjects.Sprite | null = null;
  private currentEmoteKey: string | null = null;
  private initTimer: Phaser.Time.TimerEvent | null = null;
  private savedVx = 0;
  private savedVy = 0;

  constructor(
    scene: Phaser.Scene,
    x: number,
    y: number,
    spriteKey: string,
    seatId: string,
    label: string,
    facing: Direction = "up",
  ) {
    this.scene = scene;
    this.seatId = seatId;
    this.label = label;
    this.spriteKey = spriteKey;
    this.facing = facing;
    this.initialFacing = facing;
    this.homeX = x;
    this.homeY = y;

    this.ensureAnims(scene, spriteKey);

    this.sprite = scene.physics.add.sprite(x, y, spriteKey, 0);
    this.sprite.setDepth(5);
    const body = this.sprite.body as Phaser.Physics.Arcade.Body;
    body.setSize(BODY_WIDTH, BODY_HEIGHT);
    body.setOffset(BODY_OFFSET_X, BODY_OFFSET_Y);
    body.allowGravity = false;
    body.pushable = false;
    body.mass = 999;

    this.sprite.anims.play(`${spriteKey}:idle-${facing}`);

    const nameY = y + FRAME_HEIGHT / 2 + 2;
    this.nameTag = scene.add
      .text(x, nameY, label, {
        fontFamily: '"Press Start 2P", monospace',
        fontSize: "8px",
        color: "#e0e0e0",
        backgroundColor: "rgba(0,0,0,0.7)",
        padding: { x: 4, y: 2 },
        align: "center",
      })
      .setOrigin(0.5, 0)
      .setDepth(20);

    this.statusDot = scene.add.circle(x - this.nameTag.width / 2 - 6, nameY + 4, 3, 0x888888);
    this.statusDot.setDepth(20);

    this.taskStatusText = scene.add
      .text(x, nameY + 12, "", {
        fontFamily: '"Press Start 2P", monospace',
        fontSize: "7px",
        color: "#facc15",
        backgroundColor: "rgba(0,0,0,0.8)",
        padding: { x: 4, y: 2 },
        align: "center",
      })
      .setOrigin(0.5, 0)
      .setDepth(20)
      .setVisible(false);

    this.bubble = new ChatBubble(scene);
    this.initEmoteSprite();

    const initialDelay = Phaser.Math.Between(WANDER_INITIAL_MIN, WANDER_INITIAL_MAX);
    this.initTimer = scene.time.delayedCall(initialDelay, () => {
      this.initTimer = null;
      this.scheduleWander();
    });
  }

  // ── Emote system ──────────────────────────────────────

  private initEmoteSprite() {
    if (!this.scene.textures.exists(EMOTE_SHEET_KEY)) return;

    this.emoteSprite = this.scene.add.sprite(
      this.sprite.x,
      this.sprite.y - FRAME_HEIGHT * EMOTE_Y_OFFSET,
      EMOTE_SHEET_KEY,
      0,
    );
    this.emoteSprite.setDepth(22);
    this.emoteSprite.setVisible(false);

    this.registerEmoteAnims();
  }

  private registerEmoteAnims() {
    for (const def of EMOTE_ANIMS) {
      if (this.scene.anims.exists(def.key)) continue;
      const frames = def.frames.map((f) => ({ key: EMOTE_SHEET_KEY, frame: f }));
      this.scene.anims.create({
        key: def.key,
        frames,
        frameRate: def.frameRate,
        repeat: def.repeat,
      });
    }
  }

  showEmote(emoteKey: string) {
    if (!this.emoteSprite) return;
    if (this.currentEmoteKey === emoteKey) return;

    this.bubble.hide();
    this.emoteSprite.removeAllListeners("animationcomplete");

    this.currentEmoteKey = emoteKey;
    this.emoteSprite.setVisible(true);
    this.emoteSprite.play(emoteKey);

    const anim = EMOTE_ANIMS.find((a) => a.key === emoteKey);
    if (anim && anim.repeat >= 0) {
      this.emoteSprite.once("animationcomplete", () => {
        if (!this.emoteSprite) return;
        this.emoteSprite.setVisible(false);
        this.currentEmoteKey = null;
      });
    }
  }

  hideEmote() {
    if (!this.emoteSprite) return;
    try {
      this.emoteSprite.removeAllListeners("animationcomplete");
      this.emoteSprite.setVisible(false);
      if (this.emoteSprite.anims && typeof this.emoteSprite.anims.stop === 'function') {
        this.emoteSprite.stop();
      }
    } catch {
      // Safe teardown
    }
    this.currentEmoteKey = null;
  }

  // ── Animation registration ────────────────────────────

  private ensureAnims(scene: Phaser.Scene, spriteKey: string) {
    if (scene.anims.exists(`${spriteKey}:idle-down`)) return;

    // The first frame of the first used row stands for all of them.
    if (!scene.textures.get(spriteKey).has(String(SHEET_COLUMNS))) buildSpriteFrames(scene, spriteKey);

    const idleAnims = makeAnims(spriteKey, "idle", 1, 8);
    const walkAnims = makeAnims(spriteKey, "walk", 2, 10);
    for (const anim of [...idleAnims, ...walkAnims, ...makeWorkAnims(spriteKey)]) {
      const frames: Phaser.Types.Animations.AnimationFrame[] = [];
      for (let i = anim.start; i <= anim.end; i++) {
        frames.push({ key: spriteKey, frame: i });
      }
      scene.anims.create({
        key: anim.key,
        frames,
        frameRate: anim.frameRate,
        repeat: anim.repeat,
      });
    }
  }

  // ── Status ────────────────────────────────────────────

  get status(): WorkerStatus {
    return this._status;
  }

  setStatus(status: WorkerStatus) {
    this._status = status;
    const colors: Record<WorkerStatus, number> = {
      idle: 0x888888,
      working: 0xfacc15,
      done: 0x22c55e,
      failed: 0xef4444,
    };
    this.statusDot.setFillStyle(colors[status]);

    if (status === "idle") {
      this.canWander = true;
      this.scheduleWander();
    } else if (status === "working") {
      this.stopIdleActivity();
      this.canWander = false;
    } else {
      this.canWander = false;
    }
  }

  // ── Delegated: Movement ───────────────────────────────

  navigateTo(x: number, y: number, facePoi?: { x: number; y: number }) {
    movNavigateTo(this, x, y, facePoi);
  }

  navigateHome() {
    movNavigateHome(this);
  }

  isAtHomePose() {
    return movIsAtHomePose(this);
  }

  // ── Delegated: Task management ────────────────────────

  assignTask(runId: string, taskMessage: string, onReady?: () => void) {
    taskAssignTask(this, runId, taskMessage, onReady);
  }

  completeTask() {
    taskCompleteTask(this);
  }

  failTask() {
    taskFailTask(this);
  }

  abortTask(runId: string) {
    return taskAbortTask(this, runId);
  }

  enqueueTask(runId: string, message: string, onReady?: () => void) {
    taskEnqueueTask(this, runId, message, onReady);
  }

  // ── Delegated: Work for the agent team ────────────────

  /** Walks to a place, or to the own desk without one, and works or waits there. */
  goToWork(spot: WorkSpot | null, working: boolean, onThere?: () => void) {
    dutyGoToWork(this, spot, working, onThere);
  }

  /** Walks over to a colleague and turns to them. */
  callOn(point: Point, colleague: Point, onThere: () => void) {
    dutyCallOn(this, point, colleague, onThere);
  }

  /** The work is over. The character walks home and is free again. */
  endDuty() {
    dutyEndDuty(this);
  }

  /** Shows a sheet of paper above the head, for work that is brought to a colleague. */
  carry(on: boolean) {
    if (!on) {
      this.paper?.destroy();
      this.paper = null;
      return;
    }
    this.paper ??= makePaper(this.scene);
  }

  /** Replaces the plain name tag by a plate with live progress. */
  showPlate(content: PlateContent) {
    if (!this.plate) {
      this.plate = new AgentPlate(this.scene);
      this.nameTag.setVisible(false);
      this.statusDot.setVisible(false);
    }
    this.plate.set(content);
  }

  // ── Delegated: Idle behavior ──────────────────────────

  stopIdleActivity() {
    idleStopIdleActivity(this);
  }

  scheduleWander() {
    idleScheduleWander(this);
  }

  // ── Bubble ────────────────────────────────────────────

  showBubble(message: string, ttl = 5000) {
    this.hideEmote();
    const bubbleX = this.sprite.x;
    const bubbleY = this.sprite.y - FRAME_HEIGHT * BUBBLE_Y_OFFSET;
    this.bubble.show(message, bubbleX, bubbleY, ttl);
  }

  // ── Public helpers ────────────────────────────────────

  setPOIs(pois: POI[]) {
    this.pois = pois;
  }

  setPathfinder(pf: Pathfinder) {
    this.pathfinder = pf;
  }

  canInteract() {
    return !this.interactionLocked;
  }

  isAwayFromDesk() {
    return this.moveTarget !== null || this.isWandering || !this.isAtHomePose();
  }

  rebindAssignedRun(previousRunId: string, nextRunId: string) {
    if (this.assignedRunId === previousRunId) {
      this.assignedRunId = nextRunId;
    }
  }

  // ── Pause / Resume (boss proximity) ──────────────────

  pause() {
    if (this.paused) return;
    this.paused = true;
    this.plate?.setNear(true);
    const body = this.sprite.body as Phaser.Physics.Arcade.Body;
    this.savedVx = body.velocity.x;
    this.savedVy = body.velocity.y;
    body.setVelocity(0, 0);

    const idleKey = `${this.spriteKey}:idle-${this.facing}`;
    if (this.sprite.anims.currentAnim?.key !== idleKey) {
      this.sprite.anims.play(idleKey);
    }
  }

  resume() {
    if (!this.paused) return;
    this.paused = false;
    this.plate?.setNear(false);
    if (this.moveTarget) {
      const body = this.sprite.body as Phaser.Physics.Arcade.Body;
      body.setVelocity(this.savedVx, this.savedVy);
    } else if (this.workAnim) {
      playPose(this);
    }
  }

  // ── Update (call from scene.update) ───────────────────

  update() {
    if (!this.paused) updateMovement(this);

    const nameY = this.sprite.y + FRAME_HEIGHT / 2 + 2;
    this.nameTag.setPosition(this.sprite.x, nameY);
    this.statusDot.setPosition(this.sprite.x - this.nameTag.width / 2 - 6, nameY + 4);
    this.plate?.moveTo(this.sprite.x, nameY);
    this.paper?.setPosition(this.sprite.x, this.sprite.y - FRAME_HEIGHT * EMOTE_Y_OFFSET + 14);

    const hasTask = this.assignedRunId || this.taskQueue.length > 0;
    if (this.taskStatusText) {
      this.taskStatusText.setPosition(this.sprite.x, nameY + 12);
      if (hasTask) {
        const parts: string[] = [];
        if (this.currentTaskMessage) {
          const snip =
            this.currentTaskMessage.length > 20
              ? `${this.currentTaskMessage.slice(0, 20)}...`
              : this.currentTaskMessage;
          parts.push(`📋 ${snip}`);
        }
        if (this.taskQueue.length > 0) {
          parts.push(`Queue: ${this.taskQueue.length}`);
        }
        this.taskStatusText.setText(parts.join(" | "));
        this.taskStatusText.setVisible(true);
      } else {
        this.taskStatusText.setVisible(false);
      }
    }

    if (this.emoteSprite) {
      this.emoteSprite.setPosition(this.sprite.x, this.sprite.y - FRAME_HEIGHT * EMOTE_Y_OFFSET);
    }

    if (this.bubble) {
      this.bubble.updatePosition(this.sprite.x, this.sprite.y - FRAME_HEIGHT * BUBBLE_Y_OFFSET);
    }
  }

  // ── Cleanup ───────────────────────────────────────────

  destroy() {
    if (this.initTimer) {
      try { this.initTimer.destroy(); } catch {}
      this.initTimer = null;
    }
    this.interactionLocked = false;
    try {
      this.stopIdleActivity();
    } catch {}
    if (this.taskVisualTimer) {
      try { this.taskVisualTimer.destroy(); } catch {}
      this.taskVisualTimer = null;
    }
    if (this.emoteSprite) {
      try {
        this.emoteSprite.removeAllListeners();
        this.emoteSprite.destroy();
      } catch {}
      this.emoteSprite = null;
    }
    this.plate?.destroy();
    this.plate = null;
    try { this.carry(false); } catch {}
    try { this.sprite?.destroy(); } catch {}
    try { this.nameTag?.destroy(); } catch {}
    try { this.taskStatusText?.destroy(); } catch {}
    try { this.statusDot?.destroy(); } catch {}
    try { this.bubble?.destroy(); } catch {}
    this.pathfinder = null;
    this.onArrival = null;
  }
}
