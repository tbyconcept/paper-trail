-- Step 9 (PR 2 of 3): real weather for Standard flights.
--
-- OFF until the owner turns it on: weather_config.enabled defaults to false,
-- and while it is false weather_claim_due returns nothing, so no flight is
-- ever checked or re-timed. Nothing calls these functions on a schedule yet
-- either: the cron job and the Edge Function's secrets come in PR 3.
--
-- WHAT THIS DOES
--   * weather_config: the switch, the cap and the formula, in one row.
--   * message_flight_state gains its weather columns: whether the flight is
--     eligible, the delay added so far, the next check, a 10-minute claim,
--     and the grid-rounded point last sampled.
--   * Eligible flights: Standard, with a real route (so never a held plane)
--     at least a mile long, at least 3 hours, not dev-scaled. Set when the
--     route is written, and backfilled for flights in the air now.
--   * The weather-sweep Edge Function (service_role) claims due flights with
--     weather_claim_due, asks Open-Meteo about one grid-rounded point ahead
--     of each plane, and hands the forecast to weather_apply_batch. On any
--     failure it calls weather_defer: a later retry, and no timing change.
--   * flight_add_delay_internal is the only code that changes a flight's
--     timing after send_message. It adds time only, re-anchors progress at
--     "now" (so the plane slows from here and never jumps back), keeps the
--     total under the cap -- min(15% of the promised duration, 24 hours) --
--     and logs one weather event both people see ({severity, delay_min}).
--   * DEV-ONLY(weather) dev_apply_weather: a dev tester delays their own
--     in-flight Standard letter by an explicit number of minutes (capped).
--
-- EXISTING LETTERS: nothing visible changes. In-flight Standard letters
-- that qualify are marked eligible, but with weather off none is checked,
-- re-timed or given an event. No timing, event or content changes.
--
-- LOCK ORDER (as in 20261222120000): a function that locks both a message
-- row and its message_flight_state row locks the MESSAGE first.
--   * flight_add_delay_internal and weather_apply_internal: message, then
--     state, waiting as needed.
--   * weather_apply_batch handles many letters in one transaction, so it
--     never waits for a message lock: a letter whose row is busy is skipped
--     and its claim expires and is retried (10 minutes later).
--   * weather_claim_due and weather_defer touch state rows only, with SKIP
--     LOCKED: they never wait, so they can't be part of a deadlock.

-- CONFIG (server-only) --------------------------------------------------------------------
create table public.weather_config (
  id boolean primary key default true check (id),
  -- The switch. The owner turns it on once the app build with the anchor
  -- maths is on every device (older builds would show the plane jump back).
  enabled boolean not null default false,
  -- Cap on a flight's total weather delay: min(cap_pct x promised, cap_max_sec).
  cap_pct double precision not null default 0.15 check (cap_pct between 0 and 0.5),
  cap_max_sec double precision not null default 86400 check (cap_max_sec >= 0),
  -- Only flights at least this long get weather (3 hours).
  min_flight_sec double precision not null default 10800 check (min_flight_sec >= 0),
  -- A check every promised/8, clamped to 1-6 hours.
  checks_per_flight double precision not null default 8 check (checks_per_flight >= 1),
  check_min_sec double precision not null default 3600 check (check_min_sec > 0),
  check_max_sec double precision not null default 21600 check (check_max_sec >= check_min_sec),
  -- slow = 0.01 x headwind mph + rain 0.05 / 0.10 + storm 0.15, at most 0.30.
  headwind_per_mph double precision not null default 0.01 check (headwind_per_mph >= 0),
  rain_light_mm double precision not null default 0.5,
  rain_light_slow double precision not null default 0.05,
  rain_heavy_mm double precision not null default 2.5,
  rain_heavy_slow double precision not null default 0.10,
  storm_slow double precision not null default 0.15,
  max_slow double precision not null default 0.30 check (max_slow between 0 and 1),
  -- Delays under 5 minutes are ignored; nothing in a flight's last 5 minutes.
  min_delay_sec double precision not null default 300 check (min_delay_sec >= 0),
  final_window_sec double precision not null default 300 check (final_window_sec >= 0),
  -- Sample points are rounded to this grid (about 17 miles) before leaving the database.
  grid_deg double precision not null default 0.25 check (grid_deg > 0),
  -- A check in the same condition within this long adds to the last event.
  merge_window_sec double precision not null default 86400 check (merge_window_sec >= 0),
  updated_at timestamptz not null default now()
);
insert into public.weather_config default values;
alter table public.weather_config enable row level security;
-- No policies, no grants: server functions only.
revoke all on public.weather_config from anon, authenticated;

