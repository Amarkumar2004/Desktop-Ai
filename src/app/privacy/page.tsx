import type { Metadata } from 'next';
import InfoPage, { type InfoSection } from '@/components/account/InfoPage';

export const metadata: Metadata = { title: 'Privacy Policy | SUSI AI' };

const SECTIONS: InfoSection[] = [
  { title: 'What is stored in your account', points: [
    'Your name, e-mail address and workspace name. Supabase, the database service behind SUSI, keeps your password only in scrambled form.',
    'Your API keys, encrypted.',
    'Your chats, your tasks, and what the agents researched and built for you.',
  ] },
  { title: 'What stays on your computer', points: [
    'Your choices for PC control, and your earlier works under "Quick code".',
    'If you use SUSI without an account, your tasks stay on the computer it runs on.',
  ] },
  { title: 'What goes to other services', points: [
    'What you ask, together with the files you add, goes to the AI service whose key you use.',
    'While the live voice is on, the sound of your microphone goes to Google. It switches itself off after 15 minutes without use. The simple voice sends single recordings to the speech service whose key you use, and the text it speaks to Google or ElevenLabs.',
    'For research, SUSI sends search words to search services such as DuckDuckGo and Wikipedia and opens the websites it reads.',
    'For the weather, SUSI sends the name of the place to Open-Meteo.',
  ] },
  { title: 'What does not happen', points: [
    'SUSI shows no advertising, sells no data and contains no tracking by advertising or statistics services.',
  ] },
  { title: 'Deleting your data', points: [
    'You can delete single tasks, chats and keys in the app at any time.',
    'There is no button yet that deletes the whole account. Ask whoever gave you SUSI, or open an issue at github.com/Amarkumar2004/Desktop-Ai without writing personal data into it.',
  ] },
];

export default function PrivacyPage() {
  return <InfoPage path="/privacy" title="Privacy Policy" lead="This page says which data SUSI AI keeps, where it is, and which services receive it." sections={SECTIONS} />;
}
