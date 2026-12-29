import { describe, expect, it } from 'vitest';
import { readThought, speakable, thinkingInstructions, thoughtTurns } from '@/backend/services/voiceBrain';
import { LIVE_FUNCTION_NAMES } from '../live/shared';

describe('what the AI writes for the simple voice', () => {
  it('separates speech from the functions it asks for', () => {
    expect(readThought('क्रोम खोल रही हूँ।\n@use_pc {"steps": ["open app \\"Chrome\\"", "play \\"a } b\\" on YouTube"]}')).toEqual({
      speech: 'क्रोम खोल रही हूँ।',
      calls: [{ name: 'use_pc', args: { steps: ['open app "Chrome"', 'play "a } b" on YouTube'] } }],
    });
    expect(readThought('मैं ठीक हूँ, आप बताइए।')).toEqual({ speech: 'मैं ठीक हूँ, आप बताइए।', calls: [] });
    expect(readThought('@task_status')).toEqual({ speech: '', calls: [{ name: 'task_status', args: {} }] });
  });

  it('understands the ways in which weaker models write the same', () => {
    const steps = { name: 'use_pc', args: { steps: ['pause'] } };
    expect(readThought('```\n@use_pc {"steps":["pause"]}\n```').calls).toEqual([steps]);
    expect(readThought('ठीक है।\n- use_pc {"steps":["pause"]}').calls).toEqual([steps]);
    expect(readThought('@use_pc\n{"steps":\n["pause"]}').calls).toEqual([steps]);
    expect(readThought('@use_pc {"steps":["pause"]}\n@look_up {"kind":"weather","query":"Delhi"}').calls).toHaveLength(2);
    expect(readThought('@use_pc {"steps":["pause"').calls).toEqual([{ name: 'use_pc', args: {}, broken: true }]);
  });

  it('understands models that ask in the way of other programs', () => {
    const news = { name: 'look_up', args: { kind: 'news' } };
    for (const reply of [
      '<tool_call>\n{"name": "look_up", "arguments": {"kind": "news"}}\n</tool_call>',
      '```json\n{"tool": "look_up", "parameters": {"kind": "news"}}\n```',
      '{"tool_calls": [{"type": "function", "function": {"name": "look_up", "arguments": "{\\"kind\\": \\"news\\"}"}}]}',
      '<function=look_up>{"kind": "news"}</function>',
    ]) expect(readThought(reply), reply).toEqual({ speech: '', calls: [news] });
    expect(readThought('{"action": "remind_me", "text": "चाय", "in_minutes": 2}')).toMatchObject({ speech: '', calls: [{ name: 'remind_me', args: { text: 'चाय', in_minutes: 2 } }] });
    expect(readThought('{"reply": "देखती हूँ।", "actions": [{"name": "look_up", "args": {"kind": "news"}}]}')).toEqual({ speech: 'देखती हूँ।', calls: [news] });
    expect(readThought('{"response": "मैं ठीक हूँ।"}')).toEqual({ speech: 'मैं ठीक हूँ।', calls: [] });
    expect(readThought('[look_up(kind="news")]').calls).toEqual([{ name: 'look_up', args: {}, broken: true }]);
    expect(readThought('@task_status()').calls).toEqual([{ name: 'task_status', args: {} }]);
  });

  it('passes on a function that the model made up, so that it hears about it', () => {
    expect(readThought('@get_weather {"place": "Mumbai"}')).toEqual({ speech: '', calls: [{ name: 'get_weather', args: { place: 'Mumbai' } }] });
    expect(readThought('{"name": "get_weather", "arguments": {"place": "Mumbai"}}').calls).toEqual([{ name: 'get_weather', args: { place: 'Mumbai' } }]);
    expect(readThought('{"name": "look_up", "argum')).toEqual({ speech: '', calls: [] });
  });

  it('never lets a function be read aloud, not even its beginning', () => {
    for (const call of ['\n@look_up {"kind":"news"}', '\n{"name": "look_up", "arguments": {"kind": "news"}}', ' <tool_call>{"name": "look_up"}</tool_call>']) {
      const reply = `देखती हूँ।${call}`;
      for (let end = 1; end <= reply.length; end++) expect('देखती हूँ।').toContain(speakable(reply.slice(0, end)));
    }
    expect(speakable('Remember to drink water. It is < 5 minutes.')).toBe('Remember to drink water. It is < 5 minutes.');
    expect(speakable('मेल है a@b.com।')).toBe('मेल है a@b.com।');
    expect(speakable('ठीक है।\n``')).toBe('ठीक है।');
  });

  it('knows every function, and hands the results back', () => {
    const text = thinkingInstructions({ language: 'hi-IN', voice: 'Sulafat', notes: ['The user has a shop'], now: 'Tuesday, 5 pm' });
    for (const name of LIVE_FUNCTION_NAMES) expect(text).toContain(`\n@${name}`);
    expect(text).toContain('Devanagari');
    expect(text).toContain('- The user has a shop');
    expect(thoughtTurns('क्रोम खोलो', [{ said: 'खोल रही हूँ।', calls: [{ name: 'use_pc', args: { steps: ['open app "Chrome"'] }, result: 'Done.' }] }])).toEqual([
      { role: 'user', content: 'क्रोम खोलो' },
      { role: 'assistant', content: 'खोल रही हूँ।\n@use_pc {"steps":["open app \\"Chrome\\""]}' },
      { role: 'user', content: '[SUSI APP] Result of use_pc: Done.' },
    ]);
  });
});
