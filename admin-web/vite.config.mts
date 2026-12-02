import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv } from 'vite';

const adminDirectory = fileURLToPath(new URL('.', import.meta.url));
const repository = fileURLToPath(new URL('..', import.meta.url));

export default defineConfig(({ mode }) => {
  const admin = loadEnv(mode, adminDirectory, 'VITE_');
  const mobile = loadEnv(mode, repository, 'EXPO_PUBLIC_');
  const key = admin.VITE_SUPABASE_PUBLISHABLE_KEY || mobile.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY || '';
  return {
    define: {
      'import.meta.env.VITE_SUPABASE_URL': JSON.stringify(admin.VITE_SUPABASE_URL || mobile.EXPO_PUBLIC_SUPABASE_URL || ''),
      'import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY': JSON.stringify(key.startsWith('sb_publishable_') ? key : ''),
    },
  };
});
