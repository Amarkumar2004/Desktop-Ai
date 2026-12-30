import { redirect } from 'next/navigation';

/** An older address of the Analysis page. */
export default function AnalysisPage() {
  redirect('/?tab=analysis');
}
