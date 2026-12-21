import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';

const failures = [];
function check(ok, label) {
  console.log(ok ? 'PASS' : 'BLOCKED', label);
  if (!ok) failures.push(label);
}

const url = process.env.EXPO_PUBLIC_SUPABASE_URL?.replace(/\/$/, '');
const key = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const linked = 'supabase/.temp/project-ref';
const valid = /^https:\/\/[a-z0-9]+\.supabase\.co$/.test(url) && key?.startsWith('sb_publishable_');
check(valid, 'Hosted Supabase URL and publishable key');
if (valid) {
  if (existsSync(linked)) check(url === 'https://' + readFileSync(linked, 'utf8').trim() + '.supabase.co', 'Same project as the linked CLI');
  const request = async (path, body) => fetch(url + path, {
    headers: { apikey: key, 'content-type': 'application/json' }, redirect: 'error',
    method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), signal: AbortSignal.timeout(15000),
  });
  try {
    const settings = await request('/auth/v1/settings');
    const auth = await settings.json();
    check(settings.ok && auth.external?.google === true, 'Google provider enabled');
    check(settings.ok && auth.disable_signup === false, 'New listener signups allowed');
    const response = await request('/functions/v1/song-catalog', { action: 'list' });
    const songs = await response.json();
    check(response.ok && Array.isArray(songs) && songs.every((s) => s.id && s.title && s.artist &&
      !('owner_id' in s || 'path' in s || 'sha256' in s || 'lyrics' in s)), 'Public catalog returns listener metadata');
    if (Array.isArray(songs) && !songs.length && process.env.SUSHIFY_ALLOW_EMPTY_CATALOG === '1') {
      console.warn('Empty catalog explicitly allowed. No published tracks available for playback testing.');
    } else check(Array.isArray(songs) && songs.length > 0, 'At least one published creator release');
    if (Array.isArray(songs) && songs.length) {
      const result = await request('/functions/v1/song-catalog', { action: 'lyrics', id: songs[0].id });
      check(result.ok && typeof (await result.json()).lyrics === 'string', 'First release lyrics endpoint');
    }
    const download = await request('/functions/v1/song-catalog', { action: 'download', id: songs[0]?.id ?? '00000000-0000-0000-0000-000000000000' });
    check(download.status === 403 && !(await download.json()).url, 'Guest download denied before signing an audio URL');
    for (const [name, action] of [['studio-admin','overview'],['creator-access','checkAdmin'],['song-catalog','library']]) {
      const denial = await request('/functions/v1/' + name, { action });
      check([401,403].includes(denial.status), name + ' denies unauthenticated private reads');
    }
  } catch { check(false, 'Hosted checks completed without transport or format errors'); }
}
if (!process.argv.includes('--backend-only')) {
  const store = process.env.SUSHIFY_UPLOAD_STORE;
  check(store && isAbsolute(store) && existsSync(store) && !/debug\.keystore$/i.test(store), 'Private release keystore');
  check(process.env.SUSHIFY_UPLOAD_STORE_PASSWORD && process.env.SUSHIFY_UPLOAD_KEY_PASSWORD &&
    process.env.SUSHIFY_UPLOAD_ALIAS && process.env.SUSHIFY_UPLOAD_ALIAS.toLowerCase() !== 'androiddebugkey', 'Release signing credentials');
  const code = Number(process.env.SUSHIFY_VERSION_CODE || 5);
  check(Number.isSafeInteger(code) && code >= 5 && code <= 2100000000, 'Valid Android version code');
}
if (failures.length) {
  console.error('Release blocked. See docs/ANDROID_RELEASE.md.');
  process.exitCode = 1;
} else console.log('Automated checks passed. Complete the device checklist before distribution.');
