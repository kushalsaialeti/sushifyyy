-- Cloudinary-backed videos (up to 500 MB) with HLS adaptive streaming, audio extraction, likes and saves.

create table public.catalog_videos (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id),
  title text not null check (length(btrim(title)) between 1 and 160),
  artist text not null check (length(btrim(artist)) between 1 and 120),
  caption text not null default '' check (length(caption) <= 1000),
  cloudinary_public_id text not null unique,
  hls_url text not null,
  mp4_url text not null,
  audio_url text not null,
  thumbnail_url text not null,
  duration_sec double precision not null default 0 check (duration_sec >= 0),
  bytes bigint not null check (bytes between 1 and 524288000),
  likes_count integer not null default 0 check (likes_count >= 0),
  saves_count integer not null default 0 check (saves_count >= 0),
  state text not null default 'published' check (state in ('published','hidden')),
  created_at timestamptz not null default now()
);

create index catalog_videos_feed_idx on public.catalog_videos(created_at desc, id) where state = 'published';

create table public.video_likes (
  user_id uuid not null references auth.users(id) on delete cascade,
  video_id uuid not null references public.catalog_videos(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, video_id)
);

create table public.video_saves (
  user_id uuid not null references auth.users(id) on delete cascade,
  video_id uuid not null references public.catalog_videos(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, video_id)
);

alter table public.catalog_videos enable row level security;
alter table public.video_likes enable row level security;
alter table public.video_saves enable row level security;

revoke all on public.catalog_videos, public.video_likes, public.video_saves from public, anon, authenticated;
grant all on public.catalog_videos, public.video_likes, public.video_saves to service_role;

create or replace function public.video_operation(p_actor uuid, p_action text, p_payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  admin_user boolean;
  uploader boolean;
  video public.catalog_videos;
  already boolean;
begin
  perform 1 from public.studio_admins where user_id = p_actor for share;
  admin_user := found;
  perform 1 from public.creators where id = p_actor and status = 'approved' for share;
  uploader := admin_user or found;

  if p_action = 'list' then
    if p_payload->>'scope' = 'manage' then
      if not uploader then raise insufficient_privilege; end if;
      return coalesce((
        select jsonb_agg(to_jsonb(v) order by v.created_at desc, v.id)
        from (
          select * from public.catalog_videos
          where admin_user or owner_id = p_actor
          order by created_at desc, id
          limit 50 offset coalesce((p_payload->>'offset')::int, 0)
        ) v
      ), '[]'::jsonb);
    end if;

    return coalesce((
      select jsonb_agg(
        (to_jsonb(v) - 'owner_id' - 'cloudinary_public_id') ||
        jsonb_build_object(
          'liked', (p_actor is not null and exists(select 1 from public.video_likes l where l.user_id = p_actor and l.video_id = v.id)),
          'saved', (p_actor is not null and exists(select 1 from public.video_saves s where s.user_id = p_actor and s.video_id = v.id))
        )
        order by v.created_at desc, v.id
      )
      from (
        select c.* from public.catalog_videos c
        where c.state = 'published'
          and (p_payload->>'savedOnly' is distinct from 'true' or exists(
            select 1 from public.video_saves s where s.user_id = p_actor and s.video_id = c.id
          ))
          and strpos(lower(c.title || ' ' || c.artist || ' ' || c.caption), lower(coalesce(p_payload->>'search', ''))) > 0
        order by c.created_at desc, c.id
        limit 25 offset coalesce((p_payload->>'offset')::int, 0)
      ) v
    ), '[]'::jsonb);
  end if;

  if p_action = 'create' then
    if not uploader then raise insufficient_privilege using message = 'Approved creator or admin required'; end if;
    insert into public.catalog_videos(
      owner_id, title, artist, caption, cloudinary_public_id,
      hls_url, mp4_url, audio_url, thumbnail_url, duration_sec, bytes
    )
    values (
      p_actor,
      btrim(p_payload->>'title'),
      btrim(p_payload->>'artist'),
      coalesce(p_payload->>'caption', ''),
      p_payload->>'cloudinary_public_id',
      p_payload->>'hls_url',
      p_payload->>'mp4_url',
      p_payload->>'audio_url',
      p_payload->>'thumbnail_url',
      coalesce((p_payload->>'duration_sec')::double precision, 0),
      (p_payload->>'bytes')::bigint
    )
    returning * into video;
    return to_jsonb(video);
  end if;

  if p_action = 'toggleState' then
    select * into video from public.catalog_videos where id = (p_payload->>'id')::uuid for update;
    if not found or not (admin_user or video.owner_id = p_actor) then raise insufficient_privilege; end if;
    if p_payload->>'state' not in ('published', 'hidden') then raise check_violation; end if;
    update public.catalog_videos set state = p_payload->>'state' where id = video.id returning * into video;
    return to_jsonb(video);
  end if;

  if p_action = 'delete' then
    select * into video from public.catalog_videos where id = (p_payload->>'id')::uuid for update;
    if not found or not (admin_user or video.owner_id = p_actor) then raise insufficient_privilege; end if;
    delete from public.catalog_videos where id = video.id;
    return jsonb_build_object('deleted', true, 'cloudinary_public_id', video.cloudinary_public_id);
  end if;

  if p_action = 'like' then
    if p_actor is null then raise insufficient_privilege; end if;
    select * into video from public.catalog_videos where id = (p_payload->>'id')::uuid and state = 'published' for update;
    if not found then raise no_data_found; end if;
    select exists(select 1 from public.video_likes where user_id = p_actor and video_id = video.id) into already;
    if already then
      delete from public.video_likes where user_id = p_actor and video_id = video.id;
      update public.catalog_videos set likes_count = greatest(0, likes_count - 1) where id = video.id returning * into video;
      return jsonb_build_object('liked', false, 'likes_count', video.likes_count);
    else
      insert into public.video_likes(user_id, video_id) values(p_actor, video.id);
      update public.catalog_videos set likes_count = likes_count + 1 where id = video.id returning * into video;
      return jsonb_build_object('liked', true, 'likes_count', video.likes_count);
    end if;
  end if;

  if p_action = 'save' then
    if p_actor is null then raise insufficient_privilege; end if;
    select * into video from public.catalog_videos where id = (p_payload->>'id')::uuid and state = 'published' for update;
    if not found then raise no_data_found; end if;
    select exists(select 1 from public.video_saves where user_id = p_actor and video_id = video.id) into already;
    if already then
      delete from public.video_saves where user_id = p_actor and video_id = video.id;
      update public.catalog_videos set saves_count = greatest(0, saves_count - 1) where id = video.id returning * into video;
      return jsonb_build_object('saved', false, 'saves_count', video.saves_count);
    else
      insert into public.video_saves(user_id, video_id) values(p_actor, video.id);
      update public.catalog_videos set saves_count = saves_count + 1 where id = video.id returning * into video;
      return jsonb_build_object('saved', true, 'saves_count', video.saves_count);
    end if;
  end if;

  raise check_violation using message = 'Unknown video operation';
end;
$$;
