import { createClient } from 'npm:@supabase/supabase-js@2.119.2';
import { guarded, hasSecondFactor, reply, throttle } from '../_shared/guard.ts';
import { buildCloudinaryVideoUrls, maxVideoBytes } from '../../../shared/videos.ts';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const operations = new Set(['list', 'signUpload', 'register', 'toggleState', 'delete', 'like', 'save']);

async function sha1Hex(input: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

Deno.serve((request) => guarded(request, 200000, async (payload) => {
  const url = Deno.env.get('SUPABASE_URL');
  const secret = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !secret) return reply({ error: 'Video service unavailable' }, 503);

  const cloudName = Deno.env.get('CLOUDINARY_CLOUD_NAME')?.trim();
  const apiKey = Deno.env.get('CLOUDINARY_API_KEY')?.trim();
  const apiSecret = Deno.env.get('CLOUDINARY_API_SECRET')?.trim();

  const server = createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } });

  try {
    const action = payload.action;
    if (typeof action !== 'string' || !operations.has(action)) {
      return reply({ error: 'Unknown video operation' }, 400);
    }

    const authorization = request.headers.get('authorization');
    const token = /^Bearer (\S+)$/i.exec(authorization ?? '')?.[1];
    let actor: string | null = null;
    let google = false;
    if (token && !token.startsWith('sb_publishable_') && token !== Deno.env.get('SUPABASE_ANON_KEY')) {
      const { data, error } = await server.auth.getUser(token);
      if (error || !data.user) return reply({ error: 'Sign in again to continue' }, 401);
      actor = data.user.id;
      google = data.user.identities?.some((i) => i.provider === 'google') ?? false;
    }

    const management = (action === 'list' && payload.scope === 'manage') ||
      ['signUpload', 'register', 'toggleState', 'delete'].includes(action);
    const limited = await throttle(server, request, actor, `video_${action}`, management ? 20 : 120);
    if (limited) return limited;
    if (management) {
      if (!actor || !token) return reply({ error: 'Sign in required' }, 401);
      const admin = await server.from('studio_admins').select('user_id').eq('user_id', actor).maybeSingle();
      if (admin.error) throw admin.error;
      if (admin.data) {
        if (!hasSecondFactor(token, actor)) return reply({ error: 'Admin verification required' }, 403);
      } else {
        const access = await server.rpc('can_publish_video', { p_actor: actor });
        if (access.error) throw access.error;
        if (access.data !== true) return reply({ error: 'Video publishing access required' }, 403);
      }
    }

    const run = async (op: string, body: Record<string, unknown>) => {
      const result = await server.rpc('video_operation', { p_actor: actor, p_action: op, p_payload: body });
      if (result.error) throw result.error;
      return result.data;
    };

    if (action === 'signUpload') {
      if (!actor) return reply({ error: 'Sign in required' }, 401);
      if (!cloudName || !apiKey || !apiSecret) {
        return reply({ error: 'Cloudinary secrets are not configured on Supabase yet.' }, 503);
      }
      const bytes = Number(payload.bytes);
      if (!Number.isSafeInteger(bytes) || bytes < 1 || bytes > maxVideoBytes) {
        return reply({ error: 'Video must be between 1 byte and 500 MB.' }, 400);
      }
      const timestamp = Math.floor(Date.now() / 1000);
      const folder = `sushifyyyy/videos/${actor}`;
      const publicId = `${crypto.randomUUID()}`;
      if (payload.uploadMode === 'original') {
        // Use one explicit path in both Cloudinary folder modes. Convert on delivery.
        const path = folder + '/' + publicId;
        const signature = await sha1Hex('public_id=' + path + '&timestamp=' + timestamp + apiSecret);
        return reply({ cloudName, apiKey, timestamp, signature, publicId: path });
      }
      // Compatibility for clients that still submit signed eager parameters.
      const eager = 'sp_auto,f_m3u8|q_auto:eco,vc_auto,f_mp4';
      const eagerAsync = 'true';
      const paramsToSign = `eager=${eager}&eager_async=${eagerAsync}&folder=${folder}&public_id=${publicId}&timestamp=${timestamp}`;
      const signature = await sha1Hex(`${paramsToSign}${apiSecret}`);

      return reply({ cloudName, apiKey, timestamp, signature, folder, publicId, eager, eagerAsync });
    }

    if (action === 'register') {
      if (!actor) return reply({ error: 'Sign in required' }, 401);
      if (!cloudName || !apiKey || !apiSecret) return reply({ error: 'Cloudinary is not configured.' }, 503);
      const title = typeof payload.title === 'string' ? payload.title.trim() : '';
      const artist = typeof payload.artist === 'string' ? payload.artist.trim() : '';
      const caption = typeof payload.caption === 'string' ? payload.caption.trim() : '';
      const publicId = typeof payload.publicId === 'string' ? payload.publicId.trim() : '';
      const bytes = Number(payload.bytes);
      const prefix = `sushifyyyy/videos/${actor}/`;
      if (!title || title.length > 160 || !artist || artist.length > 120 || caption.length > 1000 ||
          !publicId.startsWith(prefix) || !uuid.test(publicId.slice(prefix.length)) ||
          !Number.isSafeInteger(bytes) || bytes < 1 || bytes > maxVideoBytes) {
        return reply({ error: 'Invalid video metadata.' }, 400);
      }
      const resource = await fetch(`https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/resources/video/upload/${encodeURIComponent(publicId)}`, {
        headers: { Authorization: 'Basic ' + btoa(apiKey + ':' + apiSecret) }, redirect: 'error', signal: AbortSignal.timeout(12000),
      });
      if (!resource.ok) return reply({ error: 'Could not verify the uploaded video.' }, 409);
      const verified = await resource.json();
      const durationSec = Number(verified.duration);
      if (verified.public_id !== publicId || verified.bytes !== bytes || verified.resource_type !== 'video' ||
          !Number.isFinite(durationSec) || durationSec <= 0) return reply({ error: 'Invalid uploaded video.' }, 409);
      const urls = buildCloudinaryVideoUrls(cloudName, publicId);
      const record = await run('create', {
        title,
        artist,
        caption,
        cloudinary_public_id: publicId,
        ...urls,
        duration_sec: Math.max(0, durationSec),
        bytes: Math.round(bytes),
      });
      return reply(record);
    }

    if (action === 'list') {
      if (payload.savedOnly === true && (!actor || !google)) {
        return reply({ error: 'Sign in with Google to view saved videos.' }, 403);
      }
      const rows = await run('list', payload);
      return reply(rows);
    }

    if (action === 'like' || action === 'save') {
      if (!actor || !google) return reply({ error: 'Sign in with Google to like or save videos.' }, 403);
      if (typeof payload.id !== 'string' || !uuid.test(payload.id)) return reply({ error: 'Invalid video id.' }, 400);
      return reply(await run(action, { id: payload.id }));
    }

    if (action === 'toggleState') {
      if (!actor || typeof payload.id !== 'string' || !uuid.test(payload.id)) return reply({ error: 'Owner session required.' }, 403);
      return reply(await run('toggleState', payload));
    }

    if (action === 'delete') {
      if (!actor || typeof payload.id !== 'string' || !uuid.test(payload.id)) return reply({ error: 'Owner session required.' }, 403);
      const result = await run('delete', { id: payload.id }) as { deleted: boolean; cloudinary_public_id?: string };
      if (result.cloudinary_public_id?.startsWith(`sushifyyyy/videos/${actor}/`) && cloudName && apiKey && apiSecret) {
        const timestamp = Math.floor(Date.now() / 1000);
        const signature = await sha1Hex(`public_id=${result.cloudinary_public_id}&timestamp=${timestamp}${apiSecret}`);
        const form = new URLSearchParams({
          public_id: result.cloudinary_public_id,
          api_key: apiKey,
          timestamp: String(timestamp),
          signature,
        });
        await fetch(`https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/video/destroy`, {
          method: 'POST',
          body: form,
        }).catch(() => undefined);
      }
      return reply({ deleted: true });
    }

    return reply({ error: 'Unsupported action' }, 400);
  } catch (error) {
    const failure = error as { code?: string; message?: string };
    if (failure.code === '42501') return reply({ error: 'Access denied' }, 403);
    if (failure.code === 'P0002') return reply({ error: 'Video not found' }, 404);
    if (/^22|^23/.test(failure.code ?? '')) return reply({ error: 'Check the video details and try again' }, 400);
    return reply({ error: 'Could not complete the video request.' }, 500);
  }
}));
