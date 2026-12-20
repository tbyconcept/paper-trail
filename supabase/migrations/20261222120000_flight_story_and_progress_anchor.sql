-- Step 9 (PR 1 of 3): progress anchor, seeded flight story, flight log.
--
-- No weather yet, and no change to any flight's timing: every anchor stays
-- at (0, departed_at), where the new progress formula is exactly the old one.
--
-- WHAT THIS DOES
--   * messages.progress_anchor / progress_anchor_at: a flight's progress at
--     its last re-timing and when that was. Real weather (PR 2) will add
--     time by re-anchoring at the current progress and growing duration_ms,
--     so the plane slows from then on and never jumps backward. departed_at
--     and "arrival = departed_at + duration_ms" keep their meaning everywhere.
--   * A seeded story per letter: 3 moments for Express, 2-5 for Standard by
--     length, decided from md5(salt, message id), the same for sender and
--     recipient. A moment is written to flight_events only once the plane
--     has reached it (by the minute sweep, by get_flight_log, or at landing),
--     so nobody can see moments ahead of the plane. Pure decoration: no
--     timing effect.
--   * get_flight_log(message_id): the app's flight log (both people see the
--     same rows). Held planes: "message not found" for their recipient.
--   * Landing is written in one place, flight_land_internal(), with the
--     "still in flight" guard that 20261219120000's land_message lost, and
--     at most one 'landed' event per message (duplicates removed first).
--   * Clients lose every write privilege on messages and flight_events
--     (they never had a write policy; now the grants say so too), and may
--     read only the listed columns of flight_events.
--
-- EXISTING LETTERS (this migration rewrites existing events -- read first)
--   * Duplicate 'landed' events (from the race above) are deleted; the
--     earliest one of each letter is kept.
--   * Every letter gets its story. Landed letters get all of it at once,
--     each moment stamped with the time the plane really passed that point
--     (departed_at + duration_ms x progress). In-flight letters get the
--     moments already passed; the rest appear as the plane reaches them.
--   * The app's flight log for old letters changes from the fixed script
--     (tree, birds, crosswind, rain, updraft) to the letter's own story.
--   * No timing, content, status or landed_at changes.
--
-- LOCK ORDER (every function, here and in later migrations): a function
-- that locks both a message row and its message_flight_state row locks the
-- MESSAGE first, then the state. Two paths that both follow this order
-- can only queue behind each other, never deadlock. Functions in this file
-- that do: flight_story_reveal (and so get_flight_log and the sweep),
-- flight_land_internal (and so land_message and the sweep).

-- STORY SALT (server-only table) ----------------------------------------------------
alter table public.flight_timing_config
  add column story_salt text not null default md5(gen_random_uuid()::text || clock_timestamp()::text);

-- MESSAGES: progress anchor ------------------------------------------------------------
alter table public.messages
  add column progress_anchor double precision not null default 0
    check (progress_anchor >= 0 and progress_anchor < 1),
  add column progress_anchor_at timestamptz,          -- null = departed_at
  add constraint messages_anchor_after_departure
    check (progress_anchor_at is null or progress_anchor_at >= departed_at);

-- Clients never write letters directly (send_message and land_message do).
-- They had no write policy before; now they have no write grant either.
revoke insert, update, delete, truncate, references, trigger on public.messages from anon, authenticated;

-- ROUTE COORDINATES (server-only table; PR 2 samples weather along the route) ----------
alter table public.message_routes
  add column origin_lat double precision,
  add column origin_lon double precision,
  add column destination_lat double precision,
  add column destination_lon double precision;

update public.message_routes r set origin_lat = l.city_lat, origin_lon = l.city_lon
  from public.messages m join public.user_locations l on l.user_id = m.sender_id
  where m.id = r.message_id and l.city_geoname_id = r.origin_geoname_id;
update public.message_routes r set destination_lat = l.city_lat, destination_lon = l.city_lon
  from public.messages m join public.user_locations l on l.user_id = m.recipient_id
  where m.id = r.message_id and l.city_geoname_id = r.destination_geoname_id;

