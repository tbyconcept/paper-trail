-- Access-rule and behaviour tests for part A. Run with supabase/tests/run.sh.
\set QUIET on
create schema tst;
create table tst.results (n serial, name text, got text, expected text);
-- Run p_sql as p_role with auth.uid() = p_uid; returns first column of first row, or 'ERROR: ...'.
create function tst.run(p_role text, p_uid uuid, p_sql text) returns text language plpgsql as $f$
declare r text;
begin
  perform set_config('request.jwt.claim.sub', coalesce(p_uid::text, ''), true);
  execute format('set local role %I', p_role);
  begin
    execute p_sql into r;
  exception when others then r := 'ERROR: ' || sqlerrm;
  end;
  reset role;
  return coalesce(r, '<null>');
end $f$;
create function tst.check(p_name text, p_got text, p_expected text) returns void language sql as $f$
  insert into tst.results (name, got, expected) values (p_name, p_got, p_expected);
$f$;

-- Users: A (Toronto), B (New York), C (no city), D (London, for direction checks)
insert into auth.users (id, phone) values
 ('aaaaaaaa-0000-0000-0000-000000000001', '+15550000001'),
 ('bbbbbbbb-0000-0000-0000-000000000002', '+15550000002'),
 ('cccccccc-0000-0000-0000-000000000003', '+15550000003'),
 ('dddddddd-0000-0000-0000-000000000004', '+15550000004');
update public.users set handle = 'ann', display_name = 'Ann' where id = 'aaaaaaaa-0000-0000-0000-000000000001';
update public.users set handle = 'bob', display_name = 'Bob' where id = 'bbbbbbbb-0000-0000-0000-000000000002';
update public.users set handle = 'cat', display_name = 'Cat' where id = 'cccccccc-0000-0000-0000-000000000003';
update public.users set handle = 'dee', display_name = 'Dee' where id = 'dddddddd-0000-0000-0000-000000000004';

-- Since D3a (first contact): these tests are about people who already
-- know each other, so make every pair accepted contacts. Strangers,
-- hellos and blocks are covered in first_contact_tests.sql.
insert into public.contacts (user_id, contact_user_id, source, status)
select a.id, b.id, 'manual', 'accepted' from public.users a, public.users b where a.id <> b.id
on conflict do nothing;

\set A '''aaaaaaaa-0000-0000-0000-000000000001'''
\set B '''bbbbbbbb-0000-0000-0000-000000000002'''
\set C '''cccccccc-0000-0000-0000-000000000003'''
\set D '''dddddddd-0000-0000-0000-000000000004'''

-- 1. Setting home cities
select tst.check('A sets Toronto', tst.run('authenticated', :A, $$select public.set_home_city(6167865, 'Toronto', 'Ontario', 'Canada', 'ca', 43.70011, -79.4163, 'America/Toronto')::text$$), '');
select tst.check('B sets New York', tst.run('authenticated', :B, $$select public.set_home_city(5128581, 'New York', 'New York', 'United States', 'US', 40.71427, -74.00597, 'America/New_York')::text$$), '');
select tst.check('D sets London', tst.run('authenticated', :D, $$select public.set_home_city(2643743, 'London', 'England', 'United Kingdom', 'GB', 51.50853, -0.12574, 'Europe/London')::text$$), '');
select tst.check('country code stored uppercase', (select country_code from public.user_locations where user_id = :A), 'CA');
select tst.check('A re-saves same city (no-op, allowed)', tst.run('authenticated', :A, $$select public.set_home_city(6167865, 'Toronto', 'Ontario', 'Canada', 'CA', 43.70011, -79.4163)::text$$), '');
-- Since 20261220120000 the first save leaves city_changed_at null (no
-- cooldown); stamp A as if it had just changed city, so the cooldown runs.
update public.user_locations set city_changed_at = now() where user_id = :A;
select tst.check('A changed city recently -> cooldown', tst.run('authenticated', :A, $$select public.set_home_city(6077243, 'Montreal', 'Quebec', 'Canada', 'CA', 45.50884, -73.58781)::text$$), 'ERROR: CITY_CHANGE_COOLDOWN');
select tst.check('invalid latitude rejected', tst.run('authenticated', :C, $$select public.set_home_city(1, 'X', null, 'Y', 'XX', 95, 0)::text$$), 'ERROR: new row for relation "user_locations" violates check constraint "user_locations_city_lat_check"');
select tst.check('missing name rejected', tst.run('authenticated', :C, $$select public.set_home_city(1, '  ', null, 'Y', 'XX', 0, 0)::text$$), 'ERROR: INVALID_CITY');
select tst.check('C still has no city', (select count(*)::text from public.user_locations where user_id = :C), '0');
-- cooldown passes after 7 days
update public.user_locations set city_changed_at = now() - interval '8 days' where user_id = :D;
select tst.check('D changes city after 7 days -> allowed', tst.run('authenticated', :D, $$select public.set_home_city(2988507, 'Paris', 'Île-de-France', 'France', 'FR', 48.85341, 2.3488)::text$$), '');
select tst.check('D now Paris, cooldown restarted', (select city_name || ' ' || (city_changed_at > now() - interval '1 minute')::text from public.user_locations where user_id = :D), 'Paris true');
update public.user_locations set city_changed_at = now() - interval '8 days' where user_id = :D;
select tst.check('D back to London', tst.run('authenticated', :D, $$select public.set_home_city(2643743, 'London', 'England', 'United Kingdom', 'GB', 51.50853, -0.12574)::text$$), '');

