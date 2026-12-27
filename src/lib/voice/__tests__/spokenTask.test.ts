import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { POST as reply } from '@/app/api/voice/stream/route';
import { isPcCommand } from '@/lib/desktop/pcControlQueue';
import type { AudioQueue } from '../AudioQueue';
import { VoiceEngine } from '../VoiceEngine';

vi.mock('@/lib/security/agentApiAuth', () => ({
  resolveApiCaller: vi.fn(async () => ({ type: 'desktop_session', id: 'test-session', supabaseCtx: null })),
}));

afterEach(() => vi.unstubAllGlobals());

/** What the voice route makes of a sentence, and what it says. */
async function hear(prompt: string) {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
  const response = await reply(new NextRequest('http://localhost:3000/api/voice/stream', {
    method: 'POST', body: JSON.stringify({ prompt, mode: 'offline' }),
  }));
  const stream = await response.text();
  return {
    actions: JSON.parse(/event: metadata\ndata: (.+)/.exec(stream)![1]).actions as Array<{ type: string; payload?: Record<string, unknown> }>,
    said: [...stream.matchAll(/event: token\ndata: (.+)/g)].map(([, data]) => JSON.parse(data).token).join(''),
  };
}

describe('a task given by voice', () => {
  it.each([
    ['ek task banao restaurant ki website jisme menu aur contact page ho', 'SUSI', 'Restaurant ki website jisme menu aur contact page ho'],
    ['Create a task to build a shop website with a cart, a menu and a contact page.', 'SUSI', 'Build a shop website with a cart, a menu and a contact page'],
    ['LEX ko task do ek music player banao jisme play aur pause button ho', 'LEX', 'Ek music player banao jisme play aur pause button ho'],
    ['स्पाई को टास्क दो कि सबसे अच्छे हैबिट ट्रैकर ढूंढे', 'SPY', 'सबसे अच्छे हैबिट ट्रैकर ढूंढे'],
  ])('keeps every word of "%s"', async (prompt, agent, title) => {
    expect((await hear(prompt)).actions).toEqual([{ type: 'CREATE_TASK', payload: expect.objectContaining({ agent, title }) }]);
  });

  it('is not taken for a PC command because of the words in it', async () => {
    const task = 'LEX ko task do ek music player banao jisme play aur pause button ho';
    expect(isPcCommand(task)).toBe(true); // "pause button ho" alone looks like one
    const toPc = vi.fn(() => true);
    const engine = new VoiceEngine(toPc);
    vi.spyOn((engine as unknown as { audioQueue: AudioQueue }).audioQueue, 'enqueue').mockImplementation(() => {});
    const asked = vi.fn().mockRejectedValue(new Error('offline'));
    vi.stubGlobal('fetch', asked);
    try {
      await engine.processCommandStreaming(task);
      expect(toPc).not.toHaveBeenCalled();
      expect(asked).toHaveBeenCalled();
      await engine.processCommandStreaming('open notepad');
      expect(toPc).toHaveBeenCalledWith('open notepad');
    } finally {
      engine.cleanup();
    }
  });
});
