import { describe, expect, it } from 'vitest';
import { AI_PROVIDERS } from '@/data/aiProviders';
import { readPastedKey } from '../keyDetection';

// Made-up keys that only have the right form.
const letters = 'aB3dE5gH7jK9mN1pQ3sT5vW7yZ9bC1dF3gJ5kL7n';
const keys = {
  openai: `sk-proj-${letters}`,
  openaiOld: `sk-${letters.slice(0, 20)}T3BlbkFJ${letters.slice(0, 20)}`,
  anthropic: `sk-ant-api03-${letters}`,
  openrouter: `sk-or-v1-${'0a1b2c3d'.repeat(8)}`,
  deepseek: `sk-${'0a1b2c3d'.repeat(4)}`,
  groq: `gsk_${letters}`,
  gemini: `AIzaSy${letters.slice(0, 33)}`,
  geminiNew: `AQ.Ab8${letters}`,
  xai: `xai-${letters}`,
  nvidia: `nvapi-${letters}`,
  cerebras: `csk-${letters}`,
  together: `tgp_v1_${letters}`,
  fireworks: `fw_${letters.slice(0, 24)}`,
  huggingface: `hf_${letters.slice(0, 34)}`,
  freellmapi: `freellmapi-${'0a1b2c3d'.repeat(6)}`,
};

describe('whose key is it', () => {
  it.each([
    [keys.openai, 'openai'], [keys.openaiOld, 'openai'], [keys.anthropic, 'anthropic'], [keys.openrouter, 'openrouter'],
    [keys.deepseek, 'deepseek'], [keys.groq, 'groq'], [keys.gemini, 'google_gemini'], [keys.geminiNew, 'google_gemini'],
    [keys.xai, 'xai'], [keys.nvidia, 'nvidia'], [keys.cerebras, 'cerebras'], [keys.together, 'together'],
    [keys.fireworks, 'fireworks'], [keys.huggingface, 'huggingface'], [keys.freellmapi, 'freellmapi'],
  ])('knows %s', (key, provider) => {
    const found = readPastedKey(key);
    expect(found).toMatchObject({ key, sure: true });
    expect(found?.providers[0]).toBe(provider);
  });

  it('has only one owner for every key form', () => {
    for (const key of Object.values(keys)) {
      expect(AI_PROVIDERS.filter(({ keyForm }) => keyForm?.exec(key)?.[0] === key)).toHaveLength(1);
    }
  });

  it.each([
    [`OPENAI_API_KEY=${keys.openai}`],
    [`export OPENAI_API_KEY="${keys.openai}"`],
    [`$env:OPENAI_API_KEY = '${keys.openai}'`],
    [`Authorization: Bearer ${keys.openai}`],
    [`{"apiKey": "${keys.openai}"}`],
    [`  ${keys.openai}\n`],
    [`\u200B${keys.openai}\uFEFF`],
    [`curl https://api.openai.com/v1/models -H "Authorization: Bearer ${keys.openai}"`],
    [`client = OpenAI(api_key="${keys.openai}")  # do not share`],
  ])('finds the key inside %s', (text) => {
    expect(readPastedKey(text)).toMatchObject({ key: keys.openai, providers: ['openai'], sure: true });
  });

  it('goes by the form of the key when the name before it says something else', () => {
    expect(readPastedKey(`OPENAI_API_KEY=${keys.openrouter}`)?.providers).toEqual(['openrouter']);
  });

  it('uses the name or the address when the key itself has no mark', () => {
    const plain = letters.slice(0, 32);
    expect(readPastedKey(`MISTRAL_API_KEY=${plain}`)).toMatchObject({ key: plain, providers: ['mistral'], sure: true });
    expect(readPastedKey(`OLLAMA_API_KEY: "${'0a1b2c3d'.repeat(4)}.${letters.slice(0, 24)}"`)).toMatchObject({ providers: ['ollama_cloud'], sure: true });
    expect(readPastedKey(`curl https://api.mistral.ai/v1/models -H "Authorization: Bearer ${plain}"`)).toMatchObject({ key: plain, providers: ['mistral'], sure: true });
  });

  it('asks instead of guessing when the form is not clear', () => {
    expect(readPastedKey(letters.slice(0, 32))).toMatchObject({ providers: ['mistral'], sure: false });
    expect(readPastedKey(letters)).toMatchObject({ providers: ['cohere'], sure: false });
    expect(readPastedKey(`sk-${letters}`)).toMatchObject({ key: `sk-${letters}`, providers: [], sure: false });
  });

  it('takes an address that was pasted along', () => {
    expect(readPastedKey(`base_url="http://localhost:3005/v1", api_key="${keys.freellmapi}"`))
      .toEqual({ key: keys.freellmapi, providers: ['freellmapi'], sure: true, address: 'http://localhost:3005/v1' });
    expect(readPastedKey('https://ai.example.org/v1/chat/completions key: my-secret-token-1'))
      .toEqual({ key: 'my-secret-token-1', providers: ['custom_openai'], sure: true, address: 'https://ai.example.org/v1' });
  });

  it('knows a key of ElevenLabs, which is no AI but gives SUSI a voice', () => {
    const key = `sk_${'0a1b2c3d'.repeat(6)}`;
    const older = '0a1b2c3d'.repeat(4);
    expect(readPastedKey(key)).toMatchObject({ key, voice: true, providers: [], problem: expect.stringContaining('ElevenLabs') });
    expect(readPastedKey(`ELEVENLABS_API_KEY="${older}"`)).toMatchObject({ key: older, voice: true });
    expect(readPastedKey(`xi-api-key: ${older}`)).toMatchObject({ key: older, voice: true });
    for (const other of [older, `OPENAI_API_KEY=sk-${letters}`, `sk_live_${letters}`]) expect(readPastedKey(other)?.voice).toBeUndefined();
  });

  it.each([
    [`ghp_${letters.slice(0, 36)}`, 'GitHub'],
    [`sk_${'0a1b2c3d'.repeat(6)}`, 'ElevenLabs'],
    [`sk_live_${letters}`, 'Stripe'],
    [`sk-admin-${letters}`, 'admin key'],
    [`sk-ant-oat01-${letters}`, 'subscription'],
    ['AKIAIOSFODNN7EXAMPLE', 'AWS'],
    [`eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkw.${letters}`, 'login token'],
  ])('refuses %s, which is another kind of secret', (text, reason) => {
    const found = readPastedKey(text);
    expect(found?.problem).toContain(reason);
    expect(found?.providers).toEqual([]);
  });

  it('keeps a key whole that has words like key or token in it', () => {
    expect(readPastedKey('mytokenabcdefgh12345')?.key).toBe('mytokenabcdefgh12345');
    expect(readPastedKey('my-secret-key-1234567890')?.key).toBe('my-secret-key-1234567890');
  });

  it('puts a key together that was copied with line breaks', () => {
    expect(readPastedKey(`${letters.slice(0, 20)}\n${letters.slice(20)}`)?.key).toBe(letters);
  });

  it('finds nothing in an empty field or a few words', () => {
    expect(readPastedKey('   ')).toBeNull();
    expect(readPastedKey('my key')).toBeNull();
  });
});
