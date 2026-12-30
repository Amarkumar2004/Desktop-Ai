'use client';

import { Suspense, useEffect, useState, type FormEvent } from 'react';
import { useSearchParams } from 'next/navigation';
import { createClient } from '@/backend/supabase/client';
import { useAuth } from '@/lib/auth/AuthContext';
import { safeAuthRedirect } from '@/lib/auth/redirect';
import AuthCardLayout from '@/components/account/AuthCardLayout';
import Alert from '@/components/account/ui/Alert';
import Button from '@/components/account/ui/Button';
import Input from '@/components/account/ui/Input';

function ChallengeForm() {
  const { logout } = useAuth();
  const next = useSearchParams().get('next');
  const supabase = createClient();
  const [factors, setFactors] = useState<Array<{ id: string; friendly_name?: string }>>([]);
  const [factorId, setFactorId] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!supabase) return;
    let active = true;
    void supabase.auth.mfa.listFactors().then(({ data, error }) => {
      if (!active) return;
      if (error || !data.totp.length) {
        setError(error?.message || 'No verified authenticator app is available.');
        return;
      }
      setFactors(data.totp);
      setFactorId(data.totp[0].id);
    }).catch(() => { if (active) setError('Could not load your authenticators.'); });
    return () => { active = false; };
  }, [supabase]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!supabase || !factorId || !/^[0-9]{6}$/.test(code)) return;
    setError('');
    setBusy(true);
    try {
      if (next === '/reset-password') {
        const response = await fetch('/api/auth/recovery', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ factorId, code }),
        });
        if (!response.ok) {
          const result = await response.json();
          throw new Error(result.error || 'Could not verify the recovery session.');
        }
        window.location.replace(next);
      } else {
        const result = await supabase.auth.mfa.challengeAndVerify({ factorId, code });
        if (result.error) throw result.error;
        window.location.replace(safeAuthRedirect(next));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not verify the code.');
      setBusy(false);
    }
  }

  return (
    <AuthCardLayout title="Verify your sign-in" subtitle="Enter the six-digit code from your authenticator app."
      back={{ href: '/login', label: 'Sign in' }}>
      <form className="space-y-4" onSubmit={submit}>
        {error && <Alert variant="error" title="Verification required">{error}</Alert>}
        {factors.length > 1 && (
          <label className="block text-sm">
            Authenticator
            <select className="mt-1 block w-full rounded-lg border border-stone-300 p-2"
              value={factorId} onChange={(event) => setFactorId(event.target.value)}>
              {factors.map((item, index) => <option key={item.id} value={item.id}>{item.friendly_name || 'Authenticator ' + (index + 1)}</option>)}
            </select>
          </label>
        )}
        <Input label="Verification code" autoComplete="one-time-code" inputMode="numeric" required maxLength={6}
          value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, ''))} />
        <Button type="submit" fullWidth isLoading={busy} disabled={!factorId || code.length !== 6}>Verify code</Button>
        <Button type="button" variant="outline" fullWidth disabled={busy} onClick={() => void logout()}>Sign out</Button>
      </form>
    </AuthCardLayout>
  );
}

export default function MfaPage() {
  return <Suspense fallback={<p role="status">Loading verification…</p>}><ChallengeForm /></Suspense>;
}
