/**
 * Turns the files of a project into one HTML document that runs inside a sandboxed frame.
 * Styles and scripts are written into the page, because such a frame cannot load files from SUSI.
 */
import { PREVIEW_RUNTIME, TESTER_RUNTIME } from './previewRuntime';
import type { BrowserStep, ProjectFile } from './types';

export type PreviewJob =
  | { kind: 'steps'; steps: BrowserStep[]; from?: number }
  | { kind: 'look' }
  | { kind: 'width' }
  | { kind: 'button'; path: string };

export type PreviewStorage = Partial<Record<'local' | 'session', Record<string, string>>>;

export interface PreviewOptions {
  /** Repeated in every message from the frame, so that messages of an older page are ignored. */
  nonce: string;
  page: string;
  search?: string;
  hash?: string;
  storage?: PreviewStorage;
  /** A test instead of a preview. */
  job?: PreviewJob;
  /** True while the SUSI window is not visible. */
  hidden?: boolean;
}

/** Nothing the project does may leave the frame. Google Fonts are the only outside source. */
const POLICY = [
  "default-src 'none'",
  "script-src 'unsafe-inline' blob:",
  "style-src 'unsafe-inline' https://fonts.googleapis.com",
  'font-src https://fonts.gstatic.com data:',
  'img-src data: blob:',
  'media-src data: blob:',
  'worker-src blob:',
  "connect-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
].join('; ');

