'use client';

import React, { useEffect } from 'react';
import ProblemPage from '@/components/ProblemPage';

const BUTTON = 'rounded-xl px-4 py-2.5 text-xs font-bold';

/** Shown in place of a page that broke off. */
export default function PageError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <ProblemPage
      title="This page has stopped"
      detail={error instanceof Error ? error.message.slice(0, 300) : undefined}
      actions={
        <>
          <button type="button" onClick={() => retry()} className={`${BUTTON} bg-stone-900 text-white hover:bg-stone-800`}>Try again</button>
          {/* A full load, because what is in the memory of the page may be the reason. */}
          {/* eslint-disable-next-line @next/next/no-location-assign-relative-destination */}
          <button type="button" onClick={() => window.location.assign('/')} className={`${BUTTON} border border-stone-300 bg-white text-stone-800 hover:bg-stone-50`}>Go to the start page</button>
        </>
      }
    >
      <p>Your tasks and keys are saved. Work that is running goes on.</p>
      <p>If it happens again, close SUSI and open it once more.</p>
    </ProblemPage>
  );
}
