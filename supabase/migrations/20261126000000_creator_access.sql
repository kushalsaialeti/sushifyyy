create table public.creators (
  id uuid primary key references auth.users(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'approved', 'revoked')),
  updated_at timestamptz not null default now()
);

alter table public.creators enable row level security;
revoke all on public.creators from public, anon, authenticated;
grant select on public.creators to authenticated;
create policy "Creators can read their own access" on public.creators
  for select to authenticated using ((select auth.uid()) = id);

create table public.studio_admins (
  user_id uuid primary key references auth.users(id) on delete cascade
);

create table public.creator_access_audit (
  id bigint generated always as identity primary key,
  actor_id uuid not null,
  creator_id uuid not null,
  previous_status text not null,
  new_status text not null,
  changed_at timestamptz not null default now()
);

alter table public.studio_admins enable row level security;
alter table public.creator_access_audit enable row level security;
revoke all on public.studio_admins, public.creator_access_audit from public, anon, authenticated;

create function public.init_creator_access()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.creators (id) values (new.id) on conflict (id) do nothing;
  return new;
end;
$$;

revoke all on function public.init_creator_access() from public, anon, authenticated;
create trigger on_auth_user_created_init_sushifyyyy_access
  after insert on auth.users for each row execute function public.init_creator_access();
insert into public.creators (id) select id from auth.users on conflict (id) do nothing;

create function public.set_creator_access(p_actor uuid, p_creator uuid, p_status text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  old_status text;
begin
  -- Hold the role row through the update and audit write.
  perform 1 from public.studio_admins where user_id = p_actor for share;
  if not found then
    raise insufficient_privilege using message = 'Super Admin access required';
  end if;
  if p_status is null or p_status not in ('approved', 'revoked') then
    raise invalid_parameter_value using message = 'Invalid creator status';
  end if;
  select status into old_status from public.creators where id = p_creator for update;
  if not found then
    raise no_data_found using message = 'Creator account not found';
  end if;
  if old_status <> p_status then
    update public.creators set status = p_status, updated_at = now() where id = p_creator;
    insert into public.creator_access_audit (actor_id, creator_id, previous_status, new_status)
      values (p_actor, p_creator, old_status, p_status);
  end if;
  return p_status;
end;
$$;

revoke all on function public.set_creator_access(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.set_creator_access(uuid, uuid, text) to service_role;
