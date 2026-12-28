import { redirect } from 'next/navigation';

/** The settings are a tab of the dashboard. */
export default function SettingsPage() {
  redirect('/?tab=settings');
}
