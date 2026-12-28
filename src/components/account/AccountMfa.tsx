'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { createClient } from '@/backend/supabase/client';
import Alert from './ui/Alert';
import Button from './ui/Button';
import Input from './ui/Input';

type Factor = { id: string; friendly_name?: string; factor_type: string; status: string };
type Enrollment = { id: string; qr: string; secret: string };

export default function AccountMfa() {
  const supabase = createClient();
  const [factors, setFactors] = useState<Factor[] | null>(null);
  const [enrollment, setEnrollment] = useState<Enrollment | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!supabase) return;
    let active = true;
    void supabase.auth.mfa.listFactors().then(({ data, error }) => {
      if (!active) return;
      if (error) setError(error.message);
      else setFactors(data.all.filter((item) => item.factor_type === 'totp'));
    }).catch(() => { if (active) setError('Could not load your authenticators.'); });
    return () => { active = false; };
  }, [supabase]);

  async function act(action: () => Promise<void>) {
    setError('');
    setBusy(true);
    try {
      await action();
      const result = await supabase!.auth.mfa.listFactors();
      if (result.error) throw result.error;
      setFactors(result.data.all.filter((item) => item.factor_type === 'totp'));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The security setting could not be updated.');
    } finally {
      setBusy(false);
    }
  }

  async function enroll() {
    if (!supabase || !factors) return;
    // Unfinished enrollment secrets cannot be retrieved a second time.
    for (const item of factors.filter((factor) => factor.status === 'unverified')) {
      const result = await supabase.auth.mfa.unenroll({ factorId: item.id });
      if (result.error) throw result.error;
      setFactors((previous) => previous?.filter((factor) => factor.id !== item.id) ?? null);
    }
    // Supabase refuses a second authenticator with the same name, also when both have none.
    const taken = factors.filter((factor) => factor.status === 'verified').map((factor) => factor.friendly_name);
    let number = taken.length + 1;
    while (taken.includes(`Authenticator ${number}`)) number++;
    const result = await supabase.auth.mfa.enroll({ factorType: 'totp', issuer: 'SUSI AI', friendlyName: `Authenticator ${number}` });
    if (result.error) throw result.error;
    setEnrollment({ id: result.data.id, qr: result.data.totp.qr_code, secret: result.data.totp.secret });
  }

  async function verify(event: FormEvent) {
    event.preventDefault();
    if (!supabase || !enrollment || !/^[0-9]{6}$/.test(code)) return;
    await act(async () => {
      const result = await supabase.auth.mfa.challengeAndVerify({ factorId: enrollment.id, code });
      if (result.error) throw result.error;
      setEnrollment(null);
      setCode('');
    });
  }

  async function remove(id: string, verified: boolean) {
    if (!supabase) return;
    await act(async () => {
      const result = await supabase.auth.mfa.unenroll({ factorId: id });
      if (result.error) throw result.error;
      setFactors((previous) => previous?.filter((item) => item.id !== id) ?? null);
      setEnrollment(null);
      setCode('');
      if (verified) {
        const refresh = await supabase.auth.refreshSession();
        if (refresh.error) throw refresh.error;
      }
    });
  }

  const verified = factors?.filter((item) => item.status === 'verified') ?? [];
  const qrPrefix = 'data:image/svg+xml;utf-8,';
  return (
    <div className="space-y-3 text-sm">
      {error && <Alert variant="error" title="Authenticator setup">{error}</Alert>}
      {verified.length > 0 && (
        <ul className="space-y-2">
          {verified.map((item, index) => (
            <li key={item.id} className="flex items-center justify-between gap-3 rounded-xl border border-stone-200 p-3">
              <span>{item.friendly_name || 'Authenticator ' + (index + 1)}</span>
              <Button size="sm" variant="danger-outline" disabled={busy || !!enrollment} onClick={() => void remove(item.id, true)}>Remove</Button>
            </li>
          ))}
        </ul>
      )}
      {enrollment ? (
        <form className="space-y-3" onSubmit={verify}>
          <p>Scan this QR code in your authenticator app or enter the setup key manually.</p>
          {enrollment.qr.startsWith(qrPrefix) && (
            // eslint-disable-next-line @next/next/no-img-element
            <img width={176} height={176} alt="Authenticator setup QR code"
              src={'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(enrollment.qr.slice(qrPrefix.length))} />
          )}
          <code className="break-all select-all">{enrollment.secret}</code>
          <Input label="Verification code" autoComplete="one-time-code" inputMode="numeric" required
            value={code} maxLength={6} onChange={(event) => setCode(event.target.value.replace(/\D/g, ''))} />
          <div className="flex gap-2">
            <Button type="submit" disabled={busy || code.length !== 6}>Verify and enable</Button>
            <Button type="button" variant="outline" disabled={busy} onClick={() => void remove(enrollment.id, false)}>Cancel</Button>
          </div>
        </form>
      ) : (
        <div className="space-y-2">
          <p>{verified.length ? 'Two-factor authentication is enabled. Add a backup authenticator to keep access if you lose this device.' : 'Use an authenticator app to verify future sign-ins.'}</p>
          <Button size="sm" disabled={busy || !factors} onClick={() => void act(enroll)}>{verified.length ? 'Add backup authenticator' : 'Set up 2FA'}</Button>
        </div>
      )}
    </div>
  );
}
