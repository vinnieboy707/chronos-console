// PURPOSE: Supabase module or file in chronos-console.
import { createClient } from '@supabase/supabase-js';
const url = process.env.SUPABASE_URL;
const anon = process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY;
if (!url || !anon) throw new Error('SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY (or SUPABASE_ANON_KEY) must be set (server only, never expose SERVICE_ROLE_KEY to frontend)');
export const supabase = createClient(url, anon);
export async function insertHeartbeat(row) {
  const { error } = await supabase.from('heartbeats').upsert(row, { onConflict: 'service' });
  if (error) throw error;
}
