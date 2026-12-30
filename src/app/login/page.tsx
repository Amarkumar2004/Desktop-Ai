'use client';

import React, { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { safeAuthRedirect } from '@/lib/auth/redirect';
import { rememberSignIn } from '@/lib/auth/rememberMe';
import { signInWithGoogleOnDesktop } from '@/lib/desktop/googleSignIn';
import { isNativeDesktop } from '@/lib/desktop/DesktopSetupGate';
import { useSearchParams } from 'next/navigation';
import { ArrowRight, Mail } from 'lucide-react';
import AuthCardLayout, { NoAccountsNotice } from '@/components/account/AuthCardLayout';
import Input from '@/components/account/ui/Input';
import PasswordField from '@/components/account/ui/PasswordField';
import Button from '@/components/account/ui/Button';
import Alert from '@/components/account/ui/Alert';
import { useAuth } from '@/lib/auth/AuthContext';
import { createClient as createSupabaseClient } from '@/backend/supabase/client';

function LoginForm() {
  const searchParams = useSearchParams();
  const nextUrl = safeAuthRedirect(searchParams.get('next'));
  const { login, isConfigured } = useAuth();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(true);

  const [isLoading, setIsLoading] = useState(false);
  const [emailError, setEmailError] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const [generalError, setGeneralError] = useState(searchParams.has('authError') ? 'Signing in did not work. Try again.' : '');
  const [googleEnabled, setGoogleEnabled] = useState(false);
  const [waitingForGoogle, setWaitingForGoogle] = useState(false);
  const pendingGoogle = useRef<AbortController | null>(null);

  useEffect(() => () => pendingGoogle.current?.abort(), []);

  useEffect(() => {
    const controller = new AbortController();
    void fetch('/api/auth/providers', { signal: controller.signal })
      .then(async (response) => { if (response.ok) setGoogleEnabled((await response.json()).google === true); })
      .catch(() => {});
    return () => controller.abort();
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setEmailError('');
    setPasswordError('');
    setGeneralError('');

    // Client-side validation
    let hasErr = false;
    if (!email.trim()) {
      setEmailError('Write your e-mail address.');
      hasErr = true;
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setEmailError('This is not an e-mail address.');
      hasErr = true;
    }

    if (!password) {
      setPasswordError('Write your password.');
      hasErr = true;
    }

    if (hasErr) return;

    setIsLoading(true);
    try {
      rememberSignIn(rememberMe);
      const res = await login(email.trim(), password);
      if (res.success) {
        window.location.replace(nextUrl);
      } else {
        setGeneralError(res.error || 'Check your e-mail address and your password.');
      }
    } catch {
      setGeneralError('Something went wrong. Try again.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleGoogleSignIn = async () => {
    if (!isConfigured) {
      setGeneralError('Accounts are not set up here. SUSI works without one.');
      return;
    }

    setIsLoading(true);
    try {
      rememberSignIn(rememberMe);
      if (isNativeDesktop()) {
        const controller = new AbortController();
        pendingGoogle.current = controller;
        setWaitingForGoogle(true);
        await signInWithGoogleOnDesktop(controller.signal);
        window.location.replace(nextUrl);
        return;
      }

      const supabase = createSupabaseClient();
      if (!supabase) {
        setGeneralError('The account service cannot be reached. Try again.');
        return;
      }

      const callback = new URL('/auth/callback', window.location.origin);
      document.cookie = 'susi_oauth_next=' + encodeURIComponent(nextUrl) + '; Path=/auth/callback; SameSite=Lax; Max-Age=600' + (location.protocol === 'https:' ? '; Secure' : '');
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: callback.href,
        },
      });

      if (error) setGeneralError(error.message);
    } catch (err) {
      if (pendingGoogle.current?.signal.aborted) return;
      setGeneralError(err instanceof Error ? err.message : 'Signing in with Google did not work.');
    } finally {
      pendingGoogle.current = null;
      setWaitingForGoogle(false);
      setIsLoading(false);
    }
  };

  return (
    <AuthCardLayout title="Welcome back" subtitle="Sign in to SUSI.">
      {!isConfigured && <NoAccountsNotice />}
      {generalError && <Alert variant="error" title="You are not signed in" onClose={() => setGeneralError('')} className="mb-5">{generalError}</Alert>}

      <form onSubmit={handleSubmit} className="space-y-4" noValidate>
        <Input label="E-mail" type="email" name="email" autoComplete="email" placeholder="name@example.com" value={email} onChange={(event) => setEmail(event.target.value)} disabled={isLoading} error={emailError} leftIcon={<Mail className="h-4 w-4" aria-hidden />} required />
        <PasswordField label="Password" name="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} disabled={isLoading} error={passwordError} required />
        <div className="flex items-center justify-between gap-3 text-xs">
          <label className="flex cursor-pointer items-center gap-2 font-medium text-stone-700">
            <input type="checkbox" checked={rememberMe} onChange={(event) => setRememberMe(event.target.checked)} disabled={isLoading} className="h-4 w-4 accent-amber-600" /> Stay signed in
          </label>
          <Link href="/forgot-password" className="font-semibold text-amber-800 underline-offset-2 hover:underline">Forgot the password?</Link>
        </div>
        <Button type="submit" size="lg" fullWidth isLoading={isLoading && !waitingForGoogle} disabled={isLoading} rightIcon={<ArrowRight className="h-4 w-4" aria-hidden />}>Sign in</Button>
      </form>

      {googleEnabled && (
        <>
          <p className="my-4 flex items-center gap-3 text-[12px] text-stone-600 before:h-px before:flex-1 before:bg-stone-200 after:h-px after:flex-1 after:bg-stone-200">or</p>
          <Button variant="outline" size="lg" type="button" fullWidth disabled={isLoading} onClick={handleGoogleSignIn} leftIcon={(
          <svg className="h-4 w-4" viewBox="0 0 24 24" aria-hidden>
            <path
              fill="#4285F4"
              d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
            />
            <path
              fill="#34A853"
              d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
            />
            <path
              fill="#FBBC05"
              d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
            />
            <path
              fill="#EA4335"
              d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
            />
          </svg>
          )}>
            Sign in with Google
          </Button>
          {waitingForGoogle && (
            <div role="status" className="mt-3 flex items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">
              <span>Choose your Google account in your browser. SUSI must stay open.</span>
              <Button type="button" variant="outline" size="sm" onClick={() => pendingGoogle.current?.abort()}>Cancel</Button>
            </div>
          )}
        </>
      )}

      <p className="mt-6 text-center text-xs text-stone-600">New here? <Link href="/signup" className="font-semibold text-amber-800 underline-offset-2 hover:underline">Create an account</Link></p>
    </AuthCardLayout>
  );
}

export default function LoginPage() {
  return (
    <React.Suspense fallback={<div className="page-bg min-h-dvh" />}>
      <LoginForm />
    </React.Suspense>
  );
}
