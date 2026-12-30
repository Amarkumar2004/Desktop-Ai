import { describe, expect, it } from 'vitest';
import { wavePaths, type Point, type WaveEnds } from '../waves';

/** The points of a way, with every turn as a few short lines. */
function points(path: string): Point[] {
  const words = path.split(' ');
  const next = () => Number(words.shift());
  const found: Point[] = [];
  let [x, y] = [0, 0];
  while (words.length) {
    switch (words.shift()) {
      case 'M': case 'L': x = next(); y = next(); break;
      case 'H': x = next(); break;
      case 'V': y = next(); break;
      case 'a': {
        const [round, , , , clockwise, right, down] = Array.from({ length: 7 }, next);
        // A turn that begins level bends away later than one that ends level.
        const beginsLevel = (clockwise === 1) === (down > 0);
        const [fromX, fromY] = [x, y];
        for (let step = 1; step < 8; step++) {
          const angle = (step / 8) * (Math.PI / 2);
          const [along, away] = beginsLevel ? [Math.sin(angle), 1 - Math.cos(angle)] : [1 - Math.cos(angle), Math.sin(angle)];
          found.push([fromX + along * round, fromY + away * round * Math.sign(down)]);
        }
        x += right;
        y += down;
        break;
      }
      default: throw new Error(`Unknown part in ${path}`);
    }
    found.push([x, y]);
  }
  return found;
}

const side = ([ax, ay]: Point, [bx, by]: Point, [px, py]: Point) => Math.sign((bx - ax) * (py - ay) - (by - ay) * (px - ax));
const cross = (a: Point, b: Point, c: Point, d: Point) => side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;

function anyCrossing(paths: string[]): boolean {
  const ways = paths.map(points);
  return ways.some((one, index) => ways.slice(index + 1).some((other) =>
    one.slice(1).some((end, at) => other.slice(1).some((otherEnd, otherAt) => cross(one[at], end, other[otherAt], otherEnd)))));
}

/** The dashboard at the size in which the app opens. */
const DASHBOARD: WaveEnds[] = [
  { from: [168, 83], to: [330, 114] },
  { from: [168, 169], to: [309, 150] },
  { from: [168, 255], to: [309, 186] },
  { from: [168, 340], to: [330, 222] },
];

describe('the waves from the agents to the microphone', () => {
  it('go forward, turn, go down or up, turn and go straight on', () => {
    const [susi, spy] = wavePaths(DASHBOARD, 199).map(points);
    for (const [way, { from, to }] of [[susi, DASHBOARD[0]], [spy, DASHBOARD[1]]] as const) {
      expect(way[0]).toEqual(from);
      expect(way[1][1]).toBe(from[1]);
      expect(way[1][0]).toBeGreaterThan(from[0] + 5);
      expect(way.at(-1)).toEqual(to);
      expect(way.at(-2)![1]).toBeCloseTo(to[1]);
      // Most of the way is the straight part to the microphone.
      expect(to[0] - way.at(-2)![0]).toBeGreaterThan((to[0] - from[0]) / 2);
    }
    expect(Math.max(...susi.map(([, y]) => y))).toBe(114);
    expect(Math.min(...spy.map(([, y]) => y))).toBe(150);
  });

  it('only go forward, never back', () => {
    for (const way of wavePaths(DASHBOARD, 199).map(points)) {
      way.slice(1).forEach(([x], index) => expect(x).toBeGreaterThanOrEqual(way[index][0] - 1e-9));
    }
  });

  it('are straight when both ends have the same height', () => {
    expect(wavePaths([{ from: [0, 50], to: [200, 52] }], 60)).toEqual(['M 0 50 L 200 52']);
  });

  it('never cross each other, however high the cards and the microphone are', () => {
    // A small generator of its own, so that a failure can be repeated.
    let seed = 7;
    const random = (from: number, to: number) => {
      seed = (seed * 16807) % 2147483647;
      return from + (seed / 2147483647) * (to - from);
    };
    for (let round = 0; round < 400; round++) {
      let [start, end] = [random(20, 120), random(20, 320)];
      const ends = Array.from({ length: 4 }, (): WaveEnds => {
        start += random(50, 120);
        end += random(28, 44);
        return { from: [168, Math.round(start)], to: [Math.round(random(300, 340)), Math.round(end)] };
      });
      const paths = wavePaths(ends, 199);
      expect(anyCrossing(paths), JSON.stringify(ends)).toBe(false);
    }
  });

  it('would cross without the order of the turns, so the check above is able to fail', () => {
    const paths = wavePaths(DASHBOARD, 199);
    const turnsTooEarly = wavePaths([DASHBOARD[3]], 172);
    expect(anyCrossing(paths)).toBe(false);
    expect(anyCrossing([paths[2], ...turnsTooEarly])).toBe(true);
  });
});
