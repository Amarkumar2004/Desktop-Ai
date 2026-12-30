'use client';

import React, { useState } from 'react';
import { Check, Eye, EyeOff, Lock } from 'lucide-react';
import Input, { type InputProps } from './Input';

const RULES: Array<{ text: string; kept: (password: string) => boolean }> = [
  { text: '8 characters', kept: (password) => password.length >= 8 },
  { text: 'a capital letter', kept: (password) => /[A-Z]/.test(password) },
  { text: 'a number', kept: (password) => /[0-9]/.test(password) },
];

/** What is still wrong with a new password. Longer ones than 72 bytes are cut off by the account service. */
export function passwordProblem(password: string): string {
  if (!RULES.every(({ kept }) => kept(password))) return 'It needs at least 8 characters, a capital letter and a number.';
  return new TextEncoder().encode(password).length > 72 ? 'It is too long. Use at most 72 characters.' : '';
}

interface PasswordFieldProps extends Omit<InputProps, 'type' | 'leftIcon' | 'end' | 'value'> {
  value: string;
  /** For a new password: shows what it must have, and what it already has. */
  rules?: boolean;
}

/** A password that can be made visible, so that nobody has to type it twice. */
export default function PasswordField({ rules = false, ...props }: PasswordFieldProps) {
  const [visible, setVisible] = useState(false);
  const Icon = visible ? EyeOff : Eye;
  return (
    <div>
      <Input
        {...props}
        type={visible ? 'text' : 'password'}
        leftIcon={<Lock className="h-4 w-4" aria-hidden />}
        end={(
          <button type="button" disabled={props.disabled} onClick={() => setVisible(!visible)} aria-label={visible ? 'Hide the password' : 'Show the password'} title={visible ? 'Hide' : 'Show'} className="btn btn-ghost btn-icon absolute right-1 top-1 h-8 min-h-8 w-8 rounded-lg">
            <Icon className="h-4 w-4" aria-hidden />
          </button>
        )}
      />
      {rules && (
        <ul aria-label="A password needs" className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[12px]">
          {RULES.map(({ text, kept }) => {
            const done = kept(props.value);
            return (
              <li key={text} className={`flex items-center gap-1.5 transition-colors ${done ? 'font-medium text-emerald-700' : 'text-stone-600'}`}>
                <span className={`grid h-4 w-4 place-items-center rounded-full transition-colors ${done ? 'bg-emerald-600 text-white' : 'bg-stone-200 text-transparent'}`}><Check className="h-2.5 w-2.5" strokeWidth={3.5} aria-hidden /></span>
                {text}{done && <span className="sr-only"> (done)</span>}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
