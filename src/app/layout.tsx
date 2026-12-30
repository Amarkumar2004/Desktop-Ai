import type { Metadata } from 'next';
import './globals.css';
import { ToastProvider } from '@/lib/toast/ToastContext';
import DesktopSetupGate from '@/lib/desktop/DesktopSetupGate';
import { AuthProvider } from '@/lib/auth/AuthContext';
import TeamDesk from '@/components/team/TeamDesk';
import UpdateNotice from '@/components/desktop/UpdateNotice';

export const metadata: Metadata = {
  title: 'SUSI AI: say it, and your AI team does it',
  description: 'A Windows assistant that listens and talks in Hindi and English, with four AI agents who research, compare, build and test for you.',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full w-full bg-[#FDFBF7] text-stone-800 flex flex-col overflow-x-hidden overflow-y-auto font-sans">
        <ToastProvider>
          <AuthProvider>
            <DesktopSetupGate>{children}</DesktopSetupGate>
            <TeamDesk />
            <UpdateNotice />
          </AuthProvider>
        </ToastProvider>
      </body>
    </html>
  );
}
