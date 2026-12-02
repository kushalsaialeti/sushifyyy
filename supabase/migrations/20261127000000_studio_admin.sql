create table public.feature_flags (
  feature_key text primary key check (feature_key in ('karaoke','video','monitor','noise','strong','wav','studio')),
  visibility text not null check (visibility in ('all','selected','hidden')),
  allowed_creator_ids uuid[] not null default '{}'
);
insert into public.feature_flags (feature_key, visibility)
select key, 'all' from unnest(array['karaoke','video','monitor','noise','strong','wav','studio']) key;

create table public.creator_permissions (
  creator_id uuid references public.creators(id) on delete cascade,
  feature_key text references public.feature_flags(feature_key),
  enabled boolean not null,
  primary key (creator_id, feature_key)
);

create table public.studio_audit (
  id bigint generated always as identity primary key,
  actor_id uuid not null,
  creator_id uuid,
  action text not null,
  details jsonb not null,
  changed_at timestamptz not null default now()
);

alter table public.feature_flags enable row level security;
alter table public.creator_permissions enable row level security;
alter table public.studio_audit enable row level security;
revoke all on public.feature_flags, public.creator_permissions, public.studio_audit from public, anon, authenticated;

create function public.studio_features() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_object_agg(f.feature_key,
    (f.visibility = 'all' or (f.visibility = 'selected' and c.id = any(f.allowed_creator_ids)))
    and coalesce(p.enabled, true))
  from public.creators c cross join public.feature_flags f
  left join public.creator_permissions p on p.creator_id = c.id and p.feature_key = f.feature_key
  where c.id = auth.uid() and c.status = 'approved';
$$;
revoke all on function public.studio_features() from public, anon;
grant execute on function public.studio_features() to authenticated;

create function public.studio_admin_operation(p_actor uuid, p_action text, p_payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  target uuid;
  entry record;
  allowed uuid[];
  changed int;
  current_status text;
  next_status text;
begin
  perform 1 from public.studio_admins where user_id = p_actor for share;
  if not found then raise insufficient_privilege using message = 'Super Admin access required'; end if;
  if p_action = 'authorize' then return '{}'::jsonb; end if;
  if p_action = 'overview' then return jsonb_build_object(
    'creators', coalesce((
      select jsonb_agg(jsonb_build_object('id', c.id, 'email', u.email, 'name', coalesce(u.raw_user_meta_data->>'full_name', u.raw_user_meta_data->>'name', u.email, 'Creator'),
        'status', c.status, 'updatedAt', c.updated_at,
        'permissions', coalesce((select jsonb_object_agg(p.feature_key, p.enabled) from public.creator_permissions p where p.creator_id = c.id), '{}'::jsonb))
        order by c.updated_at desc)
      from public.creators c join auth.users u on u.id = c.id), '[]'::jsonb),
    'features', (select jsonb_agg(to_jsonb(f) order by f.feature_key) from public.feature_flags f),
    'audit', coalesce((select jsonb_agg(to_jsonb(event) order by event.changed_at desc) from (
      select * from (
        select a.actor_id, a.creator_id, 'access'::text as action, jsonb_build_object('previous', a.previous_status, 'status', a.new_status) as details, a.changed_at
        from public.creator_access_audit a
        union all select s.actor_id, s.creator_id, s.action, s.details, s.changed_at from public.studio_audit s
      ) logs order by changed_at desc limit 250
    ) event), '[]'::jsonb));
  end if;
  if p_action in ('grant','revoke','decline','saveCreator','invited') then
    target := (p_payload->>'creatorId')::uuid;
    select status into current_status from public.creators where id = target for update;
    if not found then raise no_data_found using message = 'Creator account not found'; end if;
    if p_action = 'decline' and current_status <> 'pending' then
      raise invalid_parameter_value using message = 'Only pending requests can be declined';
    end if;
    next_status := case p_action when 'grant' then 'approved' when 'revoke' then 'revoked'
      when 'decline' then 'revoked' when 'saveCreator' then p_payload->>'status' else null end;
    if next_status is not null then
      perform public.set_creator_access(p_actor, target, next_status);
    end if;
    if p_action in ('saveCreator','invited') then
      for entry in select * from jsonb_each(coalesce(p_payload->'permissions', '{}'::jsonb)) loop
        if jsonb_typeof(entry.value) <> 'boolean' then raise invalid_parameter_value using message = 'Invalid permission'; end if;
        insert into public.creator_permissions as permissions (creator_id, feature_key, enabled)
        values (target, entry.key, (entry.value #>> '{}')::boolean)
        on conflict (creator_id, feature_key) do update set enabled = excluded.enabled
        where permissions.enabled is distinct from excluded.enabled;
        get diagnostics changed = row_count;
        if changed > 0 and p_action = 'saveCreator' then
          insert into public.studio_audit(actor_id, creator_id, action, details)
          values (p_actor, target, 'permission', jsonb_build_object('feature', entry.key, 'enabled', entry.value));
        end if;
      end loop;
    end if;
    if p_action = 'invited' then
      insert into public.studio_audit(actor_id, creator_id, action, details)
      values (p_actor, target, 'invite', jsonb_build_object('email', p_payload->>'email'));
    end if;
  elsif p_action = 'publish' then
    for entry in select * from jsonb_array_elements(p_payload->'features') order by value->>'feature_key' loop
      allowed := array(select distinct item::uuid from jsonb_array_elements_text(entry.value->'allowed_creator_ids') item order by item::uuid);
      if entry.value->>'visibility' <> 'selected' then allowed := '{}'; end if;
      if exists (select 1 from unnest(allowed) chosen(id) where not exists (select 1 from public.creators where creators.id = chosen.id)) then
        raise invalid_parameter_value using message = 'Unknown creator in feature selection';
      end if;
      update public.feature_flags set visibility = entry.value->>'visibility', allowed_creator_ids = allowed
      where feature_key = entry.value->>'feature_key'
      and (visibility, allowed_creator_ids) is distinct from (entry.value->>'visibility', allowed);
      if found then
        insert into public.studio_audit(actor_id, action, details) values (p_actor, 'publish', entry.value);
      end if;
    end loop;
  else
    raise invalid_parameter_value using message = 'Unknown admin operation';
  end if;
  return '{}'::jsonb;
end;
$$;
revoke all on function public.studio_admin_operation(uuid,text,jsonb) from public, anon, authenticated;
grant execute on function public.studio_admin_operation(uuid,text,jsonb) to service_role;
