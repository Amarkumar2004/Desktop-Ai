import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// No test may start or end a real program.
const spawn = vi.hoisted(() => vi.fn());
vi.mock('child_process', async (original) => {
  const real = await original<typeof import('child_process')>();
  return { ...real, default: { ...real, spawn }, spawn };
});

import { createDesktopSession, getBootstrapToken } from '@/lib/security/desktopAuth';
import { POST } from '../route';

let caller = 0;
let token = '';

function ask(actionType: string, payload: Record<string, unknown> = {}, headers: Record<string, string> = {}, from = `10.0.0.${++caller}`) {
  return POST(new NextRequest('http://localhost:3000/api/local/action', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-forwarded-for': from,
      'x-susi-desktop-auth': token,
      'x-susi-timestamp': String(Date.now()),
      'x-susi-nonce': crypto.randomUUID(),
      ...headers,
    },
    body: JSON.stringify({ actionType, payload }),
  }));
}

describe('PC actions', () => {
  let folder: string;

  beforeEach(() => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), 'susi-action-test-'));
    vi.stubEnv('SUSI_DESKTOP_DATA_DIR', folder);
    vi.stubEnv('SUSI_MANAGED_DESKTOP', '');
    token = createDesktopSession(getBootstrapToken()).session!.token;
    spawn.mockReset().mockImplementation(() => {
      const child = Object.assign(new EventEmitter(), { unref: vi.fn(), stderr: new EventEmitter(), stdout: new EventEmitter() });
      setTimeout(() => child.emit('close', 0), 0);
      return child;
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    fs.rmSync(folder, { recursive: true, force: true });
  });

  it('refuses callers without a desktop session', async () => {
    const response = await ask('OPEN_APP', { appName: 'notepad' }, { 'x-susi-desktop-auth': 'wrong' });
    expect(response.status).toBe(401);
    expect(spawn).not.toHaveBeenCalled();
  });

  it('refuses other websites', async () => {
    expect((await ask('SYSTEM_INFO', {}, { 'sec-fetch-site': 'cross-site' })).status).toBe(403);
    expect((await ask('SYSTEM_INFO', {}, { origin: 'https://evil.example' })).status).toBe(403);
  });

  it('refuses a request that is sent a second time', async () => {
    const once = { 'x-susi-nonce': 'the-same-nonce-twice' };
    expect((await ask('SYSTEM_INFO', {}, once)).status).toBe(200);
    expect((await ask('SYSTEM_INFO', {}, once)).status).toBe(401);
  });

  it('refuses actions that do not exist, also terminal commands', async () => {
    expect((await ask('EXECUTE_COMMAND', { command: 'whoami' })).status).toBe(400);
    expect(spawn).not.toHaveBeenCalled();
  });

  it('allows sixty requests a minute', async () => {
    for (let i = 0; i < 60; i++) expect((await ask('SYSTEM_INFO', {}, {}, 'busy')).status).toBe(200);
    expect((await ask('SYSTEM_INFO', {}, {}, 'busy')).status).toBe(429);
  });

  it.each(['notepad & calc', 'x|calc', '%comspec%', '"calc', 'a^b', '..\\evil', '*', '/f'])('does not start or end %s', async (appName) => {
    for (const action of ['OPEN_APP', 'CLOSE_APP']) {
      const response = await ask(action, { appName });
      expect(response.status).toBe(400);
      expect((await response.json()).code).toBe('INVALID_APP_NAME');
    }
    expect(spawn).not.toHaveBeenCalled();
  });

  it('does not end programs that Windows needs', async () => {
    expect((await ask('CLOSE_APP', { appName: 'lsass' })).status).toBe(403);
    expect((await ask('CLOSE_APP', { appName: 'explorer.exe' })).status).toBe(403);
    expect(spawn).not.toHaveBeenCalled();
  });

  it.runIf(process.platform === 'win32')('opens a website without a command line that could read its address', async () => {
    const url = 'https://example.com/?a=1&calc';
    expect((await ask('OPEN_URL', { url })).status).toBe(200);
    expect(spawn).toHaveBeenCalledOnce();
    const [program, args] = spawn.mock.calls[0];
    expect(program).toBe('rundll32.exe');
    expect(args).toEqual(['url.dll,FileProtocolHandler', url]);
  });

  it.each(['file:///C:/Windows/win.ini', 'javascript:alert(1)', 'ms-settings:'])('does not open %s', async (url) => {
    expect((await ask('OPEN_URL', { url })).status).toBe(403);
    expect(spawn).not.toHaveBeenCalled();
  });

  it('keeps away from the folders of Windows', async () => {
    for (const action of ['READ_FILE', 'DELETE_FILE', 'CREATE_FILE']) {
      expect((await ask(action, { path: 'C:\\Windows\\System32\\drivers\\etc\\hosts' })).status).toBe(403);
    }
  });

  it('reads a file, but not a very large one', async () => {
    const file = path.join(folder, 'note.txt');
    fs.writeFileSync(file, 'hello');
    expect((await (await ask('READ_FILE', { path: file })).json()).content).toBe('hello');
    fs.writeFileSync(file, Buffer.alloc(2 * 1024 * 1024 + 1));
    expect((await ask('READ_FILE', { path: file })).status).toBe(400);
  });

  describe('in the installed app', () => {
    beforeEach(() => vi.stubEnv('SUSI_MANAGED_DESKTOP', '1'));
    const allow = (workspace: string | null) => fs.writeFileSync(path.join(folder, 'desktop-permissions.json'), JSON.stringify({
      enabled: true, apps: true, media: true, clipboard: true, screen: true, workspace,
    }));

    it.each(['OPEN_APP', 'CLOSE_APP', 'OPEN_URL', 'DELETE_FILE', 'CREATE_FILE', 'POWER_CONTROL', 'TAKE_SCREENSHOT'])('leaves %s to the Windows program, whatever is allowed', async (action) => {
      allow(folder);
      const response = await ask(action, { appName: 'notepad', url: 'https://example.com', path: 'x.txt' });
      expect(response.status).toBe(403);
      expect(spawn).not.toHaveBeenCalled();
    });

    it('reads files only inside the folder that the user chose', async () => {
      const workspace = path.join(folder, 'workspace');
      fs.mkdirSync(workspace);
      fs.writeFileSync(path.join(workspace, 'in.txt'), 'inside');
      fs.writeFileSync(path.join(folder, 'out.txt'), 'outside');
      expect((await ask('READ_FILE', { path: 'in.txt' })).status).toBe(403);
      allow(fs.realpathSync(workspace));
      expect((await (await ask('READ_FILE', { path: 'in.txt' })).json()).content).toBe('inside');
      expect((await ask('READ_FILE', { path: '../out.txt' })).status).toBe(403);
      expect((await ask('READ_FILE', { path: path.join(folder, 'out.txt') })).status).toBe(403);
    });
  });
});
