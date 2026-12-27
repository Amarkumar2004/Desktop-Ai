import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';
import os from 'os';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const SUSI_DIR = path.join(process.env.LOCALAPPDATA || os.homedir(), '.susi');
const SEAT_SYNC_FILE = path.join(SUSI_DIR, 'seat_sync.json');

function loadPersistedSeats(): any[] {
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

function savePersistedSeats(seats: any[]): void {
  try {
    if (!fs.existsSync(SUSI_DIR)) {
      fs.mkdirSync(SUSI_DIR, { recursive: true, mode: 0o700 });
    }
    fs.writeFileSync(SEAT_SYNC_FILE, JSON.stringify(seats, null, 2), { encoding: 'utf8', mode: 0o600 });
  } catch (err) {
    console.warn('[SeatSync] Failed to persist seats to disk:', err);
  }
}

let inMemorySeats: any[] = loadPersistedSeats();

export async function POST(req: NextRequest) {
  try {
    // Block cross-site CSRF attempts
    const fetchSite = req.headers.get('sec-fetch-site');
    if (fetchSite && fetchSite === 'cross-site') {
      return NextResponse.json({ success: false, error: 'Cross-site request blocked' }, { status: 403 });
    }

    const body = await req.json();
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

export async function GET() {
  if (inMemorySeats.length === 0) {
    inMemorySeats = loadPersistedSeats();
  }
  return NextResponse.json({
    success: true,
    seats: inMemorySeats,
    persisted: true,
  });
}
