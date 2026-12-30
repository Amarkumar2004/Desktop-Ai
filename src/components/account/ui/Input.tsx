'use client';

import React, { useId } from 'react';

export interface InputProps extends React.ComponentProps<'input'> {
  label: string;
  error?: string;
  helperText?: string;
  leftIcon?: React.ReactNode;
  /** Stands inside the field at its right end. */
  end?: React.ReactNode;
}

/** A field with its name above it, and with what is wrong below it. */
export default function Input({ label, error, helperText, leftIcon, end, id, className = '', ...props }: InputProps) {
  const ownId = useId();
  const inputId = id ?? ownId;
  const hintId = `${ownId}-hint`;
  const hint = error || helperText;
  return (
    <div className="w-full">
      <label htmlFor={inputId} className="mb-1.5 block text-xs font-medium text-stone-800">{label}</label>
      <div className="relative">
        {leftIcon && <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-stone-500">{leftIcon}</span>}
        <input
          id={inputId}
          aria-invalid={error ? true : undefined}
          aria-describedby={hint ? hintId : undefined}
          className={`field h-10 w-full ${leftIcon ? 'pl-9.5' : ''} ${end ? 'pr-10' : ''} ${error ? 'border-rose-400' : ''} ${className}`}
          {...props}
        />
        {end}
      </div>
      {hint && <p id={hintId} className={`mt-1.5 text-[12px] ${error ? 'font-medium text-rose-700' : 'text-stone-600'}`}>{hint}</p>}
    </div>
  );
}
