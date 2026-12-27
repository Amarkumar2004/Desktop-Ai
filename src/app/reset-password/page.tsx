import { cookies } from 'next/headers';
import { createClient } from '@/backend/supabase/server';
import { hasRecoveryGrant, recoveryCookie } from '@/lib/auth/recovery';
import ResetPasswordForm from './ResetPasswordForm';

export default async function ResetPasswordPage() {
  const cookieStore = await cookies();
  const grant = cookieStore.get(recoveryCookie)?.value;
  const supabase = grant ? await createClient() : null;
  const claims = await supabase?.auth.getClaims();
  const id = claims?.data?.claims.session_id;
  return <ResetPasswordForm recoveryVerified={!!id && hasRecoveryGrant(grant, id)} />;
}
