import React, { type ReactNode } from 'react';

/** A page that says in plain words why there is nothing else to see, and what to do now. */
export default function ProblemPage({ title, detail, children, actions }: { title: string; detail?: string; children: ReactNode; actions: ReactNode }) {
  return (
    <main className="flex min-h-screen w-full items-center justify-center bg-[#FDFBF7] px-4 py-10 text-stone-800">
      <div className="w-full max-w-md">
        <p className="text-sm font-bold text-stone-900">SUSI AI</p>
        <h1 className="mt-4 text-2xl font-bold tracking-tight text-stone-900">{title}</h1>
        <div className="mt-2 space-y-2 text-sm leading-relaxed text-stone-600">{children}</div>
        <div className="mt-6 flex flex-wrap gap-2">{actions}</div>
        {detail && <p className="mt-6 break-words border-t border-stone-200 pt-3 font-mono text-[12px] text-stone-500">{detail}</p>}
      </div>
    </main>
  );
}
