'use client';

import React from 'react';

export interface ToggleProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  description?: string;
  disabled?: boolean;
}

/** One line with a switch. The whole line can be clicked. */
export default function Toggle({ checked, onChange, label, description, disabled = false }: ToggleProps) {
  return (
    <label className={`flex items-center justify-between gap-4 py-3 ${disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'}`}>
      <span className="min-w-0">
        <span className="block text-xs font-semibold text-stone-900">{label}</span>
        {description && <span className="block text-pretty text-[12px] leading-snug text-stone-600">{description}</span>}
      </span>
      <button
        type="button"
        role="switch"
        aria-label={label}
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`h-6 w-11 shrink-0 rounded-full p-0.5 transition-colors disabled:cursor-not-allowed ${checked ? 'bg-amber-500' : 'bg-stone-300'}`}
      >
        <span className={`block h-5 w-5 rounded-full bg-white shadow-xs transition-transform ${checked ? 'translate-x-5' : ''}`} />
      </button>
    </label>
  );
}
