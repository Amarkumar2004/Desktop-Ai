'use client';

import type { DesktopPermissions } from '@/backend/services/desktopPermissions';
import { pcPermissionLabels } from '@/lib/desktop/pcControlQueue';

export const PC_ACTIONS = [
  ['apps', 'Open and close apps, open web pages'],
  ['media', 'Volume and media playback'],
  ['clipboard', 'Read and write the clipboard'],
  ['screen', 'Move windows, take screenshots, lock the PC'],
  ['input', pcPermissionLabels.input],
  ['fileAccess', 'Find, open and read files'],
  ['sensitive', `${pcPermissionLabels.sensitive}. SUSI asks every time`],
] as const;

/** Every action that is not ticked stays impossible. */
export default function PcControlStep({ permissions, busy, onChange }: {
  permissions: DesktopPermissions;
  busy: boolean;
  onChange: (permissions: DesktopPermissions) => void;
}) {
  const turnOn = (enabled: boolean) => onChange({
    ...permissions, enabled,
    // A first yes means the harmless everyday actions. The rest is ticked by hand.
    ...(enabled && !PC_ACTIONS.some(([id]) => permissions[id]) ? { apps: true, media: true } : {}),
  });
  return (
    <div className="space-y-4">
      <div role="radiogroup" aria-label="Control of this PC" className="grid gap-3 sm:grid-cols-2">
        {([[true, 'Yes, but only what I allow', 'You choose the actions below.'], [false, 'No', 'SUSI answers and builds, but does nothing on this PC.']] as const).map(([value, title, text]) => (
          <label key={title} className={`cursor-pointer rounded-2xl border p-4 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-amber-500 ${permissions.enabled === value ? 'border-amber-500 bg-amber-50' : 'border-stone-200 hover:border-stone-300'}`}>
            <input type="radio" name="pc-control" className="sr-only" checked={permissions.enabled === value} disabled={busy} onChange={() => turnOn(value)} />
            <span className="block text-sm font-bold text-stone-900">{title}</span>
            <span className="block text-sm text-stone-700">{text}</span>
          </label>
        ))}
      </div>
      {permissions.enabled && (
        <fieldset disabled={busy} className="space-y-2.5 rounded-2xl border border-stone-200 p-4">
          <legend className="px-1 text-sm font-bold text-stone-900">SUSI may</legend>
          {PC_ACTIONS.map(([id, label]) => (
            <label key={id} className="flex items-center gap-2.5 text-sm text-stone-800">
              <input type="checkbox" checked={permissions[id]} onChange={(event) => onChange({ ...permissions, [id]: event.target.checked })} className="h-4 w-4 accent-amber-600" /> {label}
            </label>
          ))}
          {permissions.fileAccess && (
            <label className="block pt-1 text-sm font-semibold text-stone-800">The folder whose files SUSI may read
              <input type="text" placeholder="D:\Projects\MyApp" value={permissions.workspace ?? ''} onChange={(event) => onChange({ ...permissions, workspace: event.target.value })}
                className="mt-1 block w-full rounded-xl border border-stone-300 bg-white px-3 py-2 font-normal" />
            </label>
          )}
        </fieldset>
      )}
    </div>
  );
}
