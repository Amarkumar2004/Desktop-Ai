/**
 * Maps complete Hindi / Hinglish requests, as a speech recognizer writes them,
 * to the English commands the PC queue already validates and permission-checks.
 *
 * Every pattern is anchored to the whole utterance, so a sentence that merely
 * mentions Chrome or a song is left alone for the conversational model.
 */

// Recognizers spell loanwords inconsistently (नोटपैड / नोटपेड, स्क्रीनशॉट / स्क्रीन्शॉट).
function foldSpelling(text: string): string {
  return text.normalize('NFC')
    .replace(/[\u093C\u094D\u200C\u200D]/g, '')
    .replace(/ी/g, 'ि').replace(/ू/g, 'ु').replace(/ै/g, 'े').replace(/[ौॉ]/g, 'ो').replace(/ँ/g, 'ं');
}

const whole = (source: string) => new RegExp(`^${foldSpelling(source)}$`, 'iu');
const doIt = '(?:karo|kar do|kr do|kardo|kijiye|kar dijiye|करो|कर दो|करदो|कीजिए|कर दीजिए|करिए)';

const openVerb = `(?:kholo|khol do|kholdo|khol dijiye|kholiye|chalao|chala do|(?:open|start|launch|chalu) ${doIt}`
  + `|खोलो|खोल दो|खोलदो|खोल दीजिए|खोलिए|खोलिये|चलाओ|चला दो|(?:ओपन|स्टार्ट|लॉन्च|चालू|open|start|launch) ${doIt})`;

/** Apps that people call by name, without saying that it is an app. */
const apps: Array<[names: string, app: string]> = [
  ['(?:google |गूगल )?(?:chrome|क्रोम)', 'Chrome'],
  ['(?:microsoft |माइक्रोसॉफ्ट )?(?:edge|एज)', 'Edge'],
  ['(?:note ?pad|नोट ?पैड)', 'Notepad'],
  ['(?:calculator|calc|कैलकुलेटर|केलकुलेटर|कैलक्यूलेटर)', 'Calculator'],
  ['(?:paint|पेंट)', 'Paint'],
  ['(?:settings?|सेटिंग|सेटिंग्स)', 'Settings'],
  ['(?:file explorer|explorer|फाइल एक्सप्लोरर|एक्सप्लोरर)', 'File Explorer'],
  ['(?:whats ?app|(?:व्हाट्स|व्हॉट्स|वाट्स|वॉट्स) ?(?:ऐप|एप|अप))', 'WhatsApp'],
  ['(?:telegram|टेलीग्राम)', 'Telegram'],
  ['(?:discord|डिस्कॉर्ड|डिस्कोर्ड)', 'Discord'],
  ['(?:spotify|स्पॉटिफाई|स्पॉटिफाय)', 'Spotify'],
  ['(?:vlc(?: media player)?|वीएलसी)', 'VLC'],
  ['(?:ms |microsoft |माइक्रोसॉफ्ट )?(?:word|वर्ड)', 'Word'],
  ['(?:ms |microsoft |माइक्रोसॉफ्ट )?(?:excel|एक्सेल)', 'Excel'],
  ['(?:ms |microsoft |माइक्रोसॉफ्ट )?(?:power ?point|पावर ?पॉइंट|पावर ?प्वाइंट)', 'PowerPoint'],
  ['(?:vs ?code|visual studio code|वीएस ?कोड)', 'Visual Studio Code'],
  ['(?:camera|कैमरा)', 'Camera'],
];
/** They start without the app list of Windows. */
const builtIn = new Set(['Chrome', 'Edge', 'Notepad', 'Calculator', 'Paint', 'Settings', 'File Explorer']);

const targets: Array<[names: string, command: string]> = [
  ...apps.map(([names, app]): [string, string] => [names, builtIn.has(app) ? `open ${app}` : `open app "${app}"`]),
  ['(?:you ?tube|yt|यू ?ट्यूब)', 'open "https://www.youtube.com/"'],
  ['(?:google|गूगल)', 'open "https://www.google.com/"'],
  ['(?:gmail|जीमेल)', 'open "https://mail.google.com/"'],
  ['(?:amazon|अमेजन|अमेजॉन|अमेज़ॅन|एमेजॉन|एमाजॉन)', 'open "https://www.amazon.in/"'],
  ['(?:github|गिटहब)', 'open "https://github.com/"'],
  ['(?:wikipedia|विकिपीडिया)', 'open "https://www.wikipedia.org/"'],
  ['(?:insta(?:gram)?|इंस्टाग्राम|इंस्टा)', 'open "https://www.instagram.com/"'],
  ['(?:face ?book|फेसबुक)', 'open "https://www.facebook.com/"'],
  ['(?:flipkart|फ्लिपकार्ट)', 'open "https://www.flipkart.com/"'],
  ['(?:linked ?in|लिंक्डइन)', 'open "https://www.linkedin.com/"'],
  ['(?:netflix|नेटफ्लिक्स)', 'open "https://www.netflix.com/"'],
  ['(?:chat ?gpt|चैट ?जीपीटी)', 'open "https://chatgpt.com/"'],
  ['(?:downloads?|डाउनलोड|डाउनलोड्स)(?: (?:folder|फोल्डर))?', 'open folder downloads'],
  ['(?:documents?|डॉक्यूमेंट|डॉक्यूमेंट्स)(?: (?:folder|फोल्डर))?', 'open folder documents'],
  ['(?:desktop|डेस्कटॉप)(?: (?:folder|फोल्डर))', 'open folder desktop'],
  ['(?:pictures?|photos?|पिक्चर|पिक्चर्स|फोटो|फोटोज)(?: (?:folder|फोल्डर))', 'open folder pictures'],
  ['(?:videos?|वीडियो|वीडियोज|वीडियोस)(?: (?:folder|फोल्डर))', 'open folder videos'],
  ['(?:music|म्यूजिक)(?: (?:folder|फोल्डर))', 'open folder music'],
];

