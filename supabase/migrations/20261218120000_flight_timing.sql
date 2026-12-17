-- Location, part C: real flight timing.
--
-- Flight duration now comes from the route recorded at send time
-- (message_routes, see 20261217120100) instead of the flat 20-60 s
-- stand-in:
--
--   Standard (default): distance / 12 mph, floored at a few minutes, and
--     NO upper cap -- Los Angeles to New York is about 8.5 days, Tokyo to
--     New York about 3.5 weeks.
--   Express: 20 s + (600 - 20) * sqrt(distance / 12000) seconds -- a
--     paid per-send feature (build step 11). Until that exists only
--     accounts in dev_testers may use it, enforced here.
--
-- Every duration, in both modes, then gets a fixed offset of up to ±15%
-- (see flight_offset_fraction). send_message stays the only place timing
-- is decided: the client never sends or changes a duration.
--
-- Not in this step: weather affecting timing (step 9).
--
-- PRIVACY
--   * The offset is the same for every letter from one sender to one
--     recipient while the sender's home city stays the same, so sending
--     many letters and averaging their durations can't strip it out. It is
--     applied whatever the recipient's visibility is, so changing
--     visibility later changes nothing about past or future timing.
--   * The offset is seeded by sender, recipient and the sender's home city
--     as agreed, plus a random salt generated when this migration runs and
--     stored in flight_timing_config, which clients cannot read. Without
--     the salt, anyone who learned this formula could compute the offset,
--     remove it from an observed duration and recover the exact distance.
--   * Duration still reveals distance to within ±15% to the sender. That
--     is the agreed trade-off for real travel times.

-- CONFIG -----------------------------------------------------------------------
--
-- The single place for flight timing constants. One row, enforced by the
-- boolean primary key. Clients can't read or write it; change a value with
-- SQL as the project owner (it applies to letters sent after the change).

create table public.flight_timing_config (
  id boolean primary key default true check (id),

  -- Standard
  standard_speed_mph double precision not null check (standard_speed_mph > 0),
  -- Floor for Standard, so letters between nearby or same-city friends
  -- still take a few minutes (12 mph covers 1 mile in 5 minutes).
  standard_min_sec double precision not null check (standard_min_sec >= 0),

  -- Express
  express_min_sec double precision not null check (express_min_sec >= 0),
  express_max_sec double precision not null check (express_max_sec >= express_min_sec),
  -- Distance at which Express reaches express_max_sec. Longer routes (the
  -- longest possible is about 12,450 mi) are clamped to it.
  express_reference_mi double precision not null check (express_reference_mi > 0),

  -- Fixed privacy offset: each duration is multiplied by (1 + f), with f
  -- in [-duration_offset_pct, +duration_offset_pct].
  duration_offset_pct double precision not null check (duration_offset_pct between 0 and 0.5),
  offset_salt text not null,

  -- Distance assumed when either person has no home city (accounts from
  -- before home cities existed).
  default_distance_mi double precision not null check (default_distance_mi >= 0),

  -- DEV-ONLY(time-scale): bounds for dev testers' sped-up flights.
  dev_time_scale_max integer not null check (dev_time_scale_max >= 1),
  dev_scaled_min_sec double precision not null check (dev_scaled_min_sec >= 0),

  updated_at timestamptz not null default now()
);

insert into public.flight_timing_config (
  standard_speed_mph, standard_min_sec,
  express_min_sec, express_max_sec, express_reference_mi,
  duration_offset_pct, offset_salt,
  default_distance_mi,
  dev_time_scale_max, dev_scaled_min_sec
) values (
  12,      -- STANDARD_SPEED_MPH
  300,     -- STANDARD_MIN_SEC: 5 minutes
  20,      -- EXPRESS_MIN_SEC
  600,     -- EXPRESS_MAX_SEC
  12000,   -- EXPRESS_REFERENCE_MI
  0.15,    -- DURATION_OFFSET_PCT
  md5(gen_random_uuid()::text || clock_timestamp()::text),
  500,     -- DEFAULT_DISTANCE_MI: about 1.7 days at Standard
  100000,  -- DEV-ONLY(time-scale): fastest allowed speed-up
  10       -- DEV-ONLY(time-scale): shortest sped-up flight, seconds
);

alter table public.flight_timing_config enable row level security;
-- No policies, no grants: server functions only (and the salt is secret).
revoke all on public.flight_timing_config from anon, authenticated;

-- MESSAGES ---------------------------------------------------------------------

-- An integer of milliseconds tops out at 24.8 days; with no cap, the
-- longest Standard flight is about 50 days (12,450 mi + 15%).
alter table public.messages alter column duration_ms type bigint;

