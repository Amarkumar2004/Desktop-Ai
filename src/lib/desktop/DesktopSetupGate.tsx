'use client';

import { useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth/AuthContext';

export const desktopSetupEnabled = process.env.NEXT_PUBLIC_SUSI_RELEASE_SETUP === '1';
export const desktopSetupKey = (userId: string) => `susi-desktop-setup-v1:${userId}`;

export function isNativeDesktop() {
  return typeof window !== 'undefined' && ('__TAURI_IPC__' in window || '__TAURI__' in window);
}

function isSetupProviderPage(pathname: string, search: string) {
  return pathname === '/settings/ai-providers' && new URLSearchParams(search).get('desktop-setup') === '1';
}

export default function DesktopSetupGate({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const { user, isLoading } = useAuth();
  const [desktop, setDesktop] = useState<boolean | null>(null);
  useEffect(() => setDesktop(isNativeDesktop()), []);

  const accessPage = ['/login', '/signup', '/forgot-password', '/reset-password', '/auth/mfa', '/terms', '/privacy', '/security'].includes(pathname);
  let destination: string | null = null;
  if (desktopSetupEnabled && desktop && !isLoading && !accessPage) {
    if (!user) {
      destination = '/login';
    } else if (pathname !== '/setup' && !isSetupProviderPage(pathname, window.location.search) &&
      localStorage.getItem(desktopSetupKey(user.id)) !== 'complete') {
      destination = '/setup';
    }
  }

  useEffect(() => {
    if (destination) router.replace(destination);
  }, [destination, router]);

  if (desktopSetupEnabled && !accessPage && (desktop === null || (desktop && isLoading) || destination)) {
    return <main className="m-auto p-6 text-stone-600" role="status">Opening SUSI…</main>;
  }
  return children;
}
