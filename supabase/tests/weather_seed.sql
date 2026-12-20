-- before: 20261222130000_real_weather.sql
-- Letters as they exist before PR 2, so weather_tests.sql can check that the
-- migration changes nothing visible: one Standard letter that qualifies for
-- weather (Toronto -> New York, in flight), and some that don't.
insert into auth.users (id, phone) values
 ('5eed0000-0000-0000-0000-0000000000c1', '+701'),  -- O: Toronto
 ('5eed0000-0000-0000-0000-0000000000c2', '+702');  -- P: New York
select set_config('request.jwt.claim.sub', '5eed0000-0000-0000-0000-0000000000c1', false);
select public.set_home_city(6167865, 'Toronto', 'Ontario', 'Canada', 'CA', 43.70011, -79.4163);
select set_config('request.jwt.claim.sub', '5eed0000-0000-0000-0000-0000000000c2', false);
select public.set_home_city(5128581, 'New York', 'New York', 'United States', 'US', 40.71427, -74.00597);
select set_config('request.jwt.claim.sub', '', false);

insert into public.messages
  (id, sender_id, recipient_id, content_type, content_text, departed_at, duration_ms, status, landed_at, delivery_mode)
values
 -- W1: Standard, 30 hours, 2 hours in: qualifies.
 ('2b000000-0000-0000-0000-000000000001', '5eed0000-0000-0000-0000-0000000000c1', '5eed0000-0000-0000-0000-0000000000c2',
  'typed', 'qualifies', now() - interval '2 hours', 108000000, 'in_flight', null, 'standard'),
 -- W2: Express, in flight: never.
 ('2b000000-0000-0000-0000-000000000002', '5eed0000-0000-0000-0000-0000000000c1', '5eed0000-0000-0000-0000-0000000000c2',
  'typed', 'express', now() - interval '10 seconds', 600000, 'in_flight', null, 'express'),
 -- W3: Standard, landed: never.
 ('2b000000-0000-0000-0000-000000000003', '5eed0000-0000-0000-0000-0000000000c1', '5eed0000-0000-0000-0000-0000000000c2',
  'typed', 'landed', now() - interval '3 days', 108000000, 'landed', now() - interval '1 day', 'standard'),
 -- W4: Standard, 1 hour (under 3 hours): never.
 ('2b000000-0000-0000-0000-000000000004', '5eed0000-0000-0000-0000-0000000000c1', '5eed0000-0000-0000-0000-0000000000c2',
  'typed', 'short', now() - interval '10 minutes', 3600000, 'in_flight', null, 'standard');
insert into public.message_routes (message_id, distance_miles, bearing_deg, arrival_from_deg, origin_geoname_id, destination_geoname_id)
select id, 345.18, 124.8, 300.0, 6167865, 5128581 from public.messages where id::text like '2b000000-%';

-- What existing letters look like now: every message row and every event.
create schema seedsnap;
create table seedsnap.messages as select id, md5(m::text) as row_md5 from public.messages m;
create table seedsnap.events as select id, md5(e::text) as row_md5 from public.flight_events e;