create function public.message_routes_fill_coords() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  select l.city_lat, l.city_lon into new.origin_lat, new.origin_lon
    from public.messages m join public.user_locations l on l.user_id = m.sender_id
    where m.id = new.message_id and l.city_geoname_id = new.origin_geoname_id;
  select l.city_lat, l.city_lon into new.destination_lat, new.destination_lon
    from public.messages m join public.user_locations l on l.user_id = m.recipient_id
    where m.id = new.message_id and l.city_geoname_id = new.destination_geoname_id;
  return new;
end $$;
create trigger message_routes_fill_coords before insert on public.message_routes
  for each row execute function public.message_routes_fill_coords();

revoke all on public.message_routes from anon, authenticated;   -- as in 20261217120100

-- SERVER-ONLY FLIGHT STATE ---------------------------------------------------------------
create table public.message_flight_state (
  message_id uuid primary key references public.messages (id) on delete cascade,
  base_duration_ms bigint not null check (base_duration_ms > 0),  -- the promised duration
  story_next_seq smallint not null default 1,
  story_next_at timestamptz                                       -- null: story finished
);
create index message_flight_state_story_due on public.message_flight_state (story_next_at)
  where story_next_at is not null;
alter table public.message_flight_state enable row level security;
-- No policies, no grants: server functions only.
revoke all on public.message_flight_state from anon, authenticated;

-- FLIGHT_EVENTS ------------------------------------------------------------------------
alter table public.flight_events
  add column is_real_weather boolean not null default false,
  add column story_seq smallint check (story_seq between 1 and 12);
alter table public.flight_events drop constraint flight_events_event_type_check;
alter table public.flight_events add constraint flight_events_event_type_check check (
  event_type in ('wind', 'rain', 'storm', 'thermal', 'bird', 'tree', 'departed', 'landed'));
alter table public.flight_events add constraint flight_events_real_weather_type
  check (not is_real_weather or event_type in ('wind', 'rain', 'storm'));
create unique index flight_events_story_seq_key on public.flight_events (message_id, story_seq)
  where story_seq is not null;

