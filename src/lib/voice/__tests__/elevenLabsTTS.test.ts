import { describe, it, expect, vi } from 'vitest';
import { POST } from '@/app/api/voice/tts/route';
import { NextRequest } from 'next/server';

vi.mock('@/lib/security/agentApiAuth', () => ({
  resolveApiCaller: vi.fn(async () => ({ type: 'desktop_session', id: 'test-session', supabaseCtx: null })),
}));

describe('ElevenLabs Server Route & Voice ID Propagation', () => {
  it('returns status 400 when text parameter is empty', async () => {
    const req = new NextRequest('http://localhost:3000/api/voice/tts', {
      method: 'POST',
      body: JSON.stringify({ text: '' }),
    });

    const res = await POST(req);
    expect(res.status).toBe(400);
  });

  it('accepts custom voiceId parameter and returns JSON or audio stream', async () => {
    const req = new NextRequest('http://localhost:3000/api/voice/tts', {
      method: 'POST',
      body: JSON.stringify({
        text: 'Namaste! Testing ElevenLabs voice propagation.',
        voiceId: 'exampleVoice00000001',
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);

    const contentType = res.headers.get('content-type');
    expect(contentType).toBeDefined();

    if (contentType?.includes('application/json')) {
      const body = await res.json();
      expect(body.fallback).toBeDefined();
    } else {
      expect(contentType).toContain('audio');
    }
  });
});
