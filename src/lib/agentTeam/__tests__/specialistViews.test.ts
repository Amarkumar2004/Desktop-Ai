import { describe, expect, it } from 'vitest';
import { specialist, SPECIALISTS } from '@/data/specialists';
import { EVERYDAY_WORDS, findSpecialists } from '../findSpecialists';
import { CHARACTERS, dress, personLook } from '../looks';

describe('the look of a specialist', () => {
  it('is always the same for one person and nearly never the same for two', () => {
    const looks = SPECIALISTS.map(({ id }) => JSON.stringify(personLook(id)));
    expect(SPECIALISTS.map(({ id }) => JSON.stringify(personLook(id)))).toEqual(looks);
    expect(new Set(looks).size).toBeGreaterThan(SPECIALISTS.length * 0.95);
  });

  it('replaces only colours that the picture has, with real colours', () => {
    for (const { id } of SPECIALISTS) {
      const { character, colours } = personLook(id);
      const { hair, hat = [], skin, top, trousers } = CHARACTERS[character];
      expect(Object.keys(colours).sort()).toEqual([...new Set([...hair, ...hat, ...skin, ...top, ...trousers])].sort());
      for (const colour of Object.values(colours)) expect(colour).toMatch(/^#[0-9a-f]{6}$/);
    }
  });

  it('paints the pixels of the picture and leaves the empty ones empty', () => {
    const data = new Uint8ClampedArray([0x86, 0x61, 0x50, 255, 0, 0, 0, 0, 1, 2, 3, 255]);
    dress({ data } as unknown as ImageData, { character: 0, colours: { '#866150': '#102030' } });
    expect([...data]).toEqual([0x10, 0x20, 0x30, 255, 0, 0, 0, 0, 1, 2, 3, 255]);
  });
});

describe('finding a specialist', () => {
  const names = (search: string) => findSpecialists(search).map(({ name }) => name);

  it('finds people by name, profession and work', () => {
    expect(names('Rosa')[0]).toBe('Rosa');
    expect(findSpecialists('seo')[0].role).toBe('SEO Specialist');
    expect(findSpecialists('unity shader').length).toBeGreaterThan(0);
    expect(findSpecialists('game development').every(({ section }) => section === 'game-development')).toBe(true);
  });

  it('understands everyday words that stand in no profession', () => {
    expect(findSpecialists('logo')[0].role).toBe('Brand Guardian');
    expect(findSpecialists('website')[0].role).toBe('Frontend Developer');
    expect(findSpecialists('tax')[0].role).toBe('Tax Strategist');
    const everyWord = EVERYDAY_WORDS.flatMap(([list]) => list.split(' '));
    expect(new Set(everyWord).size).toBe(everyWord.length);
    for (const [list, ids] of EVERYDAY_WORDS) {
      for (const id of ids.split(' ')) expect(specialist(id), id).not.toBeNull();
      for (const word of list.split(' ')) expect(findSpecialists(word).map(({ id }) => id), word).toEqual(expect.arrayContaining(ids.split(' ')));
    }
  });

  it('needs every word, and shows everybody without a search', () => {
    expect(names('rosa accountant')).toEqual([]);
    expect(names('टैक्स')).toEqual([]);
    expect(names('a tax expert')).toEqual(names('tax'));
    expect(names('   ')).toHaveLength(SPECIALISTS.length);
  });
});
