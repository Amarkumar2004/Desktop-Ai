import { describe, expect, it } from 'vitest';
import type { PcTaskEvent } from '@/lib/desktop/pcControlQueue';
import { chatItem, talkBefore, withAnswer, withPcStep, type ChatItem } from '../chat';

const pcEvent = (state: PcTaskEvent['state'], source: 'typed' | 'voice', message?: string) =>
  ({ taskId: 1, state, message, command: { source, text: 'open notepad' } }) as PcTaskEvent;

describe('the talk with SUSI', () => {
  it('shows a typed command for this PC and how it ended, without the steps in between', () => {
    const items = (['Received', 'Planning', 'Running', 'Verifying', 'Finished'] as const)
      .reduce<ChatItem[]>((talk, state) => withPcStep(talk, pcEvent(state, 'typed', state === 'Finished' ? 'Opened Notepad.' : undefined)), []);
    expect(items.map(({ from, text, state }) => ({ from, text, state }))).toEqual([
      { from: 'you', text: 'open notepad', state: undefined },
      { from: 'pc', text: 'Opened Notepad.', state: 'Finished' },
    ]);
  });

  it('does not repeat spoken words, because they stand in the talk already', () => {
    expect(withPcStep([], pcEvent('Received', 'voice'))).toEqual([]);
    expect(withPcStep([], pcEvent('Failed', 'voice', 'Not found.'))).toMatchObject([{ from: 'pc', state: 'Failed', text: 'Not found.' }]);
  });

  it('writes an answer on in its own line, also when something came after it', () => {
    const line = chatItem('susi', '');
    const begun = withAnswer([chatItem('you', 'Hi')], line, 'Nama');
    const later = withAnswer([...begun, chatItem('note', 'Task started')], line, 'Namaste!');
    expect(later.map(({ text }) => text)).toEqual(['Hi', 'Namaste!', 'Task started']);
  });

  it('tells the AI the questions with their answers, and leaves out commands, notes and questions without an answer', () => {
    const talk = [
      chatItem('you', 'What is 18% of 100?'), chatItem('susi', '18.'),
      chatItem('you', 'open notepad'), chatItem('pc', 'Opened Notepad.', { state: 'Finished' }),
      chatItem('you', 'And of 200?'), chatItem('note', 'Task started'), chatItem('susi', '36.'),
      chatItem('you', 'Still waiting'),
    ];
    expect(talkBefore(talk)).toEqual([
      { role: 'user', content: 'What is 18% of 100?' }, { role: 'assistant', content: '18.' },
      { role: 'user', content: 'And of 200?' }, { role: 'assistant', content: '36.' },
    ]);
  });

  it('sends only the end of a long talk, and no endless texts', () => {
    const talk = Array.from({ length: 40 }, (_, index) => chatItem(index % 2 ? 'susi' : 'you', `${index} ${'x'.repeat(9_000)}`));
    const sent = talkBefore(talk);
    expect(sent).toHaveLength(16);
    expect(sent[0]).toMatchObject({ role: 'user' });
    expect(sent.at(-1)?.content.startsWith('39 ')).toBe(true);
    expect(Math.max(...sent.map(({ content }) => content.length))).toBe(4_000);
  });
});
