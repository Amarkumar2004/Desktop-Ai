import { redirect } from 'next/navigation';

/** An older address of the Code page. */
export default function CodeAssistantPage() {
  redirect('/?tab=code');
}
