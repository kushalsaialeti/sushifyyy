import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function json(body: Record<string, unknown>, status = 200) {
  return Response.json(body, { status, headers: cors });
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const token = /^Bearer (\S+)$/i.exec(request.headers.get('Authorization') ?? '')?.[1];
  if (!token) return json({ error: 'Sign in required' }, 401);

  const url = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !serviceKey) return json({ error: 'Authorization service unavailable' }, 503);

  const server = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: { user }, error: authError } = await server.auth.getUser(token);
  if (authError || !user) return json({ error: 'Sign in required' }, 401);

  const payload = await request.json().catch(() => null);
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
});
