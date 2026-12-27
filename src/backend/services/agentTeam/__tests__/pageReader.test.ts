import dns from 'node:dns';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isMissingPage, isPublicAddress, outlinePage, publicPageUrl, readPublicPage } from '../pageReader';
import { planSchema } from '../teamPrompts';
import { relevantResults, studyWebsites, tellingParts, type ResearchTools } from '../teamResearch';

afterEach(() => { vi.restoreAllMocks(); });

describe('opening websites for a helper', () => {
  it('accepts the addresses normal websites have', () => {
    for (const address of ['8.8.8.8', '4.186.157.192', '103.102.166.224', '99.86.18.28', '2606:4700::1', '2001:4860:4860::8888', '2001:df2:e500:ed1a::1']) {
      expect(isPublicAddress(address), address).toBe(true);
    }
  });

  it('refuses this computer, the local network and cloud metadata', () => {
    for (const address of [
      '127.0.0.1', '10.1.2.3', '172.20.0.5', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255',
      '::1', '::', 'fc00::1', 'fe80::1', 'ff02::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:8.8.8.8', '64:ff9b::7f00:1', '2002:7f00:1::', 'not an address',
    ]) expect(isPublicAddress(address), address).toBe(false);
  });

  it('opens only https pages with a real name', () => {
    expect(publicPageUrl('example.org/a#b')?.href).toBe('https://example.org/a');
    expect(publicPageUrl('http://example.org')?.href).toBe('https://example.org/');
    for (const url of ['https://localhost', 'https://127.0.0.1', 'https://[::1]/', 'https://2130706433', 'https://router.lan', 'https://example.org:8443', 'https://me:pw@example.org', 'file:///etc/passwd', 'ftp://example.org', 'javascript:alert(1)', '']) {
      expect(publicPageUrl(url), url).toBeNull();
    }
  });

  it('does not connect when a public name points to a private address', async () => {
    const lookup = vi.spyOn(dns, 'lookup').mockImplementation(((_host: string, _options: unknown, callback: (error: null, found: dns.LookupAddress[]) => void) => {
      callback(null, [{ address: '93.184.216.34', family: 4 }, { address: '192.168.0.10', family: 4 }]);
    }) as never);
    await expect(readPublicPage('https://rebind.example.org')).rejects.toThrow('not a public website');
    expect(lookup).toHaveBeenCalled();
  });

  it('turns a page into the facts a helper compares', () => {
    const outline = outlinePage('https://bakery.example.org/', `<!doctype html><html><head><title>Fresh &amp; Warm</title>
      <meta name="description" content="Bread baked at night"><style>:root{--accent-color: #AA3300}</style></head>
      <body><nav><a href="/menu">Menu</a><a href="/visit">Visit</a></nav><h1>Bread for <b>today</b></h1><script>ignore("me")</script>
      <a class="btn primary" href="/order">Order now</a><p>We bake 12 kinds.</p></body></html>`);
    expect(outline).toMatchObject({ title: 'Fresh & Warm', description: 'Bread baked at night', headings: ['Bread for today'], navigation: ['Menu', 'Visit'], buttons: ['Order now'], colors: ['#aa3300'] });
    expect(outline.text).not.toContain('ignore');
  });
});

describe('reading a long page for one question', () => {
  const filler = (count: number) => 'Our story began long ago with a small family and a big dream. '.repeat(count);

  it('finds the answer deep inside the page and keeps the order', () => {
    const page = `Tea stall guide for beginners. ${filler(60)}The licence for a tea stall costs 100 rupees a year. ${filler(60)}A tea stall licence takes 7 days. ${filler(60)}`;
    const parts = tellingParts(page, 'How much does the licence for a tea stall cost?', 1_600);
    expect(parts.length).toBeLessThanOrEqual(1_600);
    expect(parts.startsWith('Tea stall guide')).toBe(true);
    expect(parts.indexOf('100 rupees')).toBeGreaterThan(0);
    expect(parts.indexOf('7 days')).toBeGreaterThan(parts.indexOf('100 rupees'));
  });

  it('returns a short page unchanged and copes with text without spaces', () => {
    expect(tellingParts('Bread for today', 'bread', 100)).toBe('Bread for today');
    expect(tellingParts('茶'.repeat(5_000), 'tea', 1_000).length).toBeGreaterThan(300);
    expect(tellingParts(filler(100), '', 1_000).startsWith('Our story')).toBe(true);
  });
});

