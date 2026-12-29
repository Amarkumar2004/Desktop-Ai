import React from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import ProblemPage from '@/components/ProblemPage';

export const metadata: Metadata = { title: 'Page not found | SUSI AI' };

export default function NotFound() {
  return (
    <ProblemPage
      title="There is no such page"
      actions={<Link href="/" className="rounded-xl bg-stone-900 px-4 py-2.5 text-xs font-bold text-white hover:bg-stone-800">Go to the start page</Link>}
    >
      <p>The address may be mistyped, or the page has moved.</p>
    </ProblemPage>
  );
}
