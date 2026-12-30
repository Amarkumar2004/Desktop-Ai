'use client';

import React from 'react';
import { CheckCircle2, CircleAlert, X } from 'lucide-react';

const LOOK = {
  error: { Icon: CircleAlert, box: 'border-rose-200 bg-rose-50 text-rose-900', icon: 'text-rose-600' },
  success: { Icon: CheckCircle2, box: 'border-emerald-200 bg-emerald-50 text-emerald-900', icon: 'text-emerald-600' },
};

export interface AlertProps {
  variant: keyof typeof LOOK;
  title?: string;
  children: React.ReactNode;
  onClose?: () => void;
  className?: string;
}

/** Something that went wrong or right, above the form it belongs to. */
export default function Alert({ variant, title, children, onClose, className = '' }: AlertProps) {
  const { Icon, box, icon } = LOOK[variant];
  return (
    <div role="alert" className={`flex items-start gap-2.5 rounded-xl border p-3 text-xs animate-in fade-in ${box} ${className}`}>
      <Icon className={`mt-px h-4 w-4 shrink-0 ${icon}`} aria-hidden />
      <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        {title && <p className="font-semibold">{title}</p>}
        {children}
      </div>
      {onClose && <button type="button" onClick={onClose} aria-label="Hide this message" className="-m-1 rounded-lg p-1 opacity-70 transition-opacity hover:opacity-100"><X className="h-4 w-4" aria-hidden /></button>}
    </div>
  );
}
