-- Location, part A (2 of 2): per-message routes + get_flight_view().
--
-- send_message now records each flight's real distance and direction,
-- computed server-side from the two users' home cities at send time, and
-- the flight keeps that distance for good. Who may *see* which part of it
-- is decided at render time by get_flight_view(), from the other
-- participant's current location_visibility -- so a change of setting
-- applies retroactively to messages already in flight (and landed ones).
--
-- PRIVACY:
--   * messages.distance_miles is dropped. Both participants can read every
--     column of `messages` (the "participants can view their messages"
--     policy), so a distance stored there would leak to the sender
--     whatever the recipient chose. It was never written (always null).
--   * Routes live in message_routes, which has RLS enabled with no
--     policies and no client grants: only SECURITY DEFINER functions here
--     can read it.
--   * Flight duration is unchanged in part A (still the flat 20-60 s random
--     stand-in), so it reveals nothing about distance yet. Part C derives
--     duration from distance and adds the agreed ±15% offset seeded by
--     sender/recipient/sender city.

-- Drop the never-written column (see PRIVACY above).
alter table public.messages drop column distance_miles;

-- MESSAGE_ROUTES ------------------------------------------------------------

create table public.message_routes (
  message_id uuid primary key references public.messages (id) on delete cascade,
  distance_miles double precision not null check (distance_miles >= 0),
  -- Direction of travel leaving the sender's city (initial great-circle
  -- bearing), and the direction the letter arrives *from* as seen at the
  -- recipient's city. Null when the two points are under a mile apart.
  bearing_deg double precision check (bearing_deg >= 0 and bearing_deg < 360),
  arrival_from_deg double precision check (arrival_from_deg >= 0 and arrival_from_deg < 360),
  origin_geoname_id integer not null,
  destination_geoname_id integer not null,
  computed_at timestamptz not null default now()
);

alter table public.message_routes enable row level security;
-- No policies, no grants: server functions only.
revoke all on public.message_routes from anon, authenticated;

-- GEOMETRY HELPERS -----------------------------------------------------------
-- Pure math; not callable by clients (nothing to hide, just no reason to
-- widen the API surface).

create function public.geo_distance_miles(
  lat1 double precision, lon1 double precision,
  lat2 double precision, lon2 double precision
)
returns double precision
language sql immutable strict
set search_path = public
as $$
  -- Haversine, mean Earth radius 3958.8 mi.
  select 2 * 3958.8 * asin(least(1, sqrt(
    power(sin(radians(lat2 - lat1) / 2), 2)
    + cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lon2 - lon1) / 2), 2)
  )));
$$;

create function public.geo_initial_bearing_deg(
  lat1 double precision, lon1 double precision,
  lat2 double precision, lon2 double precision
)
returns double precision
language sql immutable strict
set search_path = public
as $$
  -- Great-circle initial bearing from point 1 towards point 2, [0, 360).
  select mod(
    cast(degrees(atan2(
      sin(radians(lon2 - lon1)) * cos(radians(lat2)),
      cos(radians(lat1)) * sin(radians(lat2))
        - sin(radians(lat1)) * cos(radians(lat2)) * cos(radians(lon2 - lon1))
    )) + 360 as numeric),
    360
  )::double precision;
$$;

