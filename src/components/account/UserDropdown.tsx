'use client';

import React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Bell, ChevronDown, KeyRound, LogIn, LogOut, User } from 'lucide-react';
import { useAuth } from '@/lib/auth/AuthContext';
import { useMenu } from '@/lib/hooks/useMenu';
import { useNotifications } from '@/lib/hooks/useNotifications';
import { useToast } from '@/lib/toast/ToastContext';

const LINE = 'flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-xs font-semibold text-stone-700 transition-colors hover:bg-stone-100 hover:text-stone-900';

/** Who is signed in, and what belongs to the account. */
export default function UserDropdown({ onOpenNotifications, className = '' }: { onOpenNotifications?: () => void; className?: string }) {
  const { open, setOpen, root } = useMenu();
  const router = useRouter();
  const { user, logout } = useAuth();
  const { info } = useToast();
  const { unread } = useNotifications();
  const name = user?.fullName || 'Guest';
  const initials = user?.avatarInitials || 'G';

  const signOut = async () => {
    setOpen(false);
    info('Signed out', 'See you soon.');
    await logout();
  };

  return (
    <div ref={root} className={`relative ${className}`}>
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Account of ${name}`}
        title="Your account"
        onClick={() => setOpen(!open)}
        className="btn btn-plain h-10 gap-2 rounded-full pl-1 pr-2.5 max-md:w-10 max-md:px-0"
      >
        <span className="grid h-7.5 w-7.5 place-items-center rounded-full bg-amber-500 text-[12px] font-bold text-white">{initials}</span>
        <span className="hidden max-w-32 truncate md:inline">{name}</span>
        <ChevronDown className={`hidden h-3.5 w-3.5 text-stone-400 transition-transform md:block ${open ? 'rotate-180' : ''}`} aria-hidden />
      </button>

      {open && (
        <div role="menu" aria-label="Your account" className="absolute right-0 top-full z-50 mt-2 w-64 rounded-2xl border border-stone-200 bg-white p-1.5 shadow-xl animate-in fade-in slide-in-from-top">
          <div className="mb-1.5 flex items-center gap-3 border-b border-stone-100 px-3 pb-3 pt-2">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-amber-100 text-sm font-bold text-amber-900">{initials}</span>
            <span className="min-w-0">
              <span className="block truncate text-sm font-semibold text-stone-900">{name}</span>
              {user?.email && <span className="block truncate text-[12px] text-stone-500">{user.email}</span>}
            </span>
          </div>
          {user && <Link href="/account" role="menuitem" onClick={() => setOpen(false)} className={LINE}><User className="h-4 w-4 text-amber-600" aria-hidden /> My account</Link>}
          <Link href="/settings/ai-providers" role="menuitem" onClick={() => setOpen(false)} className={LINE}><KeyRound className="h-4 w-4 text-amber-600" aria-hidden /> AI keys</Link>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              if (onOpenNotifications) onOpenNotifications();
              else router.push('/?panel=notifications');
            }}
            className={LINE}
          >
            <Bell className="h-4 w-4 text-amber-600" aria-hidden /> Notifications
            {unread > 0 && <span className="ml-auto rounded-full bg-amber-100 px-2 text-2xs font-bold text-amber-900">{unread}</span>}
          </button>
          <div className="mt-1.5 border-t border-stone-100 pt-1.5">
            {user
              ? <button type="button" role="menuitem" onClick={() => void signOut()} className={`${LINE} hover:bg-red-50 hover:text-red-700`}><LogOut className="h-4 w-4 text-red-600" aria-hidden /> Sign out</button>
              : <Link href="/login" role="menuitem" onClick={() => setOpen(false)} className={LINE}><LogIn className="h-4 w-4 text-amber-600" aria-hidden /> Sign in</Link>}
          </div>
        </div>
      )}
    </div>
  );
}
