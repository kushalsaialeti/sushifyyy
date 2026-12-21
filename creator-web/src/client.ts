import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
export const callback = window.location.origin + '/';
export const client = /^https:\/\/[a-z0-9]+\.supabase\.co\/?$/.test(url) && key?.startsWith('sb_publishable_')
  ? createClient(url, key, { auth: { flowType: 'pkce', storage: sessionStorage,
      storageKey: 'creator-' + new URL(url).hostname, persistSession: true, detectSessionInUrl: true } })
  : null;

export async function invoke<T>(name: 'cloudinary-videos' | 'song-catalog', body: Record<string, unknown>): Promise<T> {
  if (!client) throw new Error('Studio is not configured.');
  const { data, error } = await client.functions.invoke(name, { body });
  if (error) {
    const detail = error.context instanceof Response ? await error.context.json().catch(() => null) : null;
    throw new Error(detail?.error || 'Reconnect and check your access.');
  }
  return data;
}