-- 8-point compass, as agreed: coarse on purpose (see the plan's privacy note).
create function public.compass_8(deg double precision)
returns text
language sql immutable strict
set search_path = public
as $$
  select (array['north', 'northeast', 'east', 'southeast',
                'south', 'southwest', 'west', 'northwest'])[
    (floor(mod(cast(deg + 22.5 as numeric), 360) / 45))::int + 1
  ];
$$;

revoke all on function public.geo_distance_miles(double precision, double precision, double precision, double precision) from public, anon, authenticated;
revoke all on function public.geo_initial_bearing_deg(double precision, double precision, double precision, double precision) from public, anon, authenticated;
revoke all on function public.compass_8(double precision) from public, anon, authenticated;

-- SEND_MESSAGE ---------------------------------------------------------------
-- Same signature and behaviour as 20260901140000_send_flow.sql, plus the
-- route insert at the end. If either user has no home city yet (accounts
-- that stopped before the city screen, or pre-location test users), the
-- message still sends; it just has no route, and Tracking shows ETA only.

create or replace function public.send_message(
  p_recipient_id uuid,
  p_content_type text,
  p_content_text text default null,
  p_content_strokes jsonb default null,
  p_pen_color text default null,
  p_paper_style text default null
)
returns public.messages
language plpgsql
security definer set search_path = public
as $$
declare
  v_sender_id uuid := auth.uid();
  v_duration_ms integer;
  v_used integer;
  v_message public.messages;
  v_from public.user_locations;
  v_to public.user_locations;
  v_distance double precision;
begin
  if v_sender_id is null then
    raise exception 'not authenticated';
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

  -- Stand-in flight duration until distance/weather shape it (part C): a
  -- flat 20-60s random flight.
  v_duration_ms := 20000 + floor(random() * 40000)::int;

  insert into public.messages (
    sender_id, recipient_id, content_type, content_text, content_strokes,
    pen_color, paper_style, departed_at, duration_ms, status
  ) values (
    v_sender_id, p_recipient_id, p_content_type, p_content_text, p_content_strokes,
    p_pen_color, p_paper_style, now(), v_duration_ms, 'in_flight'
  )
  returning * into v_message;

  insert into public.flight_events (message_id, event_type, progress_at_trigger)
  values (v_message.id, 'departed', 0);

  -- Route, from the two home cities as they are right now. Kept for good.
  select * into v_from from public.user_locations where user_id = v_sender_id;
  select * into v_to from public.user_locations where user_id = p_recipient_id;

  if v_from.user_id is not null and v_to.user_id is not null then
    v_distance := public.geo_distance_miles(v_from.city_lat, v_from.city_lon, v_to.city_lat, v_to.city_lon);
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

-- (create or replace keeps the existing grants: execute for authenticated only.)

-- GET_FLIGHT_VIEW ------------------------------------------------------------
--
-- What the caller may see about the *other* participant of a message, by
-- that person's current location_visibility:
--
--   visibility  place_label                    distance_miles      heading
--   hidden      null                           null                compass
--   region      "Region, Country" (or Country) nearest 100 mi      compass
--   city        "City, Country"                nearest 10 mi       compass
--   precise     "City, Country"                to the mile         compass
--
-- heading is the 8-point direction of travel when the caller is the sender
-- ("heading northeast"), or the direction the letter arrives from when the
-- caller is the recipient ("coming from the southwest"). Null when the
-- message has no route (a user had no city at send time) or the cities are
-- under a mile apart; distance_miles is then null too (or 0 for same city).
-- place_label reflects the other user's *current* city.
--
-- distance_precision: 'none' | 'nearest_100' | 'nearest_10' | 'exact'.

create function public.get_flight_view(p_message_id uuid)
returns table (
  counterpart_role text,
  visibility text,
  place_label text,
  heading text,
  distance_miles integer,
  distance_precision text
)
language plpgsql
stable
security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_message public.messages;
  v_other uuid;
  v_role text;
  v_visibility text;
  v_loc public.user_locations;
  v_route public.message_routes;
  v_heading text;
begin
  if v_uid is null then
    raise exception 'not authenticated';
  end if;

  select * into v_message from public.messages where id = p_message_id;
  if v_message.id is null then
    raise exception 'message not found';
  end if;
  if v_uid <> v_message.sender_id and v_uid <> v_message.recipient_id then
    raise exception 'not authorized';
  end if;

  if v_uid = v_message.sender_id then
    v_other := v_message.recipient_id;
    v_role := 'recipient';
  else
    v_other := v_message.sender_id;
    v_role := 'sender';
  end if;

  select location_visibility into v_visibility from public.users where id = v_other;
  v_visibility := coalesce(v_visibility, 'hidden');
  select * into v_loc from public.user_locations where user_id = v_other;
  select * into v_route from public.message_routes where message_id = p_message_id;

  if v_route.message_id is not null then
    v_heading := public.compass_8(
      case when v_role = 'recipient' then v_route.bearing_deg else v_route.arrival_from_deg end
    );
  end if;

  counterpart_role := v_role;
  visibility := v_visibility;
  heading := v_heading;
  place_label := null;
  distance_miles := null;
  distance_precision := 'none';

  if v_visibility = 'region' then
    if v_loc.user_id is not null then
      place_label := coalesce(v_loc.region_name || ', ', '') || v_loc.country_name;
    end if;
    if v_route.message_id is not null then
      distance_miles := (round(v_route.distance_miles / 100) * 100)::int;
      distance_precision := 'nearest_100';
    end if;
  elsif v_visibility in ('city', 'precise') then
    if v_loc.user_id is not null then
      place_label := v_loc.city_name || ', ' || v_loc.country_name;
    end if;
    if v_route.message_id is not null then
      if v_visibility = 'city' then
        distance_miles := (round(v_route.distance_miles / 10) * 10)::int;
        distance_precision := 'nearest_10';
      else
        distance_miles := round(v_route.distance_miles)::int;
        distance_precision := 'exact';
      end if;
    end if;
  end if;

  return next;
end;
$$;

revoke all on function public.get_flight_view(uuid) from public, anon, authenticated;
grant execute on function public.get_flight_view(uuid) to authenticated;
