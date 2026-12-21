import { createClient } from 'npm:@supabase/supabase-js@2.119.2';
import { guarded, hasSecondFactor, reply as response, throttle } from '../_shared/guard.ts';

const operations = new Set(['overview', 'grant', 'revoke', 'decline', 'saveCreator', 'publish', 'invite', 'getSplash', 'saveSplash']);
const keys = ['karaoke', 'video', 'monitor', 'noise', 'strong', 'wav', 'studio'];
const isPermissions = (value: unknown) => typeof value === 'object' && value !== null && !Array.isArray(value)
  && Object.entries(value).every(([key, enabled]) => keys.includes(key) && typeof enabled === 'boolean');

Deno.serve((request) => guarded(request, 180000, async (payload) => {
  const token = /^Bearer (\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1];
  if (!token) return response({ error: 'Sign in required' }, 401);
  const url = Deno.env.get('SUPABASE_URL');
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !key) return response({ error: 'Authorization service unavailable' }, 503);
  const server = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: { user }, error: loginError } = await server.auth.getUser(token);
  if (loginError || !user) return response({ error: 'Sign in required' }, 401);
  const invite = payload.action === 'invite';
  const limited = await throttle(server, request, user.id, invite ? 'invite' : 'admin', invite ? 5 : 90);
  if (limited) return limited;
  if (payload.action !== 'checkAdmin' && !hasSecondFactor(token, user.id)) return response({ error: 'Verify an authenticator code to continue.' }, 403);
  if (payload.action === 'checkAdmin') {
    const authorization = await server.rpc('studio_admin_operation', { p_actor: user.id, p_action: 'authorize', p_payload: {} });
    return authorization.error ? response({ error: 'Super Admin access required' }, 403) : response({ verified: hasSecondFactor(token, user.id) });
  }
  if (typeof payload.action !== 'string' || !operations.has(payload.action)) return response({ error: 'Unknown operation' }, 400);
  const execute = (action: string, value: Record<string, unknown>) => server.rpc('studio_admin_operation', {
    p_actor: user.id, p_action: action, p_payload: value,
  });
  const errors = (error: { code: string; message: string }) => {
    if (error.code === '42501') return response({ error: 'Super Admin access required' }, 403);
    if (error.code === 'P0002') return response({ error: 'Creator account not found' }, 404);
    if (/^22|^23/.test(error.code)) return response({ error: 'Invalid change. Refresh and try again.' }, 400);
    return response({ error: 'Could not complete the admin operation' }, 500);
  };
  if (payload.action === 'getSplash' || payload.action === 'saveSplash') {
    const write = payload.action === 'saveSplash';
    if (write && payload.image !== null &&
      (typeof payload.image !== 'string' || payload.image.length > 131095 || !payload.image.startsWith('data:image/jpeg;base64,'))) {
      return response({ error: 'Choose a valid splash image.' }, 400);
    }
    const result = await server.rpc('studio_admin_splash', { p_actor: user.id, p_write: write, p_image: write ? payload.image : null });
    return result.error ? errors(result.error) : response({ image: result.data });
  }
  if (payload.action === 'invite') {
    const authorization = await execute('authorize', {});
    if (authorization.error) return errors(authorization.error);
    const name = typeof payload.name === 'string' ? payload.name.trim() : '';
    const email = typeof payload.email === 'string' ? payload.email.trim() : '';
    if (!name || name.length > 120 || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !isPermissions(payload.permissions)) {
      return response({ error: 'Enter a valid name, email and permission preset' }, 400);
    }
    const { data, error } = await server.auth.admin.inviteUserByEmail(email, {
      data: { full_name: name }, redirectTo: Deno.env.get('CREATOR_INVITE_REDIRECT_URL') ?? 'sushifyyyy://login',
    });
    if (error || !data.user) return response({ error: 'Could not send invite. Check the address or existing account.' }, 400);
    const pending = await server.from('creators').upsert({ id: data.user.id }, { onConflict: 'id', ignoreDuplicates: true });
    if (pending.error) return response({ error: 'Invite sent. Could not register the pending creator. Review this account in Supabase.' }, 409);
    const result = await execute('invited', { creatorId: data.user.id, email, permissions: payload.permissions });
    if (result.error) return response({ error: 'Invite sent. Review the creator’s permissions before approval.' }, 409);
    return response({ creatorId: data.user.id });
  }
  if (payload.action === 'saveCreator' && !isPermissions(payload.permissions)) return response({ error: 'Invalid permissions' }, 400);
  if (payload.action === 'publish' && (!Array.isArray(payload.features) || !payload.features.length ||
    payload.features.length > keys.length || payload.features.some((feature: Record<string, unknown> | null) =>
      !feature || !keys.includes(String(feature.feature_key)) || !['all', 'selected', 'hidden'].includes(String(feature.visibility))
      || !Array.isArray(feature.allowed_creator_ids)))) return response({ error: 'Invalid feature settings' }, 400);
  const result = await execute(payload.action, payload);
  return result.error ? errors(result.error) : response(result.data);
}));
