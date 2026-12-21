-- The Edge Function verifies identity. The RPC accepts a server-supplied actor.
revoke all on function public.video_operation(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.video_operation(uuid, text, jsonb) to service_role;
