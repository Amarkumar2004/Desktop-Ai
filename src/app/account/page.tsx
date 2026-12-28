'use client';

import React, { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowUpRight, Bell, KeyRound, Lock, LogOut, Shield, User } from 'lucide-react';

import AccountMfa from '@/components/account/AccountMfa';
import NotificationChoices from '@/components/account/NotificationChoices';
import UserDropdown from '@/components/account/UserDropdown';
import Badge from '@/components/account/ui/Badge';
import Button from '@/components/account/ui/Button';
import Card from '@/components/account/ui/Card';
import Input from '@/components/account/ui/Input';
import PasswordField from '@/components/account/ui/PasswordField';
import Tabs, { type TabItem } from '@/components/account/ui/Tabs';
import { getUserWorkspaces, renameWorkspace } from '@/backend/services/workspaceService';
import { createClient } from '@/backend/supabase/client';
import { useAuth } from '@/lib/auth/AuthContext';
import { useToast } from '@/lib/toast/ToastContext';

const TABS: TabItem[] = [
  { id: 'profile', label: 'Profile', icon: <User className="w-4 h-4" /> },
  { id: 'notifications', label: 'Notifications', icon: <Bell className="w-4 h-4" /> },
  { id: 'security', label: 'Security', icon: <Shield className="w-4 h-4" /> },
];

const onDay = (iso?: string) => iso
  ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
  : '';

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 p-3.5 bg-stone-50 rounded-xl border border-stone-200/70">
      <dt className="text-[10.5px] font-bold text-stone-500 uppercase tracking-wider">{label}</dt>
      <dd className="mt-1 break-words text-xs font-bold text-stone-900">{children}</dd>
    </div>
  );
}

function Profile() {
  const { user, session, updateProfile } = useAuth();
  const { success, error } = useToast();
  const [fullName, setFullName] = useState(user?.fullName ?? '');
  const [workspace, setWorkspace] = useState<{ id: string; name: string } | null>(null);
  const [workspaceName, setWorkspaceName] = useState('');
  const [saving, setSaving] = useState(false);
  const id = user?.id;

  useEffect(() => {
    if (!id) return;
    let active = true;
    void getUserWorkspaces(id).then(([first]) => {
      if (!active || !first) return;
      setWorkspace({ id: first.id, name: first.name });
      setWorkspaceName(first.name);
    }).catch(() => {});
    return () => { active = false; };
  }, [id]);

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    const name = fullName.trim();
    const place = workspaceName.trim();
    if (!name || (workspace && !place)) {
      error('Not saved', 'Please fill in every field.');
      return;
    }
    setSaving(true);
    try {
      const result = await updateProfile({ fullName: name, ...(place && { workspaceName: place }) });
      if (!result.success) throw new Error(result.error);
      if (workspace && place !== workspace.name) {
        await renameWorkspace(workspace.id, place);
        setWorkspace({ ...workspace, name: place });
      }
      success('Profile saved', 'Your changes are saved in your account.');
    } catch (cause) {
      error('Not saved', cause instanceof Error && cause.message ? cause.message : 'Please try again.');
    } finally {
      setSaving(false);
    }
  };

  const google = session?.user.app_metadata.provider === 'google';
  return (
    <div className="space-y-6">
      <Card title="Profile" subtitle="Your name is shown at the top of the app.">
        <form onSubmit={save} className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Input label="Full name" autoComplete="name" maxLength={100} value={fullName} onChange={(event) => setFullName(event.target.value)} required />
            <Input label="Workspace name" maxLength={100} value={workspaceName} onChange={(event) => setWorkspaceName(event.target.value)} disabled={!workspace} required />
            <Input label="E-mail address" type="email" value={user?.email ?? ''} readOnly helperText="You sign in with this address." />
          </div>
          <div className="flex justify-end pt-4 border-t border-stone-100">
            <Button type="submit" isLoading={saving}>Save changes</Button>
          </div>
        </form>
      </Card>

      <Card title="Your account">
        <dl className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
          <Fact label="Member since">{onDay(user?.createdAt) || 'Unknown'}</Fact>
          <Fact label="Last sign-in">{onDay(session?.user.last_sign_in_at) || 'Unknown'}</Fact>
          <Fact label="You sign in with">{google ? 'Google' : 'E-mail and password'}</Fact>
        </dl>
      </Card>
    </div>
  );
}

function ChangePassword({ onClose }: { onClose: () => void }) {
  const { updatePassword } = useAuth();
  const { success, error } = useToast();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [saving, setSaving] = useState(false);

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (next.length < 8 || !/[A-Z]/.test(next) || !/[0-9]/.test(next)) {
      error('Choose a stronger password', 'Use at least 8 characters with one capital letter and one number.');
      return;
    }
    if (next !== again) {
      error('The passwords differ', 'Type the new password twice in the same way.');
      return;
    }
    setSaving(true);
    try {
      const result = await updatePassword(next, current);
      if (!result.success) throw new Error(result.error);
      success('Password changed', 'Use the new password from now on.');
      onClose();
    } catch (cause) {
      error('Password not changed', cause instanceof Error && cause.message ? cause.message : 'Please try again.');
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-stone-900/40 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-200">
      <div role="dialog" aria-modal="true" aria-label="Change password" className="bg-white w-full max-w-md rounded-2xl border border-stone-200 shadow-2xl p-5 space-y-4">
        <h3 className="flex items-center gap-2 pb-3 border-b border-stone-100 font-bold text-stone-900 text-sm">
          <Lock className="w-4 h-4 text-amber-600" />
          Change password
        </h3>
        <form onSubmit={save} className="space-y-3">
          <PasswordField label="Current password" autoComplete="current-password" value={current} onChange={(event) => setCurrent(event.target.value)} disabled={saving} required />
          <PasswordField label="New password" autoComplete="new-password" value={next} onChange={(event) => setNext(event.target.value)} disabled={saving} showStrength required />
          <PasswordField label="New password again" autoComplete="new-password" value={again} onChange={(event) => setAgain(event.target.value)} disabled={saving} required />
          <div className="flex justify-end gap-2 pt-3 border-t border-stone-100">
            <Button type="button" variant="ghost" size="sm" disabled={saving} onClick={onClose}>Cancel</Button>
            <Button type="submit" size="sm" isLoading={saving}>Change password</Button>
          </div>
        </form>
      </div>
    </div>
  );
}

