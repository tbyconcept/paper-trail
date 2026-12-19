-- before: 20261220120000_first_city_no_cooldown.sql
-- Home-city rows as they could exist before the first-save fix: the old
-- set_home_city() stamped city_changed_at = now() on the first save too,
-- so a city that never changed has city_changed_at = created_at. run.sh
-- applies this just before that migration, so city_cooldown_tests.sql can
-- check which rows the migration clears.
insert into auth.users (id, phone) values
 ('71111111-0000-0000-0000-000000000071', '+71'),  -- G: first save 2 days ago, never changed
 ('72222222-0000-0000-0000-000000000072', '+72'),  -- H: joined 20 days ago, changed city 2 days ago
 ('73333333-0000-0000-0000-000000000073', '+73');  -- K: first save 30 days ago, never changed
insert into public.user_locations
  (user_id, city_geoname_id, city_name, region_name, country_name, country_code, city_lat, city_lon, city_changed_at, created_at)
values
 ('71111111-0000-0000-0000-000000000071', 6167865, 'Toronto', 'Ontario', 'Canada', 'CA', 43.70011, -79.4163,
  now() - interval '2 days', now() - interval '2 days'),
 ('72222222-0000-0000-0000-000000000072', 6077243, 'Montreal', 'Quebec', 'Canada', 'CA', 45.50884, -73.58781,
  now() - interval '2 days', now() - interval '20 days'),
 ('73333333-0000-0000-0000-000000000073', 2643743, 'London', 'England', 'United Kingdom', 'GB', 51.50853, -0.12574,
  now() - interval '30 days', now() - interval '30 days');
