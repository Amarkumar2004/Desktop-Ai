'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { Mail, ArrowLeft, CheckCircle2, RotateCcw, Send, Monitor } from 'lucide-react';
import AuthCardLayout from '@/components/account/AuthCardLayout';
import Input from '@/components/account/ui/Input';
import Button from '@/components/account/ui/Button';
import Alert from '@/components/account/ui/Alert';
import { useAuth } from '@/lib/auth/AuthContext';
import { useToast } from '@/lib/toast/ToastContext';

export default function ForgotPasswordForm({ invalidLink }: { invalidLink: boolean }) {
  const { resetPasswordForEmail, isConfigured } = useAuth();
  const { success, error: toastError } = useToast();
  const [email, setEmail] = useState('');
  const [emailError, setEmailError] = useState('');
  const [generalError, setGeneralError] = useState(
    invalidLink ? 'This reset link could not be verified. Enter your recovery code below or request a new email.' : '',
  );
  const [isLoading, setIsLoading] = useState(false);
  const [isSubmitted, setIsSubmitted] = useState(false);
  const [resendLoading, setResendLoading] = useState(false);
  const [resendCount, setResendCount] = useState(0);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setEmailError('');
    setGeneralError('');

    if (!email.trim()) {
      setEmailError('Please enter your email address.');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setEmailError('Please enter a valid email address.');
      return;
    }

    if (!isConfigured) {
      setGeneralError('Supabase authentication is not configured. Running in offline desktop mode.');
      return;
    }

    setIsLoading(true);
    try {
      const res = await resetPasswordForEmail(email.trim());
      if (res.success) {
        setIsSubmitted(true);
        success('Recovery Requested', `Recovery instructions requested for ${email.trim()}`);
      } else {
        const msg = res.error || 'Failed to dispatch password reset email.';
        setGeneralError(msg);
        toastError('Password Reset Failed', msg);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unexpected error';
      setGeneralError(msg);
      toastError('Error', msg);
    } finally {
      setIsLoading(false);
    }
  };

  const handleResend = async () => {
    setGeneralError('');
    setResendLoading(true);
    try {
      const res = await resetPasswordForEmail(email.trim());
      if (res.success) {
        setResendCount((prev) => prev + 1);
        success('Recovery Requested', `A new code was requested for ${email.trim()}`);
      } else {
        const msg = res.error || 'Failed to resend reset email.';
        setGeneralError(msg);
        toastError('Resend Failed', msg);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Resend error';
      setGeneralError(msg);
    } finally {
      setResendLoading(false);
    }
  };

  if (isSubmitted) {
    return (
      <AuthCardLayout
        title="Check your inbox"
        subtitle="Check the inbox for the email address you entered."
        backHref="/login"
        backLabel="← Back to Sign In"
      >
        <div className="space-y-5 text-center sm:text-left">
          {/* Success Icon Badge */}
          <div className="flex items-center justify-center sm:justify-start">
            <div className="w-12 h-12 rounded-2xl bg-emerald-100 border border-emerald-300/80 flex items-center justify-center text-emerald-600 shadow-sm">
              <Mail className="w-6 h-6" />
            </div>
          </div>

          <div className="space-y-2 text-xs sm:text-sm text-stone-600">
            <p>
              If an account exists, recovery instructions were sent to{' '}
              <strong className="text-stone-900 font-bold">{email || 'your email'}</strong>.
            </p>
            <p className="text-[11.5px] text-stone-500">
              Enter the recovery code from your newest email below. If you received a reset link, open it in the browser where you requested it.
            </p>
          </div>

          <Link href="/reset-password" className="inline-block font-semibold text-amber-700 hover:underline">Enter recovery code</Link>

          {resendCount > 0 && (
            <div className="p-2.5 bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-xl text-xs flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>A new recovery email was requested.</span>
            </div>
          )}

          {generalError && (
            <Alert variant="error" onClose={() => setGeneralError('')}>
              {generalError}
            </Alert>
          )}

          <div className="pt-2 space-y-3">
            {/* Resend button */}
            <Button
              type="button"
              variant="outline"
              size="md"
              fullWidth
              isLoading={resendLoading}
              onClick={handleResend}
              leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
            >
              ReSend recovery email
            </Button>

            <Link
              href="/login"
              className="flex items-center justify-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-800 transition-colors pt-2"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to sign in</span>
            </Link>
          </div>
        </div>
      </AuthCardLayout>
    );
  }

  return (
    <AuthCardLayout
      title="Reset your password"
      subtitle="Enter your email and we’ll send reset instructions."
      backHref="/login"
      backLabel="← Back to Sign In"
    >
      {!isConfigured && (
        <div className="mb-4 p-3 bg-amber-500/10 border border-amber-500/30 rounded-xl text-xs text-amber-900 flex items-start gap-2.5">
          <Monitor className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold text-amber-950">Offline Desktop Mode Active</p>
            <p className="text-[11.5px] text-amber-800 leading-relaxed">
              Supabase authentication credentials are not configured. Password resets apply to cloud-hosted workspaces.
            </p>
          </div>
        </div>
      )}

      {generalError && (
        <Alert
          variant="error"
          title="Password recovery"
          onClose={() => setGeneralError('')}
          className="mb-4"
        >
          {generalError}
        </Alert>
      )}

      <form onSubmit={handleSubmit} className="space-y-4" noValidate>
        <Input
          label="Work Email"
          type="email"
          placeholder="name@company.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          error={emailError}
          disabled={isLoading}
          leftIcon={<Mail className="w-4 h-4" />}
          helperText="Use the recovery instructions from the newest email."
          autoComplete="email"
          required
        />

        <Button
          type="submit"
          variant="primary"
          size="lg"
          fullWidth
          isLoading={isLoading}
          leftIcon={<Send className="w-3.5 h-3.5" />}
        >
          Send recovery email
        </Button>
      </form>

      {isConfigured && (
        <div className="pt-2 text-center">
          <Link href="/reset-password" className="text-sm font-semibold text-amber-700 hover:underline">
            Enter recovery code
          </Link>
        </div>
      )}

      <div className="pt-2 text-center">
        <Link
          href="/login"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-800 transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Back to sign in</span>
        </Link>
      </div>
    </AuthCardLayout>
  );
}