-- FLIGHT STATE: weather columns (table is server-only, 20261222120000) -------------------
alter table public.message_flight_state
  add column weather_eligible boolean not null default false,
  add column weather_delay_ms bigint not null default 0 check (weather_delay_ms >= 0),
  add column weather_next_check_at timestamptz,
  add column weather_last_check_at timestamptz,
  add column weather_failures smallint not null default 0 check (weather_failures >= 0),
  add column weather_claimed_until timestamptz,
  add column weather_sample_lat double precision,
  add column weather_sample_lon double precision;
create index message_flight_state_weather_due on public.message_flight_state (weather_next_check_at)
  where weather_eligible;

-- GEOMETRY ----------------------------------------------------------------------------------

-- The point a fraction f of the way along the great circle from 1 to 2 (slerp).
create function public.geo_point_at(lat1 double precision, lon1 double precision,
  lat2 double precision, lon2 double precision, f double precision)
returns table (lat double precision, lon double precision)
language plpgsql immutable set search_path = public as $$
declare d double precision; a double precision; b double precision;
        x double precision; y double precision; z double precision;
begin
  d := 2 * asin(least(1, sqrt(power(sin(radians(lat2 - lat1) / 2), 2)
       + cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lon2 - lon1) / 2), 2))));
  if d < 1e-9 then
    lat := lat1; lon := lon1; return next; return;
  end if;
  a := sin((1 - f) * d) / sin(d);
  b := sin(f * d) / sin(d);
  x := a * cos(radians(lat1)) * cos(radians(lon1)) + b * cos(radians(lat2)) * cos(radians(lon2));
  y := a * cos(radians(lat1)) * sin(radians(lon1)) + b * cos(radians(lat2)) * sin(radians(lon2));
  z := a * sin(radians(lat1)) + b * sin(radians(lat2));
  lat := degrees(atan2(z, sqrt(x * x + y * y)));
  lon := degrees(atan2(y, x));
  return next;
end $$;

-- Seconds between weather checks for a flight of this promised length.
create function public.weather_check_interval_sec(p_base_ms bigint) returns double precision
language sql stable set search_path = public as $$
  select greatest(c.check_min_sec, least(c.check_max_sec, p_base_ms / 1000.0 / c.checks_per_flight))
  from public.weather_config c $$;

-- ELIGIBILITY -------------------------------------------------------------------------------
-- Standard, a real route with both cities' coordinates, at least a mile, at
-- least min_flight_sec, not dev-scaled. Held planes have no route row, so
-- they are never eligible; nor are Express, letters to yourself (same city,
-- 0 miles) or dev-scaled flights.
create function public.message_routes_weather_eligibility() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.message_flight_state s
    set weather_eligible = true, weather_next_check_at = now()
    from public.messages m, public.weather_config c
    where s.message_id = new.message_id and m.id = new.message_id
      and m.delivery_mode = 'standard' and m.dev_time_scale is null
      and m.sender_id <> m.recipient_id
      and new.origin_lat is not null and new.destination_lat is not null
      and new.distance_miles >= 1 and s.base_duration_ms >= c.min_flight_sec * 1000;
  return null;
end $$;
create trigger message_routes_weather_eligibility after insert on public.message_routes
  for each row execute function public.message_routes_weather_eligibility();

