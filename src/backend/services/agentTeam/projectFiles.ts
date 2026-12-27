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
