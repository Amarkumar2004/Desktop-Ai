import * as Phaser from "phaser";
import {
  FIRST_FRAME,
  FRAME_HEIGHT,
  makeAnims,
  makeWorkAnims,
  type Direction,
} from "../config/animations";
import { EMOTE_SHEET_KEY, EMOTE_ANIMS } from "../config/emotes";
import { depthAt, FEET, type Stand, type WorkSpot } from "../config/house";
import type { Places } from "../systems/Places";
import { AgentPlate, CLICK_DISTANCE, type PlateContent } from "./AgentPlate";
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
import type { Habits, WorkerCtx, WorkerStatus, QueuedTask } from "./worker/types";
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
  beginOutside as idleBeginOutside,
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
  goToWork as dutyGoToWork,
  callOn as dutyCallOn,
  endDuty as dutyEndDuty,
} from "./worker/duty";
import { plateOf } from "./worker/plate";

export { resetWanderClock };
export type { WorkerStatus };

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
  places: Places | null = null;
  habits: Habits = { roam: 0.35, stops: 1 };
  wanderTimer: Phaser.Time.TimerEvent | null = null;
  activityTimer: Phaser.Time.TimerEvent | null = null;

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

  // Internal
  private readonly plate: AgentPlate;
  /** What the team says about this character. */
  private byTeam: PlateContent | null = null;
  private shownPlate = "";
  private paper: Phaser.GameObjects.Image | null = null;
  private emoteSprite: Phaser.GameObjects.Sprite | null = null;
  private currentEmoteKey: string | null = null;
  private initTimer: Phaser.Time.TimerEvent | null = null;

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

    this.sprite = scene.physics.add.sprite(x, y, spriteKey, FIRST_FRAME);
    this.sprite.setDepth(depthAt(y + FEET));
    const body = this.sprite.body as Phaser.Physics.Arcade.Body;
    body.setSize(BODY_WIDTH, BODY_HEIGHT);
    body.setOffset(BODY_OFFSET_X, BODY_OFFSET_Y);
    body.allowGravity = false;
    body.pushable = false;
    body.mass = 999;

    this.sprite.anims.play(`${spriteKey}:idle-${facing}`);

    this.plate = new AgentPlate(scene);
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

    // The first frame that is used stands for all of them.
    const texture = scene.textures.get(spriteKey);
    if (!texture.has(String(FIRST_FRAME))) buildSpriteFrames(scene, spriteKey);

    const idleAnims = makeAnims(spriteKey, "idle", 1, 8);
    const walkAnims = makeAnims(spriteKey, "walk", 2, 10);
    for (const anim of [...idleAnims, ...walkAnims, ...makeWorkAnims(spriteKey)]) {
      // Not everybody has the frames for desks that stand in another direction.
      if (!texture.has(String(anim.start))) continue;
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
  callOn(stand: Stand, onThere: () => void) {
    dutyCallOn(this, stand, onThere);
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

  /** The name below the character, with live progress. */
  showPlate(content: PlateContent) {
    this.byTeam = content;
  }

  private updatePlate() {
    const content = plateOf(this, this.byTeam);
    const shown = JSON.stringify(content);
    if (shown !== this.shownPlate) {
      this.shownPlate = shown;
      this.plate.set(content);
    }
    this.plate.moveTo(this.sprite.x, this.sprite.y + FRAME_HEIGHT / 2 + 2);
  }

  /** A click on the character or its plate. Dragging the map across the character does not count. */
  onClick(clicked: () => void) {
    this.plate.onClick(clicked);
    let pressed = false;
    this.sprite.setInteractive({ useHandCursor: true });
    this.sprite.on("pointerdown", () => {
      pressed = true;
    });
    this.sprite.on("pointerup", (pointer: Phaser.Input.Pointer) => {
      if (pressed && pointer.getDistance() < CLICK_DISTANCE) clicked();
      pressed = false;
    });
    this.sprite.on("pointerover", () => this.plate.setPointed(true));
    this.sprite.on("pointerout", () => {
      pressed = false;
      this.plate.setPointed(false);
    });
  }

  // ── Delegated: Idle behavior ──────────────────────────

  stopIdleActivity() {
    idleStopIdleActivity(this);
  }

  scheduleWander() {
    idleScheduleWander(this);
  }

  /** Starts the day somewhere in the house instead of at the own desk. */
  beginOutside() {
    if (!idleBeginOutside(this)) return;
    this.initTimer?.destroy();
    this.initTimer = null;
  }

  // ── Bubble ────────────────────────────────────────────

  showBubble(message: string, ttl = 5000) {
    this.hideEmote();
    const bubbleX = this.sprite.x;
    const bubbleY = this.sprite.y - FRAME_HEIGHT * BUBBLE_Y_OFFSET;
    this.bubble.show(message, bubbleX, bubbleY, ttl);
  }

  // ── Public helpers ────────────────────────────────────

  /** Where the character can go in a free moment, and how much it likes to do so. */
  setPlaces(places: Places, habits: Habits = this.habits) {
    this.places = places;
    this.habits = habits;
  }

  setPathfinder(pf: Pathfinder) {
    this.pathfinder = pf;
  }

  isAwayFromDesk() {
    return this.moveTarget !== null || this.isWandering || !this.isAtHomePose();
  }

  rebindAssignedRun(previousRunId: string, nextRunId: string) {
    if (this.assignedRunId === previousRunId) {
      this.assignedRunId = nextRunId;
    }
  }

  // ── Update (call from scene.update) ───────────────────

  update() {
    updateMovement(this);
    this.sprite.setDepth(depthAt(this.sprite.y + FEET));

    this.updatePlate();
    this.paper?.setPosition(this.sprite.x, this.sprite.y - FRAME_HEIGHT * EMOTE_Y_OFFSET + 14);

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
    this.plate.destroy();
    try { this.carry(false); } catch {}
    try { this.sprite?.destroy(); } catch {}
    try { this.bubble?.destroy(); } catch {}
    this.pathfinder = null;
    this.onArrival = null;
  }
}
