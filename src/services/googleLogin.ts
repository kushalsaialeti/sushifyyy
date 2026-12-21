import * as SecureStore from 'expo-secure-store';
import { openAuthSessionAsync } from 'expo-web-browser';

import { supabase } from './supabase';

type Purpose = 'listener' | 'studio';
const pendingKey = 'sushify.oauth.pending';
const redirect = (purpose: Purpose) => purpose === 'studio' ? 'sushifyyyy://login' : 'sushifyyyy://listen';
let inFlight = false;

async function finish(url: string, purpose: Purpose, flowId: string) {
  const callback = new URL(url);
  const codes = callback.searchParams.getAll('code');
  if (!supabase || callback.protocol + '//' + callback.host !== redirect(purpose) ||
    callback.username || callback.password || callback.hash || (callback.pathname && callback.pathname !== '/') ||
    callback.searchParams.has('error') || codes.length !== 1 || !codes[0] || codes[0].length > 2048) {
    throw new Error('Invalid Google callback');
  }
  await SecureStore.deleteItemAsync(pendingKey);
  const { data, error } = await supabase.auth.exchangeCodeForSession(codes[0], { flowId });
  if (error) throw error;
  if (!data.user?.identities?.some((identity) => identity.provider === 'google')) {
    await supabase.auth.signOut({ scope: 'local' });
    throw new Error('Google account required');
  }
  if (purpose === 'studio') {
    const result = await supabase.functions.invoke('song-catalog', { body: { action: 'requestStudio' } });
    if (result.error) throw result.error;
  }
}

export async function googleLogin(purpose: Purpose) {
  if (!supabase || inFlight) return false;
  inFlight = true;
  try {
    const redirectTo = redirect(purpose);
    const { data, error } = await supabase.auth.signInWithOAuth({
      provider: 'google', options: { redirectTo, skipBrowserRedirect: true, queryParams: { prompt: 'select_account' } },
    });
    if (error) throw error;
    const auth = new URL(data.url);
    if (!data.flowId || auth.protocol !== 'https:' || auth.searchParams.get('code_challenge_method') !== 's256') {
      throw new Error('Secure Google sign-in unavailable');
    }
    await SecureStore.setItemAsync(pendingKey, JSON.stringify({ purpose, flowId: data.flowId, createdAt: Date.now() }));
    const result = await openAuthSessionAsync(data.url, redirectTo);
    if (result.type !== 'success') return false;
    await finish(result.url, purpose, data.flowId);
    return true;
  } finally {
    await SecureStore.deleteItemAsync(pendingKey).catch(() => undefined);
    inFlight = false;
  }
}

// Android may reclaim the process while the system browser is in front.
export async function resumeGoogleLogin(url: string) {
  if (inFlight || !url.includes('code=')) return;
  const saved = await SecureStore.getItemAsync(pendingKey);
  if (!saved || inFlight) return;
  const { purpose, createdAt, flowId } = JSON.parse(saved);
  const age = Date.now() - createdAt;
  if (!Number.isFinite(age) || age < 0 || age > 10 * 60_000 || !flowId ||
    (purpose !== 'listener' && purpose !== 'studio')) return;
  inFlight = true;
  try { await finish(url, purpose, flowId); }
  finally { inFlight = false; }
}