-- Flights in the air now. (Nothing is checked while weather_config.enabled is false.)
update public.message_flight_state s
  set weather_eligible = true, weather_next_check_at = now()
  from public.messages m, public.message_routes r, public.weather_config c
  where m.id = s.message_id and r.message_id = s.message_id and m.status = 'in_flight'
    and m.delivery_mode = 'standard' and m.dev_time_scale is null
    and m.sender_id <> m.recipient_id
    and r.origin_lat is not null and r.destination_lat is not null
    and r.distance_miles >= 1 and s.base_duration_ms >= c.min_flight_sec * 1000
    and now() < public.flight_arrival_at(m);

-- CLAIM (service_role) ----------------------------------------------------------------------
-- Up to p_limit flights due a check: each is claimed for 10 minutes and
-- returned with one point, where the plane will be halfway through the time
-- until its next check, rounded to the grid. Nothing while weather is off.
-- Locks state rows only, SKIP LOCKED: never waits.
create function public.weather_claim_due(p_limit int default 100)
returns table (message_id uuid, lat double precision, lon double precision, forecast_at timestamptz)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare c public.weather_config; r record; v_m public.messages; v_rt public.message_routes;
        v_window double precision; v_mid timestamptz; v_pt record;
begin
  select * into c from public.weather_config;
  if c.id is null or not c.enabled then return; end if;
  for r in select s.message_id as id, s.base_duration_ms
           from public.message_flight_state s
           join public.messages m on m.id = s.message_id
           where s.weather_eligible and m.status = 'in_flight'
             and s.weather_next_check_at <= now()
             and (s.weather_claimed_until is null or s.weather_claimed_until < now())
           order by s.weather_next_check_at
           limit greatest(0, least(coalesce(p_limit, 100), 500))
           for update of s skip locked loop
    select * into v_m from public.messages m where m.id = r.id;
    select * into v_rt from public.message_routes rt where rt.message_id = r.id;
    v_window := least(public.weather_check_interval_sec(r.base_duration_ms),
                      extract(epoch from public.flight_arrival_at(v_m) - now()));
    if v_window <= c.final_window_sec or v_rt.origin_lat is null or v_rt.destination_lat is null then
      -- Too close to landing (or no route): no more checks for this flight.
      update public.message_flight_state s set weather_next_check_at = null where s.message_id = r.id;
      continue;
    end if;
    v_mid := now() + make_interval(secs => v_window / 2);
    select * into v_pt from public.geo_point_at(v_rt.origin_lat, v_rt.origin_lon,
      v_rt.destination_lat, v_rt.destination_lon, public.flight_progress_at(v_m, v_mid));
    message_id := r.id;
    lat := round(v_pt.lat / c.grid_deg) * c.grid_deg;
    lon := round(v_pt.lon / c.grid_deg) * c.grid_deg;
    forecast_at := v_mid;
    update public.message_flight_state s
      set weather_claimed_until = now() + interval '10 minutes',
          weather_sample_lat = lat, weather_sample_lon = lon
      where s.message_id = r.id;
    return next;
  end loop;
end $$;

-- FORMULA -----------------------------------------------------------------------------------
-- The slowdown fraction and the condition that contributed most.
create function public.weather_slowdown(p_headwind_mph double precision, p_precip_mm double precision,
  p_weather_code int, out slow double precision, out condition text)
language plpgsql stable set search_path = public as $$
declare c public.weather_config; w double precision; r double precision; s double precision;
begin
  select * into c from public.weather_config;
  w := c.headwind_per_mph * greatest(coalesce(p_headwind_mph, 0), 0);   -- tailwinds count 0
  r := case when coalesce(p_precip_mm, 0) >= c.rain_heavy_mm then c.rain_heavy_slow
            when coalesce(p_precip_mm, 0) >= c.rain_light_mm then c.rain_light_slow else 0 end;
  s := case when p_weather_code in (95, 96, 99) then c.storm_slow else 0 end;   -- thunderstorm codes
  slow := least(c.max_slow, w + r + s);
  condition := case when s > 0 and s >= greatest(w, r) then 'storm'
                    when r > w then 'rain' else 'wind' end;
