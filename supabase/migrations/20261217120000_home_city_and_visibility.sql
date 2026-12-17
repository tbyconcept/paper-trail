-- Location, part A (1 of 2): home city + location visibility.
--
-- Every user picks a home city (searched on the device with Open-Meteo's
-- geocoding API, then saved here). That city's centre point is the
-- location used for distance, duration and later weather. Each user's
-- location_visibility controls what *anyone else* sees about them, in
-- either role (sender or recipient): 'hidden' (default) | 'region' |
-- 'city' | 'precise' ('precise' arrives with part B and is rejected until
-- then).
--
-- PRIVACY: other users must never be able to read anyone's location.
--   * Coordinates and place names live in user_locations, not users, so
--     the public `profiles` view (id, handle, display_name only) can never
--     expose them, and RLS lets each user read only their own row.
--   * Nobody writes user_locations or location_visibility directly: no
--     INSERT/UPDATE/DELETE policies or grants on user_locations, and the
--     column-level UPDATE grant below keeps location_visibility (and
--     phone_hash, which was previously client-writable) out of reach.
--     The SECURITY DEFINER functions below are the only way in.
--   * What the other participant of a message may see is served by
--     get_flight_view() (next migration), filtered by visibility.

-- USERS.location_visibility --------------------------------------------

alter table public.users
  add column location_visibility text not null default 'hidden'
    check (location_visibility in ('hidden', 'region', 'city', 'precise'));

-- Narrow what clients may UPDATE on their own users row.
--
-- Before: the "users can update own profile" policy plus Supabase's default
-- table-wide UPDATE grant let a signed-in user change *any* column of
-- their own row (phone_hash, push_token, and now location_visibility).
-- After: only handle, display_name and push_token, which is everything the
-- app writes directly today (handle.tsx writes handle + display_name;
-- push_token is reserved for notifications). The policy itself is
-- unchanged and still limits writes to the caller's own row.
--
-- Postgres checks column privileges only for the columns an UPDATE sets,
-- so the app's existing .update({ handle, display_name }) keeps working.
-- A column-level REVOKE alone would be a no-op while the table-level grant
-- exists, hence revoke-table-then-grant-columns.
revoke update on public.users from anon, authenticated;
grant update (handle, display_name, push_token) on public.users to authenticated;

-- USER_LOCATIONS --------------------------------------------------------

create table public.user_locations (
  user_id uuid primary key references public.users (id) on delete cascade,
  -- Home city, from Open-Meteo geocoding (GeoNames data).
  city_geoname_id integer not null check (city_geoname_id > 0),
  city_name text not null check (char_length(city_name) between 1 and 200),
  region_name text check (region_name is null or char_length(region_name) between 1 and 200),
  country_name text not null check (char_length(country_name) between 1 and 200),
  country_code text not null check (country_code ~ '^[A-Z]{2}$'),
  city_lat double precision not null check (city_lat between -90 and 90),
  city_lon double precision not null check (city_lon between -180 and 180),
  timezone text check (timezone is null or char_length(timezone) <= 64),
  -- When the city last changed: one change per 7 days (see set_home_city).
  city_changed_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

alter table public.user_locations enable row level security;

create policy "users can view their own location"
  on public.user_locations for select
  using (auth.uid() = user_id);

-- No INSERT/UPDATE/DELETE policies, and no write grants either: writes go
-- through set_home_city() only. anon gets nothing at all.
revoke all on public.user_locations from anon;
revoke insert, update, delete, truncate, references, trigger
  on public.user_locations from authenticated;

-- set_home_city ---------------------------------------------------------
--
-- Saves the caller's home city. Coordinates come from the device's
-- Open-Meteo result and are trusted after range checks: a user can only
-- affect their own flights by misreporting them. (Server-side verification
-- by GeoNames id would need an Edge Function; see the plan.)
--
-- One change per 7 days -- limits a sender's ability to triangulate a
-- hidden recipient by re-sending from different cities. Setting the first
-- city, or re-saving the same city, is always allowed.
--
-- DEV-ONLY(city-cooldown): accounts in public.dev_testers skip the
-- cooldown, so routes and visibility can be tested from several cities.
-- dev_testers is unreachable from clients (see 20261216120000), so no real
-- user can add themselves. Remove this exemption together with dev_testers
-- at the purchase flow (build step 11).
-- Raises CITY_CHANGE_COOLDOWN while the cooldown is running; the client
-- reads its own city_changed_at to show when it ends.

create function public.set_home_city(
  p_geoname_id integer,
  p_name text,
  p_region text,
  p_country text,
  p_country_code text,
  p_lat double precision,
  p_lon double precision,
  p_timezone text default null
)
returns void
language plpgsql
security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_existing public.user_locations;
  v_region text := nullif(btrim(coalesce(p_region, '')), '');
begin
  if v_uid is null then
    raise exception 'not authenticated';
  end if;
  if p_geoname_id is null or p_geoname_id <= 0
     or nullif(btrim(coalesce(p_name, '')), '') is null
     or nullif(btrim(coalesce(p_country, '')), '') is null
     or p_country_code is null
     or p_lat is null or p_lon is null then
    raise exception 'INVALID_CITY';
  end if;

  select * into v_existing from public.user_locations where user_id = v_uid;

  if found then
    if v_existing.city_geoname_id = p_geoname_id then
      return; -- same city: nothing to do, cooldown untouched
    end if;
    if now() < v_existing.city_changed_at + interval '7 days'
       -- DEV-ONLY(city-cooldown): see the note above.
       and not exists (select 1 from public.dev_testers where user_id = v_uid) then
      raise exception 'CITY_CHANGE_COOLDOWN';
    end if;
  end if;

  -- Table CHECK constraints do the remaining range/length/format checks.
  insert into public.user_locations (
    user_id, city_geoname_id, city_name, region_name, country_name,
    country_code, city_lat, city_lon, timezone, city_changed_at
  ) values (
    v_uid, p_geoname_id, btrim(p_name), v_region, btrim(p_country),
    upper(p_country_code), p_lat, p_lon, nullif(btrim(coalesce(p_timezone, '')), ''), now()
  )
  on conflict (user_id) do update set
    city_geoname_id = excluded.city_geoname_id,
    city_name = excluded.city_name,
    region_name = excluded.region_name,
    country_name = excluded.country_name,
    country_code = excluded.country_code,
    city_lat = excluded.city_lat,
    city_lon = excluded.city_lon,
    timezone = excluded.timezone,
    city_changed_at = excluded.city_changed_at;
end;
$$;

revoke all on function public.set_home_city(integer, text, text, text, text, double precision, double precision, text) from public, anon, authenticated;
grant execute on function public.set_home_city(integer, text, text, text, text, double precision, double precision, text) to authenticated;

-- set_location_visibility ----------------------------------------------
--
-- The only way to change users.location_visibility (see the UPDATE grant
-- above). 'precise' needs the GPS opt-in from part B and is rejected until
-- then; part B replaces this function so that leaving 'precise' also
-- deletes the stored precise coordinates in the same transaction.

create function public.set_location_visibility(p_visibility text)
returns void
language plpgsql
security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not authenticated';
  end if;
  if p_visibility is null or p_visibility not in ('hidden', 'region', 'city', 'precise') then
    raise exception 'INVALID_VISIBILITY';
  end if;
  if p_visibility = 'precise' then
    raise exception 'PRECISE_NOT_AVAILABLE';
  end if;

  update public.users set location_visibility = p_visibility where id = v_uid;
end;
$$;

revoke all on function public.set_location_visibility(text) from public, anon, authenticated;
grant execute on function public.set_location_visibility(text) to authenticated;
