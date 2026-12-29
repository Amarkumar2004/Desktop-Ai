'use client';

import React from 'react';
import './globals.css';
import PageError from './error';

/** Shown when even the frame around the pages broke off. It replaces the whole document. */
export default function GlobalError(props: { error: unknown; retry: () => void }) {
  return (
    <html lang="en">
      <body>
        <title>SUSI AI</title>
        <PageError {...props} />
      </body>
    </html>
  );
}
