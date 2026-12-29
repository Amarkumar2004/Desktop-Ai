/** The empty house: it can lay floors, put up walls and doors, and take in furniture. */
import path from 'node:path';
import { Picture } from './paint.mjs';
import { BRICK_WALL, GREY_FLOOR, OFFICE_WALL, PLANK_FLOOR } from './plan.mjs';
import { sheetFile, THINGS } from './things.mjs';

export const TILE = 48;
/** Room for the white edge around the house. */
export const EDGE = TILE;
export const COLUMNS = 45;
export const ROWS = 22;
export const WALL_HEIGHT = 2 * TILE;
/** White walls seen from above, with their dark edges. */
const BAR = 18;
const LINE = 3;
const DARK = [0x3a, 0x3a, 0x50];
const WHITE = [0xfa, 0xfa, 0xfa];

/** The left edge of a column of tiles and the upper edge of a row. */
export const X = (column) => EDGE + column * TILE;
export const Y = (row) => EDGE + row * TILE;

const ROOM_BUILDER = { file: 'Room_Builder_48x48.png', columns: 76 };
const OFFICE_BUILDER = { file: 'Room_Builder_Office_48x48.png', columns: 16 };
const WALL_GROUPS = [0, 11, 22];
const FLOOR_GROUPS = [34, 38, 42, 46];
const FIRST_STYLE_ROW = 11;

/** Upper and lower half of a wall: [sheet, column, row]. */
function wallTiles(style) {
  if (style === OFFICE_WALL) return [[OFFICE_BUILDER, 1, 11], [OFFICE_BUILDER, 1, 12]];
  if (style === BRICK_WALL) return [[OFFICE_BUILDER, 1, 9], [OFFICE_BUILDER, 1, 10]];
  const [group, index] = style;
  const row = FIRST_STYLE_ROW + 2 * index;
  return [0, 1].map((half) => [ROOM_BUILDER, WALL_GROUPS[group] + 1, row + half]);
}

/** A floor tile, with a shadow where a wall stands above it or to its left. */
function floorTile(style, below, beside) {
  if (style === GREY_FLOOR) return [OFFICE_BUILDER, beside ? 10 : 11, below ? 5 : 6];
  if (style === PLANK_FLOOR) return [OFFICE_BUILDER, beside ? 13 : 14, below ? 5 : 6];
  const [group, index] = style;
  return [ROOM_BUILDER, FLOOR_GROUPS[group] + (beside ? 0 : 1), FIRST_STYLE_ROW + 2 * index + (below ? 0 : 1)];
}

export class House {
  static async open(folder) {
    const files = new Set([ROOM_BUILDER.file, OFFICE_BUILDER.file, ...Object.values(THINGS).map(([sheet]) => sheetFile(sheet))]);
    const sheets = new Map();
    for (const file of files) sheets.set(file, await Picture.load(path.join(folder, file)));
    return new House(sheets);
  }

  constructor(sheets) {
    this.sheets = sheets;
    this.ground = new Picture(COLUMNS * TILE + 2 * EDGE, ROWS * TILE + 2 * EDGE);
    /** Pictures that become part of the ground after all floors have been laid. */
    this.flat = [];
    this.bars = [];
    this.pictures = new Map();
    this.things = [];
    this.blocks = [];
    this.cabins = [];
    this.doors = [];
    this.seats = [];
    this.places = [];
    this.work = {};
  }

  // ── Pictures ──────────────────────────────────────────

  /** The picture of a thing, or of several things put together: [name, [other, x, y], ...]. */
  picture(name) {
    if (Array.isArray(name)) return this.compose(name);
    const known = this.pictures.get(name) ?? this.cuts?.get(name);
    if (known) return known;
    const thing = THINGS[name];
    if (!thing) throw new Error(`There is no thing called "${name}"`);
    const [sheet, ...tiles] = thing;
    const source = this.sheets.get(sheetFile(sheet));
    const box = source.trim(tiles.map((value) => Math.round(value * TILE)));
    const picture = new Picture(box[2], box[3]);
    picture.draw(source, box, 0, 0);
    this.cuts = (this.cuts ?? new Map()).set(name, picture);
    return picture;
  }

