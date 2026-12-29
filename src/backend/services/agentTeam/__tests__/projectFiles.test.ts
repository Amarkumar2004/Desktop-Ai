import { describe, expect, it } from 'vitest';
import type { ProjectFile } from '@/lib/agentTeam/types';
import { checkProjectFiles } from '../projectChecks';
import { cleanProjectPath, looksCutOff, parseFileBlocks, parseSingleFile, readCorrection } from '../projectFiles';
import { joinParts, pointlessSteps, tidyBlueprint, unknownTargets, withoutPointlessSteps } from '../teamPhases';

const page = (body: string, head = '') => `<!DOCTYPE html>\n<html lang="en"><head><meta name="viewport" content="width=device-width"><title>Shop</title><link rel="stylesheet" href="styles.css"><script src="script.js" defer></script>${head}</head><body>${body}</body></html>\n`;
const project = (html: string, js = 'document.getElementById("go").focus();', css = 'body { color: black; }'): ProjectFile[] => [
  { path: 'index.html', content: html }, { path: 'script.js', content: js }, { path: 'styles.css', content: css },
];
const failed = (files: ProjectFile[], studiedText?: string[]) => checkProjectFiles(files, { deliverable: 'website', studiedText })
  .filter((check) => check.status === 'failed').map((check) => check.id);

describe('corrections by the AI', () => {
  const css = '.card {\n  color: gray;\n  width: 480px;\n}\n.note {\n  color: gray;\n}\n';
  const html = page('<main>\n    <ul>\n      <li>One</li>\n      <li>Two</li>\n    </ul>\n  </main>');
  const files = new Map([['styles.css', css], ['index.html', html]]);
  const change = (path: string, ...pairs: Array<[string, string]>) => `=== CHANGE: ${path} ===\n${pairs.map(([before, after]) => `<<<<<<< SEARCH\n${before}\n=======\n${after}\n>>>>>>> REPLACE`).join('\n')}\n=== END CHANGE ===`;

  it('replaces only the lines that change, in several places', () => {
    const { files: changed, missed } = readCorrection(`Here:\n${change('styles.css', ['  width: 480px;', '  max-width: 100%;'], ['.note {\n  color: gray;', '.note {\n  color: #444;'])}`, files, 'website');
    expect(missed).toEqual([]);
    expect(changed).toEqual([{ path: 'styles.css', content: '.card {\n  color: gray;\n  max-width: 100%;\n}\n.note {\n  color: #444;\n}\n' }]);
  });

  it('gives lines their indentation back when the model lost it', () => {
    const { files: [changed] } = readCorrection(change('index.html', ['<li>Two</li>\n</ul>', '<li>Two</li>\n<li>Three</li>\n</ul>']), files, 'website');
    expect(changed.content).toContain('\n      <li>One</li>\n      <li>Two</li>\n      <li>Three</li>\n');
  });

  it('says what it could not use, and keeps the rest', () => {
    const { files: changed, missed } = readCorrection([
      change('styles.css', ['  color: gray;', '  color: black;'], ['  height: 3px;', '  height: 4px;'], ['  width: 480px;', '  width: 100%;']),
      change('other.css', ['a', 'b']), '=== CHANGE: index.html ===\n<<<<<<< OLD\n<li>One</li>\n=======\n<li>1',
    ].join('\n'), files, 'website');
    expect(changed.map((file) => file.path)).toEqual(['styles.css']);
    expect(changed[0].content).toContain('  width: 100%;');
    expect(missed).toEqual([
      { path: 'styles.css', problem: 'these lines are in the file 2 times: color: gray;' },
      { path: 'styles.css', problem: 'these lines are not in the file: height: 3px;' },
      { path: 'other.css', problem: 'there is no such file' }, { path: 'index.html', problem: 'a change without its end' },
    ]);
  });

  it('understands the marker lines when a small model garbled them', () => {
    // An answer of a real model: a first marker full of other characters, short ones, and one without its end.
    const answer = [
      '=== CHANGE: styles.css ===', '<<<<:\uFE18\u4917 \uF216\uDB95>', '<<<<', '  width: 480px;', '=======', '  max-width: 100%;', '>>>>>>> NEW',
      '<<<<', '.note {', '  color: gray;', '=======', '.note {', '  color: #444;', '=== END CHANGE ===',
    ].join('\n');
    expect(readCorrection(answer, files, 'website')).toEqual({
      files: [{ path: 'styles.css', content: '.card {\n  color: gray;\n  max-width: 100%;\n}\n.note {\n  color: #444;\n}\n' }], missed: [],
    });
    expect(readCorrection('=== CHANGE: styles.css ===\n<<<<<<< SEARCH\n  width: 480px;\n>>>>>>> REPLACE\n=== END CHANGE ===', files, 'website'))
      .toEqual({ files: [], missed: [{ path: 'styles.css', problem: 'a change without its end' }] });
  });

  it('takes complete files too, but never one that lost most of its content', () => {
    const whole = readCorrection(`=== FILE: styles.css ===\n${css}.new { color: red; }\n=== END FILE ===\n=== FILE: about.html ===\n${html}\n=== END FILE ===`, files, 'website');
    expect(whole).toMatchObject({ files: [{ path: 'styles.css' }, { path: 'about.html' }], missed: [] });
    expect(readCorrection('=== FILE: styles.css ===\n.card { width: 100%; }\n=== END FILE ===', files, 'website')).toEqual({ files: [], missed: [{ path: 'styles.css', problem: 'the file was not complete' }] });
    expect(readCorrection('Nothing to do.', files, 'website')).toEqual({ files: [], missed: [] });
  });
});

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

  it('finds steps that type into something that is no field', () => {
    const files = new Map([
      ['index.html', '<h1 id="main-title" class="title big">Tea</h1><input class="search big" id="find"><div id="note" contenteditable="true"></div><p data-id="made"></p>'],
      ['script.js', 'box.innerHTML = `<select id="size"></select><li class="row">${name}</li>`; made.id = "made";'],
    ]);
    const steps = (target: string) => pointlessSteps({ id: 'T', requirementId: 'R1', name: '', page: 'index.html', steps: [{ do: 'type', target, value: 'x' }, { expect: 'text', target, value: 'x' }] }, files).length;
    for (const heading of ['#main-title', '.title', 'main .row', 'h1.title']) expect(steps(heading), heading).toBe(1);
    for (const field of ['#find', '.search', '.big', '#note', '#size', '#made', '#nowhere', 'input', '.title input', '[name="a"]']) expect(steps(field), field).toBe(0);
  });

  it('keeps the rest of a test without such steps', () => {
    const files = new Map([['index.html', '<h1 id="title">Tea</h1><button id="add">Add</button><ul id="menu"></ul>']]);
    const test = (steps: Parameters<typeof withoutPointlessSteps>[0]['steps']) => withoutPointlessSteps({ id: 'T', requirementId: 'R1', name: '', page: 'index.html', steps }, files).steps;
    const good = [{ do: 'click' as const, target: '#add' }, { expect: 'text' as const, target: '#menu', value: 'Masala chai' }];
    expect(test(good)).toEqual(good);
    expect(test([{ do: 'type', target: '#title', value: 'Asha Test' }, ...good, { expect: 'text', target: '#menu', value: 'asha test' }, { expect: 'visible', target: 'li:contains("Asha Test")' }])).toEqual(good);
  });
});