-- DEV-ONLY(city-cooldown): dev_testers skip the 7-day cooldown
select tst.check('B cannot add itself to dev_testers', tst.run('authenticated', :B, $$insert into public.dev_testers (user_id) values ('bbbbbbbb-0000-0000-0000-000000000002') returning 'inserted'$$), 'ERROR: permission denied for table dev_testers');
insert into public.dev_testers (user_id, note) values (:B, 'test');
select tst.check('dev tester B changes city within 7 days -> allowed', tst.run('authenticated', :B, $$select public.set_home_city(4930956, 'Boston', 'Massachusetts', 'United States', 'US', 42.35843, -71.05977)::text$$), '');
select tst.check('dev tester B now Boston', (select city_name from public.user_locations where user_id = :B), 'Boston');
select tst.check('dev tester B changes back immediately -> allowed', tst.run('authenticated', :B, $$select public.set_home_city(5128581, 'New York', 'New York', 'United States', 'US', 40.71427, -74.00597, 'America/New_York')::text$$), '');
delete from public.dev_testers where user_id = :B;
select tst.check('B off dev_testers -> cooldown applies again', tst.run('authenticated', :B, $$select public.set_home_city(4930956, 'Boston', 'Massachusetts', 'United States', 'US', 42.35843, -71.05977)::text$$), 'ERROR: CITY_CHANGE_COOLDOWN');
select tst.check('B still New York', (select city_name from public.user_locations where user_id = :B), 'New York');

-- 2. Nobody else can read anyone's location
select tst.check('A sees only own user_locations row', tst.run('authenticated', :A, $$select string_agg(city_name, ',') from public.user_locations$$), 'Toronto');
select tst.check('A cannot read B location row', tst.run('authenticated', :A, $$select count(*)::text from public.user_locations where user_id = 'bbbbbbbb-0000-0000-0000-000000000002'$$), '0');
select tst.check('A cannot read B users row (visibility)', tst.run('authenticated', :A, $$select count(*)::text from public.users where id = 'bbbbbbbb-0000-0000-0000-000000000002'$$), '0');
select tst.check('profiles view exposes only id/handle/display_name', (select string_agg(column_name, ',' order by ordinal_position) from information_schema.columns where table_schema = 'public' and table_name = 'profiles'), 'id,handle,display_name');
select tst.check('A via profiles cannot select location_visibility', tst.run('authenticated', :A, $$select location_visibility from public.profiles limit 1$$), 'ERROR: column "location_visibility" does not exist');
select tst.check('anon cannot read user_locations', tst.run('anon', null, $$select count(*)::text from public.user_locations$$), 'ERROR: permission denied for table user_locations');
select tst.check('A cannot read message_routes', tst.run('authenticated', :A, $$select count(*)::text from public.message_routes$$), 'ERROR: permission denied for table message_routes');
select tst.check('messages has no distance_miles column', (select count(*)::text from information_schema.columns where table_schema = 'public' and table_name = 'messages' and column_name = 'distance_miles'), '0');

