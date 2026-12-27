/**
 * Opens a public web page for a research helper and returns its outline.
 *
 * The addresses come from an AI model, so nothing on this computer or its local network may be
 * reachable: only https on the default port, no IP literals, and the address the socket really
 * connects to is checked, which also covers redirects and DNS answers that change between calls.
 */
import dns from 'node:dns';
import https from 'node:https';
import net from 'node:net';
import zlib from 'node:zlib';
import type { IncomingMessage } from 'node:http';
import type { Readable } from 'node:stream';

export interface PageOutline {
  url: string;
  title: string;
  description: string;
  headings: string[];
  navigation: string[];
  buttons: string[];
  colors: string[];
  text: string;
  wordCount: number;
}

const MAX_REDIRECTS = 3;
const MAX_BYTES = 700_000;
const DEFAULT_TIMEOUT_MS = 9_000;
const PRIVATE_NAMES = /(^|\.)(localhost|local|internal|intranet|lan|home|corp|test|example|invalid|onion|arpa)$/i;

// Two lists, because Node also compares plain IPv4 addresses with the ::ffff:0:0/96 rule.
const blockedV4 = new net.BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) blockedV4.addSubnet(network, prefix, 'ipv4');
const blockedV6 = new net.BlockList();
for (const [network, prefix] of [
  ['::', 128], ['::1', 128], ['::ffff:0:0', 96], ['64:ff9b::', 96], ['64:ff9b:1::', 48], ['100::', 64],
  ['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8],
] as const) blockedV6.addSubnet(network, prefix, 'ipv6');

export function isPublicAddress(address: string): boolean {
  const family = net.isIP(address);
  if (!family) return false;
  return family === 6 ? !blockedV6.check(address, 'ipv6') : !blockedV4.check(address, 'ipv4');
}

/** Returns a normalized https address, or null when the page must not be opened. */
export function publicPageUrl(raw: string): URL | null {
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`);
    if (url.protocol === 'http:' && !url.port) url.protocol = 'https:';
    if (url.protocol !== 'https:' || url.port || url.username || url.password) return null;
    const host = url.hostname.replace(/\.$/, '');
    if (net.isIP(host.replace(/^\[|\]$/g, '')) || !host.includes('.') || PRIVATE_NAMES.test(host)) return null;
    url.hash = '';
    return url;
  } catch {
    return null;
  }
}

type LookupCallback = (error: NodeJS.ErrnoException | null, address: string | dns.LookupAddress[], family?: number) => void;

function publicLookup(hostname: string, options: dns.LookupOptions, callback: LookupCallback): void {
  dns.lookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error, '');
    if (!addresses.length || addresses.some((entry) => !isPublicAddress(entry.address))) {
      return callback(new Error('This address is not a public website.') as NodeJS.ErrnoException, '');
    }
    if (options.all) return callback(null, addresses);
    return callback(null, addresses[0].address, addresses[0].family);
  });
}

function decoded(response: IncomingMessage): Readable {
  const encoding = String(response.headers['content-encoding'] || '').toLowerCase();
  if (encoding === 'gzip' || encoding === 'x-gzip') return response.pipe(zlib.createGunzip());
  if (encoding === 'br') return response.pipe(zlib.createBrotliDecompress());
  if (encoding === 'deflate') return response.pipe(zlib.createInflate());
  return response;
}

function requestOnce(url: URL, signal: AbortSignal): Promise<{ redirect?: string; html?: string }> {
  return new Promise((resolve, reject) => {
    const request = https.get(url, {
      lookup: publicLookup as net.LookupFunction,
      signal,
      headers: {
        Accept: 'text/html,application/xhtml+xml',
        'Accept-Encoding': 'gzip, br',
        'Accept-Language': 'en;q=0.9,hi;q=0.6',
        'User-Agent': 'SUSI-AI-Research/1.0',
      },
    }, (response) => {
      const status = response.statusCode ?? 0;
      if (status >= 300 && status < 400 && response.headers.location) {
        response.resume();
        return resolve({ redirect: response.headers.location });
      }
      if (status < 200 || status >= 300) {
        response.resume();
        return reject(new Error(`The website answered with HTTP ${status}.`));
      }
      if (!/text\/html|application\/xhtml/i.test(String(response.headers['content-type'] || ''))) {
        response.destroy();
        return reject(new Error('This address is not a web page.'));
      }

      const chunks: Buffer[] = [];
      let size = 0;
      let settled = false;
      const body = decoded(response);
      const finish = () => {
        if (settled) return;
        settled = true;
        resolve({ html: Buffer.concat(chunks).toString('utf8') });
      };
      body.on('data', (chunk: Buffer) => {
        if (settled) return;
        chunks.push(chunk);
        size += chunk.length;
        // The outline only needs the start of a very long page.
        if (size >= MAX_BYTES) {
          finish();
          response.destroy();
        }
      });
      body.on('end', finish);
      body.on('error', (error) => (size ? finish() : reject(error)));
      response.on('error', (error) => (size ? finish() : reject(error)));
    });
    request.on('error', reject);
  });
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', copy: '©', mdash: '—', ndash: '–', hellip: '…', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“' };

export function plainText(html: string): string {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
      if (code[0] !== '#') return ENTITIES[code.toLowerCase()] ?? whole;
      const point = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : Number(code.slice(1));
      return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : ' ';
    })
    .replace(/\s+/g, ' ')
    .trim();
}

function texts(html: string, pattern: RegExp, limit: number, maxLength = 90): string[] {
  const seen = new Set<string>();
  for (const match of html.matchAll(pattern)) {
    const text = plainText(match[match.length - 1] ?? '');
    if (text.length > 1 && text.length <= maxLength) seen.add(text);
    if (seen.size >= limit) break;
  }
  return [...seen];
}

/** Turns page HTML into the few facts a helper compares: words, sections, menu, buttons and colours. */
export function outlinePage(url: string, html: string): PageOutline {
  const colors = [...new Set(
    [...html.slice(0, 200_000).matchAll(/(?:theme-color"[^>]*content="|(?:--[\w-]*(?:color|primary|accent|brand)[\w-]*|background(?:-color)?)\s*:\s*)(#[0-9a-f]{6}|#[0-9a-f]{3})\b/gi)]
      .map((match) => match[1].toLowerCase()),
  )].slice(0, 8);
  const visible = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|template|iframe)\b[\s\S]*?<\/\1>/gi, ' ');
  const attribute = (pattern: RegExp) => plainText(visible.match(pattern)?.[1] ?? '').slice(0, 240);
  const body = plainText(visible.replace(/^[\s\S]*?<body[^>]*>/i, ''));
  const nav = [...visible.matchAll(/<nav\b[\s\S]*?<\/nav>/gi)].map((match) => match[0]).join(' ');

  return {
    url,
    title: plainText(visible.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '').slice(0, 160),
    description: attribute(/<meta[^>]+name=["']description["'][^>]*content=["']([^"']*)["']/i)
      || attribute(/<meta[^>]+content=["']([^"']*)["'][^>]*name=["']description["']/i),
    headings: texts(visible, /<h[1-3]\b[^>]*>([\s\S]*?)<\/h[1-3]>/gi, 24, 140),
    navigation: texts(nav, /<a\b[^>]*>([\s\S]*?)<\/a>/gi, 12, 40),
    buttons: texts(visible, /<(?:button\b[^>]*|a\b[^>]*class=["'][^"']*(?:btn|button|cta)[^"']*["'][^>]*)>([\s\S]*?)<\/(?:button|a)>/gi, 12, 50),
    colors,
    text: body.slice(0, 1_600),
    wordCount: body ? body.split(' ').length : 0,
  };
}

/** Some websites answer with a friendly page instead of an error when an address does not exist. */
export function isMissingPage(url: URL, title: string): boolean {
  return /\/(?:error-?)?404(?:[/.]|$)|\/(?:page-)?not-found(?:[/.]|$)/i.test(url.pathname)
    || /^\W*(?:oops\W+)?(?:error\W+)?(?:404\b|not found\b)|\bpage not found\b/i.test(title);
}

export interface ReadPageResult {
  outline: PageOutline;
  /** Every word of the page, kept only in memory to check that the finished project copied nothing. */
  fullText: string;
}

export async function readPublicPage(
  rawUrl: string,
  options: { signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<ReadPageResult> {
  let url = publicPageUrl(rawUrl);
  if (!url) throw new Error('This address is not a public website.');
  const timeout = AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;

  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const result: { redirect?: string; html?: string } = await requestOnce(url, signal);
      if (result.html !== undefined) {
        const outline = outlinePage(url.href, result.html);
        if (isMissingPage(url, outline.title)) throw new Error('This page does not exist any more.');
        // A title alone is not a page that was read.
        if (outline.wordCount + outline.description.split(' ').length < 20) {
          throw new Error('The page has no readable text without running its code.');
        }
        return { outline, fullText: plainText(result.html.replace(/<(script|style|noscript|svg|template)\b[\s\S]*?<\/\1>/gi, ' ')).slice(0, 60_000) };
      }
      const next = publicPageUrl(new URL(result.redirect ?? '', url).href);
      if (!next) throw new Error('The website sent the helper to a private address.');
      url = next;
    }
  } catch (error) {
    if (options.signal?.aborted) throw error;
    if (timeout.aborted) throw new Error('The website took too long to answer.');
    throw error;
  }
  throw new Error('The website kept redirecting.');
}
