import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { POST as transcribe } from '@/app/api/voice/stt/route';
import { POST as reply } from '@/app/api/voice/stream/route';
import { parseNativePcAction } from '@/lib/desktop/consolePcActions';
import { isPcCommand } from '@/lib/desktop/pcControlQueue';
import { AudioQueue } from '../AudioQueue';
import { hasDevanagari, romanizeHindi } from '../romanizeHindi';
import { SpeechToText } from '../SpeechToText';
import { VoiceEngine } from '../VoiceEngine';
import { WakeWordDetector } from '../WakeWordDetector';

vi.mock('@/lib/security/agentApiAuth', () => ({
  resolveApiCaller: vi.fn(async () => ({ type: 'desktop_session', id: 'test-session', supabaseCtx: null })),
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('Hindi PC commands', () => {
  it.each([
    ['Chrome khol do', { kind: 'launch', app: 'Chrome' }],
    ['क्रोम खोलो।', { kind: 'launch', app: 'Chrome' }],
    ['क्रोम ओपन करो', { kind: 'launch', app: 'Chrome' }],
    ['नोटपेड खोल दो', { kind: 'launch', app: 'Notepad' }],
    ['यूट्यूब खोलो', { kind: 'open_url', url: 'https://www.youtube.com/', chrome: false }],
    ['डाउनलोड्स फोल्डर खोलो', { kind: 'open_folder', path: 'downloads' }],
    ['आवाज़ बढ़ाओ', { kind: 'volume', operation: 'up' }],
    ['वॉल्यूम कम करो', { kind: 'volume', operation: 'down' }],
    ['स्क्रीन्शॉट लेलो', { kind: 'screenshot' }],
    ['गाना रोको', { kind: 'media', operation: 'play_pause' }],
    ['अगला गाना', { kind: 'media', operation: 'next' }],
    ['Volume up.', { kind: 'volume', operation: 'up' }],
    ['Next track.', { kind: 'media', operation: 'next' }],
  ])('runs %s', (text, action) => {
    expect(isPcCommand(text)).toBe(true);
    expect(parseNativePcAction(text)).toEqual(action);
  });

  it('keeps the spoken words in searches and song requests', () => {
    expect(parseNativePcAction('गूगल पर दिल्ली का मौसम सर्च करो')).toMatchObject({
      kind: 'open_url', url: `https://www.google.com/search?q=${encodeURIComponent('दिल्ली का मौसम')}`,
    });
    expect(parseNativePcAction('यूट्यूब पर केसरिया चलाओ')).toEqual({ kind: 'youtube_play', query: 'केसरिया' });
  });

  it.each(['तुम कैसे हो', 'meri aawaz aa rahi hai', 'क्रोम क्या होता है', 'भारत की राजधानी क्या है'])(
    'leaves conversation alone: %s', (text) => expect(isPcCommand(text)).toBe(false),
  );
});

describe('wake word', () => {
  it.each([
    ['Hey Susi, open Chrome.', 'open Chrome.'],
    ['Hey Suzy, open Chrome.', 'open Chrome.'],
    ['हे सूसी, क्रोम खोलो', 'क्रोम खोलो'],
    ['हिसूसी क्रोम खोलो', 'क्रोम खोलो'],
    ['हे सूज़ी क्रोम खोलो', 'क्रोम खोलो'],
    ['Hey Susi.', ''],
  ])('strips %s', (spoken, expected) => {
    expect(new WakeWordDetector().stripWakeWord(spoken)).toBe(expected);
  });

  it.each(['सूजी का हलवा कैसे बनता है', 'Suzy is my friend'])('keeps the ordinary word in %s', (text) => {
    expect(new WakeWordDetector().stripWakeWord(text)).toBe(text);
  });

  it('answers a bare wake word instead of reporting an error', async () => {
    const engine = new VoiceEngine();
    const internals = engine as unknown as {
      stt: { startListening(): Promise<void>; stopListening(): Promise<string> };
      audioQueue: AudioQueue;
      handleSpeechComplete(): Promise<void>;
    };
    vi.stubGlobal('window', {});
    vi.spyOn(internals.stt, 'startListening').mockResolvedValue(undefined);
    vi.spyOn(internals.stt, 'stopListening').mockResolvedValue('Hey Susi.');
    const enqueue = vi.spyOn(internals.audioQueue, 'enqueue').mockImplementation(() => {});
    const errors = vi.fn();
    engine.onError(errors);
    try {
      await engine.startListening();
      await internals.handleSpeechComplete();
      expect(enqueue).toHaveBeenCalledWith(expect.objectContaining({ text: 'Ji, boliye.' }));
      expect(errors).not.toHaveBeenCalled();
    } finally {
      engine.cleanup();
    }
  });
});

describe('browser speech service refused', () => {
  class Recognition {
    static last: Recognition;
    onerror?: (event: { error: string }) => void;
    onend?: (() => void) | null;
    start = vi.fn();
    abort = vi.fn();
    constructor() { Recognition.last = this; }
  }

  async function refuse(canRecord: boolean) {
    vi.stubGlobal('window', { SpeechRecognition: Recognition });
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: async () => ({ active: true, getTracks: () => [] }) } });
    vi.stubGlobal('MediaRecorder', class {
      static isTypeSupported = () => true;
      state = 'inactive';
      start() { if (!canRecord) throw new Error('unsupported'); this.state = 'recording'; }
      stop() { this.state = 'inactive'; }
    });
    const onError = vi.fn();
    const stt = new SpeechToText('hi-IN', { onError });
    await stt.startListening();
    Recognition.last.onerror?.({ error: 'not-allowed' });
    expect(Recognition.last.onend).toBeNull();
    expect(Recognition.last.start).toHaveBeenCalledOnce();
    stt.cleanup();
    return onError;
  }

  it('keeps recording for Whisper', async () => expect(await refuse(true)).not.toHaveBeenCalled());

  it('reports the refusal when nothing can record', async () => {
    expect(await refuse(false)).toHaveBeenCalledWith(expect.any(Error), 'MIC_PERMISSION_DENIED');
  });
});

