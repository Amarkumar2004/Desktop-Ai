'use client';

import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { Loader2, MapPin, Search, Send, X } from 'lucide-react';
import { SPECIALIST_SECTIONS, SPECIALISTS, type Specialist, type SpecialistSection } from '@/data/specialists';
import { openTeamTask, useTeam } from '@/lib/agentTeam/client';
import { findSpecialists } from '@/lib/agentTeam/findSpecialists';
import { specialistWork, type SpecialistWork } from '@/lib/agentTeam/specialistWork';
import SpecialistFace from './SpecialistFace';
import { useSpecialistTask } from './useSpecialistTask';

const SECTIONS = Object.entries(SPECIALIST_SECTIONS) as Array<[SpecialistSection, string]>;
/** So many cards come at once. All 284 would make the page long and slow. */
const PAGE = 24;

function TaskForm({ person }: { person: Specialist }) {
  const { text, setText, start, starting, locked } = useSpecialistTask(person.id);
  const field = `task-for-${person.id}`;
  return (
    <form className="space-y-2 border-t border-stone-200 pt-3" onSubmit={(event) => { event.preventDefault(); void start(); }}>
      <label htmlFor={field} className="block text-[11px] font-semibold text-stone-600">Task for {person.name}</label>
      <textarea id={field} rows={3} autoFocus value={text} disabled={locked} maxLength={24_000} onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => { if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) void start(); }}
        placeholder={locked ? 'Sign in to give a task.' : 'What should be done? Any language is fine.'}
        className="w-full resize-y rounded-lg border border-stone-200 bg-white p-2 text-xs text-stone-900 outline-none placeholder:text-stone-500 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20" />
      <button type="submit" disabled={locked || starting || !text.trim()} className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-amber-500 px-3 py-2 text-xs font-bold text-white shadow-xs hover:bg-amber-600 disabled:opacity-50">
        {starting ? <Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" /> : <Send className="h-3.5 w-3.5" />} {starting ? 'Starting' : 'Start the task'}
      </button>
    </form>
  );
}

function PersonCard({ person, work, open, onOpen }: { person: Specialist; work?: SpecialistWork; open: boolean; onOpen: () => void }) {
  const small = 'rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-[11px] font-bold text-stone-800 hover:border-amber-400 hover:bg-amber-50';
  return (
    <li className={`flex flex-col gap-2.5 rounded-2xl border p-3.5 ${work ? 'border-amber-400 bg-amber-50' : open ? 'border-amber-400 bg-white' : 'border-stone-200/80 bg-white'}`}>
      <div className="flex items-center gap-3">
        <SpecialistFace id={person.id} size={44} />
        <div className="min-w-0">
          <h4 className="text-[13px] font-bold text-stone-900">{person.name}</h4>
          <p className="text-[11.5px] leading-tight text-stone-600">{person.role}</p>
        </div>
        <Link href={`/agent-town?agent=${person.id}`} aria-label={`Show ${person.name} in Agent Town`} title="Show in Agent Town" className="ml-auto shrink-0 self-start rounded-lg p-1.5 text-stone-500 hover:bg-stone-100 hover:text-stone-900"><MapPin className="h-3.5 w-3.5" /></Link>
      </div>
      <p className="text-xs leading-snug text-stone-700">{person.does}.</p>
      {work && <p className="text-[11px] leading-snug text-amber-900 [overflow-wrap:anywhere]"><b>At work:</b> {work.activity || work.title}</p>}
      <div className="mt-auto flex items-center justify-between gap-2">
        <span className="text-[11px] text-stone-500">{SPECIALIST_SECTIONS[person.section]}</span>
        {work ? <button type="button" onClick={() => openTeamTask(work.taskId)} className={small}>Open the task</button>
          : <button type="button" aria-expanded={open} onClick={onOpen} className={small}>{open ? 'Close' : 'Give a task'}</button>}
      </div>
      {open && !work && <TaskForm person={person} />}
    </li>
  );
}

