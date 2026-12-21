import { createClient } from 'npm:@supabase/supabase-js@2.119.2';
import { guarded, hasSecondFactor, reply, throttle } from '../_shared/guard.ts';
import { audioFormats, catalogBucket, maxSongBytes } from '../../../shared/catalog.ts';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const hash = async (value: BufferSource) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', value)))
  .map((byte) => byte.toString(16).padStart(2, '0')).join('');
const operations = new Set(['list', 'lyrics', 'reserve', 'finish', 'edit', 'delete', 'stream', 'download', 'library', 'profile', 'favorite', 'playlist', 'requestStudio']);

Deno.serve((request) => guarded(request, 300000, async (payload) => {
  const url = Deno.env.get('SUPABASE_URL');
  const secret = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !secret) return reply({ error: 'Catalog service unavailable' }, 503);
  const server = createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } });
  try {
    const action = payload.action;
    if (typeof action !== 'string' || !operations.has(action)) return reply({ error: 'Unknown catalog operation' }, 400);
    const authorization = request.headers.get('authorization');
    const token = /^Bearer (\S+)$/i.exec(authorization ?? '')?.[1];
    if (authorization && !token) return reply({ error: 'Invalid session' }, 401);
    let actor: string | null = null;
    let google = false;
    if (token && !token.startsWith('sb_publishable_') && token !== Deno.env.get('SUPABASE_ANON_KEY')) {
      const { data, error } = await server.auth.getUser(token);
      if (error || !data.user) return reply({ error: 'Sign in again to continue' }, 401);
      actor = data.user.id;
      google = data.user.identities?.some((identity) => identity.provider === 'google') ?? false;
    }
    const manage = action === 'list' && payload.scope === 'manage';
    const publishing = manage || ['reserve', 'finish', 'edit', 'delete'].includes(action);
    if ((publishing || action === 'requestStudio') && !actor) return reply({ error: 'Sign in required' }, 401);
    const limited = await throttle(server, request, actor, action, action === 'finish' ? 6 : action === 'reserve' ? 10 : 120);
    if (limited) return limited;
    if (publishing && actor && !hasSecondFactor(token!, actor)) {
      const check = await server.from('studio_admins').select('user_id').eq('user_id', actor).maybeSingle();
      if (check.error) throw check.error;
      if (check.data) return reply({ error: 'Use the admin console and verify an authenticator code.' }, 403);
    }
    if (action === 'list') {
      if ((payload.playlist != null && (typeof payload.playlist !== 'string' || !uuid.test(payload.playlist))) ||
          (payload.search != null && (typeof payload.search !== 'string' || payload.search.length > 160)) ||
          (payload.offset != null && (typeof payload.offset !== 'number' || !Number.isSafeInteger(payload.offset) || payload.offset < 0 || payload.offset > 100000)) ||
          (payload.favorites != null && typeof payload.favorites !== 'boolean')) return reply({ error: 'Invalid selection' }, 400);
      if ((payload.playlist || payload.favorites) && !google) return reply({ error: 'Sign in with Google' }, 403);
    }
    if (['reserve','edit'].includes(action) && (
      typeof payload.title !== 'string' || !payload.title.trim() || payload.title.length > 160 ||
      typeof payload.artist !== 'string' || !payload.artist.trim() || payload.artist.length > 120 ||
      typeof payload.lyrics !== 'string' || payload.lyrics.length > 60000)) return reply({ error: 'Check song details' }, 400);
    const run = async (operation: string, body: Record<string, unknown>) => {
      const result = await server.rpc('catalog_operation', { p_actor: actor, p_action: operation, p_payload: body });
      if (result.error) throw result.error;
      return result.data;
    };
    if (['download', 'library', 'profile', 'favorite', 'playlist'].includes(action) && (!actor || !google)) {
      return reply({ error: 'Sign in with Google to use your listener library' }, 403);
    }
    if (action === 'download') {
      if (typeof payload.id !== 'string' || !uuid.test(payload.id)) return reply({ error: 'Invalid song' }, 400);
      const { data: row, error } = await server.from('catalog_songs')
        .select('id,title,artist,format,bytes,created_at,lyrics,sha256,path,state')
        .eq('id', payload.id).eq('state', 'published').maybeSingle();
      if (error) throw error;
      if (row?.state !== 'published') return reply({ error: 'This song is unavailable' }, 404);
      const { id, title, artist, format, bytes, created_at, lyrics, sha256 } = row;
      const signed = await server.storage.from(catalogBucket).createSignedUrl(row.path, 600);
      if (signed.error) throw signed.error;
      return reply({ song: { id, title, artist, format, bytes, created_at }, lyrics, sha256, url: signed.data.signedUrl });
    }
    if (action === 'stream') {
      if (typeof payload.id !== 'string' || !uuid.test(payload.id) || typeof payload.playId !== 'string' || !uuid.test(payload.playId)) return reply({ error: 'Invalid playback request' }, 400);
      if ((!actor || !google) && (typeof payload.guestToken !== 'string' || !/^[a-f0-9]{64}$/.test(payload.guestToken))) return reply({ error: 'Guest session required' }, 400);
      if (typeof payload.listened !== 'number' || !Number.isFinite(payload.listened) || payload.listened < 0) return reply({ error: 'Invalid playback time' }, 400);
      // Email-only accounts still use the guest allowance for public listening.
      const originalActor = actor;
      if (!google) actor = null;
      const ticket = await run('stream', {
        id: payload.id, playId: payload.playId, listened: payload.listened,
        tokenHash: await hash(new TextEncoder().encode(google ? '' : String(payload.guestToken))),
      });
      actor = originalActor;
      if (ticket.secondsLeft <= 0) return reply({ error: 'Sign in with Google to keep listening' }, 403);
      if (payload.reportOnly === true) return reply({ secondsLeft: ticket.secondsLeft, startsLeft: ticket.startsLeft });
      const signed = await server.storage.from(catalogBucket).createSignedUrl(ticket.path, google ? 3600 : Math.ceil(ticket.secondsLeft));
      if (signed.error) throw signed.error;
      return reply({ ...ticket, path: undefined, playId: payload.playId, url: signed.data.signedUrl });
    }
    if (action === 'reserve') {
      const format = payload.format as keyof typeof audioFormats;
      if (typeof format !== 'string' || !Object.hasOwn(audioFormats, format) || typeof payload.bytes !== 'number' || !Number.isSafeInteger(payload.bytes) || payload.bytes < 1 || payload.bytes > maxSongBytes ||
          typeof payload.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(payload.sha256)) return reply({ error: 'Choose audio up to 50 MiB with a valid checksum' }, 400);
      const path = `${actor}/${crypto.randomUUID()}.${format}`;
      const song = await run('reserve', { ...payload, path });
      const signed = await server.storage.from(catalogBucket).createSignedUploadUrl(path, { upsert: false });
      if (signed.error) {
        await run('delete', { id: song.id });
        throw signed.error;
      }
      return reply({ id: song.id, path, token: signed.data.token });
    }
    if (['finish', 'delete'].includes(action)) {
      if (!actor || typeof payload.id !== 'string' || !uuid.test(payload.id)) return reply({ error: 'Valid owner session required' }, 403);
      // Authorization precedes file reads. Querying metadata here cannot expose it to the caller.
      const { data: admin } = await server.from('studio_admins').select('user_id').eq('user_id', actor).maybeSingle();
      const { data: creator } = await server.from('creators').select('status').eq('id', actor).maybeSingle();
      const { data: song } = await server.from('catalog_songs').select('*').eq('id', payload.id).maybeSingle();
      if (!song || (!admin && (song.owner_id !== actor || creator?.status !== 'approved'))) return reply({ error: 'Song ownership required' }, 403);
      if (action === 'delete') {
        // Hide first. A failed removal remains visible to the owner and can be retried.
        if (song.state !== 'uploading') await run('edit', { ...song, state: 'hidden' });
        const removed = await server.storage.from(catalogBucket).remove([song.path]);
        if (removed.error) throw removed.error;
        await run('delete', { id: song.id });
        return reply({ deleted: true });
      }
      if (song.state !== 'uploading') return reply({ ...song, path: undefined });
      const downloaded = await server.storage.from(catalogBucket).download(song.path);
      if (downloaded.error) throw downloaded.error;
      if (downloaded.data.size !== song.bytes) return reply({ error: 'Upload incomplete. Remove it and try again.' }, 409);
      const bytes = await downloaded.data.arrayBuffer();
      const sha256 = await hash(bytes);
      const head = new Uint8Array(bytes, 0, Math.min(16, bytes.byteLength));
      const word = (start: number, length: number) => String.fromCharCode(...head.slice(start, start + length));
      const valid = song.format === 'wav' ? word(0, 4) === 'RIFF' && word(8, 4) === 'WAVE'
        : song.format === 'flac' ? word(0, 4) === 'fLaC'
        : song.format === 'm4a' ? word(4, 4) === 'ftyp'
        : song.format === 'mp3' ? word(0, 3) === 'ID3' || head[0] === 255 && (head[1] & 224) === 224
        : head[0] === 255 && (head[1] & 246) === 240;
      if (!valid || sha256 !== song.sha256) return reply({ error: 'The audio format or checksum did not match. Remove this upload and select the original file again.' }, 409);
      const complete = await run('finish', { id: song.id, bytes: bytes.byteLength, sha256 });
      return reply({ ...complete, path: undefined });
    }
    const result = await run(action, payload);
    return reply(result);
  } catch (error) {
    const failure = error as { code?: string; message?: string };
    if (failure.code === '42501') return reply({ error: failure.message === 'Sign in with Google to keep listening' ? failure.message : 'Access denied' }, 403);
    if (failure.code === 'P0002') return reply({ error: 'This song is unavailable' }, 404);
    if (/^22|^23/.test(failure.code ?? '') || error instanceof SyntaxError) return reply({ error: 'Check the form fields and try again' }, 400);
    return reply({ error: 'Could not complete the catalog request. Try again.' }, 500);
  }
}));
