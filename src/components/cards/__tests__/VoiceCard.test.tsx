import { describe, expect, it } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { INITIAL_AGENTS } from '@/data/initialData';
import type { TeamHelper } from '@/lib/agentTeam/types';
import type { VoiceAssistant } from '@/lib/voice/useVoiceAssistant';
import VoiceCard from '../VoiceCard';

const agents = INITIAL_AGENTS.map((agent) => ({ ...agent, status: 'Idle' as const }));
const draw = (voice: Partial<VoiceAssistant> = {}, more: Partial<React.ComponentProps<typeof VoiceCard>> = {}) => {
  const assistant = { state: 'idle', live: true, heard: '', caption: '', language: 'en-IN', voice: 'Aoede', ownVoice: null, handsFree: true, ...voice } as VoiceAssistant;
  return renderToStaticMarkup(<VoiceCard agents={agents} atWork={{}} voice={assistant} name="Amar" offline={false} onSelectAgent={() => {}} {...more} />);
};
const text = (markup: string) => markup.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
/** The cards of the agents who work, as text. */
const working = (markup: string) => markup.split('<button').filter((part) => part.includes('data-at-work')).map((part) => text(`<button${part.split('</button>')[0]}`));

describe('the team and the microphone', () => {
  it('shows every agent with its role as long as nobody works', () => {
    const markup = draw();
    expect(working(markup)).toEqual([]);
    for (const words of ['Welcome, Amar', 'All ready', 'SUSI Manager and tester', 'SPY Research', 'EURO Analysis', 'LEX Development', 'Tap and talk']) {
      expect(text(markup)).toContain(words);
    }
  });

  it('greets in the language that is chosen, with the name if there is one', () => {
    const greeting = (language: VoiceAssistant['language'], name = 'Amar') => text(/<h1[\s\S]*?<\/h1>/.exec(draw({ language }, { name }))![0]);
    expect(greeting('hi-IN')).toBe('Namaste, Amar');
    expect(greeting('en-IN')).toBe('Welcome, Amar');
    expect(greeting('en-US')).toBe('Welcome, Amar');
    expect(greeting('fr-FR')).toBe('Bonjour, Amar');
    expect(greeting('en-IN', '')).toBe('Welcome');
  });

  it('marks the agent who works, with what it does and the faces of its specialists', () => {
    const people = ['Farah', 'Neha', 'Asha', 'Usha'].map((name) => ({ name, specialist: `person-${name}`, role: 'Expert' }) as TeamHelper);
    const markup = draw({}, { atWork: { SPY: { title: 'Flower shop', activity: 'Reading bbc.com', people } } });
    expect(working(markup)).toEqual(['SPY +1 Reading bbc.com']);
    expect(text(markup)).toContain('1 working');
    expect(markup.match(/<canvas/g)).toHaveLength(3);
    expect(markup).toContain('SPY: Reading bbc.com. With Farah, Neha, Asha, Usha');
  });

  it('shows SUSI alone at work while it listens, thinks, talks or uses this PC', () => {
    expect(working(draw({ state: 'listening' }))).toEqual(['SUSI Listening to you']);
    expect(working(draw({ state: 'thinking' }))).toEqual(['SUSI Working on it']);
    expect(working(draw({ state: 'speaking' }))).toEqual(['SUSI Talking to you']);
    expect(working(draw({}, { susiDoes: 'Working on this PC' }))).toEqual(['SUSI Working on this PC']);
  });

  it('puts what was said in the place of the hint, so that the card keeps its height', () => {
    const hint = 'Talk as with a person';
    expect(text(draw())).toContain(hint);
    for (const [markup, words] of [
      [draw({ state: 'listening', heard: 'Open Chrome' }), '“Open Chrome”'],
      [draw({ state: 'speaking', caption: 'Chrome is open.' }), 'Chrome is open.'],
    ]) {
      expect(text(markup)).toContain(words);
      expect(text(markup)).not.toContain(hint);
    }
  });

  it('offers the voices of the internet only when the internet may be used', () => {
    expect(draw()).toContain('aria-label="Voice of SUSI"');
    const offline = draw({ live: false }, { offline: true });
    expect(offline).not.toContain('aria-label="Voice of SUSI"');
    expect(offline).toContain('aria-label="Language"');
    expect(text(offline)).toContain('SUSI answers with the AI on this PC.');
  });
});
