import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseEnv } from 'node:util';

if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('Build this installer with x64 Node.js on Windows.');
const root = resolve(import.meta.dirname, '..');
const output = join(root, '.next-desktop');
const standalone = join(output, 'standalone');
const tauriRoot = join(root, 'src-tauri');
const destination = join(tauriRoot, 'desktop-runtime');
const publicConfigKeys = [
  'NEXT_PUBLIC_SUPABASE_URL',
  'NEXT_PUBLIC_SUPABASE_ANON_KEY',
  'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY',
];
const envFile = join(root, '.env.local');
const localConfig = existsSync(envFile) ? parseEnv(readFileSync(envFile, 'utf8')) : {};
const publicConfig = Object.fromEntries(publicConfigKeys
  .map((key) => [key, process.env[key] || localConfig[key]])
  .filter(([, value]) => value));
if (!publicConfig.NEXT_PUBLIC_SUPABASE_URL ||
    !(publicConfig.NEXT_PUBLIC_SUPABASE_ANON_KEY || publicConfig.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY)) {
  throw new Error('Set the public Supabase URL and client key before building the Windows installer.');
}

for (const [name, value] of Object.entries(publicConfig)) {
  if (name === 'NEXT_PUBLIC_SUPABASE_URL') {
    if (new URL(value).protocol !== 'https:') throw new Error('Use the HTTPS Supabase project URL for release builds.');
    continue;
  }
  if (value.startsWith('sb_publishable_')) continue;
  try {
    if (JSON.parse(Buffer.from(value.split('.')[1], 'base64url')).role === 'anon') continue;
  } catch {}
  throw new Error(`${name} must contain a public publishable or anon key.`);
}

const buildEnv = { ...process.env };
for (const name of ['.env', '.env.local', '.env.production', '.env.production.local']) {
  const file = join(root, name);
  if (!existsSync(file)) continue;
  for (const key of Object.keys(parseEnv(readFileSync(file, 'utf8')))) {
    if (!publicConfigKeys.includes(key)) buildEnv[key] = '';
  }
}
// tsconfig.json also covers the types that other Next.js builds generated here. Leftovers of an
// older build name routes that may be gone by now, and the type check would stop at them.
for (const folder of ['.next/types', '.next/dev/types']) rmSync(join(root, folder), { recursive: true, force: true });

const build = spawnSync(process.execPath, [join(root, 'node_modules/next/dist/bin/next'), 'build'], {
  cwd: root,
  env: {
    ...buildEnv,
    ...publicConfig,
    SUSI_DESKTOP_BUILD: '1',
    NEXT_PUBLIC_SUSI_RELEASE_SETUP: '1',
  },
  stdio: 'inherit',
});
if (build.status !== 0) process.exit(build.status ?? 1);

if (existsSync(destination)) {
  const resolved = resolve(destination);
  if (resolved !== join(tauriRoot, 'desktop-runtime')) throw new Error('Unexpected staging directory.');
  rmSync(resolved, { recursive: true, force: true });
}
mkdirSync(destination, { recursive: true });
const copy = (from, to) => cpSync(from, to, {
  recursive: true,
  dereference: true,
  filter: (file) => !/^\.env(?:\.|$)/.test(file.split(/[\\/]/).at(-1)),
});

copy(process.execPath, join(destination, 'node.exe'));

const licenseUrl = `https://raw.githubusercontent.com/nodejs/node/${process.version}/LICENSE`;
const licenseCache = join(output, `node-${process.version}-LICENSE.txt`);
if (!existsSync(licenseCache)) {
  const license = await fetch(licenseUrl, { signal: AbortSignal.timeout(20_000) });
  if (!license.ok) throw new Error(`Could not download the Node.js runtime license (HTTP ${license.status}).`);
  writeFileSync(licenseCache, Buffer.from(await license.arrayBuffer()));
}
copy(licenseCache, join(destination, 'node-LICENSE.txt'));
copy(join(root, 'THIRD_PARTY_NOTICES.md'), join(destination, 'THIRD_PARTY_NOTICES.md'));
for (const name of ['server.js', 'package.json', 'node_modules', '.next-desktop']) {
  copy(join(standalone, name), join(destination, name));
}
copy(join(root, 'public'), join(destination, 'public'));
// The app loads the finished map. These are only needed to draw it (scripts/build-town-map.mjs).
for (const name of ['tilesets', 'maps/office2.json', 'maps/office2.tmx']) {
  rmSync(join(destination, 'public', name), { recursive: true, force: true });
}
copy(join(output, 'static'), join(destination, '.next-desktop/static'));

// The runtime loads only the explicitly public Supabase client configuration.
writeFileSync(join(destination, 'public-config.json'), JSON.stringify(publicConfig), 'utf8');
const packageMetadata = JSON.parse(readFileSync(join(destination, 'package.json'), 'utf8'));
if (packageMetadata.type === 'module') {
  throw new Error('The staged Next.js launcher requires the generated CommonJS standalone server.');
}
for (const name of readdirSync(destination)) {
  if (name.startsWith('.env')) throw new Error('Unexpected environment file in the Windows bundle.');
}
console.log('Staged Windows runtime, frontend, public configuration, and Node executable.');
