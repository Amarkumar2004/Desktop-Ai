import * as Phaser from "phaser";
import { OfficeScene } from "./scenes/OfficeScene";
import { GAME_WIDTH, GAME_HEIGHT } from "@/lib/constants";

export const gameConfig: Phaser.Types.Core.GameConfig = {
  type: Phaser.AUTO,
  width: GAME_WIDTH,
  height: GAME_HEIGHT,
  pixelArt: true,
  antialias: false,
  roundPixels: true,
  scene: [OfficeScene],
  scale: {
    mode: Phaser.Scale.RESIZE,
    autoCenter: Phaser.Scale.NO_CENTER,
    // If its box had no size for a moment, the map would break and stay black.
    min: { width: 1, height: 1 },
  },
  physics: {
    default: "arcade",
    arcade: {
      gravity: { x: 0, y: 0 },
    },
  },
  audio: {
    noAudio: true,
  },
};
