'use client';

import React from 'react';
import { Loader2 } from 'lucide-react';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'outline' | 'ghost' | 'danger-outline';
  size?: 'sm' | 'md' | 'lg';
  isLoading?: boolean;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
  fullWidth?: boolean;
}

const LOOK = {
  primary: 'btn-primary',
  outline: 'btn-plain',
  ghost: 'btn-ghost',
  'danger-outline': 'border-rose-200 bg-white text-rose-700 hover:border-rose-300 hover:bg-rose-50',
};
const SIZE = { sm: 'btn-small', md: '', lg: 'h-11 text-sm' };

/** The button of the account pages. While something is on its way it shows a turning wheel. */
export default function Button({
  children, variant = 'primary', size = 'md', isLoading = false, leftIcon, rightIcon, fullWidth = false, className = '', disabled, ...props
}: ButtonProps) {
  return (
    <button disabled={disabled || isLoading} className={`btn ${LOOK[variant]} ${SIZE[size]} ${fullWidth ? 'w-full' : ''} ${className}`} {...props}>
      {isLoading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : leftIcon}
      {children}
      {!isLoading && rightIcon}
    </button>
  );
}
