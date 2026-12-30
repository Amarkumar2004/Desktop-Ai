import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { resolveApiCaller } from '@/lib/security/agentApiAuth';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const SUSI_DIR = path.join(process.env.LOCALAPPDATA || os.homedir(), '.susi');
const SEAT_SYNC_FILE = path.join(SUSI_DIR, 'seat_sync.json');

const MOST_SEATS = 500;
const LARGEST_BODY = 512 * 1024;

const notSignedIn = () => NextResponse.json({ success: false, error: 'Sign in or open the SUSI desktop app.' }, { status: 401 });

function loadPersistedSeats(): unknown[] {
  try {
    if (fs.existsSync(SEAT_SYNC_FILE)) {
      const raw = fs.readFileSync(SEAT_SYNC_FILE, 'utf8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch (err) {
    console.warn('[SeatSync] Could not read persisted seats:', err);
  }
  return [];
}

function savePersistedSeats(seats: unknown[]): void {
  try {
    if (!fs.existsSync(SUSI_DIR)) {
      fs.mkdirSync(SUSI_DIR, { recursive: true, mode: 0o700 });
    }
    fs.writeFileSync(SEAT_SYNC_FILE, JSON.stringify(seats, null, 2), { encoding: 'utf8', mode: 0o600 });
  } catch (err) {
    console.warn('[SeatSync] Failed to persist seats to disk:', err);
  }
}

let inMemorySeats: unknown[] = loadPersistedSeats();

export async function POST(req: NextRequest) {
  try {
    // Block cross-site CSRF attempts
    const fetchSite = req.headers.get('sec-fetch-site');
    if (fetchSite && fetchSite === 'cross-site') {
      return NextResponse.json({ success: false, error: 'Cross-site request blocked' }, { status: 403 });
    }

    if (!await resolveApiCaller(req)) return notSignedIn();

    const text = await req.text();
    if (text.length > LARGEST_BODY) return NextResponse.json({ success: false, error: 'Too much data' }, { status: 413 });
    const body = JSON.parse(text) as { seats?: unknown } | null;
    if (Array.isArray(body?.seats) && body.seats.length > MOST_SEATS) {
      return NextResponse.json({ success: false, error: 'Too many seats' }, { status: 413 });
    }
    if (body && Array.isArray(body.seats)) {
      inMemorySeats = body.seats;
      savePersistedSeats(inMemorySeats);
    }
    return NextResponse.json({
      success: true,
      count: inMemorySeats.length,
      syncedAt: new Date().toISOString(),
      persisted: true,
    });
  } catch {
    return NextResponse.json({ success: false, count: inMemorySeats.length }, { status: 400 });
  }
}

export async function GET(req: NextRequest) {
  if (!await resolveApiCaller(req)) return notSignedIn();
  if (inMemorySeats.length === 0) {
    inMemorySeats = loadPersistedSeats();
  }
  return NextResponse.json({
    success: true,
    seats: inMemorySeats,
    persisted: true,
  });
}
