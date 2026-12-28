import type { ProjectFile, TeamDeliverable } from '@/lib/agentTeam/types';

export const MAX_PROJECT_FILES = 14;
export const MAX_FILE_CHARS = 180_000;

const BROWSER_TYPES = new Set(['html', 'css', 'js', 'mjs', 'json', 'svg', 'txt', 'md', 'xml', 'webmanifest']);
const CODE_TYPES = new Set([
  ...BROWSER_TYPES, 'ts', 'tsx', 'jsx', 'py', 'java', 'kt', 'swift', 'c', 'h', 'cpp', 'hpp', 'cs', 'go', 'rs', 'rb',
  'php', 'dart', 'sql', 'yml', 'yaml', 'toml', 'csv', 'sh', 'ps1', 'bat', 'lua', 'r', 'scss', 'less', 'vue', 'svelte', 'ini', 'dockerfile', 'makefile',
]);

export function fileType(path: string): string {
  return path.split('/').pop()?.split('.').pop()?.toLowerCase() ?? '';
}

export function runsInBrowser(deliverable: TeamDeliverable | null): boolean {
  return deliverable === 'website' || deliverable === 'web_tool';
}

/** Returns a safe path inside the project, or null. File names come from an AI model. */
export function cleanProjectPath(raw: string, deliverable: TeamDeliverable | null): string | null {
  const path = String(raw ?? '').trim().replace(/^["'`]+|["'`]+$/g, '').replace(/\\/g, '/').replace(/^(?:\.?\/)+/, '');
  if (!path || path.length > 120) return null;
  const parts = path.split('/');
  if (parts.length > 5 || parts.some((part) => !/^[A-Za-z0-9_][A-Za-z0-9._-]*$/.test(part) || part.includes('..'))) return null;
  if (parts.some((part) => part === 'node_modules')) return null;
  const allowed = runsInBrowser(deliverable) ? BROWSER_TYPES : CODE_TYPES;
  return allowed.has(fileType(path)) ? path : null;
}

const BLOCK = /^[ \t]*=== ?FILE: ?(.+?) ?===[ \t]*\r?\n([\s\S]*?)(?:^[ \t]*=== ?END FILE ?===[ \t]*$|(?=^[ \t]*=== ?FILE:)|$(?![\s\S]))/gm;

/** Removes the Markdown code fence around a whole file, also when the closing one was cut off. */
export function withoutFence(text: string): string {
  const trimmed = text.trim();
  return /^```/.test(trimmed) ? trimmed.replace(/^```[^\n]*\r?\n/, '').replace(/\r?\n?```$/, '').trim() : trimmed;
}

export interface ParsedFiles {
  files: ProjectFile[];
  /** Files that were cut off before their end marker. */
  unfinished: string[];
}

export function parseFileBlocks(text: string, deliverable: TeamDeliverable | null): ParsedFiles {
  const files = new Map<string, string>();
  const unfinished: string[] = [];
  for (const match of text.matchAll(BLOCK)) {
    const path = cleanProjectPath(match[1], deliverable);
    const content = withoutFence(match[2]);
    if (!path || !content || content.length > MAX_FILE_CHARS) continue;
    if (!/=== ?END FILE ?===[ \t]*$/.test(match[0])) unfinished.push(path);
    files.set(path, `${content}\n`);
    if (files.size >= MAX_PROJECT_FILES) break;
  }
  return { files: [...files].map(([path, content]) => ({ path, content })), unfinished };
}

/** Drops words a model wrote before or after an HTML page. */
function pageOnly(path: string, content: string): string {
  if (fileType(path) !== 'html') return content;
  const start = content.search(/<!doctype html/i);
  const end = content.toLowerCase().lastIndexOf('</html>');
  return content.slice(Math.max(0, start), end > start ? end + '</html>'.length : undefined);
}

/** Reads the answer to "write this one file", with or without the markers it was asked to use. */
export function parseSingleFile(text: string, path: string, deliverable: TeamDeliverable | null): string {
  const { files } = parseFileBlocks(text, deliverable);
  const exact = files.find((file) => file.path === path) ?? (files.length === 1 ? files[0] : undefined);
  // A README contains fenced examples, so there a fence is not the file.
  const fence = exact || fileType(path) === 'md' ? undefined : [...text.matchAll(/```[\w+#.-]*[ \t]*\r?\n([\s\S]*?)\r?\n```/g)].map((match) => match[1]).sort((a, b) => b.length - a.length)[0];
  const content = pageOnly(path, exact?.content ?? fence ?? withoutFence(text)).trim();
  return content ? `${content}\n` : '';
}

/** A file is complete when its own syntax is closed, whatever the model said about it. */
export function looksCutOff(path: string, content: string): boolean {
  const type = fileType(path);
  const end = content.trimEnd();
  if (type === 'html') return !/<\/html>\s*$/i.test(end);
  if (type === 'css') return (end.match(/\{/g)?.length ?? 0) > (end.match(/\}/g)?.length ?? 0);
  return false;
}

const CHANGE = /^[ \t]*=== ?CHANGE: ?(.+?) ?===[ \t]*\r?\n([\s\S]*?)(?=^[ \t]*=== ?(?:END CHANGE|CHANGE:|FILE:)|$(?![\s\S]))/gm;
const PAIR = /^[ \t]*<{5,9} ?\w*[ \t]*\r?\n([\s\S]*?)^[ \t]*={5,9}[ \t]*\r?\n([\s\S]*?)^[ \t]*>{5,9} ?\w*[ \t]*$/gm;

const indentOf = (line: string) => line.slice(0, line.length - line.trimStart().length);

/** The lines of one half of a change, without empty lines and code fences around them. */
function linesOf(part: string): string[] {
  const lines = part.replace(/\r/g, '').split('\n');
  const idle = (line: string | undefined) => line !== undefined && (!line.trim() || /^\s*```[\w+#.-]*\s*$/.test(line));
  while (idle(lines[0])) lines.shift();
  while (idle(lines.at(-1))) lines.pop();
  return lines;
}

/** Replaces lines that a model copied from the file, also when it lost their indentation. Says why when it cannot. */
export function replaceLines(content: string, before: string, after: string): { content: string } | { problem: string } {
  const lines = content.replace(/\r/g, '').split('\n');
  const [old, fresh] = [linesOf(before), linesOf(after)];
  if (!old.length) return { problem: 'the old lines are missing' };
  const fits = (same: (a: string, b: string) => boolean) => lines.flatMap((_, start) => (
    start + old.length <= lines.length && old.every((line, index) => same(line, lines[start + index])) ? [start] : []));
  let places = fits((a, b) => a.trimEnd() === b.trimEnd());
  if (!places.length) places = fits((a, b) => a.trim() === b.trim());
  if (places.length !== 1) return { problem: places.length ? `these lines are in the file ${places.length} times` : 'these lines are not in the file' };
  const [start] = places;
  const [real, copied] = [indentOf(lines[start]), indentOf(old[0])];
  const lost = real.startsWith(copied) ? real.slice(copied.length) : '';
  lines.splice(start, old.length, ...fresh.map((line) => (line.trim() ? lost + line : line)));
  return { content: lines.join('\n') };
}

export interface Correction {
  files: ProjectFile[];
  /** Parts of the answer that could not be used, in words for the model that wrote it. */
  missed: string[];
}

/** Reads the corrections of LEX: changed lines of the files that exist, or complete files. */
export function readCorrection(text: string, current: ReadonlyMap<string, string>, deliverable: TeamDeliverable | null, truncated = false): Correction {
  const files = new Map<string, string>();
  const missed: string[] = [];
  const whole = parseFileBlocks(text, deliverable);
  for (const { path, content } of whole.files) {
    const before = current.get(path);
    // An answer that lost most of a file would break what already works.
    if ((truncated && whole.unfinished.includes(path)) || looksCutOff(path, content) || (before && content.length <= before.length * 0.45)) missed.push(`${path}: the file was not complete`);
    else files.set(path, content);
  }
  for (const [, name, body] of text.matchAll(CHANGE)) {
    const path = cleanProjectPath(name, deliverable);
    let content = path ? files.get(path) ?? current.get(path) : undefined;
    if (!path || content === undefined) {
      missed.push(`${name.slice(0, 80)}: there is no such file`);
      continue;
    }
    const pairs = [...body.matchAll(PAIR)];
    if (pairs.length < (body.match(/^[ \t]*<{5,9}/gm)?.length ?? 0) || !pairs.length) missed.push(`${path}: a change without its end`);
    for (const [, before, after] of pairs) {
      const result = replaceLines(content, before, after);
      if ('content' in result) content = result.content;
      else missed.push(`${path}: ${result.problem}: ${linesOf(before).slice(0, 3).join(' ').replace(/\s+/g, ' ').trim().slice(0, 160)}`);
    }
    if (looksCutOff(path, content)) missed.push(`${path}: the file is not complete after your changes`);
    else files.set(path, content);
  }
  return { files: [...files].flatMap(([path, content]) => (content === current.get(path) ? [] : [{ path, content }])), missed };
}
