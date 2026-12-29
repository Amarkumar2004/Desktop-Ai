'use client';

import React, { useEffect, useState } from 'react';
import { Download, X } from 'lucide-react';
import { isNativeDesktop } from '@/lib/desktop/DesktopSetupGate';
import { openLink } from '@/lib/desktop/shell';
import { LOOK_FOR_UPDATE, SETUP_ADDRESS, type DesktopRelease } from '@/lib/desktop/update';
import { useToast } from '@/lib/toast/ToastContext';

const VERSION = process.env.NEXT_PUBLIC_APP_VERSION;
const FIRST_CHECK_MS = 5_000;
const CHECK_EVERY_MS = 6 * 3_600_000;
const LATER_KEY = 'susi-update-later';
const LATER_MS = 3 * 86_400_000;

/** The user does not want to hear about this version for now. */
function isPutOff(version: string): boolean {
  const [name, until] = (localStorage.getItem(LATER_KEY) ?? '').split('|');
  return name === version && Date.now() < Number(until);
}

/** The desktop app cannot replace itself, so it says when there is a newer setup file. */
export default function UpdateNotice() {
  const { success, warning } = useToast();
  const [release, setRelease] = useState<DesktopRelease | null>(null);
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    if (!isNativeDesktop()) return;
    let open = true;
    const look = async (asked: boolean) => {
      let answer: { update: DesktopRelease | null; reached: boolean } = { update: null, reached: false };
      try {
        answer = await (await fetch(`/api/desktop/update${asked ? '?now=1' : ''}`, { cache: 'no-store' })).json();
      } catch {
        // The same as no internet.
      }
      if (!open) return;
      if (answer.update && (asked || !isPutOff(answer.update.version))) setRelease(answer.update);
      else if (asked && answer.reached) success('You have the newest version', `SUSI ${VERSION}`);
      else if (asked) warning('Could not look for a new version', 'Check your internet connection and try again.');
    };
    const asked = () => void look(true);
    const first = setTimeout(look, FIRST_CHECK_MS, false);
    const next = setInterval(look, CHECK_EVERY_MS, false);
    window.addEventListener(LOOK_FOR_UPDATE, asked);
    return () => {
      open = false;
      clearTimeout(first);
      clearInterval(next);
      window.removeEventListener(LOOK_FOR_UPDATE, asked);
    };
  }, [success, warning]);

  if (!release) return null;
  const later = () => {
    localStorage.setItem(LATER_KEY, `${release.version}|${Date.now() + LATER_MS}`);
    setRelease(null);
    setDownloading(false);
  };
  return (
    <aside aria-label="New version" className="fixed bottom-4 left-4 z-40 w-80 max-w-[calc(100vw-2rem)] rounded-2xl border border-stone-200 bg-white p-4 text-stone-800 shadow-xl">
      <div className="flex items-start justify-between gap-2">
        <h2 className="text-sm font-bold text-stone-900">SUSI {release.version} is here</h2>
        <button type="button" onClick={later} aria-label="Later" className="-m-1 rounded-lg p-1 text-stone-500 hover:bg-stone-100 hover:text-stone-900"><X className="h-4 w-4" /></button>
      </div>
      {downloading ? (
        <p className="mt-1.5 text-xs leading-relaxed text-stone-600">Your browser is downloading the setup file. Close SUSI, then open the file. Your account, keys and tasks stay as they are.</p>
      ) : (
        <>
          <p className="mt-1 text-xs text-stone-600">You have {VERSION}.</p>
          {release.notes.length > 0 && (
            <ul className="mt-2 list-disc space-y-1 pl-4 text-xs leading-relaxed text-stone-700">
              {release.notes.map((note) => <li key={note}>{note}</li>)}
            </ul>
          )}
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              onClick={() => { setDownloading(true); void openLink(SETUP_ADDRESS); }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-stone-900 px-3.5 py-2 text-xs font-bold text-white hover:bg-stone-800"
            >
              <Download className="h-3.5 w-3.5" /> Download
            </button>
            <button type="button" onClick={later} className="rounded-xl px-3 py-2 text-xs font-bold text-stone-600 hover:bg-stone-100 hover:text-stone-900">Later</button>
          </div>
        </>
      )}
    </aside>
  );
}
