/**
 * What a specialist looks like: one of six characters in colours of its own.
 * The look follows from the id, so the same person has the same face on the web pages and in Agent Town.
 */
import { specialist } from '@/data/specialists';

/** The standing frames of the six characters below, cut out of their sheets in the same folder. */
export const PEOPLE_SHEET = '/characters/people.png';
export const FACE_WIDTH = 48;
/** The frames without the empty space above the head. */
export const FACE_HEIGHT = 72;
/** Standing, a little higher, and with closed eyes. */
export const FACE_FRAMES = 3;

interface Character {
  /** Number of the file in /public/characters. */
  file: string;
  long: boolean;
  /** The colours of the picture from light to dark. */
  hair: string[];
  hat?: string[];
  skin: string[];
  top: string[];
  trousers: string[];
}

const BROWN_HAIR = ['#866150', '#805449', '#724a40'];
const BROWN_SKIN = ['#bf8b78', '#b57972', '#a97b6a', '#aa5e56'];
const LIGHT_SKIN = ['#ffcbb0', '#f6ae9f', '#e1b49c', '#f69784'];

export const CHARACTERS: readonly Character[] = [
  { file: '01', long: true, hair: BROWN_HAIR, skin: BROWN_SKIN, top: ['#c1d2ee', '#a6b6e9'], trousers: ['#ebe4f2', '#c6bdd5'] },
  { file: '02', long: true, hair: BROWN_HAIR, skin: BROWN_SKIN, top: ['#6c6e85', '#565972', '#464660'], trousers: [] },
  { file: '06', long: true, hair: BROWN_HAIR, skin: LIGHT_SKIN, top: ['#c8b058', '#a99244'], trousers: ['#8358a1', '#6c4785'] },
  { file: '03', long: false, hair: BROWN_HAIR, skin: BROWN_SKIN, top: ['#517867', '#3e6d5e'], trousers: ['#937f7f', '#766868'] },
  { file: '05', long: false, hair: ['#647e99', '#566279', '#535662', '#565972'], skin: LIGHT_SKIN, top: ['#9f74a8', '#805e8e'], trousers: ['#687253', '#5d6043'] },
  { file: '04', long: false, hair: ['#706663'], hat: ['#a0574c', '#8e5252', '#7d4751', '#623535'], skin: BROWN_SKIN, top: ['#18838a', '#126b83'], trousers: ['#d68143', '#b05c44'] },
];

/** The colours to choose from, each from light to dark. */
const BLACK_HAIR = ['#4b4562', '#3f3a52', '#353048'];
const DARK_HAIR = ['#5c4438', '#4d382f', '#402e27'];
/** What is seen more often stands in the list more than once. */
const HAIR = [
  BLACK_HAIR, BLACK_HAIR, BLACK_HAIR,
  DARK_HAIR, DARK_HAIR,
  BROWN_HAIR, BROWN_HAIR,
  ['#c96a4a', '#b4553a', '#9c4530'],
  ['#e8b964', '#d9a24a', '#c08a3a'],
  ['#b9b9c4', '#a2a2b0', '#8a8a9b'],
  ['#5a8f96', '#477980', '#3a656c'],
];
const SKIN = [
  ['#ffcbb0', '#f6ae9f', '#e1b49c', '#f69784'],
  ['#efb894', '#dfa081', '#cf9f7f', '#dc8a6c'],
  ['#d9a07c', '#c7876b', '#bb8767', '#c0705a'],
  ['#bf8b78', '#b57972', '#a97b6a', '#aa5e56'],
  ['#94634e', '#835343', '#7b5342', '#82463c'],
];
const CLOTHES = [
  ['#ef9a86', '#d9705f'], ['#6c9bd6', '#4a78b8'], ['#86bf78', '#5f9a56'], ['#f0cf6a', '#d9ad3f'],
  ['#a98ad0', '#8566b5'], ['#5fb8b0', '#3f978f'], ['#f0a860', '#d98a3c'], ['#eda0bd', '#d67a9d'],
  ['#f2f0f7', '#d3cfe0'], ['#9aa0b5', '#7c8299'], ['#5b6a9c', '#445181'], ['#c2606c', '#a24855'],
];
const TROUSERS = [
  ['#5b5f73', '#4a4e60'], ['#7a6a5c', '#64564a'], ['#55657f', '#44526a'], ['#6f7f5f', '#5b694d'], ['#ebe4f2', '#c6bdd5'], ['#8a5a6b', '#744a59'],
];

