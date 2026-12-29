/**
 * Draws the house of Agent Town: node scripts/build-town-map.mjs
 *
 * public/maps/house.png          floor, walls and everything that people only walk in front of
 * public/maps/house-things.png   things that people can also walk behind
 * src/components/game/config/house.json   where everything stands, who sits where and which way is free
 *
 * The rooms are planned in scripts/town-map/plan.mjs, the furniture is listed in things.mjs.
 */
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { House } from './town-map/house.mjs';
import { furnish } from './town-map/rooms.mjs';
import { pack } from './town-map/paint.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export async function buildHouse() {
  const house = await House.open(path.join(root, 'public/tilesets'));
  furnish(house);
  return house;
}

/** One line for each entry of a list, so that a change of the plan can be read in the history. */
function toText(data) {
  const fields = Object.entries(data).map(([key, value]) =>
    Array.isArray(value)
      ? `  ${JSON.stringify(key)}: [\n${value.map((entry) => `    ${JSON.stringify(entry)}`).join(',\n')}\n  ]`
      : `  ${JSON.stringify(key)}: ${JSON.stringify(value)}`,
  );
  return `{\n${fields.join(',\n')}\n}\n`;
}

async function main() {
  const house = await buildHouse();
  const { picture, places } = pack(house.pictures, 1024);
  const [ground, things] = [await house.ground.png(), await picture.png()];
  const version = createHash('sha256').update(ground).update(things).digest('hex').slice(0, 10);
  const maps = path.join(root, 'public/maps');
  await mkdir(maps, { recursive: true });
  await writeFile(path.join(maps, 'house.png'), ground);
  await writeFile(path.join(maps, 'house-things.png'), things);
  await writeFile(
    path.join(root, 'src/components/game/config/house.json'),
    toText({ version, ...house.facts(), frames: Object.fromEntries(places) }),
  );
  console.log(`House ${version}: ${house.ground.width} x ${house.ground.height}, ${house.things.length} things, ` +
    `${Math.round((ground.length + things.length) / 1024)} KB of pictures`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
