import { cpus, homedir, totalmem } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { access, statfs } from 'node:fs/promises';
import { NextRequest } from 'next/server';
import { z } from 'zod';
import { desktopPermissionsSchema, readDesktopPermissions, saveDesktopPermissions } from '@/backend/services/desktopPermissions';
import { getLocalOllamaModels, localOllamaUrl } from '@/backend/services/localOllama';
import { ollamaSetupModels } from '@/lib/desktop/ollamaModels';
import { validateDesktopAuth } from '@/lib/security/desktopAuth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function modelDriveSpace() {
  const custom = process.env.OLLAMA_MODELS;
  let location = custom && isAbsolute(custom) ? custom : join(homedir(), '.ollama', 'models');
  for (;;) {
    const disk = await statfs(location).catch(() => null);
    if (disk) return disk.bavail * disk.bsize / 1024 ** 3;
    const parent = dirname(location);
    if (parent === location) return null;
    location = parent;
  }
}

async function hasOllamaInstall() {
  return !!process.env.LOCALAPPDATA && access(join(process.env.LOCALAPPDATA, 'Programs', 'Ollama', 'ollama.exe'))
    .then(() => true, () => false);
}

function checkAccess(request: NextRequest) {
  if (process.env.SUSI_MANAGED_DESKTOP !== '1' || process.env.NEXT_PUBLIC_SUSI_RELEASE_SETUP !== '1') {
    return Response.json({ error: 'Desktop setup is unavailable in this build.' }, { status: 404 });
  }
  if (request.headers.get('sec-fetch-site') === 'cross-site' || !validateDesktopAuth(request).authorized) {
    return Response.json({ error: 'Open Desktop Setup in the SUSI Windows app.' }, { status: 401 });
  }
}

export async function GET(request: NextRequest) {
  const denied = checkAccess(request);
  if (denied) return denied;
  if (request.nextUrl.searchParams.get('permissions') === '1') {
    return Response.json({ permissions: readDesktopPermissions() }, { headers: { 'Cache-Control': 'no-store' } });
  }
  const [freeGiB, models, installed] = await Promise.all([modelDriveSpace(), getLocalOllamaModels(), hasOllamaInstall()]);
  const cpu = cpus();
  return Response.json({
    permissions: readDesktopPermissions(),
    hardware: {
      ramGiB: totalmem() / 1024 ** 3,
      cores: cpu.length,
      cpu: cpu[0]?.model || '',
      freeGiB,
    },
    ollama: { reachable: models !== null, installed: installed || models !== null, models: models ?? [] },
  }, { headers: { 'Cache-Control': 'no-store' } });
}

const requestSchema = z.discriminatedUnion('operation', [
  z.object({ operation: z.literal('permissions'), permissions: desktopPermissionsSchema }),
  z.object({ operation: z.literal('pull'), model: z.enum(ollamaSetupModels.map(({ id }) => id)) }),
  z.object({ operation: z.literal('test'), model: z.string().min(1).max(150) }),
]);

export async function POST(request: NextRequest) {
  const denied = checkAccess(request);
  if (denied) return denied;
  const parsed = requestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: 'Invalid setup request.' }, { status: 400 });
  const input = parsed.data;
  try {
    if (input.operation === 'permissions') {
      return Response.json({ permissions: saveDesktopPermissions(input.permissions) });
    }

    const installed = await getLocalOllamaModels();
    if (installed === null) return Response.json({ error: 'Start Ollama, then check the connection again.' }, { status: 503 });
    if (input.operation === 'test' && !installed.includes(input.model)) {
      return Response.json({ error: 'Download this model before testing.' }, { status: 400 });
    }
    const isPull = input.operation === 'pull';
    const response = await fetch(`${localOllamaUrl()}/api/${isPull ? 'pull' : 'generate'}`, {
      method: 'POST',
      redirect: 'error',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(isPull
        ? { model: input.model, stream: true }
        : { model: input.model, prompt: 'Reply with OK.', stream: false, think: false, keep_alive: 0, options: { num_predict: 12, num_ctx: 2048 } }),
      // Some gigabytes take hours on a slow connection. A slow drive needs a while to load a model for the first time.
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(isPull ? 12 * 3_600_000 : 180_000)]),
    });
    if (!response.ok) return Response.json({ error: 'Ollama could not complete this request. Check local storage and the model.' }, { status: 502 });
    if (isPull) return new Response(response.body, { headers: { 'Content-Type': 'application/x-ndjson' } });
    const result = await response.json() as { response?: string };
    const reply = typeof result.response === 'string' ? result.response.trim().slice(0, 500) : '';
    if (!reply) return Response.json({ error: 'Ollama returned an empty response.' }, { status: 502 });
    return Response.json({ success: true, reply });
  } catch {
    return Response.json({ error: 'Setup could not complete this step. Check the selected folder or local service and try again.' }, { status: 400 });
  }
}
