import type { Metadata } from 'next';
import InfoPage, { type InfoSection } from '@/components/account/InfoPage';

export const metadata: Metadata = { title: 'Security Overview | SUSI AI' };

const SECTIONS: InfoSection[] = [
  { title: 'Your account', points: [
    'New accounts confirm their e-mail address before the first sign-in.',
    'After five wrong passwords in a row the next try has to wait, and longer each time.',
    'You can add a second step with an authenticator app under Account, Security. Data is then only readable after both steps.',
    'The database itself checks for every row that it belongs to the account that asks for it.',
  ] },
  { title: 'Your keys', points: [
    'Keys are encrypted in the database (Supabase Vault). After saving, SUSI only shows the last four characters.',
    'When SUSI cannot tell whose key you pasted, it asks you first instead of trying the key at different services.',
  ] },
  { title: 'Your computer', points: [
    'PC control is off until you allow it. Apps, media, clipboard, windows, keyboard and mouse, and files each have their own switch.',
    'The app only answers on your own computer (127.0.0.1), not in your network.',
  ] },
  { title: 'What the agents build', points: [
    'Previews and tests run in a sealed frame. They cannot read your account, your keys or your files.',
    'Pages that the agents open are treated as information, never as orders.',
  ] },
  { title: 'Reporting a problem', points: [
    'Found a weak spot? Open an issue at github.com/Amarkumar2004/Desktop-Ai. Leave out keys, passwords and personal data.',
  ] },
];

export default function SecurityPage() {
  return <InfoPage path="/security" title="Security Overview" lead="This page says how SUSI AI protects your account, your keys and your computer." sections={SECTIONS} />;
}
