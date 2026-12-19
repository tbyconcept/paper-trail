-- Home-city cooldown tests for 20261220120000_first_city_no_cooldown.sql.
-- Run with supabase/tests/run.sh. city_cooldown_seed.sql runs just before
-- that migration, so section 0 can check what it did to existing rows.
\set QUIET on
create schema tst;
create table tst.results (n serial, name text, got text, expected text);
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
-- Where p_uid lives now, and whether the cooldown stamp is null / recent / old.
create function tst.city(p_uid uuid) returns text language sql as $f$
  select city_name || ' ' || case
    when city_changed_at is null then 'unstamped'
    when city_changed_at > now() - interval '1 minute' then 'stamped-now'
    else 'stamped-earlier' end
  from public.user_locations where user_id = p_uid;
$f$;

\set E '''e1111111-0000-0000-0000-0000000000e1'''
\set F '''f2222222-0000-0000-0000-0000000000f2'''
\set G '''71111111-0000-0000-0000-000000000071'''
\set H '''72222222-0000-0000-0000-000000000072'''
\set K '''73333333-0000-0000-0000-000000000073'''
insert into auth.users (id, phone) values (:E, '+81'), (:F, '+82');

-- 0. Existing rows (seeded before the migration)
select tst.check('seed G (first save 2 days ago) cleared', tst.city(:G), 'Toronto unstamped');
select tst.check('seed H (real change 2 days ago) kept', tst.city(:H), 'Montreal stamped-earlier');
select tst.check('seed K (first save 30 days ago) cleared', tst.city(:K), 'London unstamped');
select tst.check('seed G can change right away', tst.run('authenticated', :G, $$select public.set_home_city(6094817, 'Ottawa', 'Ontario', 'Canada', 'CA', 45.41117, -75.69812)::text$$), '');
select tst.check('seed H still in cooldown', tst.run('authenticated', :H, $$select public.set_home_city(6094817, 'Ottawa', 'Ontario', 'Canada', 'CA', 45.41117, -75.69812)::text$$), 'ERROR: CITY_CHANGE_COOLDOWN');
select tst.check('seed H still Montreal', tst.city(:H), 'Montreal stamped-earlier');
select tst.check('column is nullable, no default', (select is_nullable || ' ' || coalesce(column_default, '<none>') from information_schema.columns where table_schema = 'public' and table_name = 'user_locations' and column_name = 'city_changed_at'), 'YES <none>');

-- 1. First save leaves no cooldown
select tst.check('E first save (Toronto)', tst.run('authenticated', :E, $$select public.set_home_city(6167865, 'Toronto', 'Ontario', 'Canada', 'CA', 43.70011, -79.4163, 'America/Toronto')::text$$), '');
select tst.check('E first save is unstamped', tst.city(:E), 'Toronto unstamped');
select tst.check('E re-saves Toronto: still unstamped', tst.run('authenticated', :E, $$select public.set_home_city(6167865, 'Toronto', 'Ontario', 'Canada', 'CA', 43.70011, -79.4163)::text || (select city_changed_at is null from public.user_locations)::text$$), 'true');

-- 2. The first change is allowed at once and starts the cooldown
select tst.check('E changes to Montreal right away -> allowed', tst.run('authenticated', :E, $$select public.set_home_city(6077243, 'Montreal', 'Quebec', 'Canada', 'CA', 45.50884, -73.58781)::text$$), '');
select tst.check('E now Montreal, cooldown started', tst.city(:E), 'Montreal stamped-now');

-- 3. A second change within 7 days is refused
select tst.check('E changes again within 7 days -> cooldown', tst.run('authenticated', :E, $$select public.set_home_city(6094817, 'Ottawa', 'Ontario', 'Canada', 'CA', 45.41117, -75.69812)::text$$), 'ERROR: CITY_CHANGE_COOLDOWN');
select tst.check('E still Montreal', tst.city(:E), 'Montreal stamped-now');
update public.user_locations set city_changed_at = now() - interval '3 days' where user_id = :E;
select tst.check('E re-saves Montreal in cooldown -> allowed (no-op)', tst.run('authenticated', :E, $$select public.set_home_city(6077243, 'Montreal', 'Quebec', 'Canada', 'CA', 45.50884, -73.58781)::text$$), '');
select tst.check('E re-save did not move the stamp', tst.city(:E), 'Montreal stamped-earlier');

-- 4. A change after 7 days works and restarts the cooldown
update public.user_locations set city_changed_at = now() - interval '8 days' where user_id = :E;
select tst.check('E changes after 7 days -> allowed', tst.run('authenticated', :E, $$select public.set_home_city(6094817, 'Ottawa', 'Ontario', 'Canada', 'CA', 45.41117, -75.69812)::text$$), '');
select tst.check('E now Ottawa, cooldown restarted', tst.city(:E), 'Ottawa stamped-now');

-- 5. DEV-ONLY(city-cooldown): dev testers stay exempt
insert into public.dev_testers (user_id, note) values (:F, 'test');
select tst.check('dev tester F first save (New York)', tst.run('authenticated', :F, $$select public.set_home_city(5128581, 'New York', 'New York', 'United States', 'US', 40.71427, -74.00597)::text$$), '');
select tst.check('dev tester F first save is unstamped', tst.city(:F), 'New York unstamped');
select tst.check('dev tester F changes to Boston -> allowed', tst.run('authenticated', :F, $$select public.set_home_city(4930956, 'Boston', 'Massachusetts', 'United States', 'US', 42.35843, -71.05977)::text$$), '');
select tst.check('dev tester F changes back at once -> allowed', tst.run('authenticated', :F, $$select public.set_home_city(5128581, 'New York', 'New York', 'United States', 'US', 40.71427, -74.00597)::text$$), '');
select tst.check('dev tester F now New York, stamped', tst.city(:F), 'New York stamped-now');
delete from public.dev_testers where user_id = :F;
select tst.check('F off dev_testers -> cooldown applies', tst.run('authenticated', :F, $$select public.set_home_city(4930956, 'Boston', 'Massachusetts', 'United States', 'US', 42.35843, -71.05977)::text$$), 'ERROR: CITY_CHANGE_COOLDOWN');

-- 6. Still no direct writes; anon still cannot call it
select tst.check('E cannot clear its own stamp directly', tst.run('authenticated', :E, $$update public.user_locations set city_changed_at = null returning 'updated'$$), 'ERROR: permission denied for table user_locations');
select tst.check('anon cannot call set_home_city', tst.run('anon', null, $$select public.set_home_city(1, 'X', null, 'Y', 'XX', 0, 0)::text$$), 'ERROR: permission denied for function set_home_city');

\set QUIET off
select n, case when got = expected then 'PASS' else 'FAIL' end as result, name, case when got = expected then '' else 'got: ' || got || '  expected: ' || expected end as detail from tst.results order by n;
select count(*) filter (where got = expected) as passed, count(*) filter (where got <> expected) as failed from tst.results;
