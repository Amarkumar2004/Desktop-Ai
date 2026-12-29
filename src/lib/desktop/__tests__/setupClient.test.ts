import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchWithDesktopAuth } from '@/lib/security/desktopAuthClient';
import { pullCounter, pullModel } from '../setupClient';

vi.mock('@/lib/security/desktopAuthClient', () => ({ fetchWithDesktopAuth: vi.fn() }));
const answer = (lines: unknown[]) => vi.mocked(fetchWithDesktopAuth).mockResolvedValue(new Response(lines.map((line) => JSON.stringify(line)).join('\n')));
afterEach(() => vi.clearAllMocks());

describe('download of a local model', () => {
  it('adds up the parts and never jumps back', () => {
    const count = pullCounter(1_000);
    expect(count({ status: 'pulling manifest' })).toEqual({ done: 0, total: 1_000 });
    expect(count({ digest: 'small', total: 100, completed: 100 })).toEqual({ done: 100, total: 1_000 });
    expect(count({ digest: 'big', total: 950 })).toEqual({ done: 100, total: 1_050 });
    expect(count({ digest: 'big', total: 950, completed: 500 })).toEqual({ done: 600, total: 1_050 });
    expect(count({ status: 'verifying sha256 digest' })).toEqual({ done: 600, total: 1_050 });
  });

  it('is finished only when Ollama says so', async () => {
    const seen: number[] = [];
    answer([{ status: 'pulling manifest' }, { digest: 'big', total: 10, completed: 10 }, { status: 'success' }]);
    await pullModel('qwen3.5:2b', 10, ({ done }) => seen.push(done), new AbortController().signal);
    expect(seen).toEqual([0, 10, 10]);

    answer([{ digest: 'big', total: 10, completed: 4 }]);
    await expect(pullModel('qwen3.5:2b', 10, () => {}, new AbortController().signal)).rejects.toThrow('goes on where it stopped');
    answer([{ error: 'no space left on device' }]);
    await expect(pullModel('qwen3.5:2b', 10, () => {}, new AbortController().signal)).rejects.toThrow('no space left');
  });

  it('tells the reason of the server', async () => {
    vi.mocked(fetchWithDesktopAuth).mockResolvedValue(Response.json({ error: 'Start Ollama first.' }, { status: 503 }));
    await expect(pullModel('qwen3.5:2b', 10, () => {}, new AbortController().signal)).rejects.toThrow('Start Ollama first.');
  });
});
