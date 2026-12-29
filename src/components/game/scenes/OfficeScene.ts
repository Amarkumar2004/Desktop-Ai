import * as Phaser from "phaser";
import { arrangePlates } from "../entities/AgentPlate";
import { Player } from "../entities/Player";
import { resetWanderClock, type Worker } from "../entities/Worker";
import { EMOTE_SHEET_KEY, EMOTE_SHEET_PATH, EMOTE_FRAME_SIZE } from "../config/emotes";
import { cabinOf, depthAt, HOUSE, SEATS } from "../config/house";
import { Pathfinder } from "../utils/Pathfinder";
import { dressCharacters, loadCharacters } from "../utils/characters";
import { isInputFocused } from "../utils/isInputFocused";
import { leaderOf } from "@/data/specialists";
import { gameEvents } from "@/lib/events";
import { PF_PADDING } from "@/lib/constants";

import { CameraController } from "../systems/CameraController";
import { WorkerManager } from "../systems/WorkerManager";
import { DoorManager } from "../systems/DoorManager";
import { Leaders } from "../systems/Leaders";
import { Places } from "../systems/Places";
import { TeamDirector } from "../systems/TeamDirector";
import { initSceneEventBridge } from "../systems/SceneEventBridge";

const GROUND = "house";
const THINGS = "house-things";
/** The only thing in the house that moves. */
const CAULDRON = "cauldron";

/** The house of the team: their office, a coffee shop, a library, a test lab and a cabin for each department. */
export class OfficeScene extends Phaser.Scene {
  private player!: Player;
  private managerOpen = false;

  /** sessionKey -> seatId: when a character executes a task, that session binds to the character */
  private sessionBindings = new Map<string, string>();

  private cameraController!: CameraController;
  private workerManager!: WorkerManager;
  private leaders!: Leaders;
  private doorManager!: DoorManager;
  private teamDirector!: TeamDirector;
  private cleanupEventBridge: (() => void) | null = null;
  private stopListening: Array<() => void> = [];

  constructor() {
    super({ key: "OfficeScene" });
  }

  preload() {
    this.load.image(GROUND, `/maps/house.png?v=${HOUSE.version}`);
    this.load.image(THINGS, `/maps/house-things.png?v=${HOUSE.version}`);
    loadCharacters(this);

    this.load.spritesheet(EMOTE_SHEET_KEY, EMOTE_SHEET_PATH, {
      frameWidth: EMOTE_FRAME_SIZE,
      frameHeight: EMOTE_FRAME_SIZE,
    });

    this.load.spritesheet(CAULDRON, "/sprites/animated_witch_cauldron_48x48.png", {
      frameWidth: 96,
      frameHeight: 96,
    });

    this.load.spritesheet("anim-door", "/sprites/animated_door_big_4_48x48.png", {
      frameWidth: 48,
      frameHeight: 144,
    });
  }

  create() {
    dressCharacters(this, HOUSE.cabins.map(({ section }) => leaderOf(section).id));
    this.furnish();

    const { boss, width, height, blocks } = HOUSE;
    const pathfinder = new Pathfinder(
      width,
      height,
      blocks.map(([x, y, wide, high]) => ({ x, y, width: wide, height: high })),
      PF_PADDING,
    );

    this.player = new Player(this, boss.x, boss.y, boss.facing);
    this.physics.world.setBounds(0, 0, width, height);
    this.player.sprite.setCollideWorldBounds(true);
    const walls = this.physics.add.staticGroup();
    for (const [x, y, wide, high] of blocks) walls.add(this.add.zone(x + wide / 2, y + high / 2, wide, high));
    this.physics.add.collider(this.player.sprite, walls);

    this.input.keyboard?.disableGlobalCapture();

    // ── Systems ───────────────────────────────────────────
    this.cameraController = new CameraController(this, this.player.sprite, HOUSE.view);
    this.cameraController.init();

    resetWanderClock();
    const places = new Places(HOUSE.places);
    this.workerManager = new WorkerManager(this, SEATS, places, pathfinder);
    this.leaders = new Leaders(this, places, pathfinder);
    const people = (): Worker[] => [...this.workerManager.workers, ...this.leaders.workers];

    this.doorManager = new DoorManager(this, this.player, people);
    this.doorManager.initDoors();

    this.teamDirector = new TeamDirector(this, this.workerManager, this.leaders, (point) =>
      this.cameraController.showPoint(point),
    );

    this.cleanupEventBridge = initSceneEventBridge(
      this.workerManager,
      this.teamDirector,
      this.sessionBindings,
      (open) => {
        this.managerOpen = open;
      },
    );
    this.listen();
    gameEvents.emit("seats-discovered", SEATS);

    this.events.on(Phaser.Scenes.Events.POST_UPDATE, this.arrange);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.cleanup());
    this.events.once(Phaser.Scenes.Events.DESTROY, () => this.cleanup());
    this.events.once(Phaser.Scenes.Events.CREATE, () => gameEvents.emit("town-ready"));
  }

  /** The floor and the walls are one picture. What people can stand behind has a depth of its own. */
  private furnish() {
    this.add.image(0, 0, GROUND).setOrigin(0).setDepth(0);
    const texture = this.textures.get(THINGS);
    for (const [name, [x, y, width, height]] of Object.entries(HOUSE.frames)) texture.add(name, 0, x, y, width, height);
    if (!this.anims.exists(CAULDRON)) {
      const frames = this.anims.generateFrameNumbers(CAULDRON, { start: 0, end: 11 });
      this.anims.create({ key: CAULDRON, frames, frameRate: 8, repeat: -1 });
    }
    for (const [name, x, y, base] of HOUSE.things) {
      const thing =
        name === CAULDRON ? this.add.sprite(x, y, CAULDRON).play(CAULDRON) : this.add.image(x, y, THINGS, name);
      thing.setOrigin(0).setDepth(depthAt(base));
    }
  }

  private listen() {
    this.stopListening = [
      gameEvents.on("show-department", (section) => this.showDepartment(section)),
      gameEvents.on("zoom-town", (direction) => this.cameraController.zoomBy(direction)),
    ];
  }

  private showDepartment(section: Parameters<typeof cabinOf>[0] | null) {
    const cabin = section && cabinOf(section);
    if (cabin) this.cameraController.showArea(cabin);
    else this.cameraController.showHouse();
  }

  // ── Cleanup ────────────────────────────────────────────

  private cleanup() {
    this.events.off(Phaser.Scenes.Events.POST_UPDATE, this.arrange);
    this.cleanupEventBridge?.();
    this.cleanupEventBridge = null;
    for (const stop of this.stopListening) stop();
    this.stopListening = [];

    this.teamDirector?.destroy();
    this.leaders?.destroy();
    this.workerManager?.destroyAll();
    this.player?.destroy();
  }

  // ── Update ─────────────────────────────────────────────

  private readonly arrange = () => {
    this.leaders.arrangeSigns();
    this.player.updatePlate();
    arrangePlates(this);
  };

  update() {
    this.workerManager.updateAll();
    this.leaders.update();
    this.doorManager.updateDoors();
    if (this.managerOpen || isInputFocused()) {
      this.player.stand();
      return;
    }

    this.player.update();
    if (!this.cameraController.cameraFollowing && this.player.isMoving()) {
      this.cameraController.resumeCameraFollow();
    }
  }
}