  compose([first, ...others]) {
    const parts = [[this.picture(first), 0, 0], ...others.map(([name, x, y]) => [this.picture(name), x, y])];
    const left = Math.min(...parts.map(([, x]) => x));
    const top = Math.min(...parts.map(([, , y]) => y));
    const right = Math.max(...parts.map(([picture, x]) => x + picture.width));
    const bottom = Math.max(...parts.map(([picture, , y]) => y + picture.height));
    const all = new Picture(right - left, bottom - top);
    for (const [picture, x, y] of parts) all.draw(picture, [0, 0, picture.width, picture.height], x - left, y - top);
    // The first thing decides where the whole stands.
    return Object.assign(all, { offsetX: left, below: bottom - parts[0][0].height });
  }

  /** Tiles of one sheet side by side: rows of [column, row], or null for a gap. */
  tiles(sheet, rows) {
    const source = this.sheets.get(sheetFile(sheet));
    const picture = new Picture(Math.max(...rows.map((row) => row.length)) * TILE, rows.length * TILE);
    rows.forEach((row, y) => row.forEach((tile, x) => {
      if (tile) picture.draw(source, [tile[0] * TILE, tile[1] * TILE, TILE, TILE], x * TILE, y * TILE);
    }));
    return picture;
  }

  // ── Building ──────────────────────────────────────────

  /** Lays a floor. The shadow of the walls falls on its first row and column. */
  floor(style, x, y, width, height, { below = true, beside = true } = {}) {
    for (let top = y; top < y + height; top += TILE) {
      for (let left = x; left < x + width; left += TILE) {
        const [sheet, column, row] = floorTile(style, below && top === y, beside && left === x);
        const area = [column * TILE, row * TILE, Math.min(TILE, x + width - left), Math.min(TILE, y + height - top)];
        this.ground.draw(this.sheets.get(sheet.file), area, left, top);
      }
    }
  }

  wall(style, x, y, width) {
    wallTiles(style).forEach(([sheet, column, row], half) => {
      for (let left = x; left < x + width; left += TILE) {
        const area = [column * TILE, row * TILE, Math.min(TILE, x + width - left), TILE];
        this.ground.draw(this.sheets.get(sheet.file), area, left, y + half * TILE);
      }
    });
  }

  /** A way through a wall, with a wooden door that opens by itself. */
  door(floor, x, y) {
    this.floor(floor, x, y, TILE, WALL_HEIGHT, { below: false, beside: false });
    this.ground.fill(x - LINE, y, LINE, WALL_HEIGHT, DARK);
    this.ground.fill(x + TILE, y, LINE, WALL_HEIGHT, DARK);
    this.doors.push([x, y + WALL_HEIGHT]);
  }

  /** The upper side of a wall. The numbers are the middle line of the wall. */
  barAcross(y, from, to) {
    this.bars.push([from - BAR / 2, y - BAR / 2, to - from + BAR, BAR]);
  }

  barDown(x, from, to) {
    this.bars.push([x - BAR / 2, from - BAR / 2, BAR, to - from + BAR]);
  }

  // ── Furniture ─────────────────────────────────────────

  /** Something on the wall or on the floor, that nobody can stand behind. */
  lay(name, x, y) {
    this.flat.push([this.picture(name), x, y]);
  }

  /**
   * Something that stands on a line. People with their feet above the line are hidden by it.
   * `depth` moves that line up, for a chair in which somebody sits.
   */
  stand(name, x, bottom, depth = 0) {
    const picture = this.picture(name);
    const key = Array.isArray(name) ? name.flat().join('-') : name;
    this.pictures.set(key, picture);
    const [left, line] = [x + (picture.offsetX ?? 0), bottom + (picture.below ?? 0)];
    this.things.push([key, left, line - picture.height, bottom - depth]);
  }

  block(x, y, width, height) {
    this.blocks.push([x, y, width, height]);
  }

  /** Puts everything that lies flat on the ground, and the walls over it. */
  finish() {
    for (const [picture, x, y] of this.flat) this.ground.draw(picture, [0, 0, picture.width, picture.height], x, y);
    // First all edges and then all white parts, so that no edge crosses a corner.
    for (const [x, y, width, height] of this.bars) this.ground.fill(x, y, width, height, DARK);
    for (const [x, y, width, height] of this.bars) {
      this.ground.fill(x + LINE, y + LINE, width - 2 * LINE, height - 2 * LINE, WHITE);
    }
  }

  /** Everything that the game has to know about the house. */
  facts() {
    const { ground, boss, work, cabins, seats, places, doors, things, blocks } = this;
    // The house with a small edge. That is what fits into the window when the town opens.
    const view = { x: EDGE / 2, y: EDGE / 2 + 9, width: ground.width - EDGE, height: ground.height - EDGE - 9 };
    return { width: ground.width, height: ground.height, view, boss, work, cabins, seats, places, doors, things, blocks };
  }
}
