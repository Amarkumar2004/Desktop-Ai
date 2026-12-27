'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { CheckCircle2, ArrowRight, ShieldCheck, Monitor } from 'lucide-react';
import AuthCardLayout from '@/components/account/AuthCardLayout';
import Input from '@/components/account/ui/Input';
import PasswordField from '@/components/account/ui/PasswordField';
import Button from '@/components/account/ui/Button';
import Alert from '@/components/account/ui/Alert';
import { useAuth } from '@/lib/auth/AuthContext';
import { useToast } from '@/lib/toast/ToastContext';

export default function ResetPasswordForm({ recoveryVerified }: { recoveryVerified: boolean }) {
  const { isConfigured } = useAuth();
  const { success, error: toastError } = useToast();

  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const [confirmError, setConfirmError] = useState('');
  const [generalError, setGeneralError] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isSuccess, setIsSuccess] = useState(false);

  async function verifyRecovery(event: React.FormEvent) {
    event.preventDefault();
    setGeneralError('');
    setIsLoading(true);
    try {
      const response = await fetch('/api/auth/recovery', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, code }),
      });
      const result = await response.json();
      if (!response.ok) {
        setGeneralError(result.error || 'Could not verify the recovery code.');
        return;
      }
      window.location.replace('/reset-password');
    } catch {
      setGeneralError('Could not reach the account service. Please try again.');
    } finally {
      setIsLoading(false);
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordError('');
    setConfirmError('');
    setGeneralError('');

    let hasErr = false;
    if (!newPassword) {
      setPasswordError('Please enter a new password.');
      hasErr = true;
    } else if (newPassword.length < 8 || new TextEncoder().encode(newPassword).length > 72) {
      setPasswordError('Password must be 8–72 characters.');
      hasErr = true;
    } else if (!/[A-Z]/.test(newPassword) || !/[0-9]/.test(newPassword)) {
      setPasswordError('Password must include at least one uppercase letter and one number.');
      hasErr = true;
    }

    if (!confirmPassword) {
      setConfirmError('Please confirm your new password.');
      hasErr = true;
    } else if (newPassword !== confirmPassword) {
      setConfirmError('Passwords do not match.');
      hasErr = true;
    }

    if (hasErr) return;

    if (!isConfigured) {
      setGeneralError('Supabase authentication is not configured. Running in offline desktop mode.');
      return;
    }

    setIsLoading(true);
    try {
      const response = await fetch('/api/auth/recovery', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: newPassword }),
      });
      const res = await response.json();
      if (res.success) {
        setIsSuccess(true);
        success('Password Updated', 'Your new credentials have been saved.');
      } else {
        const msg = res.error || 'Failed to update password. Recovery link may have expired.';
        setGeneralError(msg);
        toastError('Password Update Failed', msg);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'An unexpected error occurred.';
      setGeneralError(msg);
      toastError('Error', msg);
    } finally {
      setIsLoading(false);
    }
  };

  if (!recoveryVerified) {
    return (
      <AuthCardLayout title="Verify your recovery code"
        subtitle="Enter your email and the password reset code from your inbox."
        backHref="/forgot-password" backLabel="Request a recovery code">
        <form onSubmit={verifyRecovery} className="space-y-4">
          {generalError && <Alert variant="error" title="Verification failed">{generalError}</Alert>}
          <Input label="Email address" type="email" autoComplete="email" required
            value={email} onChange={(event) => setEmail(event.target.value)} />
          <Input label="Recovery code" inputMode="numeric" autoComplete="one-time-code" required maxLength={10}
            value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, ''))} />
          <Button type="submit" fullWidth isLoading={isLoading} disabled={!isConfigured || code.length < 6}>
            Verify code
          </Button>
        </form>
      </AuthCardLayout>
    );
  }

  if (isSuccess) {
    return (
      <AuthCardLayout
        title="Password updated"
        subtitle="Your new credentials have been saved."
        backHref="/login"
        backLabel="← Back to Sign In"
      >
        <div className="space-y-5 text-center sm:text-left animate-in fade-in duration-200">
          <div className="flex items-center justify-center sm:justify-start">
            <div className="w-12 h-12 rounded-2xl bg-emerald-100 border border-emerald-300/80 flex items-center justify-center text-emerald-600 shadow-sm">
              <CheckCircle2 className="w-6 h-6" />
            </div>
          </div>

          <div className="space-y-1.5">
            <h3 className="text-base font-bold text-stone-900">
              Password updated successfully
            </h3>
            <p className="text-xs sm:text-sm text-stone-500">
              You can now sign in to your SUSI AI workspace with your new password.
            </p>
          </div>

          <div className="pt-2">
            <Link
              href="/login"
              className="inline-flex items-center justify-center w-full px-5 py-3 bg-amber-500 hover:bg-amber-600 text-white text-sm font-bold rounded-xl shadow-xs transition-colors gap-2"
            >
              <span>Back to sign in</span>
              <ArrowRight className="w-4 h-4" />
            </Link>
          </div>
        </div>
      </AuthCardLayout>
    );
  }

  return (
    <AuthCardLayout
      title="Set a new password"
      subtitle="Create a strong, unique password for your account."
      backHref="/login"
      backLabel="← Back to Sign In"
    >
      {!isConfigured && (
        <div className="mb-4 p-3 bg-amber-500/10 border border-amber-500/30 rounded-xl text-xs text-amber-900 flex items-start gap-2.5">
          <Monitor className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold text-amber-950">Offline Desktop Mode Active</p>
            <p className="text-[11.5px] text-amber-800 leading-relaxed">
              Supabase authentication credentials are not configured. Password resets apply to cloud-hosted accounts.
            </p>
          </div>
        </div>
      )}

      {generalError && (
        <Alert
          variant="error"
          title="Update Failed"
          onClose={() => setGeneralError('')}
          className="mb-4"
        >
          {generalError}
        </Alert>
      )}

      <form onSubmit={handleSubmit} className="space-y-4" noValidate>
        {/* New Password */}
        <PasswordField
          label="New Password"
          placeholder="Enter new password"
          value={newPassword}
          onChange={(e) => setNewPassword(e.target.value)}
          error={passwordError}
          disabled={isLoading}
          showStrength
          required
        />

        {/* Confirm Password */}
        <PasswordField
          label="Confirm New Password"
          placeholder="Re-enter new password"
          value={confirmPassword}
          onChange={(e) => setConfirmPassword(e.target.value)}
          error={confirmError}
          disabled={isLoading}
          required
        />

        {/* Helper Note */}
        <div className="p-3 bg-stone-50 border border-stone-200/80 rounded-xl text-[11px] text-stone-600 flex items-start gap-2 select-none">
          <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
          <span>
            Must contain at least 8 characters, including one uppercase letter and one numeric digit.
          </span>
        </div>

        {/* Submit */}
        <Button
          type="submit"
          variant="primary"
          size="lg"
          fullWidth
          isLoading={isLoading}
          rightIcon={<ArrowRight className="w-4 h-4" />}
        >
          Update password
        </Button>
      </form>
    </AuthCardLayout>
  );
}
