import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';

export const desktopPermissionsSchema = z.object({
  enabled: z.boolean(),
  apps: z.boolean(),
  media: z.boolean(),
  clipboard: z.boolean(),
  screen: z.boolean(),
  input: z.boolean().default(false),
  fileAccess: z.boolean().default(false),
  sensitive: z.boolean().default(false),
  workspace: z.string().trim().max(1024).nullable(),
});

export type DesktopPermissions = z.infer<typeof desktopPermissionsSchema>;

const disabled: DesktopPermissions = {
  enabled: false, apps: false, media: false, clipboard: false, screen: false,
  input: false, fileAccess: false, sensitive: false, workspace: null,
};

const settingsPath = () => path.join(process.env.SUSI_DESKTOP_DATA_DIR ||
  path.join(process.env.LOCALAPPDATA || os.homedir(), '.susi'), 'desktop-permissions.json');

export function readDesktopPermissions(): DesktopPermissions {
  try {
    return desktopPermissionsSchema.parse(JSON.parse(fs.readFileSync(settingsPath(), 'utf8')));
  } catch {
    return disabled;
  }
}

export function saveDesktopPermissions(input: z.input<typeof desktopPermissionsSchema>): DesktopPermissions {
  const settings = input.enabled ? { ...desktopPermissionsSchema.parse(input), workspace: null } : disabled;
  if (input.enabled && input.workspace) {
    if (!path.isAbsolute(input.workspace)) throw new Error('Choose an absolute workspace folder.');
    const directory = fs.realpathSync(input.workspace);
    if (path.parse(directory).root === directory || !fs.statSync(directory).isDirectory()) {
      throw new Error('Choose a workspace folder inside a drive.');
    }
    settings.workspace = directory;
  }

  const target = settingsPath();
  const temporary = `${target}.${randomUUID()}.tmp`;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  try {
    fs.writeFileSync(temporary, JSON.stringify(settings), { flag: 'wx' });
    fs.renameSync(temporary, target);
  } finally {
    fs.rmSync(temporary, { force: true });
  }
  return settings;
}

const groupByAction: Record<string, 'apps' | 'media' | 'clipboard' | 'screen'> = {
  OPEN_APP: 'apps', CLOSE_APP: 'apps', OPEN_URL: 'apps', BROWSER_ACTION: 'apps', BROWSE_WEB: 'apps',
  VOLUME_CONTROL: 'media', MEDIA_CONTROL: 'media', CLIPBOARD_ACTION: 'clipboard',
  WINDOW_CONTROL: 'screen', TAKE_SCREENSHOT: 'screen', POWER_CONTROL: 'screen',
};

export function checkManagedDesktopAction(
  action: string,
  payload: Record<string, unknown>,
): { allowed: boolean; reason?: string; workspace?: string } {
  if (process.env.SUSI_MANAGED_DESKTOP !== '1' || action === 'SYSTEM_INFO') return { allowed: true };
  const permissions = readDesktopPermissions();
  if (!permissions.enabled) return { allowed: false, reason: 'PC control is turned off in Desktop Setup.' };

  const group = groupByAction[action];
  if (group) {
    if (action === 'POWER_CONTROL' && payload.action !== 'lock') {
      return { allowed: false, reason: 'Only workstation locking is available from SUSI.' };
    }
    return { allowed: permissions[group], reason: 'Enable this action category in Desktop Setup.' };
  }

  if (['GET_FILE_INFO', 'READ_FILE', 'INSPECT_FILE'].includes(action) && permissions.workspace) {
    const target = String(payload.path || payload.filename || '');
    if (!target) return { allowed: false, reason: 'Choose a file inside the approved workspace.' };
    try {
      const resolved = fs.realpathSync(path.resolve(permissions.workspace, target));
      const relative = path.relative(permissions.workspace, resolved);
      if (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)) {
        return { allowed: true, workspace: permissions.workspace };
      }
    } catch {}
    return { allowed: false, reason: 'The file is outside the approved workspace or unavailable.' };
  }

  return { allowed: false, reason: 'This action is unavailable under the current desktop permissions.' };
}
