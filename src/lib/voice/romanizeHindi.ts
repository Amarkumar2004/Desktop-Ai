/**
 * Devanagari -> Roman Hindi, for speech only.
 *
 * Windows ships without a Hindi voice, and its English voices produce no audio
 * at all for Devanagari text. Reading "मैं ठीक हूँ" as "main theek hoon" lets
 * the installed voice speak the reply instead of staying silent.
 */

const consonants: Record<string, string> = {
  क: 'k', ख: 'kh', ग: 'g', घ: 'gh', ङ: 'n', च: 'ch', छ: 'chh', ज: 'j', झ: 'jh', ञ: 'n',
  ट: 't', ठ: 'th', ड: 'd', ढ: 'dh', ण: 'n', त: 't', थ: 'th', द: 'd', ध: 'dh', न: 'n',
  प: 'p', फ: 'ph', ब: 'b', भ: 'bh', म: 'm', य: 'y', र: 'r', ल: 'l', ळ: 'l', व: 'v',
  श: 'sh', ष: 'sh', स: 's', ह: 'h',
};
const nuktaConsonants: Record<string, string> = { ज: 'z', फ: 'f', ड: 'r', ढ: 'rh' };
const vowels: Record<string, string> = {
  अ: 'a', आ: 'aa', इ: 'i', ई: 'ee', उ: 'u', ऊ: 'oo', ऋ: 'ri', ए: 'e', ऐ: 'ai', ओ: 'o', औ: 'au', ऑ: 'o', ऍ: 'e',
};
const vowelSigns: Record<string, string> = {
  'ा': 'aa', 'ि': 'i', 'ी': 'ee', 'ु': 'u', 'ू': 'oo', 'ृ': 'ri', 'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au', 'ॉ': 'o', 'ॅ': 'e',
};
const commonWords: Record<string, string> = { यह: 'ye', ये: 'ye', वह: 'vo', वो: 'vo', में: 'mein', नहीं: 'nahin' };

const NUKTA = '\u093C';
const VIRAMA = '\u094D';

type Sound = { consonant: string; vowel: string; inherent: boolean; nasal: boolean };

function romanizeWord(word: string): string {
  if (commonWords[word]) return commonWords[word];

  const sounds: Sound[] = [];
  const letters = [...word.replace(/ज्ञ/g, 'ग्य')];
  for (let index = 0; index < letters.length; index++) {
    const letter = letters[index];
    const previous = sounds.at(-1);
    if (consonants[letter]) {
      let consonant = consonants[letter];
      if (letters[index + 1] === NUKTA) {
        consonant = nuktaConsonants[letter] ?? consonant;
        index++;
      }
      const next = letters[index + 1];
      if (next === VIRAMA) {
        index++;
        sounds.push({ consonant, vowel: '', inherent: false, nasal: false });
      } else if (next && vowelSigns[next]) {
        index++;
        sounds.push({ consonant, vowel: vowelSigns[next], inherent: false, nasal: false });
      } else {
        sounds.push({ consonant, vowel: 'a', inherent: true, nasal: false });
      }
    } else if (vowels[letter]) {
      sounds.push({ consonant: '', vowel: vowels[letter], inherent: false, nasal: false });
    } else if ((letter === 'ं' || letter === 'ँ') && previous) {
      previous.nasal = true;
    } else if (letter === 'ः' && previous) {
      sounds.push({ consonant: 'h', vowel: '', inherent: false, nasal: false });
    }
  }

  // Hindi does not pronounce every written "a": करना is "karna", not "karana".
  for (let index = sounds.length - 1; index > 0; index--) {
    const sound = sounds[index];
    if (!sound.inherent || sound.nasal) continue;
    const isLast = index === sounds.length - 1;
    const betweenVowels = !!sounds[index - 1].vowel && !!sounds[index + 1]?.consonant && !!sounds[index + 1]?.vowel;
    if (isLast || betweenVowels) sound.vowel = '';
  }

  return sounds.map((sound, index) => {
    const isLast = index === sounds.length - 1;
    const vowel = isLast && sound.vowel === 'aa' && !sound.nasal && index > 0 ? 'a' : sound.vowel;
    const nasal = sound.nasal ? (/^[pbm]/.test(sounds[index + 1]?.consonant ?? '') ? 'm' : 'n') : '';
    return sound.consonant + vowel + nasal;
  }).join('');
}

export function hasDevanagari(text: string): boolean {
  return /[\u0900-\u097F]/.test(text);
}

export function romanizeHindi(text: string): string {
  return text.normalize('NFC')
    .replace(/[\u200C\u200D]/g, '')
    .replace(/[०-९]/g, (digit) => String(digit.charCodeAt(0) - 0x0966))
    .replace(/[।॥]/g, '.')
    .replace(/[\u0900-\u0963\u0970-\u097F]+/g, romanizeWord);
}
