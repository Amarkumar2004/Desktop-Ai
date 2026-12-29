import { describe, expect, it } from 'vitest';
import { TextChunker } from '../TextChunker';
import { fittingVoice, isOwnVoice, readVoiceId, readVoiceKey, type OwnVoice } from '../ownVoice';

const key = `sk_${'0a1b2c3d'.repeat(6)}`;
const oldKey = '0a1b2c3d'.repeat(4);
const id = '21m00Tcm4TlvDq8ikWAM';
const agent = 'agent_01jx4n5p6q7r8s9t0v1w2x3y4z';
const voice: OwnVoice = { key, id, voiceId: id, name: 'Meera', female: true, model: 'eleven_v4_turbo' };

describe('what is pasted for a voice of ElevenLabs', () => {
  it('finds the ID of a voice or an agent, also in a link or in the code of a widget', () => {
    for (const pasted of [id, ` ${id}\n`, `https://elevenlabs.io/app/voice-library?voiceId=${id}`, `ELEVENLABS_VOICE_ID="${id}"`, `voice_id: '${id}',`, `Voice ID: ${id}`]) {
      expect(readVoiceId(pasted), pasted).toBe(id);
    }
    for (const pasted of [agent, `https://elevenlabs.io/app/agents/agents/${agent}?tab=voice`, `<elevenlabs-convai agent-id="${agent}"></elevenlabs-convai>`, `Agent ID ${agent}`]) {
      expect(readVoiceId(pasted), pasted).toBe(agent);
    }
    expect(readVoiceId(`https://elevenlabs.io/app/conversational-ai/agents/${id}`)).toBe(id);
    for (const pasted of ['', 'Meera', 'agent_12', '21m00Tcm4T', key, 'my own voice at ElevenLabs']) expect(readVoiceId(pasted), pasted).toBeNull();
  });

  it('finds the key, and does not send keys of other services to ElevenLabs', () => {
    for (const pasted of [key, `ELEVENLABS_API_KEY=${key}`, `xi-api-key: "${key}"`, `${key}\n${agent}`]) expect(readVoiceKey(pasted), pasted).toEqual({ key });
    for (const pasted of [oldKey, `ELEVENLABS_API_KEY=${oldKey}`, `xi-api-key: ${oldKey}`]) expect(readVoiceKey(pasted), pasted).toEqual({ key: oldKey });
    expect(readVoiceKey('  ')).toBeNull();
    expect(readVoiceKey(agent)).toEqual({ problem: expect.stringContaining('the other field') });
    expect(readVoiceKey(`AIza${'Sy0_-'.repeat(7)}`)).toEqual({ problem: expect.stringContaining('Google') });
    expect(readVoiceKey(`gsk_${'aB3d'.repeat(13)}`)).toEqual({ problem: expect.stringContaining('Groq') });
    for (const pasted of ['hello', 'sk_12', id]) expect(readVoiceKey(pasted), pasted).toHaveProperty('problem');
  });
});

it('replaces a voice only by one of the same sex', () => {
  expect(fittingVoice('Achird', null)).toBe('Achird');
  expect(fittingVoice('Leda', voice)).toBe('Leda');
  expect(fittingVoice('Achird', voice)).toBe('Sulafat');
  expect(fittingVoice('Leda', { ...voice, female: false })).toBe('Achird');
});

it('uses only a complete voice', () => {
  expect(isOwnVoice(voice)).toBe(true);
  for (const broken of [null, 'voice', {}, { ...voice, key: '' }, { ...voice, voiceId: undefined }, { ...voice, female: 'yes' }]) expect(isOwnVoice(broken)).toBe(false);
});

it('begins to speak at the first comma, but not with a single word', () => {
  const chunker = new TextChunker();
  expect(chunker.push('नमस्ते, ')).toEqual([]);
  expect(chunker.push('आज मौसम साफ़ है, ').map(({ text }) => text)).toEqual(['नमस्ते, आज मौसम साफ़ है,']);
  expect(chunker.push('हवा भी अच्छी है, और')).toEqual([]);
  expect(chunker.push(' धूप भी। ').map(({ text }) => text)).toEqual(['हवा भी अच्छी है, और धूप भी।']);
});

it('does not take a number apart that arrives in two pieces', () => {
  const chunker = new TextChunker();
  const pieces = ['इसका दाम 1,', '25,000 रुपये है और वज़न 3.', '5 किलो। समय 10:', '30 बजे है. ठीक'];
  const spoken = [...pieces.flatMap((piece) => chunker.push(piece)), ...chunker.flush()].map(({ text }) => text);
  expect(spoken).toEqual(['इसका दाम 1,25,000 रुपये है और वज़न 3.5 किलो।', 'समय 10:30 बजे है.', 'ठीक']);
  expect([...chunker.push('इस घर का पूरा दाम 1,'), ...chunker.push('25,000 है। ')].map(({ text }) => text)).toEqual(['इस घर का पूरा दाम 1,25,000 है।']);
  // The end of an answer may be a number. It is said as soon as the answer is complete.
  expect(chunker.push('कुल 12.')).toEqual([]);
  expect(chunker.flush().map(({ text }) => text)).toEqual(['कुल 12.']);
});
