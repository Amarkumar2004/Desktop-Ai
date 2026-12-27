import { describe, expect, it, vi } from 'vitest';
import { parseNativePcAction } from '../consolePcActions';
import { isPcCommand, PcControlQueue, type PcTaskEvent } from '../pcControlQueue';

const allowed = {
  enabled: true, apps: true, media: true, clipboard: true, screen: true, input: true, fileAccess: true, sensitive: true,
};

describe('apps', () => {
  it.each([
    ['open app "Notepad"', 'Notepad'],
    ['launch app “Adobe Photoshop 2026”.', 'Adobe Photoshop 2026'],
    ['open WhatsApp', 'WhatsApp'],
    ['open the Microsoft Word app', 'Microsoft Word'],
    ['WhatsApp kholo', 'WhatsApp'],
    ['व्हाट्सऐप खोलो।', 'WhatsApp'],
    ['व्हाट्सएप खोल दो', 'WhatsApp'],
    ['स्पॉटिफ़ाई चलाओ', 'Spotify'],
    ['VS Code open karo', 'Visual Studio Code'],
    ['एक्सेल को खोलो', 'Excel'],
    ['क्रोम खोलो', 'Chrome'],
  ])('opens an app for "%s"', (text, app) => {
    expect(isPcCommand(text)).toBe(true);
    expect(parseNativePcAction(text)).toEqual({ kind: 'launch', app });
  });

  it.each([
    ['Instagram kholo', 'https://www.instagram.com/'],
    ['इंस्टाग्राम खोलो', 'https://www.instagram.com/'],
    ['open ChatGPT', 'https://chatgpt.com/'],
    ['फ्लिपकार्ट खोल दो', 'https://www.flipkart.com/'],
  ])('opens a website for "%s"', (text, url) => {
    expect(parseNativePcAction(text)).toEqual({ kind: 'open_url', url, chrome: false });
  });

  it('does not take any other sentence for the name of an app', () => {
    expect(() => parseNativePcAction('open the last project')).toThrow('Unsupported command');
    expect(isPcCommand('WhatsApp kaise kaam karta hai?')).toBe(false);
    expect(isPcCommand('क्रोम और एज में क्या फर्क है?')).toBe(false);
  });
});

describe('windows', () => {
  it.each([
    ['close window "Untitled - Notepad"', 'close', 'Untitled - Notepad'],
    ['Minimise window “Chrome”.', 'minimize', 'Chrome'],
    ['show window "Budget 2027"', 'show', 'Budget 2027'],
    ['close Chrome', 'close', 'Chrome'],
    ['maximize the Notepad window', 'maximize', 'Notepad'],
    ['Chrome band karo', 'close', 'Chrome'],
    ['नोटपैड बंद कर दो।', 'close', 'Notepad'],
    ['Notepad ko minimize karo', 'minimize', 'Notepad'],
    ['क्रोम को छोटा कर दो', 'minimize', 'Chrome'],
    ['Chrome window ko bada karo', 'maximize', 'Chrome'],
    ['WhatsApp ko samne lao', 'show', 'WhatsApp'],
  ])('understands "%s"', (text, operation, window) => {
    expect(isPcCommand(text)).toBe(true);
    expect(parseNativePcAction(text)).toEqual({ kind: 'window', operation, window });
  });

  it('keeps music and volume commands as they were', () => {
    expect(parseNativePcAction('गाना बंद करो')).toEqual({ kind: 'media', operation: 'play_pause' });
    expect(parseNativePcAction('आवाज़ बंद करो')).toEqual({ kind: 'volume', operation: 'mute' });
  });

  it.each([['minimize window "Chrome"', 'Blocked. Enable Screen capture and window controls in Desktop Setup.'], ['Chrome band karo', undefined]])(
    'needs the window permission to change a window: %s', async (text, message) => {
      const execute = vi.fn(async () => {});
      const queue = new PcControlQueue({ readPermissions: async () => ({ ...allowed, screen: false }), execute });
      const { state, message: said } = await queue.submitAndWait({ source: 'voice', text });
      // Closing an app belongs to "Apps", like opening it.
      expect(state).toBe(message ? 'Failed' : 'Finished');
      if (message) expect(said).toBe(message);
      expect(execute).toHaveBeenCalledTimes(message ? 0 : 1);
    },
  );
});

describe('commands that somebody waits for', () => {
  function setUp() {
    const execute = vi.fn(async ({ label }: { label: string }) => `Result of ${label}`);
    const queue = new PcControlQueue({
      readPermissions: async () => allowed, validateStep: ({ label }) => { parseNativePcAction(label); }, execute, verify: async () => true,
    });
    const events: PcTaskEvent[] = [];
    queue.subscribe((event) => events.push(event));
    return { queue, execute, events };
  }

  it('runs the given steps as they are and hands back every result', async () => {
    const { queue, execute, events } = setUp();
    const steps = ['open app "Rock and Roll Player"', 'play "Me and My Broken Heart" on YouTube'];
    const ended = await queue.submitAndWait({ source: 'voice', text: 'गाना चलाओ', steps });
    expect(execute.mock.calls.map(([step]) => step.label)).toEqual(steps);
    expect(ended).toMatchObject({ state: 'Finished', message: steps.map((step) => `Result of ${step}`).join('\n') });
    expect(events.every(({ command }) => command.awaited && command.text === 'गाना चलाओ')).toBe(true);
  });

  it('answers each one with its own end', async () => {
    const { queue, execute } = setUp();
    execute.mockImplementation(async ({ label }) => {
      if (/Paint/.test(label)) throw new Error('Paint is not installed.');
      return 'Opened.';
    });
    const [first, second] = await Promise.all([
      queue.submitAndWait({ source: 'voice', text: 'Paint', steps: ['open app "Paint"'] }),
      queue.submitAndWait({ source: 'voice', text: 'Notepad', steps: ['open app "Notepad"'] }),
    ]);
    expect(first.state).toBe('Failed');
    expect(first.message).toContain('Paint is not installed.');
    expect(second).toMatchObject({ state: 'Finished', message: 'Opened.' });
  });

  it('reports a question on the way and the stop after it', async () => {
    const { queue } = setUp();
    const waiting = vi.fn();
    const end = queue.submitAndWait({ source: 'voice', text: 'type', steps: ['type "hello" into "Text Editor" in Notepad'] }, (event) => {
      if (event.state === 'WaitingApproval') waiting(event.message);
    });
    await vi.waitFor(() => expect(waiting).toHaveBeenCalledWith('Step 1/1 · type "hello" into "Text Editor" in Notepad'));
    queue.cancelAll();
    expect((await end).state).toBe('Stopped');
  });
});