end $$;

-- THE DELAY WRITER --------------------------------------------------------------------------
-- The only code that changes a flight's timing after send_message. Adds
-- time only; re-anchors progress at now, so the position is continuous and
-- the plane only slows from here; keeps the total within the cap; logs one
-- event both people see. Returns the milliseconds added (0 for nothing).
-- p_dev (dev_apply_weather only) skips the final-minutes rule, the
-- whole-minute rounding and the 5-minute minimum; never the cap.
-- Locks the message, then its state.
create function public.flight_add_delay_internal(p_message_id uuid, p_add_ms bigint,
  p_condition text, p_severity text, p_dev boolean default false)
returns bigint language plpgsql security definer set search_path = public as $$
declare c public.weather_config; v_m public.messages; v_s public.message_flight_state;
        v_room bigint; v_add bigint; v_p double precision; v_min int; v_prev public.flight_events;
begin
  if p_condition is null or p_condition not in ('wind', 'rain', 'storm')
     or p_severity is null or p_severity not in ('light', 'moderate', 'strong') then
    raise exception 'bad weather condition';
  end if;
  select * into c from public.weather_config;
  select * into v_m from public.messages where id = p_message_id for update;                -- 1. message
  if v_m.id is null then return 0; end if;
  select * into v_s from public.message_flight_state where message_id = p_message_id for update;  -- 2. state
  if v_s.message_id is null or v_m.status <> 'in_flight' or v_m.delivery_mode <> 'standard'
     or now() >= public.flight_arrival_at(v_m)
     or exists (select 1 from public.message_holds h where h.message_id = p_message_id) then
    return 0;
  end if;
  -- Real weather never re-times a flight's final minutes.
  if not p_dev and public.flight_arrival_at(v_m) - now() <= make_interval(secs => c.final_window_sec) then
    return 0;
  end if;
  v_room := greatest(0, floor(least(c.cap_pct * v_s.base_duration_ms, c.cap_max_sec * 1000))::bigint
                        - v_s.weather_delay_ms);
  v_add := least(greatest(coalesce(p_add_ms, 0), 0), v_room);
  if not p_dev then v_add := (v_add / 60000) * 60000; end if;            -- whole minutes
  if v_add <= 0 or (not p_dev and v_add < c.min_delay_sec * 1000) then return 0; end if;

  v_p := public.flight_progress_at(v_m, now());
  update public.messages
    set progress_anchor = v_p, progress_anchor_at = now(), duration_ms = duration_ms + v_add
    where id = p_message_id returning * into v_m;
  update public.message_flight_state
    set weather_delay_ms = weather_delay_ms + v_add,
        story_next_at = case when story_next_at is null then null
          else public.flight_story_next_at(v_m, story_next_seq, base_duration_ms) end
    where message_id = p_message_id;

  v_min := case when p_dev then greatest(1, round(v_add / 60000.0))::int
                else greatest(5, round(v_add / 300000.0) * 5)::int end;
  select * into v_prev from public.flight_events e
    where e.message_id = p_message_id and e.is_real_weather and e.event_type = p_condition
      and e.occurred_at > now() - make_interval(secs => c.merge_window_sec)
    order by e.occurred_at desc limit 1;
  if v_prev.id is not null then
    update public.flight_events set detail = jsonb_build_object(
        'severity', case when 'strong' in (p_severity, v_prev.detail->>'severity') then 'strong'
                         when 'moderate' in (p_severity, v_prev.detail->>'severity') then 'moderate'
                         else 'light' end,
        'delay_min', coalesce((v_prev.detail->>'delay_min')::int, 0) + v_min)
      where id = v_prev.id;
  else
    insert into public.flight_events (message_id, event_type, progress_at_trigger, detail, is_real_weather)
      values (p_message_id, p_condition, v_p,
              jsonb_build_object('severity', p_severity, 'delay_min', v_min), true);
  end if;
  return v_add;
