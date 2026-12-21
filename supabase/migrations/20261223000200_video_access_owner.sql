-- The server may check a single actor's entitlement without reading private
-- feature tables directly. This fixed query uses fully qualified names.
alter function public.can_publish_video(uuid) security definer;
revoke all on function public.can_publish_video(uuid) from public, anon, authenticated;
grant execute on function public.can_publish_video(uuid) to service_role;
