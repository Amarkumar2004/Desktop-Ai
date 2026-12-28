import Link from 'next/link';

const PAGES = [['/terms', 'Terms of Service'], ['/privacy', 'Privacy Policy'], ['/security', 'Security Overview']] as const;

export interface InfoSection { title: string; points: string[] }

/** The pages about terms, privacy and security. Everybody can read them without signing in. */
export default function InfoPage({ path, title, lead, sections }: { path: string; title: string; lead: string; sections: InfoSection[] }) {
  return (
    <main className="min-h-screen w-full bg-[#FDFBF7] px-4 py-8 text-stone-800 sm:px-6 sm:py-12">
      <div className="mx-auto max-w-2xl">
        <Link href="/" className="text-sm font-bold text-stone-900 hover:text-amber-700">SUSI AI</Link>
        <h1 className="mt-6 text-2xl font-bold tracking-tight text-stone-900">{title}</h1>
        <p className="mt-2 text-sm leading-relaxed text-stone-600">{lead}</p>
        {sections.map((section) => (
          <section key={section.title} className="mt-7">
            <h2 className="text-base font-bold text-stone-900">{section.title}</h2>
            <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-stone-700">
              {section.points.map((point) => <li key={point}>{point}</li>)}
            </ul>
          </section>
        ))}
        <footer className="mt-10 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-stone-200 pt-4 text-xs text-stone-500">
          <span>Last changed on 28 December 2026</span>
          {PAGES.filter(([href]) => href !== path).map(([href, label]) => (
            <Link key={href} href={href} className="font-semibold text-stone-700 underline underline-offset-2 hover:text-amber-700">{label}</Link>
          ))}
        </footer>
      </div>
    </main>
  );
}
