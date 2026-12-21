import 'react-native-url-polyfill/auto';

import { createClient } from '@supabase/supabase-js';
import { CryptoDigestAlgorithm, digest, getRandomValues } from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';

// Supabase otherwise falls back to a plain PKCE challenge on older JS runtimes.
if (!globalThis.crypto) Object.defineProperty(globalThis, 'crypto', { value: {}, configurable: true });
if (!globalThis.crypto.getRandomValues) Object.assign(globalThis.crypto, { getRandomValues });
if (!globalThis.crypto.subtle) Object.assign(globalThis.crypto, {
  subtle: {
    digest(algorithm: string, data: BufferSource) {
      if (algorithm !== 'SHA-256') throw new Error('Unsupported digest');
      return digest(CryptoDigestAlgorithm.SHA256, data);
    },
  },
});

const url = process.env.EXPO_PUBLIC_SUPABASE_URL?.trim();
const key = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim();
const sessionStorageOptions = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };
// Match the existing Supabase storage key so an expired access token can still
// identify the local library while an offline refresh is pending.
const storageKey = url ? `sb-${url.split('://')[1]?.split('.')[0]}-auth-token` : undefined;

export async function storedListenerId(): Promise<string | undefined> {
  if (!storageKey || !supabase) return;
  try {
    const raw = await SecureStore.getItemAsync(storageKey, sessionStorageOptions);
    if (!raw) return;
    const { user } = JSON.parse(raw);
    if (user?.identities?.some((i: { provider: string }) => i.provider === 'google')) return user.id;
  } catch { /* Never unlock a library from an unreadable session. */ }
}

export const supabase = url && /^https:\/\/[^/\s]+\/?$/.test(url) && key?.startsWith('sb_publishable_')
  ? createClient(url, key, {
    auth: {
      storageKey,
      storage: {
        getItem: (name) => SecureStore.getItemAsync(name, sessionStorageOptions),
        setItem: (name, value) => SecureStore.setItemAsync(name, value, sessionStorageOptions),
        removeItem: (name) => SecureStore.deleteItemAsync(name, sessionStorageOptions),
      },
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: false,
      flowType: 'pkce',
    },
  })
  : null;
