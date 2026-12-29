import { afterEach, describe, expect, it, vi } from 'vitest';
import { contextFor, streamAiText } from '../aiTextStream';

const ollama = { id: 'ollama', name: 'Ollama', apiKey: '', baseUrl: 'http://127.0.0.1:11434/v1' };

/** Ollama sends one JSON object in each line. The pieces of the network end anywhere. */
function lines(events: unknown[], size = 9): Response {
  const bytes = new TextEncoder().encode(events.map((event) => `${JSON.stringify(event)}\n`).join(''));
  return new Response(new ReadableStream({
    start(controller) {
      for (let index = 0; index < bytes.length; index += size) controller.enqueue(bytes.slice(index, index + size));
      controller.close();
    },
  }), { headers: { 'content-type': 'application/x-ndjson' } });
}
const said = (content: string) => ({ message: { role: 'assistant', content }, done: false });

function answer(response: Response) {
  const mock = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => response);
  vi.stubGlobal('fetch', mock);
  return () => ({ url: String(mock.mock.calls[0][0]), body: JSON.parse(String(mock.mock.calls[0][1]?.body)) });
}
afterEach(() => vi.unstubAllGlobals());

describe('a model on this PC', () => {
  it('answers without long thinking and is told how much it has to remember', async () => {
    const sent = answer(lines([said('नम'), said('स्ते'), { message: { content: '' }, done: true, done_reason: 'stop' }]));
    const seen: string[] = [];
    const reply = await streamAiText(ollama, { model: 'qwen3.5:2b', system: 's', prompt: 'p', json: true, temperature: 0.4, maxTokens: 500, onText: (text) => seen.push(text) });

    expect(reply).toEqual({ text: 'नमस्ते', truncated: false });
    expect(seen.at(-1)).toBe('नमस्ते');
    expect(sent().url).toBe('http://127.0.0.1:11434/api/chat');
    expect(sent().body).toMatchObject({
      model: 'qwen3.5:2b', think: false, stream: true, format: 'json',
      options: { num_ctx: 8_192, num_predict: 500, temperature: 0.4 },
      messages: [{ role: 'system', content: 's' }, { role: 'user', content: 'p' }],
    });
  });

  it('says when the answer was cut off, and passes on what went wrong', async () => {
    answer(lines([said('half'), { message: { content: '' }, done: true, done_reason: 'length' }]));
    expect((await streamAiText(ollama, { model: 'm', prompt: 'p' })).truncated).toBe(true);

    answer(lines([{ error: 'model requires more system memory' }]));
    await expect(streamAiText(ollama, { model: 'm', prompt: 'p' })).rejects.toThrow('model requires more system memory');
  });

  it('gets more room for a long request, and Hindi needs more than English', () => {
    expect(contextFor({ prompt: 'x'.repeat(3_000) })).toBe(8_192);
    expect(contextFor({ prompt: 'x'.repeat(30_000) })).toBe(16_384);
    expect(contextFor({ prompt: 'क'.repeat(10_000) })).toBe(16_384);
    expect(contextFor({ prompt: 'x'.repeat(900_000) })).toBe(32_768);
  });
});
