import { cleanProjectPath, parseFileBlocks } from '@/backend/services/agentTeam/projectFiles';
import type { ProjectFile } from '@/lib/agentTeam/types';

/** What the code helper on the Code page can be asked for. */
export const CODE_KINDS = [
  {
    id: 'write', label: 'Write code',
    hint: 'For example: a Python script that sorts the photos in a folder by month',
    ask: 'Write the code for this request.',
  },
  {
    id: 'fix', label: 'Fix an error',
    hint: 'Paste the error message and the code, or add the file',
    ask: 'Find the cause of this problem and fix it. Say in one or two sentences what was wrong.',
  },
  {
    id: 'explain', label: 'Explain code',
    hint: 'Paste the code or add the file, and say what you would like to know',
    ask: 'Explain this. Answer in words and write no file, unless the request asks for one.',
  },
  {
    id: 'improve', label: 'Improve code',
    hint: 'Paste the code or add the file, and say what should get better',
    ask: 'Improve this code without changing what it does for its user. Name the most important changes.',
  },
] as const;
export type CodeKind = (typeof CODE_KINDS)[number]['id'];

export interface CodeTurn {
  id: string;
  kind: CodeKind;
  request: string;
  /** What the AI said beside the files. */
  answer: string;
  /** The files that this turn wrote. */
  written: string[];
  model?: string;
  problem?: string;
  /** A file that was cut off in the middle. */
  unfinished?: string;
}

export interface CodeWork {
  id: string;
  title: string;
  updatedAt: number;
  turns: CodeTurn[];
  files: ProjectFile[];
}

export const CODE_SYSTEM_PROMPT = `You are LEX, the developer in SUSI's team. You write complete code that works at once.

Put every file between these markers, each on a line of its own:
=== FILE: path/name.ext ===
the whole file, without a Markdown fence
=== END FILE ===

- Write whole files. Never leave parts out and never write "the rest stays the same".
- When files exist already, return only the ones that change, each one complete and under its old name.
- If the result is a page or a tool for the browser and no framework is asked for, use plain HTML, CSS and JavaScript that starts with index.html. Load nothing from other servers: the preview has no internet.
- Outside the markers say shortly what the code does and how to start it. Short examples inside the explanation go into a normal Markdown code block.
- Write the explanation in the language and script of the request: Hindi in Devanagari, Hinglish in Latin letters, English in English.`;

const asBlocks = (files: ProjectFile[]) => files.map(({ path, content }) => `=== FILE: ${path} ===\n${content.trimEnd()}\n=== END FILE ===`).join('\n\n');

export function codePrompt(kind: CodeKind, request: string, files: ProjectFile[]): string {
  const { ask } = CODE_KINDS.find(({ id }) => id === kind)!;
  return [ask, `Request:\n${request.trim()}`, ...(files.length ? [`The files as they are now:\n\n${asBlocks(files)}`] : [])].join('\n\n');
}

/** The earlier turns, without the files: the current ones are in the prompt. */
export function codeHistory(turns: CodeTurn[]): Array<{ role: 'user' | 'assistant'; content: string }> {
  return turns.filter(({ answer, written }) => answer || written.length).slice(-6).flatMap(({ request, answer, written }) => [
    { role: 'user' as const, content: request },
    { role: 'assistant' as const, content: [answer, written.length ? `(I wrote ${written.join(', ')}.)` : ''].filter(Boolean).join('\n\n') },
  ]);
}

const FILE_BLOCKS = /^[ \t]*=== ?FILE:[\s\S]*?(?:^[ \t]*=== ?END FILE ?===[ \t]*$|(?=^[ \t]*=== ?FILE:)|(?![\s\S]))/gm;
const FENCES = /^```([\w+#.-]*)[^\n]*\n([\s\S]*?)(?:^```[ \t]*$|(?![\s\S]))/gm;
/** Names for code that came without one. */
const DEFAULT_NAMES: Record<string, string> = {
  html: 'index.html', css: 'style.css', js: 'script.js', javascript: 'script.js', ts: 'main.ts', typescript: 'main.ts', tsx: 'App.tsx', jsx: 'App.jsx',
  py: 'main.py', python: 'main.py', java: 'Main.java', c: 'main.c', cpp: 'main.cpp', 'c++': 'main.cpp', cs: 'Program.cs', csharp: 'Program.cs', go: 'main.go',
  rust: 'main.rs', rs: 'main.rs', php: 'index.php', sql: 'query.sql', sh: 'script.sh', bash: 'script.sh', powershell: 'script.ps1', ruby: 'main.rb', kotlin: 'Main.kt', dart: 'main.dart',
};

export interface CodeAnswer {
  text: string;
  files: ProjectFile[];
  /** The file that has no end yet: it is being written, or the answer was cut off. */
  unfinished?: string;
}

/** Splits an answer into words and files. It also reads an answer that is still being written. */
export function readCodeAnswer(raw: string, kind: CodeKind): CodeAnswer {
  const answer = raw.replace(/\r\n/g, '\n');
  const { files, unfinished } = parseFileBlocks(answer, 'code');
  if (files.length) return { files, unfinished: unfinished.at(-1), text: answer.replace(FILE_BLOCKS, '').replace(/\n{3,}/g, '\n\n').trim() };
  if (kind === 'explain') return { files: [], text: answer.trim() };

  // Small models forget the markers. Then the code blocks are the files, one for each language.
  const found = new Map<string, string>();
  const text = answer.replace(FENCES, (whole, language: string, code: string) => {
    const name = DEFAULT_NAMES[language.toLowerCase()];
    if (!name || found.has(name) || code.trim().split('\n').length < 3) return whole;
    found.set(name, `${code.trimEnd()}\n`);
    return '';
  });
  return { files: [...found].map(([path, content]) => ({ path, content })), text: text.replace(/\n{3,}/g, '\n\n').trim() };
}

export function mergeFiles(before: ProjectFile[], written: ProjectFile[]): ProjectFile[] {
  const files = new Map([...before, ...written].map((file) => [file.path, file.content]));
  return [...files].map(([path, content]) => ({ path, content }));
}

/** A file from the user's computer. Its name must be usable in the project. Null when it is no text. */
export async function readAddedFile(file: File): Promise<ProjectFile | null> {
  if (file.size > 400_000) return null;
  const content = await file.text();
  // Pictures and programs contain zero bytes or bytes that are no text.
  if (/[\0\uFFFD]/.test(content)) return null;
  const name = file.name.normalize('NFKD').replace(/[^\w.-]+/g, '-').replace(/^[-.]+/, '') || 'file.txt';
  return { path: cleanProjectPath(name, 'code') ?? `${name.replace(/\.+/g, '-')}.txt`, content };
}

// ── Kept on this computer ──────────────────────────────

const MAX_WORKS = 10;
const storageKey = (owner: string) => `susi_code_works_v1:${owner}`;

export function loadCodeWorks(owner: string): CodeWork[] {
  try {
    const works: unknown = JSON.parse(localStorage.getItem(storageKey(owner)) ?? '[]');
    return Array.isArray(works) ? works.filter((work): work is CodeWork => Array.isArray(work?.turns) && Array.isArray(work?.files)) : [];
  } catch {
    return [];
  }
}

/** Saves the newest works. The oldest ones go when the browser has no more room. */
export function saveCodeWorks(owner: string, works: CodeWork[]): void {
  for (let count = Math.min(works.length, MAX_WORKS); count >= 0; count--) {
    try {
      localStorage.setItem(storageKey(owner), JSON.stringify(works.slice(0, count)));
      return;
    } catch {
      // Not enough room: try again with one less.
    }
  }
}
