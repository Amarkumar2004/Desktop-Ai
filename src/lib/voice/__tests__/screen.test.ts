import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/voice/see/route';
import { pcResultInHindi } from '../pcResultInHindi';

vi.mock('@/lib/security/voiceApiAuth', () => ({ authorizeVoiceRequest: async () => null }));

const image = Buffer.from('a small picture of the screen '.repeat(8)).toString('base64');
const net = vi.fn<typeof fetch>();
const see = async (body: unknown) => {
  const response = await POST(new NextRequest('http://localhost:3000/api/voice/see', { method: 'POST', body: JSON.stringify(body) }));
  return { status: response.status, body: await response.json() as { seen?: string; error?: string } };
};
const openAi = (content: string) => new Response(`data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`, { headers: { 'content-type': 'text/event-stream' } });

beforeEach(() => {
  net.mockReset();
  vi.stubGlobal('fetch', net);
  vi.stubEnv('SUSI_MANAGED_DESKTOP', '1');
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('/api/voice/see', () => {
  it('shows the picture to the FreeLLMAPI of the user', async () => {
    net.mockImplementation(async () => openAi('An error: disk full.'));
    const { body } = await see({ image, question: 'What does the error say?', userProviders: { freellmapi: { apiKey: 'own-key', baseUrl: 'http://127.0.0.1:31415/v1' } } });
    expect(body).toEqual({ seen: 'An error: disk full.' });
    const [url, init] = net.mock.calls[0];
    expect(String(url)).toBe('http://127.0.0.1:31415/v1/chat/completions');
    expect(JSON.parse(String(init?.body)).messages.at(-1).content).toEqual([
      { type: 'text', text: 'What does the error say?' },
      { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${image}` } },
    ]);
  });

  it('sends it to Google in the form that Google wants, and asks the next one when a model sees nothing', async () => {
    const google = (text: string) => new Response(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] })}\n\n`, { headers: { 'content-type': 'text/event-stream' } });
    net.mockResolvedValueOnce(google('NO PICTURE')).mockResolvedValueOnce(google('A page about tea.'));
    expect((await see({ image, userProviders: { google_gemini: { apiKey: 'own-key' } } })).body).toEqual({ seen: 'A page about tea.' });
    expect(JSON.parse(String(net.mock.calls[0][1]?.body)).contents[0].parts[0]).toEqual({ inlineData: { mimeType: 'image/jpeg', data: image } });
  });

  it('says what is missing', async () => {
    expect((await see({ image })).body.error).toContain('key is needed');
    expect((await see({ image: 'not a picture!' })).status).toBe(400);
    net.mockImplementation(async () => new Response('', { status: 503 }));
    expect((await see({ image, userProviders: { groq: { apiKey: 'own-key' } } })).body.error).toBeTruthy();
  });
});

describe('results of PC commands in Hindi', () => {
  it.each([
    ['Windows accepted the launch request for WhatsApp.', 'WhatsApp खोल दिया है।'],
    ['Closed “Untitled - Notepad”.', 'Notepad बंद कर दिया है।'],
    ['Closed “New Tab - Google Chrome”. One more open window matches.', 'Google Chrome बंद कर दिया है।'],
    ['Chrome audio volume is 40%.', 'Volume अब 40 percent है।'],
    ['Windows received the mute input.', 'हो गया।'],
    ['Screenshot saved to C:\\Users\\x\\susi-1.bmp', 'Screenshot ले लिया है।'],
    ['PC action failed: Blocked. PC Control is off in Desktop Setup.', 'PC Control अभी बंद है। Desktop Setup में उसे चालू कीजिए।'],
  ])('%s', (message, sentence) => expect(pcResultInHindi(message)).toBe(sentence));

  it('leaves everything unusual to the AI', () => {
    expect(pcResultInHindi('PC action failed: No installed app matches “Foo”.')).toBeNull();
    expect(pcResultInHindi('Clipboard: hello')).toBeNull();
  });
});
