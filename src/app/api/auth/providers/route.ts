import { getSupabaseServerKey } from '@/backend/supabase/server';
import { getSupabaseUrl } from '@/backend/supabase/client';

export async function GET() {
  const url = getSupabaseUrl();
  const key = getSupabaseServerKey();
  let google = false;
  if (url && key) {
    try {
      const response = await fetch(new URL('/auth/v1/settings', url), {
        headers: { apikey: key },
        next: { revalidate: 60 },
        signal: AbortSignal.timeout(4000),
      });
      if (response.ok) google = (await response.json()).external?.google === true;
    } catch {
      // Keep the provider hidden when its status cannot be verified.
    }
  }
  return Response.json({ google });
}
