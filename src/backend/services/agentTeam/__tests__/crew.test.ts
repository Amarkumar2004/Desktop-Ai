import { describe, expect, it } from 'vitest';
import { SPECIALISTS, SPECIALIST_SECTIONS, specialist, specialistNamed } from '@/data/specialists';
import { TEAM_AGENT_IDS, type CrewSize, type CrewTask, type TeamDeliverable } from '@/lib/agentTeam/types';
import { FIELDS, USUAL, canBuild, composeCrew, placesFor, rankSpecialists, shortList, type CrewBrief } from '../crew';
import { SPECIALIST_RULES } from '../specialistRules';

const BUILD: CrewTask[] = ['research', 'design', 'advice', 'build', 'review'];
const ANSWER: CrewTask[] = ['research', 'design', 'answer'];
const brief = (about: string, more: Partial<CrewBrief> = {}): CrewBrief => {
  const deliverable = more.deliverable ?? 'website';
  return { deliverable, tasks: deliverable === 'answer' ? ANSWER : BUILD, size: 'large', about, person: null, ...more };
};
const ids = (crew: ReturnType<typeof composeCrew>, task: CrewTask) => crew.filter((member) => member.task === task).map((member) => member.person.id);

/** One request for each field, made of a word that names it. */
const REQUESTS = ['Something else', 'shop', 'restaurant', 'invoice', 'game', 'map', 'school', 'clinic', 'contract', 'property', 'construction', 'resume', 'dashboard', 'translation', 'charity',
  'warehouse', 'habit', 'music', 'museum', 'story', 'solar', 'password', 'chatbot', 'database', 'android', 'arduino', 'blockchain', 'instagram', 'startup', 'photographer', 'mutual fund',
  'visa', 'attendance', 'video', 'newsletter', 'pdf', 'vr', 'elderly', 'desktop app'];

describe('list of specialists', () => {
  it('has all 284 people, each with a name, a profession and rules of the own', () => {
    expect(SPECIALISTS).toHaveLength(284);
    for (const key of ['id', 'name', 'role', 'does'] as const) expect(new Set(SPECIALISTS.map((person) => person[key].toLowerCase())).size).toBe(284);
    expect(Object.keys(SPECIALIST_RULES).sort()).toEqual(SPECIALISTS.map((person) => person.id).sort());
    expect(new Set(SPECIALISTS.map((person) => person.section)).size).toBe(Object.keys(SPECIALIST_SECTIONS).length);
    for (const person of SPECIALISTS) {
      expect(person.id).toMatch(/^[a-z0-9-]{3,60}$/);
      expect(person.name.length).toBeLessThanOrEqual(12);
      expect(person.role.length).toBeLessThanOrEqual(45);
      expect(person.does.length).toBeLessThanOrEqual(70);
      expect(SPECIALIST_RULES[person.id].length).toBeGreaterThan(60);
      expect(SPECIALIST_RULES[person.id].length).toBeLessThanOrEqual(300);
    }
  });

  it('finds people by id and by name, and nobody is called like one of the four agents', () => {
    expect(specialist('seo-specialist')?.name).toBe('Asha');
    expect(specialistNamed(' asha ')?.id).toBe('seo-specialist');
    expect(specialist(undefined)).toBeNull();
    for (const name of TEAM_AGENT_IDS) expect(specialistNamed(name)).toBeNull();
  });
});

