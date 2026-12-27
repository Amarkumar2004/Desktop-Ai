/**
 * Hair and clothes for the helpers whom the agents call in.
 * They are made from two spare character sheets when the town opens, with only the rows that are used.
 */
import type * as Phaser from "phaser";
import {
  FRAME_HEIGHT,
  FRAME_WIDTH,
  SHEET_COLUMNS,
  USED_ROWS,
  WORKER_SPRITES,
} from "../config/animations";

const SHEETS = {
  "helper-sheet-1": "/characters/Premade_Character_48x48_01.png",
  "helper-sheet-2": "/characters/Premade_Character_48x48_06.png",
} as const;

/** Every row uses at most twelve frames in each of the four directions. */
const USED_COLUMNS = 48;

/** The colours of a sheet and what they become. */
const LOOKS: Array<{ key: string; sheet: keyof typeof SHEETS; colours: Record<string, string> }> = [
  {
    key: "helper-1",
    sheet: "helper-sheet-1",
    colours: {
      "#805449": "#3f3a52",
      "#724a40": "#353048",
      "#866150": "#4b4562",
      "#a6b6e9": "#d9705f",
      "#c1d2ee": "#ef9a86",
      "#c6bdd5": "#8a5a6b",
    },
  },
  {
    key: "helper-2",
    sheet: "helper-sheet-2",
    colours: {
      "#805449": "#d9a24a",
      "#724a40": "#c08a3a",
      "#866150": "#e8b964",
      "#a99244": "#4a78b8",
      "#c8b058": "#6c9bd6",
      "#8358a1": "#5b5f73",
      "#6c4785": "#4a4e60",
    },
  },
  {
    key: "helper-3",
    sheet: "helper-sheet-1",
    colours: {
      "#805449": "#b4553a",
      "#724a40": "#9c4530",
      "#866150": "#c96a4a",
      "#a6b6e9": "#5f9a56",
      "#c1d2ee": "#86bf78",
    },
  },
];

/** A colour as it stands in the memory of a canvas: alpha, blue, green, red. */
function pixel(colour: string): number {
  const [red, green, blue] = [1, 3, 5].map((at) => parseInt(colour.slice(at, at + 2), 16));
  return ((255 << 24) | (blue << 16) | (green << 8) | red) >>> 0;
}

export function loadHelperSheets(scene: Phaser.Scene) {
  for (const [key, path] of Object.entries(SHEETS)) scene.load.image(key, path);
}

export function makeHelperLooks(scene: Phaser.Scene) {
  for (const { key, sheet, colours } of LOOKS) {
    if (scene.textures.exists(key) || !scene.textures.exists(sheet)) continue;
    const width = USED_COLUMNS * FRAME_WIDTH;
    const texture = scene.textures.createCanvas(key, width, USED_ROWS.length * FRAME_HEIGHT);
    if (!texture) continue;
    const source = scene.textures.get(sheet).getSourceImage() as HTMLImageElement;
    const context = texture.getContext();
    USED_ROWS.forEach((row, index) => {
      const [from, to] = [row * FRAME_HEIGHT, index * FRAME_HEIGHT];
      context.drawImage(source, 0, from, width, FRAME_HEIGHT, 0, to, width, FRAME_HEIGHT);
      // The frames keep the numbers of the full sheet, so the same animations fit.
      for (let column = 0; column < USED_COLUMNS; column++) {
        const frame = row * SHEET_COLUMNS + column;
        texture.add(frame, 0, column * FRAME_WIDTH, to, FRAME_WIDTH, FRAME_HEIGHT);
      }
    });
    const image = context.getImageData(0, 0, texture.width, texture.height);
    const pixels = new Uint32Array(image.data.buffer);
    const swaps = new Map(Object.entries(colours).map(([from, to]) => [pixel(from), pixel(to)]));
    for (let i = 0; i < pixels.length; i++) pixels[i] = swaps.get(pixels[i]) ?? pixels[i];
    context.putImageData(image, 0, 0);
    texture.refresh();
  }
  // The full sheets are large and no longer needed.
  for (const sheet of Object.keys(SHEETS)) {
    if (scene.textures.exists(sheet)) scene.textures.remove(sheet);
  }
}

/** The sprite for a helper, or the one of an agent if the sheets could not be loaded. */
export function helperLook(scene: Phaser.Scene, index: number): string {
  const { key } = LOOKS[index % LOOKS.length];
  return scene.textures.exists(key) ? key : WORKER_SPRITES[index % WORKER_SPRITES.length].key;
}
