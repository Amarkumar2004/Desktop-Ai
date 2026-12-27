import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkManagedDesktopAction, readDesktopPermissions, saveDesktopPermissions } from '../desktopPermissions';

describe('Windows setup permissions', () => {
  let dataDir: string;
  let workspace: string;

  beforeEach(() => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'susi-permission-test-'));
    workspace = path.join(dataDir, 'workspace');
    fs.mkdirSync(workspace);
    fs.writeFileSync(path.join(workspace, 'readme.txt'), 'workspace');
    fs.writeFileSync(path.join(dataDir, 'other.txt'), 'outside');
    vi.stubEnv('SUSI_DESKTOP_DATA_DIR', dataDir);
    vi.stubEnv('SUSI_MANAGED_DESKTOP', '1');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  it('blocks desktop actions until the user opts in', () => {
    expect(checkManagedDesktopAction('OPEN_APP', {}).allowed).toBe(false);
    expect(checkManagedDesktopAction('SYSTEM_INFO', {}).allowed).toBe(true);
  });

  it('loads existing saved permissions with the new categories off', () => {
    fs.writeFileSync(path.join(dataDir, 'desktop-permissions.json'), JSON.stringify({
      enabled: true, apps: true, media: false, clipboard: false, screen: true, workspace,
    }));
    expect(readDesktopPermissions()).toMatchObject({
      enabled: true, apps: true, screen: true, input: false, fileAccess: false, sensitive: false,
    });
  });

  it('applies selected categories and limits file reads to the selected folder', () => {
    saveDesktopPermissions({ enabled: true, apps: true, media: false, clipboard: false, screen: false, workspace });
    expect(checkManagedDesktopAction('OPEN_APP', {}).allowed).toBe(true);
    expect(checkManagedDesktopAction('VOLUME_CONTROL', {}).allowed).toBe(false);
    expect(checkManagedDesktopAction('READ_FILE', { path: 'readme.txt' }).allowed).toBe(true);
    expect(checkManagedDesktopAction('READ_FILE', { path: '../other.txt' }).allowed).toBe(false);
    expect(checkManagedDesktopAction('DELETE_FILE', { path: 'readme.txt' }).allowed).toBe(false);
  });

  it('revokes all saved permissions when the user selects No', () => {
    const prior = { enabled: true, apps: true, media: true, clipboard: true, screen: true, workspace };
    saveDesktopPermissions(prior);
    saveDesktopPermissions({ ...prior, enabled: false });
    expect(readDesktopPermissions()).toMatchObject({ enabled: false, apps: false, workspace: null });
  });
});
