/** The usual results of PC commands as a Hindi sentence, so nobody has to wait for an AI. */
const SENTENCES: Array<[RegExp, string]> = [
  [/^Windows accepted the launch request for (.+)\.$/, '$ खोल दिया है।'],
  [/^Windows accepted the browser request for /, 'Website खोल दी है।'],
  [/^Opened .+ in Chrome and requested autoplay\.$/, 'चला दिया है।'],
  [/^(?:Chrome audio|YouTube player) volume is (\d+)%\.$/, 'Volume अब $ percent है।'],
  [/^Closed “(.+)”\./, '$ बंद कर दिया है।'],
  [/^“(.+)” was asked to close, but it is still open/, '$ अभी खुला है। शायद वह पूछ रहा है कि कुछ save करना है या नहीं।'],
  [/^Minimized “(.+)”\./, '$ को छोटा कर दिया है।'],
  [/^Maximized “(.+)”\./, '$ को बड़ा कर दिया है।'],
  [/^Now in front: “(.+)”\./, '$ सामने है।'],
  [/^Screenshot saved to /, 'Screenshot ले लिया है।'],
  [/^(?:Windows received the .+ input|Verified \d+ scroll steps|Chrome accepted the seek to \d+ seconds|YouTube playback moved to \d+ seconds|PC task finished|PC request processed)\.$/, 'हो गया।'],
  [/^PC action failed: Blocked\. PC Control is off/, 'PC Control अभी बंद है। Desktop Setup में उसे चालू कीजिए।'],
  [/^PC action failed: Blocked\. Enable (.+) in Desktop Setup\.$/, 'इसके लिए Desktop Setup में “$” की इजाज़त चाहिए।'],
];

/** Null for everything that is not usual. */
export function pcResultInHindi(message: string): string | null {
  for (const [pattern, sentence] of SENTENCES) {
    const found = pattern.exec(message.trim());
    // "Untitled - Notepad": only the program is worth saying.
    if (found) return sentence.replace('$', () => found[1]?.split(/ [-–—] /).at(-1) ?? '');
  }
  return null;
}
