import { beforeEach, describe, expect, it, vi } from 'vitest';
import { codeHistory, codePrompt, loadCodeWorks, mergeFiles, readAddedFile, readCodeAnswer, saveCodeWorks, type CodeTurn, type CodeWork } from '../codeHelper';

const block = (path: string, content: string) => `=== FILE: ${path} ===\n${content}\n=== END FILE ===`;

describe('reading an answer', () => {
  it('separates the words from the files', () => {
    const answer = readCodeAnswer(`Yeh ek counter hai.\n\n${block('index.html', '<h1>Hi</h1>')}\n\n${block('js/app.js', 'let n = 0;')}\n\nIndex.html kholein.`, 'write');
    expect(answer.files).toEqual([{ path: 'index.html', content: '<h1>Hi</h1>\n' }, { path: 'js/app.js', content: 'let n = 0;\n' }]);
    expect(answer.text).toBe('Yeh ek counter hai.\n\nIndex.html kholein.');
    expect(answer.unfinished).toBeUndefined();
  });

  it('knows the file that is still being written', () => {
    const answer = readCodeAnswer(`Here it is.\n${block('style.css', 'body {}')}\n=== FILE: script.js ===\nlet n =`, 'write');
    expect(answer.unfinished).toBe('script.js');
    expect(answer.files.map((file) => file.path)).toEqual(['style.css', 'script.js']);
    expect(answer.text).toBe('Here it is.');
  });

  it('names code that came in a Markdown block, and leaves short commands in the text', () => {
    const answer = readCodeAnswer('Sorts photos.\n\n```python\nimport os\nfor name in os.listdir():\n    print(name)\n```\n\nStart it:\n\n```bash\npython main.py\n```', 'write');
    expect(answer.files).toEqual([{ path: 'main.py', content: 'import os\nfor name in os.listdir():\n    print(name)\n' }]);
    expect(answer.text).toContain('python main.py');
    expect(answer.text).not.toContain('import os');
  });

  it('makes no file out of an example in an explanation', () => {
    const answer = readCodeAnswer('It adds one:\n\n```js\nn += 1;\nshow(n);\nsave(n);\n```', 'explain');
    expect(answer.files).toEqual([]);
    expect(answer.text).toContain('n += 1;');
  });

  it('refuses a path outside the project', () => {
    expect(readCodeAnswer(block('../../evil.js', 'alert(1)'), 'write').files).toEqual([]);
  });
});

describe('asking', () => {
  const turn = (changes: Partial<CodeTurn>): CodeTurn => ({ id: '1', kind: 'write', request: 'Make a page', answer: 'Done.', written: ['index.html'], ...changes });

  it('sends the files as they are now', () => {
    const prompt = codePrompt('fix', ' The button does nothing ', [{ path: 'script.js', content: 'let a;\n' }]);
    expect(prompt).toContain('Request:\nThe button does nothing');
    expect(prompt).toContain(block('script.js', 'let a;'));
  });

  it('remembers what was said, without turns that failed', () => {
    expect(codeHistory([turn({}), turn({ request: 'Broken', answer: '', written: [] })])).toEqual([
      { role: 'user', content: 'Make a page' },
      { role: 'assistant', content: 'Done.\n\n(I wrote index.html.)' },
    ]);
  });

  it('replaces changed files and keeps the others', () => {
    expect(mergeFiles([{ path: 'a.js', content: '1' }, { path: 'b.js', content: '2' }], [{ path: 'b.js', content: '3' }, { path: 'c.js', content: '4' }])).toEqual([
      { path: 'a.js', content: '1' }, { path: 'b.js', content: '3' }, { path: 'c.js', content: '4' },
    ]);
  });
});

describe('a file from the computer', () => {
  it('gets a name that works in a project', async () => {
    expect(await readAddedFile(new File(['x = 1'], 'mera code (1).py'))).toEqual({ path: 'mera-code-1-.py', content: 'x = 1' });
    expect((await readAddedFile(new File(['A=1'], '.env')))?.path).toBe('env.txt');
  });

  it('is refused when it is no text or too large', async () => {
    expect(await readAddedFile(new File([new Uint8Array([137, 80, 78, 71, 0, 1])], 'photo.png'))).toBeNull();
    expect(await readAddedFile(new File(['x'.repeat(400_001)], 'big.txt'))).toBeNull();
  });
});

describe('earlier work', () => {
  const work = (id: string, content = ''): CodeWork => ({ id, title: id, updatedAt: 1, turns: [], files: [{ path: 'a.txt', content }] });
  let store: Map<string, string>;
  beforeEach(() => {
    store = new Map();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => { if (value.length > 5_000) throw new DOMException('full', 'QuotaExceededError'); store.set(key, value); },
    });
  });

  it('belongs to one account', () => {
    saveCodeWorks('one', [work('a')]);
    expect(loadCodeWorks('one').map(({ id }) => id)).toEqual(['a']);
    expect(loadCodeWorks('two')).toEqual([]);
  });

  it('drops the oldest when there is no more room', () => {
    saveCodeWorks('one', [work('new', 'x'.repeat(3_000)), work('old', 'x'.repeat(3_000))]);
    expect(loadCodeWorks('one').map(({ id }) => id)).toEqual(['new']);
  });

  it('is empty when the stored text is damaged', () => {
    store.set('susi_code_works_v1:one', '{oops');
    expect(loadCodeWorks('one')).toEqual([]);
  });
});