alter table public.messages
  add column delivery_mode text not null default 'standard'
    check (delivery_mode in ('standard', 'express'));

-- DEV-ONLY(time-scale): how much a dev tester's flight was sped up; null
-- for every real flight. Kept on the row so a sped-up test flight can't be
-- mistaken for a real one. Remove with dev_testers.
alter table public.messages
  add column dev_time_scale integer check (dev_time_scale is null or dev_time_scale > 1);

-- DEV TESTER CHECK -------------------------------------------------------------
--
-- TODO(step 11): Express becomes a per-send purchase; replace the Express
-- half of this with a check for a paid Express credit.

create function public.is_dev_tester(p_user_id uuid)
returns boolean
language sql stable
security definer set search_path = public
as $$
  select exists (select 1 from public.dev_testers where user_id = p_user_id);
$$;

revoke all on function public.is_dev_tester(uuid) from public, anon, authenticated;

-- What the *caller* may choose in Compose, so the app can hide the Express
-- toggle and the dev time scale from everyone else. Reveals only the
-- caller's own status; send_message enforces the same rules regardless.
create function public.get_send_options()
returns table (express_available boolean, dev_time_scale_available boolean)
language plpgsql stable
security definer set search_path = public
as $$
declare
  v_dev boolean;
begin
  if auth.uid() is null then
    raise exception 'not authenticated';
  end if;
  v_dev := public.is_dev_tester(auth.uid());
  express_available := v_dev;          -- TODO(step 11): or has Express credit
  dev_time_scale_available := v_dev;   -- DEV-ONLY(time-scale)
  return next;
end;
$$;

revoke all on function public.get_send_options() from public, anon, authenticated;
grant execute on function public.get_send_options() to authenticated;

-- TIMING HELPERS (server only) -------------------------------------------------

-- Duration before the privacy offset, in seconds.
create function public.flight_base_duration_sec(p_distance_mi double precision, p_mode text)
returns double precision
language sql stable
set search_path = public
as $$
  select case p_mode
    when 'standard' then
      greatest(c.standard_min_sec, greatest(p_distance_mi, 0) / c.standard_speed_mph * 3600)
    when 'express' then
      c.express_min_sec + (c.express_max_sec - c.express_min_sec)
        * sqrt(least(greatest(p_distance_mi, 0) / c.express_reference_mi, 1))
  end
  from public.flight_timing_config c;
$$;

-- Fixed offset fraction in [-pct, +pct] for one sender -> recipient pair
-- and the sender's current home city (null if they have none). Uniform,
-- from the first 32 bits of an md5 over the salted seed.
create function public.flight_offset_fraction(
  p_sender_id uuid,
  p_recipient_id uuid,
  p_sender_city_geoname_id integer
)
returns double precision
language sql stable
set search_path = public
as $$
  select c.duration_offset_pct * (2 * (
    ('x' || substr(md5(
      c.offset_salt || ':' || p_sender_id::text || ':' || p_recipient_id::text || ':'
        || coalesce(p_sender_city_geoname_id::text, 'none')
    ), 1, 8))::bit(32)::bigint / 4294967295.0
  ) - 1)
  from public.flight_timing_config c;
$$;

revoke all on function public.flight_base_duration_sec(double precision, text) from public, anon, authenticated;
revoke all on function public.flight_offset_fraction(uuid, uuid, integer) from public, anon, authenticated;

-- SEND_MESSAGE -----------------------------------------------------------------
--
-- Dropped and recreated rather than replaced: the new parameters change
-- its signature, and leaving the old one in place would give PostgREST two
-- overloads to choose between. Both new parameters have defaults, so a call
-- without them still works and sends a Standard letter.
--
-- Raises (before the free-send count is touched, so a refused send costs
-- nothing):
--   INVALID_DELIVERY_MODE  not 'standard' or 'express'
--   EXPRESS_NOT_AVAILABLE  Express from an account that may not use it
--   DEV_ONLY: ...          a time scale other than 1 from a non-dev-tester,
--                          or outside 1..dev_time_scale_max

drop function public.send_message(uuid, text, text, jsonb, text, text);

create function public.send_message(
  p_recipient_id uuid,
  p_content_type text,
  p_content_text text default null,
  p_content_strokes jsonb default null,
  p_pen_color text default null,
  p_paper_style text default null,
  p_delivery_mode text default 'standard',
  -- DEV-ONLY(time-scale): divide the flight time by this. Only dev testers
  -- may pass anything but 1.
  p_dev_time_scale integer default 1
)
returns public.messages
language plpgsql
security definer set search_path = public
as $$
declare
  v_sender_id uuid := auth.uid();
  v_config public.flight_timing_config;
  v_mode text := coalesce(p_delivery_mode, 'standard');
  v_scale integer := coalesce(p_dev_time_scale, 1);
  v_used integer;
  v_message public.messages;
  v_from public.user_locations;
  v_to public.user_locations;
  v_distance double precision;
  v_duration_sec double precision;
