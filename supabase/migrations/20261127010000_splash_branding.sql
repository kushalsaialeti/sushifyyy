create table public.splash_branding (
  singleton boolean primary key default true check (singleton),
  image text not null check (length(image) <= 131095)
);

alter table public.splash_branding enable row level security;
revoke all on public.splash_branding from public, anon, authenticated;

create function public.studio_splash_image() returns text
language sql stable security definer set search_path = '' as $$
  select image from public.splash_branding where singleton;
$$;
revoke all on function public.studio_splash_image() from public;
grant execute on function public.studio_splash_image() to anon, authenticated;

create function public.studio_admin_splash(p_actor uuid, p_write boolean, p_image text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  jpeg bytea;
  prefix constant text := 'data:image/jpeg;base64,';
begin
  perform 1 from public.studio_admins where user_id = p_actor for share;
  if not found then raise insufficient_privilege using message = 'Super Admin access required'; end if;
  if not p_write then return public.studio_splash_image(); end if;
  if p_image is null then
    delete from public.splash_branding where singleton;
  else
    if length(p_image) > 131095 or not starts_with(p_image, prefix) then
      raise invalid_parameter_value using message = 'Invalid splash image';
    end if;
    jpeg := decode(substring(p_image from length(prefix) + 1), 'base64');
    if octet_length(jpeg) < 5 or substring(jpeg from 1 for 3) <> decode('ffd8ff','hex')
      or substring(jpeg from octet_length(jpeg) - 1) <> decode('ffd9','hex') then
      raise invalid_parameter_value using message = 'Invalid JPEG image';
    end if;
    insert into public.splash_branding (image) values (p_image)
    on conflict (singleton) do update set image = excluded.image
    where splash_branding.image is distinct from excluded.image;
  end if;
  if found then
    insert into public.studio_audit(actor_id, action, details)
    values (p_actor, 'splash', jsonb_build_object('published', p_image is not null));
  end if;
  return public.studio_splash_image();
end;
$$;
revoke all on function public.studio_admin_splash(uuid,boolean,text) from public, anon, authenticated;
grant execute on function public.studio_admin_splash(uuid,boolean,text) to service_role;