/** What can be done with a window that is open. */
const windowVerbs: Array<[verb: string, operation: string]> = [
  [`(?:(?:band|close|quit|बंद|क्लोज) ${doIt}|(?:hatao|hata do|हटाओ|हटा दो))`, 'close'],
  [`(?:minimi[sz]e|chh?ota|मिनिमाइज|छोटा) ${doIt}`, 'minimize'],
  [`(?:maximi[sz]e|full ?screen|bada|मैक्सिमाइज|फुल ?स्क्रीन|बड़ा) ${doIt}`, 'maximize'],
  [`(?:(?:samne|saamne) (?:lao|le aao|dikhao)|सामने (?:लाओ|ले आओ|दिखाओ))`, 'show'],
];

const suffix = '(?: (?:app|website|site|ऐप|एप|वेबसाइट|साइट))?(?: (?:ko|को))?';
const sound = '(?:(?:pc|computer|laptop|कंप्यूटर|लैपटॉप) (?:ki|ka|की|का) )?(?:volume|sound|aa?waa?z|वॉल्यूम|साउंड|आवाज)(?: (?:ko|को))?';
const song = '(?:song|music|gaana|gana|गाना|गाने|म्यूजिक|सॉन्ग)(?: (?:ko|को))?';
const play = `(?:chalao|chala do|bajao|baja do|play ${doIt}|चलाओ|चला दो|बजाओ|बजा दो|(?:प्ले|play) ${doIt})`;

const commands: Array<[RegExp, string]> = [
  ...targets.flatMap(([names, command]): Array<[RegExp, string]> => [
    [whole(`${names}${suffix} ${openVerb}`), command],
    // The queue already understands "open NAME" and keeps its wording.
    [whole(`(?:ओपन|kholo|खोलो) ${names}`), command],
  ]),
  ...apps.flatMap(([names, app]) => windowVerbs.map(([verb, operation]): [RegExp, string] =>
    [whole(`${names}(?: (?:app|window|ऐप|एप|विंडो))?(?: (?:ko|को))? ${verb}`), `${operation} window "${app}"`])),
  [whole(`${sound} (?:badhao|badha do|badhaiye|up(?: ${doIt})?|(?:tez|zyada) ${doIt}|बढ़ाओ|बढ़ा दो|बढ़ादो|बढ़ाइए|अप(?: ${doIt})?|(?:तेज|ज्यादा) ${doIt})`), 'volume up'],
  [whole(`${sound} (?:ghatao|ghata do|down(?: ${doIt})?|(?:kam|dheemi|dheema|dheere) ${doIt}|घटाओ|घटा दो|डाउन(?: ${doIt})?|(?:कम|धीमी|धीमा|धीरे) ${doIt})`), 'volume down'],
  [whole(`${sound} (?:(?:band|mute|बंद|म्यूट) ${doIt}|mute|म्यूट)`), 'volume mute'],
  [whole(`(?:mute|म्यूट) ${doIt}`), 'volume mute'],
  [whole('(?:ek |एक )?(?:screen ?shot|स्क्रीन ?शॉट) (?:lo|le ?lo|lijiye|khicho|nikalo|लो|ले ?लो|लीजिए|खींचो|निकालो)'), 'take a screenshot'],
  [whole(`${song} (?:roko|rok do|(?:band|pause|stop) ${doIt}|रोको|रोक दो|रोकदो|(?:बंद|पॉज|स्टॉप) ${doIt})`), 'pause'],
  [whole(`${song} ${play}`), 'play'],
  [whole(`(?:agla|agli|next|अगला|अगली|नेक्स्ट) ${song}(?: ${play})?`), 'next track'],
  [whole(`(?:pichla|pichli|previous|पिछला|पिछली) ${song}(?: ${play})?`), 'previous track'],
];

// Arguments keep the speaker's own spelling, so these match unfolded text.
const on = '(?:par|pe|per|पर|पे)';
const youtube = '(?:you ?tube|yt|यू ?ट्यूब)';
const playOnYouTube = [
  new RegExp(`^${youtube} ${on} (.+?) ${play}$`, 'iu'),
  new RegExp(`^(.+?) ${youtube} ${on} ${play}$`, 'iu'),
];
const searchOnGoogle = new RegExp(`^(?:google|गूगल) ${on} (.+?) (?:(?:search|सर्च) ${doIt}|khojo|dhundho|खोजो|ढूंढो|ढूँढो)$`, 'iu');
const unspecifiedSong = /^(?:(?:koi|ek|कोई|एक) )?(?:song|music|gaana|gana|गाना|गाने|म्यूजिक)$/iu;

export function normalizeSpokenCommand(value: string): string {
  const text = value.normalize('NFC').trim().replace(/\s+/g, ' ')
    .replace(/^[\s,.!?।:;-]+/u, '')
    .replace(/^(?:(?:please|zara|jara|kripya|प्लीज|ज़रा|जरा|कृपया) )+/iu, '')
    .replace(/[\s,.!?।]+$/u, '');
  if (!text || /["“”]/u.test(text)) return value;

  const folded = foldSpelling(text);
  const command = commands.find(([pattern]) => pattern.test(folded));
  if (command) return command[1];

  for (const pattern of playOnYouTube) {
    const query = pattern.exec(text)?.[1];
    if (query && !unspecifiedSong.test(query)) return `play ${JSON.stringify(query)} on YouTube`;
  }
  const query = searchOnGoogle.exec(text)?.[1];
  return query ? `search for ${JSON.stringify(query)}` : value;
}