-- 3. Writes only through functions
select tst.check('A cannot insert user_locations', tst.run('authenticated', :A, $$insert into public.user_locations (user_id, city_geoname_id, city_name, country_name, country_code, city_lat, city_lon) values ('aaaaaaaa-0000-0000-0000-000000000001', 1, 'X', 'Y', 'XX', 0, 0) returning 'inserted'$$), 'ERROR: permission denied for table user_locations');
select tst.check('A cannot update user_locations', tst.run('authenticated', :A, $$update public.user_locations set city_lat = 0 returning 'updated'$$), 'ERROR: permission denied for table user_locations');
select tst.check('A cannot delete user_locations', tst.run('authenticated', :A, $$delete from public.user_locations returning 'deleted'$$), 'ERROR: permission denied for table user_locations');
select tst.check('A cannot set location_visibility directly', tst.run('authenticated', :A, $$update public.users set location_visibility = 'city' where id = 'aaaaaaaa-0000-0000-0000-000000000001' returning 'updated'$$), 'ERROR: permission denied for table users');
select tst.check('A cannot set phone_hash directly (was possible before)', tst.run('authenticated', :A, $$update public.users set phone_hash = 'x' where id = 'aaaaaaaa-0000-0000-0000-000000000001' returning 'updated'$$), 'ERROR: permission denied for table users');
select tst.check('A CAN still update handle + display_name (handle.tsx)', tst.run('authenticated', :A, $$update public.users set handle = 'ann2', display_name = 'Ann Two' where id = 'aaaaaaaa-0000-0000-0000-000000000001' returning handle$$), 'ann2');
select tst.check('A CAN update push_token', tst.run('authenticated', :A, $$update public.users set push_token = 'tok' where id = 'aaaaaaaa-0000-0000-0000-000000000001' returning 'ok'$$), 'ok');
select tst.check('A cannot update B handle (policy, 0 rows)', tst.run('authenticated', :A, $$with u as (update public.users set handle = 'hacked' where id = 'bbbbbbbb-0000-0000-0000-000000000002' returning 1) select count(*)::text from u$$), '0');
select tst.check('anon cannot update users', tst.run('anon', null, $$update public.users set handle = 'x' returning 'updated'$$), 'ERROR: permission denied for table users');
select tst.check('visibility defaults to hidden', (select string_agg(distinct location_visibility, ',') from public.users), 'hidden');
select tst.check('set_location_visibility region', tst.run('authenticated', :B, $$select public.set_location_visibility('region')::text$$), '');
select tst.check('B is now region', (select location_visibility from public.users where id = :B), 'region');
select tst.check('precise rejected in part A', tst.run('authenticated', :B, $$select public.set_location_visibility('precise')::text$$), 'ERROR: PRECISE_NOT_AVAILABLE');
select tst.check('bogus visibility rejected', tst.run('authenticated', :B, $$select public.set_location_visibility('everyone')::text$$), 'ERROR: INVALID_VISIBILITY');
select tst.check('anon cannot call set_home_city', tst.run('anon', null, $$select public.set_home_city(1, 'X', null, 'Y', 'XX', 0, 0)::text$$), 'ERROR: permission denied for function set_home_city');
select tst.check('anon cannot call get_flight_view', tst.run('anon', null, $$select (public.get_flight_view(gen_random_uuid())).visibility$$), 'ERROR: permission denied for function get_flight_view');
select tst.check('clients cannot call geo helpers', tst.run('authenticated', :A, $$select public.geo_distance_miles(0,0,1,1)::text$$), 'ERROR: permission denied for function geo_distance_miles');

