export type Point = [x: number, y: number];

/** From where a wave comes, and where it ends. */
export interface WaveEnds { from: Point; to: Point }

/** How far apart the turns of two waves are. */
const LANE = 10;
/** How round a turn is. */
const ROUND = 20;
/** A smaller difference in height is not worth a turn. */
const LEVEL = 8;

/**
 * The ways of the waves, from the highest to the lowest one. Each goes a little forward, turns down or up to the
 * height of its end, turns again and goes straight on.
 *
 * @param middle Where they turn: between the two boxes, away from the words.
 */
export function wavePaths(ends: WaveEnds[], middle: number): string[] {
  const directions = ends.map(({ from, to }) => (Math.abs(to[1] - from[1]) < LEVEL ? 0 : Math.sign(to[1] - from[1])));
  // Of the waves that go down, the highest turns last. Of those that go up, the lowest. So no wave crosses another one.
  const lanes = directions.map((direction, index) => directions.filter((other, at) =>
    direction !== 0 && other === direction && (direction > 0 ? at > index : at < index)).length);
  const widest = Math.max(0, ...lanes);
  return ends.map(({ from: [startX, startY], to: [endX, endY] }, index) => {
    const direction = directions[index];
    if (!direction) return `M ${startX} ${startY} L ${endX} ${endY}`;
    const turn = middle + (lanes[index] - widest / 2) * LANE;
    const round = Math.max(0, Math.min(ROUND, Math.abs(endY - startY) / 2, turn - startX, endX - turn));
    const down = direction > 0;
    const corner = (clockwise: boolean) => `a ${round} ${round} 0 0 ${clockwise ? 1 : 0} ${round} ${direction * round}`;
    return `M ${startX} ${startY} H ${turn - round} ${corner(down)} V ${endY - direction * round} ${corner(!down)} H ${endX}`;
  });
}