/** Every specialist that SUSI can call, to look through and to give a task to one of them directly. */
export default function SpecialistDirectory({ id }: { id?: string }) {
  const { runs } = useTeam();
  const work = useMemo(() => specialistWork(runs), [runs]);
  const [search, setSearch] = useState('');
  const [section, setSection] = useState<SpecialistSection | null>(null);
  const [shown, setShown] = useState(PAGE);
  const [open, setOpen] = useState<string | null>(null);
  const wanted = useDeferredValue(search);
  const box = useRef<HTMLElement>(null);

  // The page around it is drawn after the address has changed, so the browser does not find the place by itself.
  useEffect(() => {
    if (id && window.location.hash === `#${id}`) box.current?.scrollIntoView();
  }, [id]);

  const found = useMemo(() => findSpecialists(wanted), [wanted]);
  const people = useMemo(() => {
    const list = section ? found.filter((person) => person.section === section) : found;
    // Who works now comes first, so that nobody has to look for them.
    return work.size ? [...list].sort((a, b) => Number(work.has(b.id)) - Number(work.has(a.id))) : list;
  }, [found, section, work]);

  const choose = (next: SpecialistSection | null) => {
    setSection(next);
    setShown(PAGE);
  };
  const pill = (active: boolean) => `shrink-0 whitespace-nowrap rounded-full border px-3 py-1 text-[11.5px] font-semibold transition-colors ${active ? 'border-stone-900 bg-stone-900 text-white' : 'border-stone-200 bg-white text-stone-700 hover:border-amber-400 hover:bg-amber-50'}`;

  return (
    <section ref={box} id={id} aria-labelledby="specialists-title" className="scroll-mt-20 space-y-4 rounded-2xl border border-stone-200/80 bg-stone-50/60 p-4 sm:p-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="specialists-title" className="text-lg font-black tracking-tight text-stone-900">{SPECIALISTS.length} specialists</h2>
          <p className="mt-0.5 text-xs text-stone-600">SUSI calls the right ones for every project. You can also give a task to one of them directly.</p>
        </div>
        <div className="relative w-full sm:w-80">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-500" aria-hidden />
          <input value={search} onChange={(event) => { setSearch(event.target.value); setShown(PAGE); }} aria-label="Find a specialist by name or job" placeholder="Name or job, for example tax or logo"
            className="w-full rounded-xl border border-stone-200 bg-white py-2 pl-9 pr-9 text-xs text-stone-900 outline-none placeholder:text-stone-500 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20" />
          {search && <button type="button" aria-label="Clear the search" onClick={() => setSearch('')} className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-stone-500 hover:text-stone-900"><X className="h-3.5 w-3.5" /></button>}
        </div>
      </div>
      <div role="group" aria-label="Departments" className="flex gap-1.5 overflow-x-auto pb-1 sm:flex-wrap sm:overflow-visible sm:pb-0">
        <button type="button" aria-pressed={!section} onClick={() => choose(null)} className={pill(!section)}>All</button>
        {SECTIONS.map(([key, label]) => {
          const count = found.filter((person) => person.section === key).length;
          return (count > 0 || key === section) && <button key={key} type="button" aria-pressed={section === key} onClick={() => choose(section === key ? null : key)} className={pill(section === key)}>{label} <span className="font-normal opacity-75">{count}</span></button>;
        })}
      </div>
      {people.length ? (
        <ul className="grid items-start gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
          {people.slice(0, shown).map((person) => <PersonCard key={person.id} person={person} work={work.get(person.id)} open={open === person.id} onOpen={() => setOpen(open === person.id ? null : person.id)} />)}
        </ul>
      ) : <p className="p-8 text-center text-xs text-stone-600">Nobody fits. Try another English word{section ? ' or another department' : ''}.</p>}
      {people.length > shown && (
        <button type="button" onClick={() => setShown(shown + PAGE)} className="mx-auto block rounded-xl border border-stone-300 bg-white px-4 py-2 text-xs font-bold text-stone-800 hover:border-amber-400 hover:bg-amber-50">Show more ({people.length - shown} left)</button>
      )}
    </section>
  );
}
