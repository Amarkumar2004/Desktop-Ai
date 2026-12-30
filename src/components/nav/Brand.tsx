import React from 'react';

/** The icon and the name of the app. They look the same on every page. */
export default function Brand() {
  return (
    <span className="flex select-none items-center gap-2.5">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/susi-icon.svg" alt="" width={38} height={38} draggable={false} className="h-9.5 w-9.5 shrink-0 drop-shadow-[0_5px_7px_rgb(217_119_6/0.35)] transition-transform duration-200 group-hover:-rotate-6 group-hover:scale-105" />
      <span className="whitespace-nowrap font-display text-lg font-bold tracking-tight text-stone-900 max-[350px]:sr-only">SUSI AI</span>
      <span className="hidden rounded-md border border-amber-200/70 bg-amber-50 px-1.5 text-2xs font-semibold tabular-nums text-amber-800 sm:inline">
        v{process.env.NEXT_PUBLIC_APP_VERSION}
      </span>
    </span>
  );
}