-- Duplicate 'landed' rows, written when the sweep and the app landed the same
-- plane at once (20261219120000's land_message had no in-flight guard):
-- keep the earliest of each letter.
delete from public.flight_events e using public.flight_events d
  where e.message_id = d.message_id and e.event_type = 'landed' and d.event_type = 'landed'
    and (e.occurred_at, e.id) > (d.occurred_at, d.id);
create unique index flight_events_one_landed on public.flight_events (message_id)
  where event_type = 'landed';

-- Read-only for clients, listed columns only (story_seq stays server-side).
revoke all on public.flight_events from anon, authenticated;
grant select (id, message_id, event_type, progress_at_trigger, occurred_at, detail, is_real_weather)
  on public.flight_events to authenticated;

-- TIMING HELPERS (server only) ----------------------------------------------------------
-- progress(t) = a + (1 - a) * (t - anchor_at) / (arrival - anchor_at), for t >= anchor_at.
-- Before the anchor (history only) it is interpolated from departed_at to the anchor.
-- With the default anchor (0, departed_at) this is (t - departed_at) / duration.

create function public.flight_arrival_at(m public.messages) returns timestamptz
language sql immutable set search_path = public as $$
  select m.departed_at + make_interval(secs => m.duration_ms / 1000.0) $$;

create function public.flight_progress_at(m public.messages, t timestamptz) returns double precision
language sql immutable set search_path = public as $$
  select case
    when t >= public.flight_arrival_at(m) then 1::double precision
    when t <= coalesce(m.progress_anchor_at, m.departed_at) then
      coalesce(m.progress_anchor * greatest(0, extract(epoch from t - m.departed_at))
        / nullif(extract(epoch from coalesce(m.progress_anchor_at, m.departed_at) - m.departed_at), 0), 0)
    else m.progress_anchor + (1 - m.progress_anchor)
      * extract(epoch from t - coalesce(m.progress_anchor_at, m.departed_at))
      / extract(epoch from public.flight_arrival_at(m) - coalesce(m.progress_anchor_at, m.departed_at))
  end $$;

-- The inverse: when the plane passed (or will pass) progress p.
create function public.flight_time_at_progress(m public.messages, p double precision) returns timestamptz
language sql immutable set search_path = public as $$
  select case
    when p <= m.progress_anchor and m.progress_anchor > 0 then
      m.departed_at + (coalesce(m.progress_anchor_at, m.departed_at) - m.departed_at) * (p / m.progress_anchor)
    else coalesce(m.progress_anchor_at, m.departed_at)
      + (public.flight_arrival_at(m) - coalesce(m.progress_anchor_at, m.departed_at))
        * ((greatest(p, m.progress_anchor) - m.progress_anchor) / (1 - m.progress_anchor))
  end $$;

-- SEEDED STORY ----------------------------------------------------------------------------

-- A number in [0, 1) from md5(salt:id:slot:tag).
create function public.story_rand(p_salt text, p_id uuid, p_slot int, p_tag text)
returns double precision language sql immutable set search_path = public as $$
  select ('x' || substr(md5(p_salt || ':' || p_id::text || ':' || p_slot || ':' || p_tag), 1, 8))
    ::bit(32)::bigint / 4294967296.0 $$;

-- The whole story of a letter. Server only: clients see a moment only after
-- the plane has reached it (flight_story_reveal).
create function public.flight_story_plan(p_message_id uuid, p_mode text, p_base_ms bigint)
returns table (seq smallint, event_type text, variant smallint, at_progress double precision)
language plpgsql stable set search_path = public as $$
declare
  v_salt text; v_n int; v_pool text[]; v_prev text; v_at double precision;
begin
  select c.story_salt into v_salt from public.flight_timing_config c;
  v_n := case when p_mode = 'express' then 3
              when p_base_ms < 3600000 then 2                  -- under an hour
              when p_base_ms < 86400000 then 3                 -- under a day
              when p_base_ms < 7 * 86400000::bigint then 4     -- under a week
              else 5 end;
  for i in 0 .. v_n - 1 loop
    -- Stratified: moment i sits in its own slice of 0.05..0.95.
    v_at := 0.05 + 0.9 * (i + 0.15 + 0.7 * public.story_rand(v_salt, p_message_id, i, 'at')) / v_n;
    -- Wind and rain on Standard come only from real weather (PR 2).
    v_pool := case when p_mode = 'express' then array['tree', 'bird', 'wind', 'rain', 'thermal']
                   else array['tree', 'bird', 'thermal'] end;
    if v_at >= 0.3 then v_pool := array_remove(v_pool, 'tree'); end if;   -- "on the way up"
    if v_prev is not null and cardinality(v_pool) > 1 then v_pool := array_remove(v_pool, v_prev); end if;
    seq := i + 1;
    event_type := v_pool[1 + floor(public.story_rand(v_salt, p_message_id, i, 'type') * cardinality(v_pool))::int];
    variant := 1 + floor(public.story_rand(v_salt, p_message_id, i, 'label') * 3)::int;
    at_progress := v_at;
    v_prev := event_type;
    return next;
  end loop;
end $$;

-- When the plane reaches story moment p_seq (null once past the last one).
create function public.flight_story_next_at(m public.messages, p_seq smallint, p_base_ms bigint)
returns timestamptz language sql stable set search_path = public as $$
  select public.flight_time_at_progress(m, s.at_progress)
  from public.flight_story_plan(m.id, m.delivery_mode, p_base_ms) s where s.seq = p_seq $$;

-- Writes the story moments the plane has reached (all of them with p_until = 1).
-- Each is stamped with the time the plane really passed it along its flight,
-- never with the landing time, and in order. Locks the message, then its state.
create function public.flight_story_reveal(p_message_id uuid, p_until double precision default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_m public.messages; v_s public.message_flight_state; v_p double precision;
  v_floor timestamptz; v_at timestamptz; v_next smallint; r record;
begin
  select * into v_m from public.messages where id = p_message_id for update;      -- 1. message
  if v_m.id is null then return; end if;
  select * into v_s from public.message_flight_state where message_id = p_message_id for update;  -- 2. state
  if v_s.message_id is null or v_s.story_next_at is null then return; end if;
  v_p := coalesce(p_until, public.flight_progress_at(v_m, now()));
  v_next := v_s.story_next_seq;
  -- Floor: the last story moment already written (never 'landed', never weather).
  select coalesce(max(e.occurred_at), v_m.departed_at) into v_floor
    from public.flight_events e where e.message_id = p_message_id and e.story_seq is not null;
  for r in select * from public.flight_story_plan(v_m.id, v_m.delivery_mode, v_s.base_duration_ms) s
           where s.seq >= v_s.story_next_seq order by s.seq loop
    exit when r.at_progress > v_p;
    v_at := greatest(v_floor, least(public.flight_time_at_progress(v_m, r.at_progress),
                                    coalesce(v_m.landed_at, now())));
    insert into public.flight_events (message_id, event_type, progress_at_trigger, occurred_at, detail, story_seq)
      values (v_m.id, r.event_type, r.at_progress, v_at, jsonb_build_object('variant', r.variant), r.seq)
      on conflict (message_id, story_seq) where story_seq is not null do nothing;
    v_floor := v_at;
    v_next := r.seq + 1;
  end loop;
  update public.message_flight_state
    set story_next_seq = v_next,
        story_next_at = public.flight_story_next_at(v_m, v_next, v_s.base_duration_ms)
    where message_id = p_message_id;
end $$;

create function public.messages_create_flight_state() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.message_flight_state (message_id, base_duration_ms, story_next_at)
  values (new.id, new.duration_ms, public.flight_story_next_at(new, 1::smallint, new.duration_ms));
  return null;
end $$;
create trigger messages_create_flight_state after insert on public.messages
  for each row execute function public.messages_create_flight_state();

-- LANDING ---------------------------------------------------------------------------------

-- The one place a landing is written. Lands only a plane still in flight whose
-- arrival has passed; returns null if there was nothing to land. Locks the
-- message (the UPDATE), then its state (inside flight_story_reveal).
create function public.flight_land_internal(p_message_id uuid) returns public.messages
language plpgsql security definer set search_path = public as $$
declare v_m public.messages;
begin
  update public.messages m set status = 'landed', landed_at = now()
    where m.id = p_message_id and m.status = 'in_flight' and now() >= public.flight_arrival_at(m)
    returning * into v_m;
  if not found then return null; end if;
  perform public.flight_story_reveal(p_message_id, 1);
  insert into public.flight_events (message_id, event_type, progress_at_trigger)
    values (p_message_id, 'landed', 1)
    on conflict (message_id) where event_type = 'landed' do nothing;
  update public.message_flight_state set story_next_at = null where message_id = p_message_id;
  return v_m;
end $$;

-- Same checks and errors as 20261219120000; the landing itself now goes
-- through flight_land_internal (in-flight guard, one 'landed', the story).
create or replace function public.land_message(p_message_id uuid) returns public.messages
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_m public.messages;
begin
  select * into v_m from public.messages where id = p_message_id;
  if v_m.id is null or (v_uid = v_m.recipient_id
       and exists (select 1 from public.message_holds where message_id = p_message_id)) then
    raise exception 'message not found';
  end if;
  if v_uid is null or (v_uid <> v_m.sender_id and v_uid <> v_m.recipient_id) then
    raise exception 'not authorized';
  end if;
  if v_m.status = 'landed' then return v_m; end if;
  if now() < public.flight_arrival_at(v_m) then raise exception 'NOT_YET_LANDED'; end if;
  return coalesce(public.flight_land_internal(p_message_id),
                  (select m from public.messages m where m.id = p_message_id));
end $$;

-- Every minute (pg_cron, 20260903150000): first the story moments that
-- unwatched flights have reached, then the landings.
create or replace function public.sweep_landed_messages() returns setof public.messages
language plpgsql security definer set search_path = public as $$
declare r record; v public.messages;
begin
  for r in select s.message_id from public.message_flight_state s
           join public.messages m on m.id = s.message_id
           where m.status = 'in_flight' and s.story_next_at <= now()
           order by s.story_next_at limit 1000 loop
    perform public.flight_story_reveal(r.message_id);
  end loop;
  for r in select m.id from public.messages m
           where m.status = 'in_flight' and now() >= public.flight_arrival_at(m)
           for update skip locked loop
    v := public.flight_land_internal(r.id);
    if v.id is not null then return next v; end if;
  end loop;
end $$;

-- FLIGHT LOG (client) -----------------------------------------------------------------------
-- The rows both people see, oldest first. Writes any story moment the plane
-- has reached first, so it shows on time. Never returns a moment ahead of
-- the plane. The recipient of a held plane, and anyone else, gets
-- 'message not found'.
create function public.get_flight_log(p_message_id uuid)
returns table (id uuid, event_type text, progress_at_trigger real, occurred_at timestamptz,
               detail jsonb, is_real_weather boolean)
language plpgsql volatile security definer set search_path = public as $$
#variable_conflict use_column
declare v_uid uuid := auth.uid(); v_m public.messages; v_due boolean;
begin
  if v_uid is null then raise exception 'not authenticated'; end if;
  select * into v_m from public.messages m where m.id = p_message_id;
  if v_m.id is null
     or (v_uid <> v_m.sender_id and v_uid <> v_m.recipient_id)
     or (v_uid = v_m.recipient_id and v_uid <> v_m.sender_id
         and exists (select 1 from public.message_holds h where h.message_id = p_message_id)) then
    raise exception 'message not found';
  end if;
  if v_m.status = 'in_flight' then
    select s.story_next_at <= now() into v_due
      from public.message_flight_state s where s.message_id = p_message_id;
    if v_due then perform public.flight_story_reveal(p_message_id); end if;
  end if;
  return query
    select e.id, e.event_type, e.progress_at_trigger, e.occurred_at, e.detail, e.is_real_weather
    from public.flight_events e where e.message_id = p_message_id
    order by e.occurred_at, e.progress_at_trigger, e.id;
end $$;

-- GRANTS ----------------------------------------------------------------------------------
revoke all on function public.message_routes_fill_coords() from public, anon, authenticated;
revoke all on function public.flight_arrival_at(public.messages) from public, anon, authenticated;
revoke all on function public.flight_progress_at(public.messages, timestamptz) from public, anon, authenticated;
revoke all on function public.flight_time_at_progress(public.messages, double precision) from public, anon, authenticated;
revoke all on function public.story_rand(text, uuid, int, text) from public, anon, authenticated;
revoke all on function public.flight_story_plan(uuid, text, bigint) from public, anon, authenticated;
revoke all on function public.flight_story_next_at(public.messages, smallint, bigint) from public, anon, authenticated;
revoke all on function public.flight_story_reveal(uuid, double precision) from public, anon, authenticated;
revoke all on function public.messages_create_flight_state() from public, anon, authenticated;
revoke all on function public.flight_land_internal(uuid) from public, anon, authenticated;
revoke all on function public.get_flight_log(uuid) from public, anon, authenticated;
grant execute on function public.get_flight_log(uuid) to authenticated;
-- land_message stays authenticated-only. Until now anon could also call it
-- (default privileges; it then failed with 'not authorized'): no longer.
-- sweep_landed_messages stays callable by nobody but the owner / pg_cron.
revoke all on function public.land_message(uuid) from public, anon;
grant execute on function public.land_message(uuid) to authenticated;

-- CLIENT COLUMNS --------------------------------------------------------------------------
grant select (progress_anchor, progress_anchor_at) on public.messages to authenticated;

-- As in 20261221120000, with the two anchor columns appended.
create or replace view public.visible_messages with (security_barrier = true) as
select
  m.id,
  m.sender_id,
  m.recipient_id,
  m.content_type,
  case when o.open then m.content_text end as content_text,
  case when o.open then m.content_strokes end as content_strokes,
  case when o.open then m.pen_style end as pen_style,
  case when o.open then m.ink_color end as ink_color,
  case when o.open then m.paper_style end as paper_style,
  m.fold,
  m.departed_at,
  m.duration_ms,
  m.landed_at,
  m.status,
  m.delivery_mode,
  m.dev_time_scale,
  m.created_at,
  m.progress_anchor,
  m.progress_anchor_at
from public.messages m
cross join lateral (
  select m.sender_id = auth.uid()
      or m.status = 'landed'
      or now() >= m.departed_at + make_interval(secs => m.duration_ms / 1000.0) as open
) o
where m.sender_id = auth.uid()
   or (m.recipient_id = auth.uid()
       and not exists (select 1 from public.message_holds h where h.message_id = m.id));

revoke all on public.visible_messages from anon, authenticated;
grant select on public.visible_messages to authenticated;

-- BACKFILL --------------------------------------------------------------------------------
-- Every existing letter gets its state and its story: landed letters all of
-- it (timed along their real flight), in-flight letters what they've passed.
insert into public.message_flight_state (message_id, base_duration_ms, story_next_at)
  select m.id, m.duration_ms, public.flight_story_next_at(m, 1::smallint, m.duration_ms)
  from public.messages m;
select public.flight_story_reveal(m.id, case when m.status = 'landed' then 1 end)
  from public.messages m;
