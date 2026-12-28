import type { Metadata } from 'next';
import InfoPage, { type InfoSection } from '@/components/account/InfoPage';

export const metadata: Metadata = { title: 'Terms of Service | SUSI AI' };

const SECTIONS: InfoSection[] = [
  { title: 'What you get', points: [
    'SUSI is an early version. It is offered as it is, without a guarantee that it always works or fits your purpose.',
    'Features can change or stop, for example when an AI service changes its models or limits.',
  ] },
  { title: 'Your keys and costs', points: [
    'You bring your own keys for AI services. Their terms, limits and prices apply to everything SUSI does with your key.',
    'Agent tasks send many requests. Set a spending limit at your AI service if you use a paid key.',
  ] },
  { title: 'Check the results', points: [
    'AI can be wrong, even when it sounds certain. Check facts, code and advice before you rely on them, above all for health, money and legal questions.',
    'Try out projects that the agents build before you publish or use them. You are responsible for what you publish.',
  ] },
  { title: 'Your computer', points: [
    'SUSI only controls your PC after you allow it, and only in the groups you choose. You are responsible for the orders you give.',
    'Use it only on computers that you are allowed to control.',
  ] },
  { title: 'Fair use', points: [
    'Do not use SUSI to break the law, to harm people, or to get into accounts and systems that are not yours.',
    'Keep your password to yourself. Whoever is signed in to your account can use your keys.',
  ] },
];

export default function TermsPage() {
  return <InfoPage path="/terms" title="Terms of Service" lead="These are the rules for using SUSI AI." sections={SECTIONS} />;
}