describe('Hindi speech without a Hindi voice', () => {
  const english = { lang: 'en-US', localService: true };
  const hindi = { lang: 'hi-IN', localService: true };

  async function speak(voices: unknown[], localVoiceOnly: boolean, language: string) {
    const spoken = vi.fn((utterance: SpeechSynthesisUtterance) => {
      utterance.onend?.call(utterance, {} as SpeechSynthesisEvent);
    });
    vi.stubGlobal('window', { speechSynthesis: { getVoices: () => voices, speak: spoken } });
    vi.stubGlobal('SpeechSynthesisUtterance', class { constructor(public text: string) {} });
    const queue = new AudioQueue();
    await new Promise<void>((resolve) => {
      queue.onQueueEmpty(resolve);
      queue.enqueue({ id: 'hindi', text: 'नमस्ते, आप कैसे हैं?', language, localVoiceOnly, synthesizer: async () => null });
    });
    expect(spoken).toHaveBeenCalledOnce();
    return spoken.mock.calls[0][0];
  }

  it.each([true, false])('reads Roman Hindi with the English voice (offline: %s)', async (offline) => {
    const utterance = await speak([english], offline, 'hi-IN');
    expect(utterance).toMatchObject({ voice: english, lang: 'en-US' });
    expect(hasDevanagari(utterance.text)).toBe(false);
    expect(utterance.text).toMatch(/^namaste/i);
  });

  // Durations measured with the Windows voices Zira and David at normal speed.
  it.each([
    ['आप बताइए, आज मैं आपकी क्या मदद कर सकती हूँ और कौन सा काम सबसे पहले पूरा करना है ताकि बाकी समय आराम से निकल सके?', 10_800],
    ['CPU 87%, RAM 12.4 GB of 16 GB.', 5_800],
    ['Total: 1,234,567.89', 7_000],
    ['₹1,25,000', 4_100],
    ['https://www.amazon.in/gp/cart', 7_800],
    ['WWW HTTP CPU RAM GPU USB HDMI SSD', 6_700],
  ])('does not cut off "%s"', async (text, duration) => {
    vi.useFakeTimers();
    try {
      const cancel = vi.fn();
      const speakSlowly = (utterance: SpeechSynthesisUtterance) => {
        setTimeout(() => utterance.onend?.call(utterance, {} as SpeechSynthesisEvent), duration);
      };
      vi.stubGlobal('window', { speechSynthesis: { getVoices: () => [english], speak: speakSlowly, cancel } });
      vi.stubGlobal('SpeechSynthesisUtterance', class { constructor(public text: string) {} });
      const queue = new AudioQueue();
      queue.enqueue({ id: 'long', text, synthesizer: async () => null });
      await vi.advanceTimersByTimeAsync(45_000);
      expect(cancel).not.toHaveBeenCalled();
      expect(queue.isBusy()).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('counts the time limit from when Windows starts speaking', async () => {
    vi.useFakeTimers();
    try {
      const cancel = vi.fn();
      let utterance!: SpeechSynthesisUtterance;
      const speak = (item: SpeechSynthesisUtterance) => { utterance = item; };
      vi.stubGlobal('window', { speechSynthesis: { getVoices: () => [english], speak, cancel } });
      vi.stubGlobal('SpeechSynthesisUtterance', class { constructor(public text: string) {} });
      const queue = new AudioQueue();
      queue.enqueue({ id: 'waiting', text: '₹1,25,000', synthesizer: async () => null });
      await vi.advanceTimersByTimeAsync(5_000); // Another app is still speaking.
      utterance.onstart?.call(utterance, {} as SpeechSynthesisEvent);
      await vi.advanceTimersByTimeAsync(4_100);
      expect(cancel).not.toHaveBeenCalled();
      utterance.onend?.call(utterance, {} as SpeechSynthesisEvent);
      await vi.advanceTimersByTimeAsync(0);
      expect(queue.isBusy()).toBe(false);

      // A late start event for a finished reply must not cancel the next one.
      utterance.onstart?.call(utterance, {} as SpeechSynthesisEvent);
      await vi.advanceTimersByTimeAsync(45_000);
      expect(cancel).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('prefers a Hindi voice for Hindi text even when the app language is English', async () => {
    expect(await speak([english, hindi], false, 'en-IN')).toMatchObject({ voice: hindi, text: 'नमस्ते, आप कैसे हैं?' });
  });

  it('leaves English words and punctuation intact', () => {
    expect(romanizeHindi('Chrome open hai.')).toBe('Chrome open hai.');
    expect(hasDevanagari(romanizeHindi('भारत की राजधानी नई दिल्ली है। १२३'))).toBe(false);
  });
});

describe('Whisper language detection', () => {
  async function run(responses: Array<Response | Error>, language = 'hi-IN') {
    const whisper = vi.fn<typeof fetch>();
    for (const response of responses) {
      if (response instanceof Error) whisper.mockRejectedValueOnce(response);
      else whisper.mockResolvedValueOnce(response);
    }
    whisper.mockRejectedValue(new Error('unexpected request'));
    vi.stubGlobal('fetch', whisper);
    const form = new FormData();
    form.set('audio', new Blob(['audio'], { type: 'audio/wav' }), 'speech.wav');
    form.set('language', language);
    form.set('offline', 'true');
    const response = await transcribe(new NextRequest('http://localhost:3000/api/voice/stt', { method: 'POST', body: form }));
    return {
      body: await response.json(),
      languages: whisper.mock.calls.map(([, options]) => (options?.body as FormData).get('language')),
    };
  }

  it.each([
    [{ text: 'Tùm kẻ xe hồ.', language: 'vietnamese' }],
    [{ text: 'ガナロコ', language: 'japanese' }],
    [{ text: 'स्क्रीन ஷாட்', language: 'hindi' }],
  ])('retries misdetected Hindi once: %j', async (first) => {
    const { body, languages } = await run([Response.json(first), Response.json({ text: 'तुम कैसे हो', language: 'hindi' })]);
    expect(body.text).toBe('तुम कैसे हो');
    expect(languages).toEqual(['auto', 'hi']);
  });

  it('does not retry English speech', async () => {
    const { body, languages } = await run([Response.json({ text: 'Take a screenshot.', language: 'english' })]);
    expect(body.text).toBe('Take a screenshot.');
    expect(languages).toEqual(['auto']);
  });

  it('keeps the guidance when the retry fails', async () => {
    const { body } = await run([Response.json({ text: 'ガナロコ', language: 'japanese' }), new Error('stopped')]);
    expect(body.text).toBe('');
    expect(body.desktopGuidance).toContain('Hindi or English');
  });
});

describe('voice reply routing', () => {
  async function ask(prompt: string, body: Record<string, unknown> = {}) {
    const response = await reply(new NextRequest('http://localhost:3000/api/voice/stream', {
      method: 'POST', body: JSON.stringify({ prompt, mode: 'offline', ...body }),
    }));
    const stream = await response.text();
    return { stream, actions: JSON.parse(/event: metadata\ndata: (.+)/.exec(stream)![1]).actions as Array<{ type: string; payload?: unknown }> };
  }

  it.each([
    'Meri aawaz aa rahi hai?',
    'Telegram kya hota hai?',
    'program kya hota hai',
    'What is a startup?',
    'How do I create a file in Python?',
    'Apni skills batao',
    'Ram mera bhai hai',
    'Tell me about clipboard managers',
    'Mere band ka sound accha hai',
    'Ram aur Shyam kaun hain?',
    'open source projects batao',
    'क्रोम क्या होता है',
  ])('treats %s as conversation', async (prompt) => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    expect((await ask(prompt)).actions).toEqual([{ type: 'CHAT_REPLY' }]);
  });

  it.each([
    ['Open Telegram', 'OPEN_APP', { target: 'telegram' }],
    ['vs code kholo', 'OPEN_APP', { target: 'code' }],
    ['task manager kholo', 'OPEN_APP', { target: 'task manager' }],
    ['volume thoda kam karo', 'VOLUME_CONTROL', { action: 'down' }],
    ['aawaz band karo', 'VOLUME_CONTROL', { action: 'mute' }],
    ['यूट्यूब खोलो', 'OPEN_URL', { url: 'https://www.youtube.com/' }],
    ['How much RAM is free?', 'SYSTEM_INFO', {}],
    ['Meri RAM kitni bachi hai', 'SYSTEM_INFO', {}],
    ['clipboard mein kya hai', 'CLIPBOARD_ACTION', { action: 'read' }],
    ['डाउनलोड्स फोल्डर खोलो', 'OPEN_SPECIAL_FOLDER', { folder: 'downloads' }],
    ['गाना रोको', 'MEDIA_CONTROL', { action: 'play_pause' }],
  ])('still acts on %s', async (prompt, type, payload) => {
    expect((await ask(prompt)).actions).toMatchObject([{ type, payload }]);
  });

  /** Google's answers, by model. Every other address is a program that is not running. */
  function gemini(answer: (model: string) => Response) {
    const upstream = vi.fn(async (url: string | URL) => {
      const model = /generativelanguage\.googleapis\.com\/.*models\/([^:]+):/.exec(String(url))?.[1];
      if (!model) throw new Error('Ollama stopped');
      return answer(model);
    });
    vi.stubGlobal('fetch', upstream);
    vi.stubEnv('GEMINI_MODEL', '');
    return () => upstream.mock.calls.map(([url]) => /models\/([^:]+):/.exec(String(url))?.[1]).filter(Boolean);
  }
  const says = (text: string) => new Response(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] })}\n\n`);
  const withKey = (selectedModel: string, picked = 'auto') => ({
    mode: 'auto',
    selectedModel: picked,
    userProviders: { google_gemini: { apiKey: 'test-voice-gemini-key', selectedModel } },
  });

  it('moves to Flash-Lite when Flash is out of quota', async () => {
    const tried = gemini((model) => model.includes('lite') ? says('Main theek hoon') : new Response('quota', { status: 429 }));
    const { stream } = await ask('Namaste', withKey('gemini-3.8-flash'));
    expect(stream).toContain('Main theek hoon');
    expect(tried()).toEqual(['gemini-3.8-flash', 'gemini-3.5-flash-lite']);
    // The next question does not wait for the overloaded model again.
    await ask('Aur batao', withKey('gemini-3.8-flash'));
    expect(tried()).toEqual(['gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-3.5-flash-lite']);
  });

  it('lets the fastest Google model answer for a picked one that is overloaded', async () => {
    const tried = gemini((model) => model.includes('lite') ? says('Main theek hoon') : new Response('busy', { status: 503 }));
    const { stream } = await ask('Namaste', withKey('gemini-3.8-flash', 'google_gemini:gemini-3.7-flash'));
    expect(stream).toContain('Main theek hoon');
    expect(tried()).toEqual(['gemini-3.7-flash', 'gemini-3.5-flash-lite']);
  });

  it('says what went wrong instead of claiming that a model is overloaded', async () => {
    gemini(() => new Response(`data: ${JSON.stringify({ candidates: [] })}\n\n`));
    expect((await ask('Namaste', withKey('gemini-3.8-flash', 'google_gemini:gemini-9-flash'))).stream).toContain('sent an empty reply');

    gemini(() => { throw new TypeError('fetch failed'); });
    expect((await ask('Namaste', withKey('gemini-3.8-flash', 'google_gemini:gemini-9-flash'))).stream).toContain('could not be reached');
  });

  it.each([
    [429, 'quota', 'limit at Google Gemini is reached'],
    [503, 'busy', 'busy right now'],
    [400, 'API key not valid', 'refused this key'],
  ])('explains a Gemini %s instead of claiming no provider exists', async (status, text, message) => {
    gemini(() => new Response(text, { status }));
    const { stream } = await ask('Namaste', withKey('gemini-3.5-flash-lite'));
    expect(stream).toContain(message);
    expect(stream).not.toContain('No AI provider is available');
  });

  it('answers with the key of any other service, word by word', async () => {
    const upstream = vi.fn<typeof fetch>(async () => new Response(
      ['Namaste, ', 'kaise ho?'].map((content) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`).join('') + 'data: [DONE]\n\n'));
    vi.stubGlobal('fetch', upstream);
    const { stream } = await ask('Namaste', {
      mode: 'online', selectedModel: 'groq:openai/gpt-oss-120b',
      userProviders: { groq: { apiKey: 'test-voice-groq-key', selectedModel: 'openai/gpt-oss-120b' } },
    });
    expect(upstream.mock.calls).toHaveLength(1);
    expect(String(upstream.mock.calls[0][0])).toBe('https://api.groq.com/openai/v1/chat/completions');
    expect(new Headers(upstream.mock.calls[0][1]?.headers).get('authorization')).toBe('Bearer test-voice-groq-key');
    expect([...stream.matchAll(/event: token\ndata: (.+)/g)].map(([, data]) => JSON.parse(data).token).join('')).toBe('Namaste, kaise ho?');
    expect(stream).toContain('"fullReply":"Namaste, kaise ho?"');
    expect(stream).not.toContain('test-voice-groq-key');
  });
});
