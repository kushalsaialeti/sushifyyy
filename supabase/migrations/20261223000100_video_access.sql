create or replace function public.can_publish_video(p_actor uuid) returns boolean
language sql stable security invoker set search_path = '' as $$
  select exists (
    select 1 from public.creators c
    join public.feature_flags f on f.feature_key='video'
    left join public.creator_permissions p on p.creator_id=c.id and p.feature_key=f.feature_key
    where c.id=p_actor and c.status='approved' and coalesce(p.enabled,true)
      and (f.visibility='all' or (f.visibility='selected' and c.id=any(f.allowed_creator_ids)))
  );
$$;
revoke all on function public.can_publish_video(uuid) from public, anon, authenticated;
grant execute on function public.can_publish_video(uuid) to service_role;
