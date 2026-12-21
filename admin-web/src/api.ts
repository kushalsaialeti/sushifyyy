import { createClient } from '@supabase/supabase-js';

export const labels = {
  karaoke: 'Karaoke import', video: 'Performance video', monitor: 'Live monitoring',
  noise: 'Noise reduction', strong: 'Strong Clean mode', wav: 'WAV export', studio: 'Studio quality',
} as const;
export type FeatureKey = keyof typeof labels;
export const featureKeys = Object.keys(labels) as FeatureKey[];
export type Permissions = Partial<Record<FeatureKey, boolean>>;
export type Creator = {
  id: string; email: string | null; name: string; status: 'approved' | 'pending' | 'revoked';
  updatedAt: string; permissions: Permissions;
};
export type Feature = { feature_key: FeatureKey; visibility: 'all' | 'selected' | 'hidden'; allowed_creator_ids: string[] };
export type Audit = { actor_id: string; creator_id: string | null; action: string; details: Record<string, string | boolean>; changed_at: string };
export type Overview = { creators: Creator[]; features: Feature[]; audit: Audit[] };

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
export const client = url && /^https:\/\/[^/\s]+\/?$/.test(url) && key?.startsWith('sb_publishable_')
  ? createClient(url, key, { auth: { storage: window.sessionStorage, detectSessionInUrl: false } }) : null;

export async function perform<T>(body: Record<string, unknown>): Promise<T> {
  if (!client) throw new Error('Admin sign-in is not configured.');
  const { data, error } = await client.functions.invoke<T>('studio-admin', { body });
  if (error) {
    const detail = error.context instanceof Response ? await error.context.json().catch(() => null) : null;
    throw new Error(typeof detail?.error === 'string' ? detail.error : error.message);
  }
  return data as T;
}

export function available(feature: Feature, id: string) {
  return feature.visibility === 'all' || (feature.visibility === 'selected' && feature.allowed_creator_ids.includes(id));
}