/** The project file a reference points to, or null when it points to something outside the project. */
export function resolveLocal(from: string, reference: string): string | null {
  const clean = reference.trim().replace(/[?#].*$/, '');
  if (!clean || /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(clean)) return null;
  const parts = clean.startsWith('/') ? [] : from.split('/').slice(0, -1);
  for (const part of clean.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') parts.pop();
    else parts.push(part);
  }
  return parts.join('/') || 'index.html';
}

function attribute(tag: string, name: string): string | null {
  const match = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i').exec(tag);
  return match ? match[1] ?? match[2] ?? match[3] : null;
}

const ATOM = String.raw`(?:"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|\x60(?:[^\x60\\\n]|\\.)*\x60|[\w$][\w$.]*(?:\([^()\n]*\))?)`;

/** "location.href = 'about.html'" would leave the frame, so it is pointed to the runtime instead. */
export function withPreviewLinks(code: string): string {
  // A variable that is also called location must stay untouched.
  const own = /\b(?:const|let|var)\s+(?:\{[^}\n]*\blocation\b|location\b)|\(\s*(?:[\w$]+\s*,\s*)*location\s*[,)]/.test(code);
  const prefix = String.raw`(?<![\w$.])(?:window|document|self|globalThis)\.`;
  const place = own ? `${prefix}location` : String.raw`(?<![\w$.])(?:(?:window|document|self|globalThis)\.)?location`;
  return code
    .replace(new RegExp(`${place}\\.reload\\([^()\\n]*\\)`, 'g'), () => '__susiOpen()')
    .replace(new RegExp(`${place}\\.(?:assign|replace)\\(`, 'g'), () => '__susiOpen(')
    .replace(new RegExp(`${place}\\.search\\b(?![ \\t]*=[^=])`, 'g'), () => '__susiSearch')
    .replace(new RegExp(`${place}\\.pathname\\b(?![ \\t]*=[^=])`, 'g'), () => '__susiPath')
    .replace(new RegExp(`(?:${prefix}location|${place}\\.href)[ \\t]*=(?![=>])[ \\t]*(${ATOM}(?:[ \\t]*\\+[ \\t]*${ATOM})*)(?=[ \\t]*(?:[;,)}\\n]|$))`, 'g'), (_whole, target: string) => `__susiOpen(${target})`);
}

/** Text that would end the script element early is written differently, with the same meaning. */
const insideScript = (code: string) => code.replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--');

export function buildPreview(files: ProjectFile[], options: PreviewOptions): string | null {
  const content = new Map(files.map((file) => [file.path, file.content]));
  const page = content.get(options.page);
  if (page === undefined) return null;

  const picture = (from: string, reference: string): string | null => {
    const path = resolveLocal(from, reference);
    const svg = path?.toLowerCase().endsWith('.svg') ? content.get(path) : undefined;
    return svg === undefined ? null : `data:image/svg+xml,${encodeURIComponent(svg).replace(/'/g, '%27').replace(/\(/g, '%28').replace(/\)/g, '%29')}`;
  };
  const styles = (from: string, css: string) => css
    .replace(/url\(\s*(["']?)([^"')]+)\1\s*\)/g, (whole, _quote, reference: string) => { const data = picture(from, reference); return data ? `url("${data}")` : whole; })
    .replace(/<\/(style)/gi, '<\\/$1');

  const last: string[] = [];
  const body = page
    .replace(/<base\b[^>]*>/gi, '')
    .replace(/<meta\b[^>]*http-equiv\s*=\s*["']?(?:content-security-policy|refresh)[^>]*>/gi, '')
    .replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi, (_whole, open: string, css: string, close: string) => open + styles(options.page, css) + close)
    .replace(/<link\b[^>]*>/gi, (tag) => {
      const path = resolveLocal(options.page, attribute(tag, 'href') ?? '');
      if (!path) return tag;
      const rel = attribute(tag, 'rel') ?? '';
      const css = content.get(path);
      if (/\bstylesheet\b/i.test(rel) && css !== undefined) {
        const media = attribute(tag, 'media');
        return `<style data-file="${path}"${media ? ` media="${media.replace(/"/g, '&quot;')}"` : ''}>\n${styles(path, css)}\n</style>`;
      }
      return /\bstylesheet\b/i.test(rel) ? tag : '';
    })
    .replace(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi, (whole, attributes: string, code: string) => {
      const source = attribute(` ${attributes}`, 'src');
      if (source === null) return `<script${attributes}>${withPreviewLinks(code)}</script>`;
      const path = resolveLocal(options.page, source);
      const script = path ? content.get(path) : undefined;
      if (script === undefined) return whole;
      const isModule = /\bmodule\b/i.test(attribute(` ${attributes}`, 'type') ?? '');
      const tag = `<script${isModule ? ' type="module"' : ''} data-file="${path}">\n${insideScript(withPreviewLinks(script))}\n//# sourceURL=${path}\n</script>`;
      if (!isModule && !/(?:^|\s)(?:defer|async)(?=[\s=/]|$)/i.test(attributes)) return tag;
      last.push(tag);
      return '';
    })
    .replace(/(<(?:img|image|use|object|embed|input)\b[^>]*?\s(?:src|href|data)\s*=\s*)(["'])([^"']*)\2/gi, (whole, start: string, quote: string, reference: string) => {
      const data = picture(options.page, reference);
      return data ? start + quote + data + quote : whole;
    });

  const end = body.toLowerCase().lastIndexOf('</body>');
  const withScripts = end < 0 ? body + last.join('\n') : `${body.slice(0, end)}${last.join('\n')}\n${body.slice(end)}`;
  const runtime = (lines: Record<string, number>) => {
    const config = JSON.stringify({ ...options, lines }).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
    return `<meta http-equiv="Content-Security-Policy" content="${POLICY}"><script>${PREVIEW_RUNTIME.replace('__SUSI_CONFIG__', () => config)}</script>${options.job ? `<script>${TESTER_RUNTIME}</script>` : ''}`;
  };
  const start = /<head\b[^>]*>/i.exec(withScripts) ?? /<html\b[^>]*>/i.exec(withScripts) ?? /^\s*<!doctype[^>]*>/i.exec(withScripts);
  const at = start ? start.index + start[0].length : 0;
  const assemble = (lines: Record<string, number>) => withScripts.slice(0, at) + runtime(lines) + withScripts.slice(at);

  // Error messages carry a line of this document. The start of each script turns it into a line of the file.
  const draft = assemble({});
  const lines: Record<string, number> = {};
  for (const match of draft.matchAll(/<script[^>]* data-file="([^"]+)">\n/g)) lines[match[1]] = draft.slice(0, match.index + match[0].length).split('\n').length;
  return assemble(lines);
}
