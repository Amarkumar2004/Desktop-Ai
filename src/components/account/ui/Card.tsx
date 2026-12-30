'use client';

import React, { useId } from 'react';

export interface CardProps {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}

export default function Card({ title, subtitle, children }: CardProps) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="card p-5 sm:p-6">
      <h2 id={id} className="card-title">{title}</h2>
      {subtitle && <p className="text-pretty text-xs text-stone-600">{subtitle}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}
