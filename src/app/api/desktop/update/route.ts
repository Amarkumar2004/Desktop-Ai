import { NextResponse } from 'next/server';
import { isNewer, RELEASE_ADDRESS, releaseSchema, type DesktopRelease } from '@/lib/desktop/update';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** GitHub is asked again after this time, sooner when it could not be reached or the user wants to know. */
const FRESH_MS = 6 * 3_600_000;
const RETRY_MS = 15 * 60_000;
const ASKED_MS = 10_000;

let known: { release: DesktopRelease | null; reached: boolean; at: number } = { release: null, reached: false, at: -Infinity };

async function newestRelease(asked: boolean) {
  const goodFor = asked ? ASKED_MS : known.reached ? FRESH_MS : RETRY_MS;
  if (Date.now() - known.at < goodFor) return known;
  try {
    const response = await fetch(RELEASE_ADDRESS, { cache: 'no-store', signal: AbortSignal.timeout(8_000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    known = { release: releaseSchema.parse(await response.json()), reached: true, at: Date.now() };
  } catch {
    known = { ...known, reached: false, at: Date.now() };
  }
  return known;
}

/** Tells the desktop app about a newer version. The website is always the newest one. */
export async function GET(request: Request) {
  const { release, reached } = process.env.SUSI_MANAGED_DESKTOP === '1'
    ? await newestRelease(new URL(request.url).searchParams.has('now'))
    : { release: null, reached: true };
  return NextResponse.json(
    { update: release && isNewer(release.version, process.env.NEXT_PUBLIC_APP_VERSION ?? '') ? release : null, reached },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