end $$;

-- One flight's forecast: eligibility and bookkeeping, the formula, then the
-- writer. Locks the message, then its state. Returns the milliseconds added.
create function public.weather_apply_internal(p_message_id uuid, p_headwind_mph double precision,
  p_precip_mm double precision, p_weather_code int)
returns bigint language plpgsql security definer set search_path = public as $$
declare c public.weather_config; v_m public.messages; v_s public.message_flight_state;
        v_window double precision; v_slow record;
begin
  select * into c from public.weather_config;
  select * into v_m from public.messages where id = p_message_id for update;                -- 1. message
  if v_m.id is null then return 0; end if;
  select * into v_s from public.message_flight_state where message_id = p_message_id for update;  -- 2. state
  if v_s.message_id is null then return 0; end if;
  update public.message_flight_state set weather_claimed_until = null where message_id = p_message_id;
  if not v_s.weather_eligible or v_m.status <> 'in_flight' or v_m.delivery_mode <> 'standard'
     or v_m.dev_time_scale is not null then
    return 0;
  end if;
  v_window := least(public.weather_check_interval_sec(v_s.base_duration_ms),
                    extract(epoch from public.flight_arrival_at(v_m) - now()));
  update public.message_flight_state
    set weather_last_check_at = now(), weather_failures = 0,
        weather_next_check_at = now() + make_interval(secs => public.weather_check_interval_sec(v_s.base_duration_ms))
    where message_id = p_message_id;
  if v_window <= c.final_window_sec then return 0; end if;
  select * into v_slow from public.weather_slowdown(p_headwind_mph, p_precip_mm, p_weather_code);
  return public.flight_add_delay_internal(p_message_id, (v_window * v_slow.slow * 1000)::bigint,
    v_slow.condition,
    case when v_slow.slow < 0.08 then 'light' when v_slow.slow < 0.18 then 'moderate' else 'strong' end,
    false);
end $$;

