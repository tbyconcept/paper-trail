-- Home city: the FIRST save no longer starts the 7-day cooldown.
--
-- city_changed_at now means "when the city last CHANGED" and stays null
-- until the first real change. set_home_city() leaves it null on the first
-- save and stamps now() on every later change, so the cooldown (one change
-- per 7 days) applies from the first change on, exactly as before.
-- Re-saving the same city still writes nothing. Dev testers stay exempt.

alter table public.user_locations
  alter column city_changed_at drop not null,
  alter column city_changed_at drop default;

comment on column public.user_locations.city_changed_at is
  'When the city last changed; null = never changed since the first save. One change per 7 days (see set_home_city).';

-- Existing rows whose city has never changed (the first save stamped
-- created_at and city_changed_at with the same now()): clear the stamp so
-- people who joined in the last 7 days aren't stuck behind a cooldown they
-- never earned. Rows with a real change keep their date untouched.
update public.user_locations
   set city_changed_at = null
 where city_changed_at = created_at;

-- One change per 7 days -- limits a sender's ability to triangulate a
-- hidden recipient by re-sending from different cities. Saving the first
-- city never starts the cooldown; re-saving the same city is a no-op.
--
-- DEV-ONLY(city-cooldown): accounts in public.dev_testers skip the
-- cooldown, so routes and visibility can be tested from several cities.
-- dev_testers is unreachable from clients (see 20261216120000), so no real
-- user can add themselves. Remove this exemption together with dev_testers
-- at the purchase flow (build step 11).
-- Raises CITY_CHANGE_COOLDOWN while the cooldown is running; the client
-- reads its own city_changed_at (null = no cooldown) to show when it ends.
create or replace function public.set_home_city(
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
    if v_existing.city_changed_at is not null   -- null: never changed, no cooldown
       and now() < v_existing.city_changed_at + interval '7 days'
       -- DEV-ONLY(city-cooldown): see the note above.
       and not exists (select 1 from public.dev_testers where user_id = v_uid) then
      raise exception 'CITY_CHANGE_COOLDOWN';
    end if;
  end if;

  -- Table CHECK constraints do the remaining range/length/format checks.
  -- First save: city_changed_at stays null. A change (the conflict branch,
  -- reached only for a different city) stamps now().
  insert into public.user_locations (
    user_id, city_geoname_id, city_name, region_name, country_name,
    country_code, city_lat, city_lon, timezone, city_changed_at
  ) values (
    v_uid, p_geoname_id, btrim(p_name), v_region, btrim(p_country),
    upper(p_country_code), p_lat, p_lon, nullif(btrim(coalesce(p_timezone, '')), ''), null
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
    city_changed_at = now();
end;
$$;

revoke all on function public.set_home_city(integer, text, text, text, text, double precision, double precision, text) from public, anon, authenticated;
grant execute on function public.set_home_city(integer, text, text, text, text, double precision, double precision, text) to authenticated;