/** Which of the characters wear their hair long. All of them are invented. */
const LONG_HAIR = new Set((
  'Rupal Charu Tara Chitra Astrid Bela Nell Mei Fiona Kavya Lin Lucia Vera Yuki Meera Nadia Juno Anya Grace Seema Clara Hazel Swara Pooja '
  + 'Gauri Amara Dia Priya Elsa Kanika Neha Rosa Pia Reva Shikha Aditi Farah Esha Nina Madhu Elena Hana Greta Suman Ivy Zoya Shreya Devika '
  + 'Lena Kirti Noor Elif Ines Ling Esme Rhea Jing Lian Sneha Nisha Naina Ritu Pallavi Shan Selma Qing Asha Mansi Riya Yun Ning Zhen Anjali '
  + 'Carla Dana Juhi Jaya Ira Tanvi Simran Divya Lata Ruchi Sapna Sarita Deepa Usha Eva Layla Flora Nora Ana Sana Sonal Leela Aparna Luna '
  + 'Freya Kiki Alba Celia Talia Petra Maya Paula Renu Anika Jade Stella Alice Rekha Aruna Bina Olga Liv Hema Marta Nandini Xia Prachi Sofia '
  + 'Vidya Urvi Mona Reena Mahima Kriti Rashi Komal Shilpa Indra Yara Dora Melody Purvi Alina Avni'
).split(' '));

export interface PersonLook {
  /** Place in CHARACTERS. */
  character: number;
  /** The colours of the picture and what they become. */
  colours: Record<string, string>;
}

function hash(text: string): number {
  let value = 2166136261;
  for (let i = 0; i < text.length; i++) value = Math.imul(value ^ text.charCodeAt(i), 16777619);
  value ^= value >>> 15;
  return (Math.imul(value, 2246822519) ^ (value >>> 13)) >>> 0;
}

const darker = (colour: string, by: number) =>
  `#${[1, 3, 5].map((at) => Math.round(parseInt(colour.slice(at, at + 2), 16) * by).toString(16).padStart(2, '0')).join('')}`;

export function personLook(id: string): PersonLook {
  const pick = <T,>(list: readonly T[], what: string) => list[hash(`${what} of ${id}`) % list.length];
  const long = LONG_HAIR.has(specialist(id)?.name ?? '');
  const character = pick(CHARACTERS.filter((item) => item.long === long), 'figure');
  const colours: Record<string, string> = {};
  const paint = (from: string[], to: string[]) => from.forEach((colour, step) => {
    const last = to[to.length - 1];
    colours[colour] = to[step] ?? darker(last, 0.86 ** (step - to.length + 1));
  });
  paint(character.hair, pick(HAIR, 'hair'));
  if (character.hat) paint(character.hat, pick(CLOTHES, 'hat'));
  paint(character.skin, pick(SKIN, 'skin'));
  paint(character.top, pick(CLOTHES, 'clothes'));
  paint(character.trousers, pick(TROUSERS, 'trousers'));
  return { character: CHARACTERS.indexOf(character), colours };
}

/** A colour as it stands in the memory of a canvas: alpha, blue, green, red. */
function pixel(colour: string): number {
  const [red, green, blue] = [1, 3, 5].map((at) => parseInt(colour.slice(at, at + 2), 16));
  return ((255 << 24) | (blue << 16) | (green << 8) | red) >>> 0;
}

/** Gives a picture of the character the colours of the person. */
export function dress(image: ImageData, { colours }: PersonLook) {
  const pixels = new Uint32Array(image.data.buffer);
  const swaps = new Map(Object.entries(colours).map(([from, to]) => [pixel(from), pixel(to)]));
  for (let i = 0; i < pixels.length; i++) {
    if (pixels[i]) pixels[i] = swaps.get(pixels[i]) ?? pixels[i];
  }
}
