'use client';

import { beginDesktopSignup, waitForDesktopConfirmation } from '@/lib/desktop/emailConfirmation';
import { isNativeDesktop } from '@/lib/desktop/DesktopSetupGate';
import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { ExternalLink } from '@/components/team/Markdown';
import { User, Mail, Building2, Check, ArrowRight, Monitor } from 'lucide-react';
import AuthCardLayout from '@/components/account/AuthCardLayout';
import Input from '@/components/account/ui/Input';
import PasswordField from '@/components/account/ui/PasswordField';
import Button from '@/components/account/ui/Button';
import Alert from '@/components/account/ui/Alert';
import { useAuth } from '@/lib/auth/AuthContext';
import { useToast } from '@/lib/toast/ToastContext';

export default function SignupPage() {
  const { signup, isConfigured } = useAuth();
  const { success, error: toastError } = useToast();

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [workspaceName, setWorkspaceName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [agreeTerms, setAgreeTerms] = useState(false);

  // Validation & Loading states
  const [isLoading, setIsLoading] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [successBanner, setSuccessBanner] = useState(false);
  const [confirmationBanner, setConfirmationBanner] = useState(false);

  const [desktop, setDesktop] = useState(false);
  const [confirmationId, setConfirmationId] = useState<string | null>(null);
  useEffect(() => setDesktop(isNativeDesktop()), []);
  useEffect(() => {
    if (!confirmationId) return;
    const controller = new AbortController();
    void waitForDesktopConfirmation(confirmationId, controller.signal).then(() => {
      if (!controller.signal.aborted) window.location.replace('/');
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) {
        setErrors({ general: error instanceof Error ? error.message : 'Automatic sign-in could not finish.' });
        setConfirmationId(null);
      }
    });
    return () => controller.abort();
  }, [confirmationId]);

  // Real-time password requirement checks
  const hasMinLength = password.length >= 8 && new TextEncoder().encode(password).length <= 72;
  const hasUppercase = /[A-Z]/.test(password);
  const hasNumber = /[0-9]/.test(password);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const newErrors: Record<string, string> = {};

    if (!fullName.trim()) newErrors.fullName = 'Please enter your full name.';
    if (!email.trim()) {
      newErrors.email = 'Please enter your work email.';
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      newErrors.email = 'Please enter a valid work email address.';
    }
    if (!workspaceName.trim()) newErrors.workspaceName = 'Please enter a workspace name.';
    if (!password) {
      newErrors.password = 'Password is required.';
    } else if (!hasMinLength || !hasUppercase || !hasNumber) {
      newErrors.password = 'Please meet all password requirements.';
    }
    if (!confirmPassword) {
      newErrors.confirmPassword = 'Please confirm your password.';
    } else if (password !== confirmPassword) {
      newErrors.confirmPassword = 'Passwords do not match.';
    }
    if (!agreeTerms) {
      newErrors.terms = 'You must agree to the Terms of Service & Privacy Policy.';
    }

    setErrors(newErrors);
    if (Object.keys(newErrors).length > 0) return;

    setIsLoading(true);
    try {
      const details = {
        fullName: fullName.trim(),
        email: email.trim(),
        workspaceName: workspaceName.trim(),
        password,
      };
      if (isNativeDesktop()) {
        const result = await beginDesktopSignup(details);
        if (result.signedIn) {
          window.location.replace('/');
          return;
        }
        setPassword('');
        setConfirmPassword('');
        setConfirmationId(result.id);
        setConfirmationBanner(true);
        return;
      }
      const res = await signup(details);

      if (res.success) {
        setSuccessBanner(true);
        success('Workspace created!', `Welcome to SUSI AI, ${fullName}`);
        window.location.replace('/');
      } else if (res.emailConfirmationRequired) {
        setPassword('');
        setConfirmPassword('');
        setConfirmationBanner(true);
        success('Confirmation Email Dispatched', 'Check your inbox to verify your account.');
      } else {
        toastError('Signup Failed', res.error || 'Unable to create account');
        setErrors({ general: res.error || 'Registration failed' });
      }
    } catch (error) {
      setErrors({ general: error instanceof Error ? error.message : 'An unexpected error occurred during signup.' });
    } finally {
      setIsLoading(false);
    }
  };

  if (confirmationBanner) {
    return (
      <AuthCardLayout title="Confirm your email"
        subtitle={'Open the confirmation link sent to ' + email.trim() + '.'}
        backHref="/login" backLabel="Back to sign in">
        {errors.general && <Alert variant="error" title="Automatic sign-in unavailable">{errors.general}</Alert>}
        <p className="text-sm text-stone-600">{desktop && confirmationId
          ? 'Open the link on this PC and leave SUSI AI open. The app will finish signing you in and open your workspace.'
          : 'Once your email is confirmed, you can return to SUSI AI and sign in with your password.'}</p>
        <div className="mt-4 flex flex-wrap gap-4 text-sm">
          <Link className="font-semibold text-amber-700 underline" href="/login">Go to sign-in</Link>
          <button type="button" className="font-semibold text-stone-700 underline" onClick={() => {
            setConfirmationId(null);
            setConfirmationBanner(false);
            setErrors({});
          }}>Start over</button>
        </div>
      </AuthCardLayout>
    );
  }

  return (
    <AuthCardLayout
      title="Create your workspace"
      subtitle="Build and manage your autonomous AI workforce."
      backHref="/login"
      backLabel="← Sign In"
      maxWidth="max-w-lg"
    >
      {/* Offline Desktop Notice when Supabase is unconfigured */}
      {!isConfigured && (
        <div className="mb-4 p-3 bg-amber-500/10 border border-amber-500/30 rounded-xl text-xs text-amber-900 flex items-start gap-2.5">
          <Monitor className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="font-semibold text-amber-950">Offline Desktop Mode Active</p>
            <p className="text-[11.5px] text-amber-800 leading-relaxed">
              Supabase cloud authentication is not configured on this machine. You can use all local desktop AI tools and agent swarms directly without registration.
            </p>
            <Link
              href="/"
              className="inline-flex items-center gap-1 font-bold text-amber-700 hover:text-amber-800 underline mt-1"
            >
              Continue to Desktop Hub →
            </Link>
          </div>
        </div>
      )}

      {successBanner && (
        <Alert
          variant="success"
          title="Workspace Created!"
          className="mb-4"
        >
          Your autonomous workspace is ready. Redirecting to your dashboard...
        </Alert>
      )}

      {errors.terms && (
        <Alert
          variant="error"
          onClose={() => setErrors((prev) => ({ ...prev, terms: '' }))}
          className="mb-4"
        >
          {errors.terms}
        </Alert>
      )}

      {errors.general && (
        <Alert
          variant="error"
          onClose={() => setErrors((prev) => ({ ...prev, general: '' }))}
          className="mb-4"
        >
          {errors.general}
        </Alert>
      )}

      <form onSubmit={handleSubmit} className="space-y-4" noValidate>
        {/* Full Name */}
        <Input
          label="Full Name"
          type="text"
          placeholder="e.g. Alex Rivera"
          value={fullName}
          onChange={(e) => setFullName(e.target.value)}
          error={errors.fullName}
          disabled={isLoading}
          leftIcon={<User className="w-4 h-4" />}
          required
        />

        {/* Work Email */}
        <Input
          label="Work Email"
          type="email"
          placeholder="alex@company.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          error={errors.email}
          disabled={isLoading}
          leftIcon={<Mail className="w-4 h-4" />}
          autoComplete="email"
          required
        />

        {/* Workspace Name */}
        <Input
          label="Workspace Name"
          type="text"
          placeholder="Acme Operations Hub"
          value={workspaceName}
          onChange={(e) => setWorkspaceName(e.target.value)}
          error={errors.workspaceName}
          disabled={isLoading}
          leftIcon={<Building2 className="w-4 h-4" />}
          helperText="You can invite team members to this workspace later."
          required
        />

        {/* Password */}
        <PasswordField
          label="Password"
          placeholder="Create a strong password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={errors.password}
          disabled={isLoading}
          autoComplete="new-password"
          showStrength
          required
        />

        {/* Confirm Password */}
        <PasswordField
          label="Confirm Password"
          placeholder="Re-enter your password"
          value={confirmPassword}
          onChange={(e) => setConfirmPassword(e.target.value)}
          error={errors.confirmPassword}
          disabled={isLoading}
          autoComplete="new-password"
          required
        />

        {/* Password Requirements Badges */}
        <div className="bg-stone-50 border border-stone-200/80 rounded-xl p-3 space-y-2">
          <p className="text-[11px] font-bold text-stone-600 uppercase tracking-wider">
            Password requirements:
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5 text-xs">
            <div className="flex items-center gap-1.5">
              <span
                className={`w-4 h-4 rounded-full flex items-center justify-center transition-colors ${
                  hasMinLength ? 'bg-emerald-500 text-white' : 'bg-stone-200 text-stone-400'
                }`}
              >
                <Check className="w-2.5 h-2.5" />
              </span>
              <span className={hasMinLength ? 'text-emerald-700 font-semibold' : 'text-stone-500'}>
                8+ characters
              </span>
            </div>

            <div className="flex items-center gap-1.5">
              <span
                className={`w-4 h-4 rounded-full flex items-center justify-center transition-colors ${
                  hasUppercase ? 'bg-emerald-500 text-white' : 'bg-stone-200 text-stone-400'
                }`}
              >
                <Check className="w-2.5 h-2.5" />
              </span>
              <span className={hasUppercase ? 'text-emerald-700 font-semibold' : 'text-stone-500'}>
                One uppercase
              </span>
            </div>

            <div className="flex items-center gap-1.5">
              <span
                className={`w-4 h-4 rounded-full flex items-center justify-center transition-colors ${
                  hasNumber ? 'bg-emerald-500 text-white' : 'bg-stone-200 text-stone-400'
                }`}
              >
                <Check className="w-2.5 h-2.5" />
              </span>
              <span className={hasNumber ? 'text-emerald-700 font-semibold' : 'text-stone-500'}>
                One number
              </span>
            </div>
          </div>
        </div>

        {/* Terms and conditions */}
        <div className="pt-1">
          <label className="flex items-start gap-2.5 cursor-pointer select-none text-xs text-stone-600">
            <input
              type="checkbox"
              checked={agreeTerms}
              onChange={(e) => setAgreeTerms(e.target.checked)}
              disabled={isLoading}
              className="mt-0.5 w-4 h-4 rounded border-stone-300 text-amber-500 focus:ring-amber-400 accent-amber-500 cursor-pointer"
            />
            <span>
              I agree to the{' '}
              <ExternalLink href="/terms" className="font-semibold text-stone-800 underline hover:text-amber-600">
                Terms of Service
              </ExternalLink>{' '}
              and{' '}
              <ExternalLink href="/privacy" className="font-semibold text-stone-800 underline hover:text-amber-600">
                Privacy Policy
              </ExternalLink>
              .
            </span>
          </label>
        </div>

        {/* Submit button */}
        <Button
          type="submit"
          variant="primary"
          size="lg"
          fullWidth
          isLoading={isLoading}
          rightIcon={<ArrowRight className="w-4 h-4" />}
        >
          Create account
        </Button>
      </form>

      {/* Already have an account */}
      <div className="pt-2 text-center text-xs text-stone-600">
        Already have an account?{' '}
        <Link
          href="/login"
          className="font-bold text-amber-600 hover:text-amber-700 hover:underline transition-colors"
        >
          Sign in
        </Link>
      </div>
    </AuthCardLayout>
  );
}