function Security() {
  const { session } = useAuth();
  const { success, error } = useToast();
  const router = useRouter();
  const [changing, setChanging] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const providers: unknown = session?.user.app_metadata.providers;
  const hasPassword = !Array.isArray(providers) || providers.includes('email');

  const signOutEverywhere = async () => {
    setLeaving(true);
    const result = await createClient()?.auth.signOut({ scope: 'global' }).catch(() => null);
    if (!result || result.error) {
      setLeaving(false);
      error('Not signed out', 'The other devices are still signed in. Check your internet connection and try again.');
      return;
    }
    success('Signed out everywhere', 'Every device has to sign in again.');
    router.push('/login');
  };

  return (
    <div className="space-y-6">
      <Card title="Password">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 bg-stone-50/80 border border-stone-200/70 rounded-xl">
          <p className="flex items-center gap-2 text-xs text-stone-600">
            <KeyRound className="w-4 h-4 shrink-0 text-amber-600" />
            {hasPassword ? 'Use a password that you use nowhere else.' : 'You sign in with Google, so there is no password to change here.'}
          </p>
          {hasPassword && <Button variant="outline" size="sm" onClick={() => setChanging(true)}>Change password</Button>}
        </div>
      </Card>

      <Card title="Two-factor authentication (2FA)" subtitle="A code from your phone in addition to your password.">
        <AccountMfa />
      </Card>

      <Card title="Signed-in devices">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs text-stone-600">
          <p>Lost a device, or signed in on someone else&apos;s computer? This ends the sign-in everywhere, also here.</p>
          <Button variant="danger-outline" size="sm" className="shrink-0" isLoading={leaving} onClick={() => void signOutEverywhere()} leftIcon={<LogOut className="w-3.5 h-3.5" />}>
            Sign out of all devices
          </Button>
        </div>
      </Card>
      {changing && <ChangePassword onClose={() => setChanging(false)} />}
    </div>
  );
}

function AccountSettings() {
  const { user } = useAuth();
  const wanted = useSearchParams().get('tab');
  const [activeTab, setActiveTab] = useState(TABS.some((tab) => tab.id === wanted) ? wanted! : 'profile');

  return (
    <div className="min-h-screen w-full bg-[#FDFBF7] text-stone-800 flex flex-col font-sans antialiased selection:bg-amber-200">
      <header className="sticky top-0 z-40 h-16 w-full bg-white/80 backdrop-blur-md border-b border-stone-200/70 px-4 lg:px-8 flex items-center justify-between shadow-2xs">
        <Link href="/" className="flex items-center gap-3 group select-none">
          <div className="flex items-center justify-center w-8 h-8 rounded-xl bg-amber-500 shadow-sm text-white font-bold group-hover:scale-105 transition-transform">
            <svg viewBox="0 0 24 24" className="w-4 h-4 fill-current text-white" aria-hidden="true">
              <path d="M12 2L15.09 8.26L22 9.27L17 14.14L18.18 21.02L12 17.77L5.82 21.02L7 14.14L2 9.27L8.91 8.26L12 2Z" />
            </svg>
          </div>
          <span className="font-bold text-stone-900 tracking-tight text-base">SUSI AI</span>
        </Link>
        <div className="flex items-center gap-3">
          <Link
            href="/"
            className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-stone-600 hover:text-stone-900 bg-stone-100 hover:bg-stone-200/80 border border-stone-200 rounded-xl transition-colors"
          >
            <span>Dashboard</span>
            <ArrowUpRight className="w-3.5 h-3.5 text-stone-400" />
          </Link>
          <UserDropdown />
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto p-4 sm:p-6 lg:p-8 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-stone-200/60">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-stone-900">Account Settings</h1>
            <p className="text-xs sm:text-sm text-stone-500">Your profile, what SUSI tells you about, and how you sign in.</p>
          </div>
          {user && <Badge variant="amber" dot>{user.fullName}</Badge>}
        </div>

        <div className="lg:hidden">
          <Tabs tabs={TABS} activeTab={activeTab} onChange={setActiveTab} orientation="horizontal" />
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <aside className="hidden lg:block lg:col-span-3 sticky top-24 bg-white border border-stone-200/80 rounded-2xl shadow-2xs p-2">
            <Tabs tabs={TABS} activeTab={activeTab} onChange={setActiveTab} orientation="vertical" />
          </aside>
          <div className="lg:col-span-9 pb-12">
            {/* A new account starts with fresh fields. */}
            {activeTab === 'profile' && <Profile key={user?.id} />}
            {activeTab === 'notifications' && (
              <Card title="Notifications" subtitle="SUSI tells you about your team in the app. It sends no e-mails.">
                <NotificationChoices />
              </Card>
            )}
            {activeTab === 'security' && <Security />}
          </div>
        </div>
      </main>
    </div>
  );
}

export default function AccountSettingsPage() {
  return <Suspense><AccountSettings /></Suspense>;
}
