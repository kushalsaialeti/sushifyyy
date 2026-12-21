import { createClient } from 'npm:@supabase/supabase-js@2.119.2';
import { guarded, hasSecondFactor, reply as json, throttle } from '../_shared/guard.ts';

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

Deno.serve((request) => guarded(request, 1024, async (payload) => {
  const token = /^Bearer (\S+)$/i.exec(request.headers.get('Authorization') ?? '')?.[1];
  if (!token) return json({ error: 'Sign in required' }, 401);

  const url = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !serviceKey) return json({ error: 'Authorization service unavailable' }, 503);

  const server = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: { user }, error: authError } = await server.auth.getUser(token);
  if (authError || !user) return json({ error: 'Sign in required' }, 401);
  const invite = payload.action === 'invite';
  const limited = await throttle(server, request, user.id, invite ? 'invite' : 'admin', invite ? 5 : 90);
  if (limited) return limited;
  if (!hasSecondFactor(token, user.id)) return json({ error: 'Verify an authenticator code to continue.' }, 403);

  const { creatorId, action } = payload ?? {};
  if (typeof creatorId !== 'string' || !uuid.test(creatorId) || (action !== 'grant' && action !== 'revoke')) {
    return json({ error: 'A creator ID and a grant or revoke action are required' }, 400);
  }

  // The service-only procedure verifies the actor's server-side role in the same transaction as the audit entry.
  const { data: status, error } = await server.rpc('set_creator_access', {
    p_actor: user.id,
    p_creator: creatorId,
    p_status: action === 'grant' ? 'approved' : 'revoked',
  });
  if (error?.code === '42501') return json({ error: 'Super Admin access required' }, 403);
  if (error?.code === 'P0002') return json({ error: 'Creator account not found' }, 404);
  if (error) return json({ error: 'Could not update creator access' }, 500);
  return json({ creatorId, status });
}));
