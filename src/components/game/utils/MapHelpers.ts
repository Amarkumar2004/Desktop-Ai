import type * as Phaser from "phaser";
import { FRAME_WIDTH, FRAME_HEIGHT, SHEET_COLUMNS, type Direction } from "../config/animations";

export interface SeatDef {
  seatId: string;
  x: number;
  y: number;
  facing: Direction;
  index: number;
}

export function buildSpriteFrames(scene: Phaser.Scene, key: string) {
  const tex = scene.textures.get(key);
  if (!tex.source.length) return;
  const rows = Math.floor(tex.source[0].height / FRAME_HEIGHT);
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < SHEET_COLUMNS; col++) {
      tex.add(
        row * SHEET_COLUMNS + col,
        0,
        col * FRAME_WIDTH,
        row * FRAME_HEIGHT,
        FRAME_WIDTH,
        FRAME_HEIGHT,
      );
    }
  }
}