describe('choosing the crew', () => {
  it('knows everybody it wants to call', () => {
    const wanted = [...Object.values(USUAL), ...FIELDS.map((field) => ({ ...field, words: undefined }))].flatMap((places) => Object.values(places).flatMap((people) => people ?? []));
    expect(wanted.filter((id) => !specialist(id as string))).toEqual([]);
    // A word for every field, so that the next test sees all of them.
    expect(FIELDS.filter((field) => !REQUESTS.some((request) => field.words.test(request))).map((field) => String(field.words))).toEqual([]);
  });

  it('does not take a common word for a field', () => {
    const request = 'Visitors create an account, book a table, leave a message, share it and see the rows in order.';
    expect(FIELDS.filter((field) => field.words.test(request)).map((field) => String(field.words))).toEqual([]);
  });

  it('fills every place for every kind of request, and nobody comes twice', () => {
    for (const deliverable of ['website', 'web_tool', 'code', 'answer'] as TeamDeliverable[]) {
      for (const size of ['small', 'large'] as CrewSize[]) {
        for (const about of REQUESTS) {
          const input = brief(about, { deliverable, size });
          const crew = composeCrew(input);
          const places = placesFor(input);
          const label = `${deliverable}, ${size}, ${about}`;
          for (const task of input.tasks) expect(ids(crew, task), `${label}: ${task}`).toHaveLength(places[task]);
          expect(new Set(crew.map((member) => member.person.id)).size, label).toBe(crew.length);
          expect(crew.filter((member) => member.task === 'build').every(({ person }) => canBuild(person) || person.id === 'technical-writer'), label).toBe(true);
          expect(crew.every((member) => member.job.length > 3), label).toBe(true);
        }
      }
    }
  });

  it('brings people who know the subject', () => {
    const bakery = composeCrew(brief('Mehta Sweets. A mithai shop in Jaipur where people order boxes'));
    expect(ids(bakery, 'research')).toEqual(['trend-researcher', 'ux-researcher', 'feedback-synthesizer', 'hospitality-guest-services', 'pricing-analyst']);
    expect(ids(bakery, 'advice')).toEqual(['customer-service', 'payments-billing-engineer', 'section-508-accessibility-specialist', 'privacy-engineer']);
    expect(ids(composeCrew(brief('A map of the parks nearby', { deliverable: 'web_tool' })), 'build')).toEqual(['frontend-developer', 'web-gis-developer', 'ui-designer']);
    // A program has other places than a page, so the builders of a game page do not fit a Python game.
    expect(ids(composeCrew(brief('A chess game in Python', { deliverable: 'code' })), 'build')).toEqual(['senior-developer', 'technical-writer']);
    expect(ids(composeCrew(brief('An Arduino game', { deliverable: 'code' })), 'build')).toEqual(['embedded-firmware-engineer', 'technical-writer']);
    expect(ids(composeCrew(brief('GST on sweets', { deliverable: 'answer' })), 'answer')).toEqual(['tax-strategist']);
  });

  it('takes the choice of the AI where it can be used', () => {
    const crew = composeCrew(brief('A quiet blog'), {
      research: [{ who: 'ui-designer' }, { who: 'Narratologist' }, { who: 'nobody' }, { who: 'book-co-author', job: 'How long texts stay readable', question: 'What keeps readers?', query: 'readable blog' }],
      design: [{ who: 'Kanika' }],
      advice: [{ who: 'ui-designer' }, { who: 'typo' }, { who: 'content-creator: Content Creator', job: 'First sentences that hold' }],
      build: [{ who: 'legal-document-review' }, { who: 'rapid-prototyper' }],
    });
    expect(ids(crew, 'research').slice(0, 2)).toEqual(['ui-designer', 'narratologist']);
    expect(crew.find((member) => member.person.id === 'book-co-author')).toMatchObject({ job: 'How long texts stay readable', question: 'What keeps readers?', query: 'readable blog' });
    expect(ids(crew, 'design')[0]).toBe('ux-architect');
    expect(ids(crew, 'advice')).toContain('content-creator');
    // Somebody who reads contracts writes no page, and the UI designer has a place already.
    expect(ids(crew, 'build').slice(0, 2)).toEqual(['frontend-developer', 'rapid-prototyper']);
    expect(ids(crew, 'build')).not.toContain('ui-designer');
    expect(crew).toHaveLength(18);
    expect(new Set(crew.map((member) => member.person.id)).size).toBe(18);
  });

  it('always gives a part to the person who was asked directly', () => {
    const asha = specialist('seo-specialist');
    const kavya = specialist('frontend-developer');
    expect(ids(composeCrew(brief('Words for a bakery', { deliverable: 'answer', tasks: ['research', 'answer'], person: asha })), 'answer')).toEqual(['seo-specialist']);
    expect(ids(composeCrew(brief('A bakery', { size: 'small', tasks: ['advice', 'build', 'review'], person: asha })), 'advice')).toEqual(['seo-specialist']);
    const alone = composeCrew(brief('A bakery', { size: 'small', tasks: ['advice', 'build', 'review'], person: kavya }));
    expect(alone.map((member) => [member.person.name, member.job])).toEqual([['Kavya', 'Writes all files']]);
  });

  it('shows the AI a short list with the people of the field in front', () => {
    const list = shortList(brief('A clinic where patients book a doctor'));
    expect(list.length).toBeLessThanOrEqual(48);
    expect(list.slice(0, 12).map((person) => person.id)).toContain('clinical-evidence-agent');
    expect(new Set(list).size).toBe(list.length);
    expect(rankSpecialists('Podcast episodes', 5).map((person) => person.id)).toContain('podcast-strategist');
    expect(rankSpecialists('', 5)).toEqual([]);
  });
});
