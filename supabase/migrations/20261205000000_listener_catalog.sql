-- Studio files remain local. Only explicitly selected catalog audio is uploaded.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('song-originals', 'song-originals', false, 52428800,
  array['audio/wav','audio/flac','audio/mpeg','audio/mp4','audio/aac']);

create table public.catalog_songs (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id),
  title text not null check (length(btrim(title)) between 1 and 160),
  artist text not null check (length(btrim(artist)) between 1 and 120),
  lyrics text not null default '' check (length(lyrics) <= 60000),
  format text not null check (format in ('wav','flac','mp3','m4a','aac')),
  path text not null unique,
  bytes bigint not null check (bytes between 1 and 52428800),
  sha256 text not null check (sha256 ~ '^[a-f0-9]{64}$'),
  state text not null default 'uploading' check (state in ('uploading','published','hidden')),
  created_at timestamptz not null default now()
);
create index catalog_published on public.catalog_songs(created_at desc, id) where state = 'published';
create table public.listener_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null check (length(btrim(display_name)) between 1 and 80),
  bio text not null default '' check (length(bio) <= 500)
);
create table public.listener_favorites (
  user_id uuid not null references auth.users(id) on delete cascade,
  song_id uuid not null references public.catalog_songs(id) on delete cascade,
  primary key (user_id,song_id)
);
create table public.listener_playlists (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 80),
  created_at timestamptz not null default now()
);
create table public.listener_playlist_songs (
  playlist_id uuid not null references public.listener_playlists(id) on delete cascade,
  song_id uuid not null references public.catalog_songs(id) on delete cascade,
  added_at timestamptz not null default now(),
  primary key (playlist_id,song_id)
);
create table public.catalog_guests (
  token_hash text primary key check (token_hash ~ '^[a-f0-9]{64}$'),
  starts integer not null default 0 check (starts between 0 and 3),
  listened double precision not null default 0 check (listened between 0 and 720)
);
create table public.catalog_guest_plays (
  id uuid primary key,
  token_hash text not null references public.catalog_guests(token_hash),
  song_id uuid not null references public.catalog_songs(id) on delete cascade,
  reported double precision not null default 0,
  last_report_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index guest_play_owner on public.catalog_guest_plays(token_hash);

alter table public.catalog_songs enable row level security;
alter table public.listener_profiles enable row level security;
alter table public.listener_favorites enable row level security;
alter table public.listener_playlists enable row level security;
alter table public.listener_playlist_songs enable row level security;
alter table public.catalog_guests enable row level security;
alter table public.catalog_guest_plays enable row level security;
revoke all on public.catalog_songs, public.listener_profiles, public.listener_favorites,
  public.listener_playlists, public.listener_playlist_songs, public.catalog_guests,
  public.catalog_guest_plays from public, anon, authenticated;
grant all on public.catalog_songs, public.listener_profiles, public.listener_favorites,
  public.listener_playlists, public.listener_playlist_songs, public.catalog_guests,
  public.catalog_guest_plays to service_role;

-- Public listener registration does not request access to the recording studio.
create or replace function public.init_creator_access() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  return new;
end;
$$;

-- All role and guest quota decisions run inside a transaction behind the Edge Function.
create function public.catalog_operation(p_actor uuid, p_action text, p_payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  admin_user boolean;
  uploader boolean;
  song public.catalog_songs;
  guest public.catalog_guests;
  play public.catalog_guest_plays;
  playlist uuid;
  delta double precision;
  report double precision;
begin
  perform 1 from public.studio_admins where user_id = p_actor for share;
  admin_user := found;
  perform 1 from public.creators where id = p_actor and status = 'approved' for share;
  uploader := admin_user or found;
  if p_action = 'requestStudio' then
    if p_actor is null then raise insufficient_privilege; end if;
    insert into public.creators(id) values(p_actor) on conflict do nothing;
    return '{}'::jsonb;
  end if;
  if p_action = 'lyrics' then
    select * into song from public.catalog_songs where id=(p_payload->>'id')::uuid and state='published';
    if not found then raise no_data_found; end if;
    return jsonb_build_object('lyrics',song.lyrics);
  end if;
  if p_action = 'list' then
    if p_payload->>'scope' = 'manage' then
      if not uploader then raise insufficient_privilege; end if;
      return coalesce((select jsonb_agg(to_jsonb(s) - 'path' order by s.created_at desc,s.id)
        from (select * from public.catalog_songs where admin_user or owner_id = p_actor
          order by created_at desc,id limit 100 offset coalesce((p_payload->>'offset')::int,0)) s),'[]'::jsonb);
    end if;
    -- Keep user IDs, storage names and unbounded lyrics off public browse pages.
    return coalesce((select jsonb_agg(to_jsonb(s) - 'added_at' order by s.added_at,s.created_at desc,s.id)
      from (select c.id,c.title,c.artist,c.format,c.bytes,c.created_at,ps.added_at
        from public.catalog_songs c
        left join public.listener_playlist_songs ps on ps.song_id=c.id and ps.playlist_id=(p_payload->>'playlist')::uuid
          and exists(select 1 from public.listener_playlists p where p.id=ps.playlist_id and p.user_id=p_actor)
        where c.state='published'
          and (p_payload->>'playlist' is null or ps.song_id is not null)
          and (p_payload->>'favorites' is distinct from 'true' or exists(
            select 1 from public.listener_favorites f where f.user_id=p_actor and f.song_id=c.id))
          and strpos(lower(c.title || ' ' || c.artist),lower(coalesce(p_payload->>'search',''))) > 0
        order by ps.added_at,c.created_at desc,c.id limit 100 offset coalesce((p_payload->>'offset')::int,0)) s),'[]'::jsonb);
  end if;
  if p_action in ('reserve','edit','delete','finish') then
    if not uploader then raise insufficient_privilege using message = 'Approved creator or admin required'; end if;
    if p_action = 'reserve' then
      perform 1 from auth.users where id = p_actor for update;
      if (select count(*) from public.catalog_songs where owner_id = p_actor and state = 'uploading') >= 10 then
        raise check_violation using message = 'Remove an unfinished upload before adding another';
      end if;
      insert into public.catalog_songs(owner_id,title,artist,lyrics,format,path,bytes,sha256)
      values(p_actor,btrim(p_payload->>'title'),btrim(p_payload->>'artist'),coalesce(p_payload->>'lyrics',''),
        p_payload->>'format',p_payload->>'path',(p_payload->>'bytes')::bigint,p_payload->>'sha256') returning * into song;
    else
      select * into song from public.catalog_songs where id = (p_payload->>'id')::uuid for update;
      if not found or not (admin_user or song.owner_id = p_actor) then raise insufficient_privilege; end if;
      if p_action = 'edit' then
        if p_payload->>'state' not in ('published','hidden') or song.state = 'uploading' then raise check_violation; end if;
        update public.catalog_songs set title=btrim(p_payload->>'title'),artist=btrim(p_payload->>'artist'),
          lyrics=coalesce(p_payload->>'lyrics',''),state=p_payload->>'state' where id=song.id returning * into song;
      elsif p_action = 'finish' then
        if song.sha256 is distinct from p_payload->>'sha256' or song.bytes is distinct from (p_payload->>'bytes')::bigint then raise check_violation; end if;
        if song.state = 'uploading' then
          update public.catalog_songs set state='published' where id=song.id returning * into song;
        end if;
      else
        delete from public.catalog_songs where id=song.id;
      end if;
    end if;
    insert into public.studio_audit(actor_id,action,details)
      values(p_actor,'catalog.'||p_action,jsonb_build_object('songId',song.id));
    return to_jsonb(song);
  end if;
  if p_action = 'stream' then
    select * into song from public.catalog_songs where id = (p_payload->>'id')::uuid and state='published';
    if not found then raise no_data_found; end if;
    if p_actor is not null then return jsonb_build_object('path',song.path,'secondsLeft',720,'startsLeft',3); end if;
    insert into public.catalog_guests(token_hash) values(p_payload->>'tokenHash') on conflict do nothing;
    select * into guest from public.catalog_guests where token_hash=p_payload->>'tokenHash' for update;
    select * into play from public.catalog_guest_plays where id=(p_payload->>'playId')::uuid;
    if found then
      if play.token_hash <> guest.token_hash or play.song_id <> song.id then raise insufficient_privilege; end if;
      report := greatest(0,coalesce((p_payload->>'listened')::double precision,0));
      if report <> report or report > 86400 then raise check_violation; end if;
      delta := greatest(0,report-play.reported);
      -- Reports must fit elapsed wall time. Replays, seeks and retries cannot reduce usage.
      if delta > extract(epoch from clock_timestamp()-play.last_report_at)+2 then raise check_violation; end if;
      update public.catalog_guests set listened=least(720,listened+delta) where token_hash=guest.token_hash returning * into guest;
      if delta > 0 then
        update public.catalog_guest_plays set reported=report,last_report_at=clock_timestamp() where id=play.id;
      end if;
    else
      if guest.starts >= 3 or guest.listened >= 720 then raise insufficient_privilege using message = 'Sign in with Google to keep listening'; end if;
      insert into public.catalog_guest_plays(id,token_hash,song_id) values((p_payload->>'playId')::uuid,guest.token_hash,song.id);
      update public.catalog_guests set starts=starts+1 where token_hash=guest.token_hash returning * into guest;
    end if;
    return jsonb_build_object('path',song.path,'secondsLeft',720-guest.listened,'startsLeft',3-guest.starts);
  end if;
  if p_actor is null then raise insufficient_privilege using message='Sign in with Google'; end if;
  if p_action = 'profile' then
    insert into public.listener_profiles(user_id,display_name,bio)
      values(p_actor,btrim(p_payload->>'display_name'),coalesce(p_payload->>'bio',''))
      on conflict(user_id) do update set display_name=excluded.display_name,bio=excluded.bio;
  elsif p_action = 'favorite' then
    if (p_payload->>'enabled')::boolean then
      insert into public.listener_favorites(user_id,song_id)
        select p_actor,id from public.catalog_songs where id=(p_payload->>'id')::uuid and state='published' on conflict do nothing;
    else delete from public.listener_favorites where user_id=p_actor and song_id=(p_payload->>'id')::uuid; end if;
  elsif p_action = 'playlist' then
    if p_payload->>'id' is null then
      perform 1 from auth.users where id=p_actor for update;
      if (select count(*) from public.listener_playlists where user_id=p_actor) >= 100 then raise check_violation; end if;
      insert into public.listener_playlists(user_id,name) values(p_actor,btrim(p_payload->>'name'));
    else
      select id into playlist from public.listener_playlists where id=(p_payload->>'id')::uuid and user_id=p_actor for update;
      if not found then raise insufficient_privilege; end if;
      if p_payload->>'songId' is not null then
        if (p_payload->>'enabled')::boolean then
          insert into public.listener_playlist_songs(playlist_id,song_id)
            select playlist,id from public.catalog_songs where id=(p_payload->>'songId')::uuid and state='published' on conflict do nothing;
        else delete from public.listener_playlist_songs where playlist_id=playlist and song_id=(p_payload->>'songId')::uuid; end if;
      elsif coalesce((p_payload->>'delete')::boolean,false) then
        delete from public.listener_playlists where id=playlist;
      else update public.listener_playlists set name=btrim(p_payload->>'name') where id=playlist; end if;
    end if;
  elsif p_action <> 'library' then raise invalid_parameter_value; end if;
  return jsonb_build_object(
    'profile',coalesce((select jsonb_build_object('display_name',display_name,'bio',bio) from public.listener_profiles where user_id=p_actor),jsonb_build_object('display_name','','bio','')),
    'favorites',coalesce((select jsonb_agg(song_id) from public.listener_favorites where user_id=p_actor),'[]'::jsonb),
    'playlists',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'songs',
      coalesce((select jsonb_agg(song_id order by added_at,song_id) from public.listener_playlist_songs where playlist_id=p.id),'[]'::jsonb)) order by p.created_at,p.id)
      from public.listener_playlists p where user_id=p_actor),'[]'::jsonb));
end;
$$;
revoke all on function public.catalog_operation(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.catalog_operation(uuid,text,jsonb) to service_role;
