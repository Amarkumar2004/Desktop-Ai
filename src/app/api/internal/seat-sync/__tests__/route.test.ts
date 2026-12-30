import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it } from 'vitest';
import { createDesktopSession, getBootstrapToken } from '@/lib/security/desktopAuth';
import { GET, POST } from '../route';

let token = '';
const request = (body?: unknown, auth = token) => new NextRequest('http://localhost:3000/api/internal/seat-sync', {
  method: body === undefined ? 'GET' : 'POST',
  headers: { 'x-susi-desktop-auth': auth, 'x-susi-timestamp': String(Date.now()), 'x-susi-nonce': crypto.randomUUID() },
  ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
});

describe('Seats of Agent Town', () => {
  beforeEach(() => { token = createDesktopSession(getBootstrapToken()).session!.token; });

  it('are neither shown to nor changed by strangers', async () => {
    expect((await GET(request(undefined, 'wrong'))).status).toBe(401);
    expect((await POST(request({ seats: [] }, 'wrong'))).status).toBe(401);
  });

  it('are kept for the app', async () => {
    const seats = [{ seatId: 'a', label: 'LEX' }];
    expect((await POST(request({ seats }))).status).toBe(200);
    expect((await (await GET(request())).json()).seats).toEqual(seats);
  });

  it('cannot fill the disk, and broken data is refused', async () => {
    expect((await POST(request({ seats: Array(501).fill({}) }))).status).toBe(413);
    expect((await POST(request('x'.repeat(600_000)))).status).toBe(413);
    expect((await POST(request('{'))).status).toBe(400);
  });
});