-- APPLY (service_role) ------------------------------------------------------------------------
-- What weather-sweep calls with the raw forecast for its claims:
--   p_results = [{message_id, wind_mph, wind_from_deg, precip_mm, weather_code}]
-- The headwind is the wind's component against the plane's heading from the
-- sampled point towards the destination. Only claimed flights are applied
-- (a result sent twice is applied once). A letter whose row is busy is
-- skipped, not waited for; its claim expires and it is checked again.
-- Returns how many flights were applied.
create function public.weather_apply_batch(p_results jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare r record; v_s public.message_flight_state; v_rt public.message_routes;
        v_bearing double precision; v_head double precision; n int := 0;
begin
  if jsonb_typeof(p_results) is distinct from 'array' then return 0; end if;
  for r in select * from jsonb_to_recordset(p_results) as x(message_id uuid, wind_mph double precision,
             wind_from_deg double precision, precip_mm double precision, weather_code int) loop
    continue when r.message_id is null;
    perform 1 from public.messages m where m.id = r.message_id for update skip locked;   -- 1. message, no wait
    continue when not found;
    select * into v_s from public.message_flight_state s where s.message_id = r.message_id;
    continue when v_s.message_id is null or v_s.weather_claimed_until is null;
    select * into v_rt from public.message_routes rt where rt.message_id = r.message_id;
    if v_s.weather_sample_lat is null or v_rt.destination_lat is null then
      update public.message_flight_state set weather_claimed_until = null where message_id = r.message_id;
      continue;
    end if;
    v_bearing := public.geo_initial_bearing_deg(v_s.weather_sample_lat, v_s.weather_sample_lon,
                                                v_rt.destination_lat, v_rt.destination_lon);
    v_head := coalesce(r.wind_mph, 0) * cos(radians(coalesce(r.wind_from_deg, 0) - coalesce(v_bearing, 0)));
    perform public.weather_apply_internal(r.message_id, v_head, r.precip_mm, r.weather_code);
    n := n + 1;
  end loop;
  return n;
end $$;

-- DEFER (service_role) ------------------------------------------------------------------------
-- The forecast couldn't be fetched or read: check again later, backing off
-- 30 min, 1 h, 2 h, 4 h, then every 6 h. The flight's timing is unchanged.
-- Locks state rows only, SKIP LOCKED: never waits (a busy row keeps its
-- claim, which expires, and is retried then).
create function public.weather_defer(p_message_ids uuid[]) returns void
language sql security definer set search_path = public as $$
  update public.message_flight_state s
    set weather_failures = least(s.weather_failures + 1, 10),
        weather_claimed_until = null,
        weather_next_check_at = now() + make_interval(secs =>
          least((select c.check_max_sec from public.weather_config c), 1800 * power(2, s.weather_failures)))
    where s.message_id in (select s2.message_id from public.message_flight_state s2
                           where s2.message_id = any(p_message_ids) for update skip locked) $$;

-- DEV-ONLY(weather) ---------------------------------------------------------------------------
-- A dev tester delays their OWN in-flight Standard letter by p_delay_min
-- minutes (1-1440), still capped at min(15%, 24 h) of its promised duration,
-- to test the no-backward-jump display on a phone. Works on short letters,
-- letters to yourself and dev-scaled letters, and in their final minutes.
-- Never on a held plane. Returns the milliseconds added. Remove at step 11.
create function public.dev_apply_weather(p_message_id uuid, p_delay_min int,
  p_condition text default 'wind', p_severity text default 'moderate')
returns bigint language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.is_dev_tester(auth.uid()) then
    raise exception 'DEV_ONLY: not allowed';
  end if;
  if not exists (select 1 from public.messages m where m.id = p_message_id and m.sender_id = auth.uid())
     or exists (select 1 from public.message_holds h where h.message_id = p_message_id) then
    raise exception 'DEV_ONLY: not allowed';
  end if;
  if p_delay_min is null or p_delay_min not between 1 and 1440 then
    raise exception 'DEV_ONLY: delay must be 1-1440 minutes';
  end if;
  return public.flight_add_delay_internal(p_message_id, p_delay_min * 60000::bigint,
                                          p_condition, p_severity, true);
end $$;

-- GRANTS --------------------------------------------------------------------------------------
-- Helpers: nobody (they run inside the functions above, as their owner).
revoke all on function public.geo_point_at(double precision, double precision, double precision, double precision, double precision) from public, anon, authenticated, service_role;
revoke all on function public.weather_check_interval_sec(bigint) from public, anon, authenticated, service_role;
revoke all on function public.message_routes_weather_eligibility() from public, anon, authenticated, service_role;
revoke all on function public.weather_slowdown(double precision, double precision, int) from public, anon, authenticated, service_role;
revoke all on function public.flight_add_delay_internal(uuid, bigint, text, text, boolean) from public, anon, authenticated, service_role;
revoke all on function public.weather_apply_internal(uuid, double precision, double precision, int) from public, anon, authenticated, service_role;
-- The Edge Function's three: service_role only.
revoke all on function public.weather_claim_due(int) from public, anon, authenticated;
revoke all on function public.weather_apply_batch(jsonb) from public, anon, authenticated;
revoke all on function public.weather_defer(uuid[]) from public, anon, authenticated;
grant execute on function public.weather_claim_due(int) to service_role;
grant execute on function public.weather_apply_batch(jsonb) to service_role;
grant execute on function public.weather_defer(uuid[]) to service_role;
-- DEV-ONLY(weather): signed-in users; the function checks dev tester and sender itself.
revoke all on function public.dev_apply_weather(uuid, int, text, text) from public, anon;
grant execute on function public.dev_apply_weather(uuid, int, text, text) to authenticated;
