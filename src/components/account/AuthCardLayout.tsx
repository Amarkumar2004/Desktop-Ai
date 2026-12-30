'use client';

import React from 'react';
import Link from 'next/link';
import { ArrowLeft, Monitor } from 'lucide-react';
import AgentAvatar from '@/components/common/AgentAvatar';
import Brand from '@/components/nav/Brand';
import { ExternalLink } from '@/components/team/Markdown';
import { TEAM_AGENT_IDS, TEAM_AGENTS } from '@/lib/agentTeam/types';
import type { AgentId } from '@/types/dashboard';

/** Whom one signs in to: the four agents and what each of them does. */
function TeamPanel() {
  return (
    <aside aria-label="Your AI team" className="hidden h-full flex-col justify-center rounded-3xl border border-amber-200/80 bg-linear-to-br from-amber-100 via-amber-50 to-white p-10 shadow-card lg:flex">
      <h2 className="max-w-md text-3xl font-bold leading-tight tracking-tight text-stone-900">Say it or write it. Your AI team does it.</h2>
      <p className="mt-2.5 text-sm text-stone-700">In Hindi or English, from a small question to a whole website.</p>
      <ul className="mt-8 grid gap-3 xl:grid-cols-2">
        {TEAM_AGENT_IDS.map((id) => (
          <li key={id} className="flex items-center gap-3.5 rounded-2xl border border-white bg-white/75 p-3.5">
            <AgentAvatar id={id.toLowerCase() as AgentId} size="lg" />
            <p className="min-w-0 text-[12px] leading-snug text-stone-600">
              <span className="block text-sm font-semibold text-stone-900">{id}, {TEAM_AGENTS[id].role}</span>
              {TEAM_AGENTS[id].does}
            </p>
          </li>
        ))}
      </ul>
    </aside>
  );
}

/** This computer has no account service, as in the source code without its settings. */
export function NoAccountsNotice() {
  return (
    <p className="mb-5 flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">
      <Monitor className="mt-px h-4 w-4 shrink-0 text-amber-600" aria-hidden />
      <span>Accounts are not set up here. SUSI works without one. <Link href="/" className="font-semibold underline underline-offset-2">Go to the dashboard</Link></span>
    </p>
  );
}

interface AuthCardLayoutProps {
  title: string;
  subtitle: string;
  /** The way back at the top right. */
  back?: { href: string; label: string };
  children: React.ReactNode;
}

/** The frame of all pages around signing in. */
export default function AuthCardLayout({ title, subtitle, back, children }: AuthCardLayoutProps) {
  return (
    <div className="page-bg flex min-h-dvh w-full flex-col px-4 text-stone-800 sm:px-6 lg:px-8">
      <header className="mx-auto flex h-16 w-full max-w-6xl shrink-0 items-center justify-between">
        <Link href="/" aria-label="SUSI AI, dashboard" className="group rounded-xl"><Brand /></Link>
        {back && <Link href={back.href} className="btn btn-ghost"><ArrowLeft className="h-4 w-4" aria-hidden /> {back.label}</Link>}
      </header>
      <main className="mx-auto grid w-full max-w-6xl flex-1 content-center items-stretch gap-6 py-4 lg:grid-cols-[minmax(0,1fr)_27rem] xl:gap-8">
        <TeamPanel />
        <section aria-labelledby="auth-title" className="card mx-auto flex w-full max-w-md flex-col justify-center p-6 animate-in fade-in slide-in-from-bottom-4 sm:p-8 lg:max-w-none lg:min-h-[36rem]">
          <h1 id="auth-title" className="text-2xl font-bold tracking-tight text-stone-900">{title}</h1>
          <p className="mb-6 mt-1 text-pretty text-sm text-stone-600">{subtitle}</p>
          {children}
        </section>
      </main>
      <footer className="mx-auto flex w-full max-w-6xl shrink-0 flex-wrap items-center justify-center gap-x-5 gap-y-1 py-4 text-[12px] text-stone-600">
        <span>© 2026 SUSI AI</span>
        <ExternalLink href="/security" className="hover:text-stone-900 hover:underline">Security</ExternalLink>
        <ExternalLink href="/privacy" className="hover:text-stone-900 hover:underline">Privacy</ExternalLink>
        <ExternalLink href="/terms" className="hover:text-stone-900 hover:underline">Terms</ExternalLink>
      </footer>
    </div>
  );
}
