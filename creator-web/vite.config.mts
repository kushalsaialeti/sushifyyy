import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  const base = fileURLToPath(new URL('..', import.meta.url));
  const env = loadEnv(mode, base, 'EXPO_PUBLIC_SUPABASE_');
  const headers = { 'X-Frame-Options': 'DENY', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'microphone=(self), camera=(), geolocation=()' };
  return {
    server: { headers, fs: { allow: [base] } }, preview: { headers },
    define: {
      'import.meta.env.VITE_SUPABASE_URL': JSON.stringify(env.EXPO_PUBLIC_SUPABASE_URL || ''),
      'import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY': JSON.stringify(env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY || ''),
    },
  };
});
