import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.119.2';

export const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
};
export const reply = (body: unknown, status = 200) => Response.json(body, { status, headers });

export async function guarded(request: Request, limit: number,
  handle: (body: Record<string, unknown>) => Promise<Response>) {
  const origin = request.headers.get('origin');
  const allowed = Deno.env.get('SUSHIFY_WEB_ORIGINS')?.split(',').map((s) => s.trim()).filter(Boolean);
  if (origin && allowed?.length && !allowed.includes(origin)) return reply({ error: 'Origin unavailable' }, 403);
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (request.method !== 'POST') return reply({ error: 'Method not allowed' }, 405);
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') ?? '')) {
    return reply({ error: 'Send JSON' }, 415);
  }
  const oversized = () => reply({ error: 'Request too large' }, 413);
  if (Number(request.headers.get('content-length')) > limit) return oversized();
  const reader = request.body?.getReader();
  if (!reader) return reply({ error: 'Missing request' }, 400);
  let body;
  try {
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let size = 0, raw = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) { await reader.cancel(); return oversized(); }
      raw += decoder.decode(value, { stream: true });
    }
    body = JSON.parse(raw + decoder.decode());
    if (!body || Array.isArray(body) || typeof body.action !== 'string') throw new Error();
  } catch { return reply({ error: 'Invalid JSON request' }, 400); }
  try { return await handle(body); }
  catch { return reply({ error: 'Service unavailable. Try again.' }, 503); }
}

// Call only after Auth.getUser has validated this exact bearer token.
export function hasSecondFactor(token: string, user: string) {
  try {
    const part = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const claims = JSON.parse(atob(part.padEnd(Math.ceil(part.length / 4) * 4, '=')));
    return claims.sub === user && claims.aal === 'aal2';
  } catch { return false; }
}

export async function throttle(server: SupabaseClient, request: Request, actor: string | null, operation: string, limit: number) {
  // IP hints supplement a shared cap. No forwarded header grants privileges.
  const hint = request.headers.get('x-forwarded-for')?.split(',')[0].trim().slice(0, 64);
  const budgets: [string, number][] = actor ? [[actor, limit]] : [['shared', 3000]];
  if (!actor && hint) budgets.push(['ip/' + hint, limit]);
  for (const [source, maximum] of budgets) {
    const input = new TextEncoder().encode(operation + '/' + source + '/' + Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'));
    const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', input));
    const bucket = Array.from(bytes, (v) => v.toString(16).padStart(2, '0')).join('');
    const result = await server.rpc('consume_edge_budget', { p_bucket: bucket, p_limit: maximum });
    if (result.error) return reply({ error: 'Service busy. Try again.' }, 503);
    if (result.data !== true) return reply({ error: 'Too many requests. Wait a minute and try again.' }, 429);
  }
  return null;
}
