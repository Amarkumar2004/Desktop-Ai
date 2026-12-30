import { afterEach, describe, expect, it } from 'vitest';
import { parseSpokenTask } from '@/lib/agentTeam/spokenTask';
import { ApprovalService } from '@/lib/security/approvalService';
import { permissionManager } from '@/lib/security/permissionManager';
import { VOICE_LANGUAGES, type VoiceLang } from '@/types/realtimeVoice';
import { GREETINGS, pcWords, taskExample, yesOrNo } from '../words';

const languages = Object.keys(VOICE_LANGUAGES) as VoiceLang[];
const others = languages.filter((language) => language !== 'hi-IN');
const HINDI_LETTERS = /[\u0900-\u097F]/;
/** What is between the quotation marks: the words that the user may say. */
const quoted = (text: string) => [...text.matchAll(/“([^”]+)”/g)].map(([, words]) => words);

afterEach(() => {
  const active = permissionManager.getActiveRequest();
  if (active) permissionManager.deny(active.id, 'GUI');
});

describe('the words that follow the chosen language', () => {
  it('greets in every language that can be chosen', () => {
    expect(Object.keys(GREETINGS).sort()).toEqual([...languages].sort());
    expect(GREETINGS).toMatchObject({ 'hi-IN': 'Namaste', 'en-IN': 'Welcome', 'en-US': 'Welcome' });
  });

  it.each(languages)('names answers to a permission question that are understood (%s)', async (language) => {
    const [yes, no] = quoted(yesOrNo(language));
    for (const [said, decision] of [[yes, 'APPROVED'], [no, 'DENIED']]) {
      const outcome = permissionManager.requestPermission({ actionType: 'DELETE_FILE', target: 'sample.txt' });
      expect(ApprovalService.handleVoiceInput(said)).toMatchObject({ handled: true, decision });
      expect((await outcome).approved).toBe(decision === 'APPROVED');
    }
  });

  it.each(languages)('shows an example of a task that LEX really gets (%s)', (language) => {
    const [example] = quoted(taskExample(language));
    expect(parseSpokenTask(example)).toMatchObject({ agent: 'LEX', text: expect.stringMatching(/calculator/i) });
  });

  it('answers a command for this PC in Hindi only to whoever speaks Hindi', () => {
    for (const words of Object.values(pcWords('hi-IN'))) expect(words).toMatch(HINDI_LETTERS);
    for (const language of others) {
      for (const words of Object.values(pcWords(language))) expect(words).not.toMatch(HINDI_LETTERS);
    }
  });
});