-- 4. send_message routes + get_flight_view by visibility
select set_config('tst.m_ab', tst.run('authenticated', :A, $$select (public.send_message('bbbbbbbb-0000-0000-0000-000000000002', 'typed', 'hi')).id::text$$), false);
select set_config('tst.m_ac', tst.run('authenticated', :A, $$select (public.send_message('cccccccc-0000-0000-0000-000000000003', 'typed', 'hi')).id::text$$), false);
select set_config('tst.m_ad', tst.run('authenticated', :A, $$select (public.send_message('dddddddd-0000-0000-0000-000000000004', 'typed', 'hi')).id::text$$), false);
select tst.check('A->B route stored, 345 mi (python: 345.18)', (select round(distance_miles)::text from public.message_routes where message_id = current_setting('tst.m_ab')::uuid), '345');
select tst.check('A->C (no city) has no route', (select count(*)::text from public.message_routes where message_id = current_setting('tst.m_ac')::uuid), '0');
-- sender A viewing B: B is 'region'
select tst.check('A sees B (region)', tst.run('authenticated', :A, format($$select row(v.counterpart_role, v.visibility, v.place_label, v.heading, v.distance_miles, v.distance_precision)::text from public.get_flight_view(%L) v$$, current_setting('tst.m_ab'))), '(recipient,region,"New York, United States",southeast,300,nearest_100)');
select public.set_location_visibility('city') from (select set_config('request.jwt.claim.sub', :B, true)) s;
select tst.check('A sees B (city, retroactive)', tst.run('authenticated', :A, format($$select row(v.visibility, v.place_label, v.heading, v.distance_miles, v.distance_precision)::text from public.get_flight_view(%L) v$$, current_setting('tst.m_ab'))), '(city,"New York, United States",southeast,350,nearest_10)');
select public.set_location_visibility('hidden') from (select set_config('request.jwt.claim.sub', :B, true)) s;
select tst.check('A sees B (hidden): heading only', tst.run('authenticated', :A, format($$select row(v.visibility, v.place_label, v.heading, v.distance_miles, v.distance_precision)::text from public.get_flight_view(%L) v$$, current_setting('tst.m_ab'))), '(hidden,,southeast,,none)');
-- recipient B viewing sender A (A hidden by default): arrival direction
select tst.check('B sees A (hidden): coming from northwest', tst.run('authenticated', :B, format($$select row(v.counterpart_role, v.visibility, v.place_label, v.heading)::text from public.get_flight_view(%L) v$$, current_setting('tst.m_ab'))), '(sender,hidden,,northwest)');
select tst.check('A->D (Toronto->London) heads northeast', tst.run('authenticated', :A, format($$select v.heading from public.get_flight_view(%L) v$$, current_setting('tst.m_ad'))), 'northeast');
select tst.check('D sees letter coming from the northwest (python: 294.6 deg)', tst.run('authenticated', :D, format($$select v.heading from public.get_flight_view(%L) v$$, current_setting('tst.m_ad'))), 'northwest');
select tst.check('A->C no route: heading null', tst.run('authenticated', :A, format($$select row(v.visibility, v.heading, v.distance_precision)::text from public.get_flight_view(%L) v$$, current_setting('tst.m_ac'))), '(hidden,,none)');
select tst.check('stranger C cannot view A->B flight', tst.run('authenticated', :C, format($$select v.visibility from public.get_flight_view(%L) v$$, current_setting('tst.m_ab'))), 'ERROR: not authorized');
-- region with no region_name falls back to country only
update public.user_locations set region_name = null where user_id = :B;
select public.set_location_visibility('region') from (select set_config('request.jwt.claim.sub', :B, true)) s;
select tst.check('region label falls back to country', tst.run('authenticated', :A, format($$select v.place_label from public.get_flight_view(%L) v$$, current_setting('tst.m_ab'))), 'United States');
-- send cap and existing send behaviour unchanged
select tst.check('send cap still enforced (4th send)', tst.run('authenticated', :A, $$select (public.send_message('bbbbbbbb-0000-0000-0000-000000000002', 'typed', 'x')).id::text$$), 'ERROR: SEND_LIMIT_EXCEEDED');
select tst.check('A can still read its messages (select *)', tst.run('authenticated', :A, $$select count(*)::text from public.messages$$), '3');
-- 5. Step 9: nobody but the server changes a flight's timing. Clients have no
-- write grant on messages (and never had a write policy).
create table tst.m_before as select m.*::text as row from public.messages m where id = current_setting('tst.m_ab')::uuid;
select tst.check('sender cannot change duration_ms', tst.run('authenticated', :A, format($$update public.messages set duration_ms = 1 where id = %L returning 'x'$$, current_setting('tst.m_ab'))), 'ERROR: permission denied for table messages');
select tst.check('sender cannot change departed_at', tst.run('authenticated', :A, format($$update public.messages set departed_at = now() - interval '9 days' where id = %L returning 'x'$$, current_setting('tst.m_ab'))), 'ERROR: permission denied for table messages');
select tst.check('sender cannot change progress_anchor', tst.run('authenticated', :A, format($$update public.messages set progress_anchor = 0.9 where id = %L returning 'x'$$, current_setting('tst.m_ab'))), 'ERROR: permission denied for table messages');
select tst.check('sender cannot change progress_anchor_at', tst.run('authenticated', :A, format($$update public.messages set progress_anchor_at = now() where id = %L returning 'x'$$, current_setting('tst.m_ab'))), 'ERROR: permission denied for table messages');
select tst.check('recipient cannot change duration_ms', tst.run('authenticated', :B, format($$update public.messages set duration_ms = 1 where id = %L returning 'x'$$, current_setting('tst.m_ab'))), 'ERROR: permission denied for table messages');
select tst.check('recipient cannot change departed_at', tst.run('authenticated', :B, format($$update public.messages set departed_at = now() - interval '9 days' where id = %L returning 'x'$$, current_setting('tst.m_ab'))), 'ERROR: permission denied for table messages');
select tst.check('recipient cannot change the anchor', tst.run('authenticated', :B, format($$update public.messages set progress_anchor = 0.9, progress_anchor_at = now() where id = %L returning 'x'$$, current_setting('tst.m_ab'))), 'ERROR: permission denied for table messages');
select tst.check('sender cannot delete the letter', tst.run('authenticated', :A, format($$delete from public.messages where id = %L returning 'x'$$, current_setting('tst.m_ab'))), 'ERROR: permission denied for table messages');
select tst.check('anon cannot change timing', tst.run('anon', null, $$update public.messages set duration_ms = 1 returning 'x'$$), 'ERROR: permission denied for table messages');
select tst.check('clients cannot insert flight events', tst.run('authenticated', :A, format($$insert into public.flight_events (message_id, event_type) values (%L, 'landed') returning 'x'$$, current_setting('tst.m_ab'))), 'ERROR: permission denied for table flight_events');
select tst.check('the letter is unchanged, byte for byte', (select (m.*::text = (select row from tst.m_before))::text from public.messages m where id = current_setting('tst.m_ab')::uuid), 'true');
select tst.check('clients can read the anchor columns', tst.run('authenticated', :A, format($$select concat_ws('/', progress_anchor, coalesce(progress_anchor_at::text, 'null')) from public.messages where id = %L$$, current_setting('tst.m_ab'))), '0/null');
-- Route coordinates (server-only) come from the two home cities at send time.
select tst.check('A->B route has both cities'' coordinates', (select (r.origin_lat = a.city_lat and r.origin_lon = a.city_lon and r.destination_lat = b.city_lat and r.destination_lon = b.city_lon)::text from public.message_routes r, public.user_locations a, public.user_locations b where r.message_id = current_setting('tst.m_ab')::uuid and a.user_id = :A and b.user_id = :B), 'true');
-- geo_initial_bearing_deg (20261217120100), used by step 9's weather.
select tst.check('bearing: due north', public.geo_initial_bearing_deg(0, 0, 10, 0)::text, '0');
select tst.check('bearing: due east along the equator', public.geo_initial_bearing_deg(0, 0, 0, 10)::text, '90');
select tst.check('bearing: due south', public.geo_initial_bearing_deg(10, 0, 0, 0)::text, '180');
select tst.check('bearing: Toronto -> New York 125 deg (python: 124.9)', round(public.geo_initial_bearing_deg(43.70011, -79.4163, 40.71427, -74.00597))::text, '125');
select tst.check('clients cannot call geo_initial_bearing_deg', tst.run('authenticated', :A, $$select public.geo_initial_bearing_deg(0,0,1,1)::text$$), 'ERROR: permission denied for function geo_initial_bearing_deg');
delete from auth.users where id = :D;
select tst.check('deleting a user cascades their location', (select count(*)::text from public.user_locations where user_id = :D), '0');

\set QUIET off
select n, case when got = expected then 'PASS' else 'FAIL' end as result, name, case when got = expected then '' else 'got: ' || got || '  expected: ' || expected end as detail from tst.results order by n;
select count(*) filter (where got = expected) as passed, count(*) filter (where got <> expected) as failed from tst.results;
