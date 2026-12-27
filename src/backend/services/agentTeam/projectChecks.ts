/** Checks that need only the files. What the page really does is tested in the browser afterwards. */
import { analyzeGeneratedArtifacts } from '@/backend/services/artifactStaticAnalysisService';
import { resolveLocal } from '@/lib/agentTeam/previewDocument';
import type { ProjectFile, TeamCheck, TeamDeliverable } from '@/lib/agentTeam/types';
import { plainText } from './pageReader';
import { fileType, looksCutOff, runsInBrowser } from './projectFiles';

const COPY_LENGTH = 9;

function result(id: string, title: string, problems: string[], severity: TeamCheck['severity'] = 'error'): TeamCheck {
  return {
    id: `code-${id}`,
    title,
    source: 'code',
    severity,
    status: problems.length ? 'failed' : 'passed',
    ...(problems.length ? { detail: problems.slice(0, 6).join(' ').slice(0, 900) } : {}),
  };
}

function cssProblem(css: string): string | null {
  const code = css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g, '""');
  let depth = 0;
  for (const char of code) {
    if (char === '{') depth++;
    if (char === '}' && --depth < 0) return 'has a closing } without an opening {.';
  }
  return depth ? `is missing ${depth} closing }.` : null;
}

function inlineScripts(html: string): string[] {
  return [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
    .filter(([, attributes, code]) => !/\bsrc\s*=/i.test(attributes) && code.trim()
      && !/type\s*=\s*["'](?!module|text\/javascript|application\/javascript)/i.test(attributes))
    .map((match) => match[2]);
}

function shingles(text: string): Set<string> {
  const words = text.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
  const found = new Set<string>();
  for (let index = 0; index + COPY_LENGTH <= words.length; index++) found.add(words.slice(index, index + COPY_LENGTH).join(' '));
  return found;
}

/** Finds a sentence that also appears on one of the websites the helpers read. */
export function copiedSentence(files: ProjectFile[], studied: string[]): string | null {
  if (!studied.length) return null;
  const own = shingles(files.filter((file) => fileType(file.path) === 'html')
    .map((file) => plainText(file.content.replace(/<(script|style|svg)\b[\s\S]*?<\/\1>/gi, ' '))).join(' . '));
  if (!own.size) return null;
  for (const page of studied) {
    for (const phrase of shingles(page)) if (own.has(phrase)) return phrase;
  }
  return null;
}

export function checkProjectFiles(
  files: ProjectFile[],
  options: { deliverable: TeamDeliverable | null; studiedText?: string[] },
): TeamCheck[] {
  const checks: TeamCheck[] = [];
  const paths = new Set(files.map((file) => file.path));
  const ofType = (...types: string[]) => files.filter((file) => types.includes(fileType(file.path)));
  const html = ofType('html');
  const css = ofType('css');
  const scripts = ofType('js', 'mjs', 'ts', 'tsx', 'jsx');

  checks.push(result('complete', 'Every file is complete', files
    .filter((file) => looksCutOff(file.path, file.content)).map((file) => `${file.path} stops before it is finished.`)));

  const syntax = analyzeGeneratedArtifacts([
    ...scripts.map((file) => ({ filename: file.path, content: file.content })),
    ...ofType('json', 'webmanifest').map((file) => ({ filename: file.path, content: file.content, language: 'json' })),
    ...html.flatMap((file) => inlineScripts(file.content).map((content, index) => ({ filename: `${file.path} script ${index + 1}.js`, content }))),
  ]).diagnostics.filter((entry) => entry.severity === 'error');
  checks.push(result('syntax', 'Code has no syntax errors', [
    ...syntax.map((entry) => `${entry.file}${entry.line ? ` line ${entry.line}` : ''}: ${entry.message}`),
    ...css.flatMap((file) => { const problem = cssProblem(file.content); return problem ? [`${file.path} ${problem}`] : []; }),
  ]));

  const unfinished = files.flatMap((file) => {
    const match = file.content.match(/lorem ipsum|\bTODO\b|\bFIXME\b|your code here|rest of (?:the )?(?:code|file)|\/\/ \.\.\.|\/\* \.\.\. \*\//i);
    return match ? [`${file.path} still contains "${match[0]}".`] : [];
  });
  checks.push(result('unfinished', 'No unfinished parts', unfinished));

  if (!runsInBrowser(options.deliverable)) return checks;

  checks.unshift(result('entry', 'The project opens from index.html', paths.has('index.html') ? [] : ['index.html is missing.']));

  const missing: string[] = [];
  const remote: string[] = [];
  const look = (from: string, reference: string) => {
    const target = resolveLocal(from, reference);
    if (target && !paths.has(target)) missing.push(`${from} uses ${reference}, which does not exist.`);
  };
  for (const page of html) {
    const markup = page.content.replace(/<!--[\s\S]*?-->/g, '');
    for (const [, name, attributes] of markup.matchAll(/<(script|link|img|a|source|video|audio|iframe)\b([^>]*)>/gi)) {
      const reference = attributes.match(/\b(?:src|href)\s*=\s*["']([^"']*)["']/i)?.[1];
      if (!reference || /^(?:mailto|tel|data|blob|javascript|sms):/i.test(reference)) continue;
      const external = /^(?:https?:)?\/\//i.test(reference);
      const tag = name.toLowerCase();
      if (!external) look(page.path, reference);
      else if (tag === 'link' && /^https:\/\/fonts\.(?:googleapis|gstatic)\.com/i.test(reference)) continue;
      else if (tag !== 'a') remote.push(`${page.path} loads ${reference.slice(0, 90)} from the internet.`);
    }
  }
  for (const sheet of css) {
    for (const [, reference] of sheet.content.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/gi)) {
      if (/^(?:data:|#)/i.test(reference)) continue;
      if (/^(?:https?:)?\/\//i.test(reference)) {
        if (!/^https:\/\/fonts\.(?:googleapis|gstatic)\.com/i.test(reference)) remote.push(`${sheet.path} loads ${reference.slice(0, 90)} from the internet.`);
      } else look(sheet.path, reference);
    }
  }
  checks.push(result('links', 'Pages, styles and scripts are linked correctly', [...new Set(missing)]));
  checks.push(result('offline', 'Nothing depends on another website', [...new Set(remote)]));

  const markup = [...html, ...scripts].map((file) => file.content).join('\n');
  const known = new Set([...markup.matchAll(/\bid\s*=\s*\\?["'`]([\w-]+)\\?["'`]|\bid\s*:\s*["'`]([\w-]+)["'`]|setAttribute\(\s*["'`]id["'`]\s*,\s*["'`]([\w-]+)/g)].map((match) => match[1] ?? match[2] ?? match[3]));
  const dynamicIds = /\bid\s*=\s*\\?["'`][^"'`]*\$\{|\.id\s*=\s*(?!["'`][\w-]+["'`]\s*[;,)\n])/.test(markup);
  const wanted = new Set(scripts.concat(html.flatMap((file) => inlineScripts(file.content).map((content) => ({ path: file.path, content }))))
    .flatMap((file) => [...file.content.matchAll(/getElementById\(\s*["'`]([\w-]+)["'`]\s*\)|querySelector(?:All)?\(\s*["'`]#([\w-]+)["'`]\s*\)/g)].map((match) => match[1] ?? match[2])));
  const unknown = [...wanted].filter((id) => !known.has(id));
  checks.push(result('ids', 'Scripts find the parts of the page they use', unknown.map((id) => `The script looks for #${id}, but no page has it.`), dynamicIds ? 'warning' : 'error'));

  checks.push(result('page-info', 'Pages work on phones and say what they are', html.flatMap((page) => {
    const problems: string[] = [];
    if (!/^\s*<!doctype html>/i.test(page.content)) problems.push('<!DOCTYPE html>');
    if (!/<html[^>]+\blang\s*=/i.test(page.content)) problems.push('a lang on <html>');
    if (!/<meta[^>]+name\s*=\s*["']viewport["']/i.test(page.content)) problems.push('a viewport meta tag');
    if (!/<title>\s*\S[\s\S]*?<\/title>/i.test(page.content)) problems.push('a title');
    return problems.length ? [`${page.path} is missing ${problems.join(', ')}.`] : [];
  })));

  if (options.studiedText?.length) {
    const copied = copiedSentence(files, options.studiedText);
    checks.push(result('original', 'No sentence is copied from the studied websites', copied ? [`"${copied}" also appears on a website the helpers read. Write it in new words.`] : []));
  }
  return checks;
}
