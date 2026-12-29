import * as Phaser from "phaser";
import type { Player } from "../entities/Player";
import type { Worker } from "../entities/Worker";
import { HOUSE } from "../config/house";

const FRAME = { width: 48, height: 144 };
/** A door opens when somebody is as near as this. */
const NEAR = 66;

interface DoorEntry {
  sprite: Phaser.GameObjects.Sprite;
  x: number;
  y: number;
  open: boolean;
}

export class DoorManager {
  private scene: Phaser.Scene;
  private player: Player;
  private doors: DoorEntry[] = [];
  private getPeople: () => Worker[];

  constructor(scene: Phaser.Scene, player: Player, getPeople: () => Worker[]) {
    this.scene = scene;
    this.player = player;
    this.getPeople = getPeople;
  }

  initDoors() {
    if (!this.scene.anims.exists("door-open")) {
      this.scene.anims.create({
        key: "door-open",
        frames: this.scene.anims.generateFrameNumbers("anim-door", { start: 0, end: 4 }),
        frameRate: 10,
        repeat: 0,
      });
      this.scene.anims.create({
        key: "door-close",
        frames: this.scene.anims.generateFrameNumbers("anim-door", { start: 4, end: 0 }),
        frameRate: 10,
        repeat: 0,
      });
    }

    for (const [x, bottom] of HOUSE.doors) {
      const sprite = this.scene.add
        .sprite(x, bottom - FRAME.height, "anim-door", 0)
        .setOrigin(0, 0)
        .setDepth(4);
      // The middle of somebody who stands in the door.
      this.doors.push({ sprite, x: x + FRAME.width / 2, y: bottom - 96, open: false });
    }
  }

  updateDoors() {
    const people = [this.player, ...this.getPeople()];
    for (const door of this.doors) {
      const near = people.some(({ sprite }) => Math.hypot(sprite.x - door.x, sprite.y - door.y) < NEAR);
      if (near && !door.open) {
        door.open = true;
        door.sprite.play("door-open");
      } else if (!near && door.open) {
        door.open = false;
        door.sprite.play("door-close");
      }
    }
  }
}