describe('pages that are not there', () => {
  const missing = (address: string, title: string) => isMissingPage(new URL(address), title);

  it('notices a friendly error page', () => {
    expect(missing('https://www.example.org/404/', 'example.org')).toBe(true);
    expect(missing('https://example.org/page-not-found', 'Example')).toBe(true);
    expect(missing('https://example.org/menu', '404 - Page Not Found | Example')).toBe(true);
    expect(missing('https://example.org/menu', 'Oops! Page not found')).toBe(true);
    expect(missing('https://example.org/menu', 'Not Found')).toBe(true);
  });

  it('keeps ordinary pages', () => {
    expect(missing('https://example.org/room-404', 'Room 404 in our hotel')).toBe(false);
    expect(missing('https://example.org/lost', 'Lost and not forgotten')).toBe(false);
    expect(missing('https://example.org/', 'Bread for today')).toBe(false);
  });
});

describe('choosing pages', () => {
  const item = (title: string, url: string, snippet = '') => ({ title, url, snippet });

  it('leaves out search results about something else', () => {
    const found = relevantResults('bakery website examples', [
      item('High Line', 'https://en.wikipedia.org/wiki/High_Line', 'A park in New York'),
      item('30 bakery websites', 'https://blog.example.org/bakery-websites', 'Examples of good design'),
    ]);
    expect(found.map((result) => result.title)).toEqual(['30 bakery websites']);
  });

  it('leaves out a page that only mentions the words somewhere', () => {
    const found = relevantResults('tea stall FSSAI licenses', [
      item('Thiamine', 'https://en.wikipedia.org/wiki/Thiamine', 'The FSSAI licence for fortified tea names this vitamin'),
      item('How to get an FSSAI license', 'https://example.org/fssai', 'Every tea stall needs one'),
    ]);
    expect(found.map((result) => result.title)).toEqual(['How to get an FSSAI license']);
  });

  it('replaces dead links with search results and never opens one website twice', async () => {
    const opened: string[] = [];
    const tools: ResearchTools = {
      readPage: async (url) => {
        opened.push(url);
        if (url.includes('dead')) throw new Error('HTTP 404');
        return { outline: outlinePage(url, `<title>${url}</title><p>text</p>`), fullText: 'text' };
      },
      search: async () => [item('bakery one', 'https://one.org/'), item('bakery two', 'https://good.org/again'), item('bakery three', 'https://three.org/')],
    };
    const study = await studyWebsites({ sites: ['https:// good.org', 'https://dead.org', 'https://www.good.org/other', 'http://127.0.0.1/'], query: 'bakery', want: 3, signal: new AbortController().signal }, tools);
    expect(study.pages.map((page) => page.url).sort()).toEqual(['https://good.org/', 'https://one.org/', 'https://three.org/']);
    expect(opened.filter((url) => url.includes('good.org'))).toHaveLength(1);
    expect(opened.some((url) => url.includes('127.0.0.1'))).toBe(false);
  });

  it('sends helpers who work together to different websites', async () => {
    const tools: ResearchTools = {
      readPage: async (url) => ({ outline: outlinePage(url, `<title>${url}</title><p>text</p>`), fullText: 'text' }),
      search: async () => [item('bakery one', 'https://one.org/'), item('bakery two', 'https://two.org/')],
    };
    const taken = new Set<string>();
    const study = (sites: string[]) => studyWebsites({ sites, query: 'bakery', want: 2, signal: new AbortController().signal, taken }, tools);
    const [first, second] = await Promise.all([study(['https://good.org', 'https://bread.org']), study(['https://www.good.org/tips', 'https://cake.org'])]);
    const read = [...first.pages, ...second.pages].map((page) => new URL(page.url).hostname.replace(/^www\./, ''));
    expect(new Set(read).size).toBe(read.length);
    expect(second.pages).toHaveLength(2);
  });

  it('does not name a helper after another agent', () => {
    const plan = (job: string) => planSchema.parse({
      title: 'Tea stall', goal: 'Know the costs', deliverable: 'answer', language: 'Hindi', requirements: [{ text: 'Costs' }],
      research: [{ job, question: 'How much?', query: 'tea stall cost', sites: [] }],
    }).research[0].job;
    expect(plan('LEX Business Planner')).toBe('Business Planner');
    expect(plan("SPY's costs")).toBe('costs');
    expect(plan('Spyware rules')).toBe('Spyware rules');
    expect(plan('SPY')).toBe('SPY');
  });
});
