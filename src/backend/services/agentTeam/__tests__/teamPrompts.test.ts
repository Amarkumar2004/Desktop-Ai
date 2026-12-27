import { describe, expect, it } from 'vitest';
import { answerPrompt } from '../teamPrompts';

const answer = (language: string) => answerPrompt({ request: 'r', goal: 'g', language, requirements: [], findings: [], options: [], chosen: null }).prompt;

describe('the language of an answer', () => {
  it('keeps Hinglish in English letters', () => {
    expect(answer('Hindi in English letters (Hinglish)')).toContain('never in Devanagari');
  });
  it('leaves other languages alone', () => {
    expect(answer('Hindi')).toContain('Write in Hindi. Use Markdown');
    expect(answer('English')).not.toContain('Devanagari');
  });
});
