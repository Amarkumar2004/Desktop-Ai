/** Small helpers to cut pictures out of the sheets and to put them together again. */
import sharp from 'sharp'; // comes with Next.js

export class Picture {
  constructor(width, height, data = Buffer.alloc(width * height * 4)) {
    Object.assign(this, { width, height, data });
  }

  static async load(file) {
    const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    return new Picture(info.width, info.height, data);
  }

  /** Lays a part of another picture over this one. */
  draw(source, [fromX, fromY, width, height], toX, toY) {
    for (let y = 0; y < height; y++) {
      if (toY + y < 0 || toY + y >= this.height) continue;
      for (let x = 0; x < width; x++) {
        if (toX + x < 0 || toX + x >= this.width) continue;
        const from = ((fromY + y) * source.width + fromX + x) * 4;
        this.mix(toX + x, toY + y, source.data[from], source.data[from + 1], source.data[from + 2], source.data[from + 3]);
      }
    }
  }

  fill(x, y, width, height, [red, green, blue, alpha = 255]) {
    for (let row = Math.max(0, y); row < Math.min(this.height, y + height); row++) {
      for (let column = Math.max(0, x); column < Math.min(this.width, x + width); column++) {
        this.mix(column, row, red, green, blue, alpha);
      }
    }
  }

  mix(x, y, red, green, blue, alpha) {
    if (!alpha) return;
    const at = (y * this.width + x) * 4;
    const below = this.data[at + 3] / 255;
    const above = alpha / 255;
    const total = above + below * (1 - above);
    [red, green, blue].forEach((value, i) => {
      this.data[at + i] = Math.round((value * above + this.data[at + i] * below * (1 - above)) / total);
    });
    this.data[at + 3] = Math.round(total * 255);
  }

  /** The smallest part of an area that holds everything drawn in it. */
  trim([left, top, width, height]) {
    let [x0, y0, x1, y1] = [Infinity, Infinity, -1, -1];
    for (let y = top; y < Math.min(this.height, top + height); y++) {
      for (let x = left; x < Math.min(this.width, left + width); x++) {
        if (!this.data[(y * this.width + x) * 4 + 3]) continue;
        [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
      }
    }
    if (x1 < 0) throw new Error(`Nothing is drawn at ${[left, top, width, height]}`);
    return [x0, y0, x1 - x0 + 1, y1 - y0 + 1];
  }

  png() {
    return sharp(this.data, { raw: { width: this.width, height: this.height, channels: 4 } })
      .png({ compressionLevel: 9, effort: 10 })
      .toBuffer();
  }
}

/** Between two packed pictures, so that no edge of a neighbour shows when the view is zoomed. */
const GAP = 3;

/** Packs small pictures into one large one. Returns it with the place of each picture. */
export function pack(pictures, width) {
  const places = new Map();
  let [x, y, row] = [0, 0, 0];
  for (const [name, picture] of [...pictures].sort((a, b) => b[1].height - a[1].height)) {
    if (x + picture.width > width) [x, y, row] = [0, y + row + GAP, 0];
    places.set(name, [x, y, picture.width, picture.height]);
    x += picture.width + GAP;
    row = Math.max(row, picture.height);
  }
  const all = new Picture(width, y + row);
  for (const [name, picture] of pictures) {
    all.draw(picture, [0, 0, picture.width, picture.height], ...places.get(name).slice(0, 2));
  }
  return { picture: all, places };
}
