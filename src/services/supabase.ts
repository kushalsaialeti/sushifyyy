import 'react-native-url-polyfill/auto';

import { createClient, processLock } from '@supabase/supabase-js';
import * as SecureStore from 'expo-secure-store';

const url = process.env.EXPO_PUBLIC_SUPABASE_URL?.trim();
const key = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim();
const sessionStorageOptions = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };

export const supabase = url && /^https?:\/\/[^/\s]+\/?$/.test(url) && key?.startsWith('sb_publishable_')
  ? createClient(url, key, {
    auth: {
      storage: {
        getItem: (name) => SecureStore.getItemAsync(name, sessionStorageOptions),
        setItem: (name, value) => SecureStore.setItemAsync(name, value, sessionStorageOptions),
        removeItem: (name) => SecureStore.deleteItemAsync(name, sessionStorageOptions),
      },
      lock: processLock,
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: false,
      flowType: 'pkce',
    },
  })
  : null;

export const studioDemo = __DEV__ && !url && !key;
