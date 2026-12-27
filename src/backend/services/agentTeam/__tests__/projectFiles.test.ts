import { describe, expect, it } from 'vitest';
import type { ProjectFile } from '@/lib/agentTeam/types';
import { checkProjectFiles } from '../projectChecks';
import { cleanProjectPath, looksCutOff, parseFileBlocks, parseSingleFile } from '../projectFiles';
import { joinParts, tidyBlueprint, unknownTargets } from '../teamPhases';

const page = (body: string, head = '') => `<!DOCTYPE html>\n<html lang="en"><head><meta name="viewport" content="width=device-width"><title>Shop</title><link rel="stylesheet" href="styles.css"><script src="script.js" defer></script>${head}</head><body>${body}</body></html>\n`;
const project = (html: string, js = 'document.getElementById("go").focus();', css = 'body { color: black; }'): ProjectFile[] => [
  { path: 'index.html', content: html }, { path: 'script.js', content: js }, { path: 'styles.css', content: css },
];
const failed = (files: ProjectFile[], studiedText?: string[]) => checkProjectFiles(files, { deliverable: 'website', studiedText })
  .filter((check) => check.status === 'failed').map((check) => check.id);

describe('files written by the AI', () => {
  it('keeps every file inside the project', () => {
    expect(cleanProjectPath('./css/main.css', 'website')).toBe('css/main.css');
    expect(cleanProjectPath('/index.html', 'website')).toBe('index.html');
    for (const path of ['../outside.js', 'a/../../b.js', 'C:\\Windows\\x.js', '.env', 'node_modules/x.js', 'run.exe', 'a b.js', 'server.py', '']) {
      expect(cleanProjectPath(path, 'website'), path).toBeNull();
    }
    expect(cleanProjectPath('src/main.py', 'code')).toBe('src/main.py');
  });

  it('reads several files, with and without code fences', () => {
    const { files, unfinished } = parseFileBlocks('Here it is:\n=== FILE: index.html ===\n```html\n<p>1</p>\n```\n=== END FILE ===\n=== FILE: script.js ===\nlet a = `=== b`;\n=== END FILE ===\n=== FILE: styles.css ===\nbody {', 'website');
    expect(files.map((file) => [file.path, file.content])).toEqual([['index.html', '<p>1</p>\n'], ['script.js', 'let a = `=== b`;\n'], ['styles.css', 'body {\n']]);
    expect(unfinished).toEqual(['styles.css']);
  });

  it('finds a single file whatever the model wrapped around it', () => {
    expect(parseSingleFile('Sure!\n```html\n<!DOCTYPE html>\n<html></html>\n```\nEnjoy', 'index.html', 'website')).toBe('<!DOCTYPE html>\n<html></html>\n');
    expect(parseSingleFile('=== FILE: styles.css ===\nbody{}\n=== END FILE ===', 'styles.css', 'website')).toBe('body{}\n');
    expect(parseSingleFile('# Title\n```sh\nnpm start\n```\nMore', 'README.md', 'code')).toBe('# Title\n```sh\nnpm start\n```\nMore\n');
  });

  it('notices a file that stopped in the middle and joins the rest without repeating', () => {
    expect(looksCutOff('index.html', '<html><body>')).toBe(true);
    expect(looksCutOff('styles.css', 'a { b: c; }\nd {')).toBe(true);
    expect(looksCutOff('styles.css', 'a { b: c; }')).toBe(false);
    expect(joinParts('const total = items.length', 'l = items.length + 1;')).toBe('const total = items.length + 1;');
    expect(joinParts('abc', 'def')).toBe('abcdef');
  });

  it('puts the files of a web project in writing order', () => {
    const blueprint = { ids: [], behaviour: [], samples: [], files: [{ path: 'app/main.js', purpose: 'Logic' }, { path: 'about.html', purpose: 'About' }, { path: 'theme.css', purpose: 'Look' }, { path: '../../x.html', purpose: 'Bad' }] };
    expect(tidyBlueprint(blueprint, { deliverable: 'website', title: 'Shop' }).files).toEqual([
      { path: 'index.html', purpose: 'The main page of Shop.' }, { path: 'about.html', purpose: 'About' }, { path: 'script.js', purpose: 'Logic' }, { path: 'styles.css', purpose: 'Look' },
    ]);
  });
});

describe('checks that need only the files', () => {
  it('accepts a sound project', () => {
    expect(failed(project(page('<button id="go">Go</button><a href="https://example.org">More</a>', '<link href="https://fonts.googleapis.com/css2?family=Inter" rel="stylesheet">')))).toEqual([]);
  });

  it.each([
    ['a missing file', project(page('<button id="go">Go</button><a href="menu.html">Menu</a>')), 'code-links'],
    ['something loaded from another website', project(page('<button id="go">Go</button><img src="https://cdn.example.org/a.png" alt="">')), 'code-offline'],
    ['an id that does not exist', project(page('<p>Nothing</p>')), 'code-ids'],
    ['broken JavaScript', project(page('<button id="go">Go</button>'), 'document.getElementById("go").onclick = () => {'), 'code-syntax'],
    ['broken CSS', project(page('<button id="go">Go</button>'), undefined, 'a { } }'), 'code-syntax'],
    ['a page without a title', project(page('<button id="go">Go</button>').replace(/<title>.*<\/title>/, '')), 'code-page-info'],
    ['unfinished code', project(page('<button id="go">Go</button>'), '// TODO: write this\ndocument.getElementById("go");'), 'code-unfinished'],
  ])('finds %s', (_name, files, id) => {
    expect(failed(files)).toContain(id);
  });

  it('finds a sentence copied from a studied website', () => {
    const files = project(page('<button id="go">Go</button><p>Our bread rests for forty eight hours before it meets the oven.</p>'));
    expect(failed(files, ['About us. Our bread rests for forty eight hours before it meets the hot stone.'])).toContain('code-original');
    expect(failed(files, ['We sell bread, cakes and coffee every day.'])).toEqual([]);
  });

  it('refuses tests that use names the code does not contain', () => {
    const files = new Map([['index.html', '<div id="list" class="card big"></div>']]);
    const test = (target: string) => unknownTargets({ id: 'T', requirementId: 'R1', name: '', page: 'index.html', steps: [{ expect: 'visible', target }] }, files);
    expect(test('#list .card:has-text("a.b")')).toEqual([]);
    expect(test('[data-x="#none"] #list')).toEqual([]);
    expect(test('#other .big')).toEqual(['#other']);
  });
});