begin
  if v_sender_id is null then
    raise exception 'not authenticated';
  end if;

  -- Delivery mode and time scale are checked before anything is written.
  if v_mode not in ('standard', 'express') then
    raise exception 'INVALID_DELIVERY_MODE';
  end if;
  if v_mode = 'express' and not public.is_dev_tester(v_sender_id) then
    -- TODO(step 11): allow a sender with a paid Express credit (and spend it).
    raise exception 'EXPRESS_NOT_AVAILABLE';
  end if;

  select * into v_config from public.flight_timing_config;

  -- DEV-ONLY(time-scale)
  if v_scale <> 1 then
    if not public.is_dev_tester(v_sender_id) then
      raise exception 'DEV_ONLY: time scale is for dev testers';
    end if;
    if v_scale < 1 or v_scale > v_config.dev_time_scale_max then
      raise exception 'DEV_ONLY: time scale must be between 1 and %', v_config.dev_time_scale_max;
    end if;
  end if;

  -- Daily free-send cap. Purchased extra sends arrive with the purchase
  -- flow (build step 11); dev_testers can reset the cap meanwhile with
  -- dev_reset_send_limit().
  -- The WHERE on the update branch makes this atomic: if the existing
  -- row is already at cap, the conflict is skipped, RETURNING yields no
  -- row, and v_used stays null.
  insert into public.send_limits (user_id, date, free_sends_used)
  values (v_sender_id, current_date, 1)
  on conflict (user_id, date) do update
    set free_sends_used = send_limits.free_sends_used + 1
    where send_limits.free_sends_used < send_limits.free_sends_cap
  returning free_sends_used into v_used;

  if v_used is null then
    raise exception 'SEND_LIMIT_EXCEEDED';
  end if;

  -- Route, from the two home cities as they are right now. Kept for good.
  select * into v_from from public.user_locations where user_id = v_sender_id;
  select * into v_to from public.user_locations where user_id = p_recipient_id;

  if v_from.user_id is not null and v_to.user_id is not null then
    v_distance := public.geo_distance_miles(v_from.city_lat, v_from.city_lon, v_to.city_lat, v_to.city_lon);
  else
    v_distance := v_config.default_distance_mi;
  end if;

  -- Timing: base duration for the mode, then the fixed privacy offset.
  v_duration_sec := public.flight_base_duration_sec(v_distance, v_mode)
    * (1 + public.flight_offset_fraction(v_sender_id, p_recipient_id, v_from.city_geoname_id));

  -- DEV-ONLY(time-scale): speed up after the offset, with a floor so a
  -- sped-up flight is still watchable.
  if v_scale > 1 then
    v_duration_sec := greatest(v_duration_sec / v_scale, v_config.dev_scaled_min_sec);
  end if;

  insert into public.messages (
    sender_id, recipient_id, content_type, content_text, content_strokes,
    pen_color, paper_style, departed_at, duration_ms, status,
    delivery_mode, dev_time_scale
  ) values (
    v_sender_id, p_recipient_id, p_content_type, p_content_text, p_content_strokes,
    p_pen_color, p_paper_style, now(), round(v_duration_sec * 1000)::bigint, 'in_flight',
    v_mode, case when v_scale > 1 then v_scale end
  )
  returning * into v_message;

  insert into public.flight_events (message_id, event_type, progress_at_trigger)
  values (v_message.id, 'departed', 0);

  if v_from.user_id is not null and v_to.user_id is not null then
    insert into public.message_routes (
      message_id, distance_miles, bearing_deg, arrival_from_deg,
      origin_geoname_id, destination_geoname_id
    ) values (
      v_message.id,
      v_distance,
      case when v_distance >= 1
        then public.geo_initial_bearing_deg(v_from.city_lat, v_from.city_lon, v_to.city_lat, v_to.city_lon) end,
      case when v_distance >= 1
        then public.geo_initial_bearing_deg(v_to.city_lat, v_to.city_lon, v_from.city_lat, v_from.city_lon) end,
      v_from.city_geoname_id,
      v_to.city_geoname_id
    );
  end if;

  return v_message;
end;
$$;

revoke all on function public.send_message(uuid, text, text, jsonb, text, text, text, integer) from public, anon, authenticated;
grant execute on function public.send_message(uuid, text, text, jsonb, text, text, text, integer) to authenticated;
