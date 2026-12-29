/**
 * The pictures of everybody in the house.
 * A full sheet needs 20 MB of graphics memory and most of it is never shown, so only the frames that are used are kept.
 */
import type * as Phaser from "phaser";
import { CHARACTERS, dress, personLook, type PersonLook } from "@/lib/agentTeam/looks";
import {
  FRAME_HEIGHT,
  FRAME_WIDTH,
  makeAnims,
  makeWorkAnims,
  SHEET_COLUMNS,
  SPRITE_KEY,
  SPRITE_PATH,
  WORKER_SPRITES,
} from "../config/animations";

const FRAMES_PER_ROW = 16;

const numbersOf = (anims: Array<{ start: number; end: number }>) =>
  anims.flatMap(({ start, end }) => Array.from({ length: end - start + 1 }, (_, i) => start + i));
const WALKING = numbersOf([...makeAnims("", "idle", 1, 1), ...makeAnims("", "walk", 2, 1)]);
const WORKING = makeWorkAnims("");
/** What the agents need. They sit at desks that stand in every direction. */
const ALL_FRAMES = [...WALKING, ...numbersOf(WORKING)];
/** The desks of the leaders all stand the same way. */
const LEADER_FRAMES = [
  ...WALKING,
  ...numbersOf(WORKING.filter(({ key }) => !key.startsWith(":type-") || key === ":type-down")),
];

const sheetKey = (file: string) => `character_${file}`;
/** The sheets of the six figures. The four agents and the boss wear some of them as they are. */
const SHEETS = new Map([
  ...CHARACTERS.map(({ file }) => [sheetKey(file), `/characters/Premade_Character_48x48_${file}.png`] as const),
  ...WORKER_SPRITES.map(({ key, path }) => [key, path] as const),
  [SPRITE_KEY, SPRITE_PATH] as const,
]);

export function loadCharacters(scene: Phaser.Scene) {
  for (const [key, path] of SHEETS) scene.load.image(key, path);
}

/** Copies frames into a picture of their own. They keep the numbers of the full sheet, so the same animations fit. */
function cutOut(scene: Phaser.Scene, key: string, sheet: CanvasImageSource, frames: number[], look?: PersonLook) {
  const rows = Math.ceil(frames.length / FRAMES_PER_ROW);
  const texture = scene.textures.createCanvas(key, FRAMES_PER_ROW * FRAME_WIDTH, rows * FRAME_HEIGHT);
  if (!texture) return;
  const context = texture.getContext();
  frames.forEach((frame, i) => {
    const x = (i % FRAMES_PER_ROW) * FRAME_WIDTH;
    const y = Math.floor(i / FRAMES_PER_ROW) * FRAME_HEIGHT;
    const [fromX, fromY] = [(frame % SHEET_COLUMNS) * FRAME_WIDTH, Math.floor(frame / SHEET_COLUMNS) * FRAME_HEIGHT];
    context.drawImage(sheet, fromX, fromY, FRAME_WIDTH, FRAME_HEIGHT, x, y, FRAME_WIDTH, FRAME_HEIGHT);
    texture.add(frame, 0, x, y, FRAME_WIDTH, FRAME_HEIGHT);
  });
  if (look) {
    const image = context.getImageData(0, 0, texture.width, texture.height);
    dress(image, look);
    context.putImageData(image, 0, 0);
  }
  texture.refresh();
}

export const personKey = (id: string) => `person-${id}`;

/** Call it once when everything has been loaded. Afterwards the agents and these people have their pictures. */
export function dressCharacters(scene: Phaser.Scene, people: string[]) {
  const sheets = new Map<string, HTMLImageElement>();
  for (const key of SHEETS.keys()) {
    if (!scene.textures.exists(key)) continue;
    sheets.set(key, scene.textures.get(key).getSourceImage() as HTMLImageElement);
    scene.textures.remove(key);
  }
  for (const { key } of [...WORKER_SPRITES, { key: SPRITE_KEY }]) {
    const sheet = sheets.get(key);
    if (sheet) cutOut(scene, key, sheet, ALL_FRAMES);
  }
  for (const id of people) {
    const look = personLook(id);
    // A sheet that did not load must not leave somebody invisible.
    const sheet = sheets.get(sheetKey(CHARACTERS[look.character].file)) ?? [...sheets.values()][0];
    if (sheet) cutOut(scene, personKey(id), sheet, LEADER_FRAMES, look);
  }
}
