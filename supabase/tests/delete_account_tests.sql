-- Delete account: deleting an auth user (what the delete-account Edge
-- Function does through the admin API) must leave nothing of that user in
-- any table, and must not touch anyone else's data. Run with
-- supabase/tests/run.sh.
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
-- Send as p_from; 'sent' or the error text.
create function tst.send(p_from uuid, p_to uuid, p_text text default 'hi') returns text language sql as $f$
  select case when r ~ '^[0-9a-f-]{36}$' then 'sent' else r end
  from (select tst.run('authenticated', p_from,
    format($q$select (public.send_message(%L, 'typed', %L)).id::text$q$, p_to, p_text)) r) x;
$f$;

-- Every uuid column of every table in public that holds p_uid, as
-- "table.column=count", or 'none'. Finds tables added later too.
create function tst.rows_referencing(p_uid uuid) returns text language plpgsql as $f$
declare r record; n bigint; out text := '';
begin
  for r in
    select c.table_name, c.column_name
    from information_schema.columns c
    join information_schema.tables t
      on t.table_schema = c.table_schema and t.table_name = c.table_name
    where c.table_schema = 'public' and c.data_type = 'uuid' and t.table_type = 'BASE TABLE'
    order by c.table_name, c.column_name
  loop
    execute format('select count(*) from public.%I where %I = $1', r.table_name, r.column_name)
      into n using p_uid;
    if n > 0 then out := out || r.table_name || '.' || r.column_name || '=' || n || ' '; end if;
  end loop;
  return coalesce(nullif(btrim(out), ''), 'none');
end $f$;

-- Rows per table that have nothing to do with p_uid (no uuid column holds
-- p_uid, and no message_id points at one of p_uid's planes), as
-- "table:count ..." -- taken before and after, it must not change.
create table tst.p_msgs (id uuid primary key);
create function tst.others(p_uid uuid) returns text language plpgsql as $f$
declare r record; cond text; n bigint; out text := '';
begin
  for r in
    select t.table_name from information_schema.tables t
    where t.table_schema = 'public' and t.table_type = 'BASE TABLE'
    order by t.table_name
  loop
    select string_agg(
             case when c.column_name = 'message_id'
                  then format('%I not in (select id from tst.p_msgs)', c.column_name)
                  else format('%I is distinct from %L::uuid', c.column_name, p_uid) end,
             ' and ')
      into cond
      from information_schema.columns c
      where c.table_schema = 'public' and c.table_name = r.table_name and c.data_type = 'uuid';
    execute format('select count(*) from public.%I where %s', r.table_name, coalesce(cond, 'true')) into n;
    out := out || r.table_name || ':' || n || ' ';
  end loop;
  return btrim(out);
end $f$;

-- P: the account that gets deleted (Toronto, dev tester, a purchase).
-- Q: P's accepted contact (New York). R: blocked by P (London).
-- S: a stranger P sent a hello to (Paris). T: sent P a hello (Tokyo).
-- U: blocked P (Boston).
\set P '''70000000-0000-0000-0000-000000000001'''
\set Q '''70000000-0000-0000-0000-000000000002'''
\set R '''70000000-0000-0000-0000-000000000003'''
\set S '''70000000-0000-0000-0000-000000000004'''
\set T '''70000000-0000-0000-0000-000000000005'''
\set U '''70000000-0000-0000-0000-000000000006'''
insert into auth.users (id, phone) values
 (:P, '+15550000101'), (:Q, '+15550000102'), (:R, '+15550000103'),
 (:S, '+15550000104'), (:T, '+15550000105'), (:U, '+15550000106');
update public.users u set handle = v.h, display_name = v.n
from (values (:P::uuid, 'pat', 'Pat'), (:Q::uuid, 'quinn', 'Quinn'), (:R::uuid, 'rae', 'Rae'),
             (:S::uuid, 'sky', 'Sky'), (:T::uuid, 'tess', 'Tess'), (:U::uuid, 'uma', 'Uma')) v(id, h, n)
where u.id = v.id;

select tst.run('authenticated', :P, $$select public.set_home_city(6167865, 'Toronto', 'Ontario', 'Canada', 'CA', 43.70011, -79.4163)::text$$);
select tst.run('authenticated', :Q, $$select public.set_home_city(5128581, 'New York', 'New York', 'United States', 'US', 40.71427, -74.00597)::text$$);
select tst.run('authenticated', :R, $$select public.set_home_city(2643743, 'London', 'England', 'United Kingdom', 'GB', 51.50853, -0.12574)::text$$);
select tst.run('authenticated', :S, $$select public.set_home_city(2988507, 'Paris', 'Île-de-France', 'France', 'FR', 48.85341, 2.3488)::text$$);
select tst.run('authenticated', :T, $$select public.set_home_city(1850147, 'Tokyo', 'Tokyo', 'Japan', 'JP', 35.6895, 139.69171)::text$$);
select tst.run('authenticated', :U, $$select public.set_home_city(4930956, 'Boston', 'Massachusetts', 'United States', 'US', 42.35843, -71.05977)::text$$);
insert into public.dev_testers (user_id, note) values (:P, 'test');
insert into public.purchases (user_id, product_id, type) values (:P, 'extra_sends_10', 'extra_sends');

-- Contacts: P <-> Q and Q <-> R accepted; P blocked R; U blocked P.
insert into public.contacts (user_id, contact_user_id, source, status) values
 (:P, :Q, 'manual', 'accepted'), (:Q, :P, 'manual', 'accepted'),
 (:Q, :R, 'manual', 'accepted'), (:R, :Q, 'manual', 'accepted');
select tst.run('authenticated', :P, format($$select public.block_contact(%L)::text$$, :R));
select tst.run('authenticated', :U, format($$select public.block_contact(%L)::text$$, :P));

-- 0. Set-up really gives P a hello waiting both ways, a plane in flight,
-- a delivered letter, and planes received.
select tst.check('P -> Q delivered letter', tst.send(:P, :Q, 'old news'), 'sent');
update public.messages set status = 'landed', landed_at = now(), departed_at = now() - interval '2 days'
  where sender_id = :P and recipient_id = :Q;
select tst.check('P -> Q plane in flight', tst.send(:P, :Q, 'on its way'), 'sent');
select tst.check('P -> S hello (stranger)', tst.send(:P, :S, 'hello stranger'), 'sent');
select tst.check('Q -> P plane', tst.send(:Q, :P, 'to pat'), 'sent');
select tst.check('T -> P hello (stranger)', tst.send(:T, :P, 'hi pat'), 'sent');
select tst.check('Q -> R plane (not P''s)', tst.send(:Q, :R, 'to rae'), 'sent');
select tst.check('U -> Q hello (not P''s)', tst.send(:U, :Q, 'hi quinn'), 'sent');
select tst.check('P''s hello to S is waiting', (select state from public.message_holds where sender_id = :P and recipient_id = :S), 'held');
select tst.check('T''s hello to P is waiting', (select state from public.message_holds where sender_id = :T and recipient_id = :P), 'held');
select tst.check('P has a plane in flight', (select count(*)::text from public.messages where sender_id = :P and status = 'in_flight'), '2');
-- Flight events on a plane from P, a plane to P, and one between others.
insert into public.flight_events (message_id, event_type, progress_at_trigger)
select id, 'wind', 0.3 from public.messages
where sender_id = :P or recipient_id = :P or (sender_id = :Q and recipient_id = :R);
insert into tst.p_msgs select id from public.messages where sender_id = :P or recipient_id = :P;
select tst.check('P''s planes have flight state', (select (count(*) = (select count(*) from tst.p_msgs))::text from public.message_flight_state where message_id in (select id from tst.p_msgs)), 'true');
select tst.check('P''s planes have routes', (select (count(*) > 0)::text from public.message_routes where message_id in (select id from tst.p_msgs)), 'true');
-- contacts: P->Q accepted, P->R blocked, plus the rows hellos create
-- (sender->recipient accepted, recipient->sender pending): P->S, P->T;
-- and Q->P, U->P blocked, S->P, T->P.
select tst.check('before: P is in every table',
  tst.rows_referencing(:P),
  'contacts.contact_user_id=4 contacts.user_id=4 dev_testers.user_id=1 message_holds.recipient_id=1 message_holds.sender_id=1 messages.recipient_id=2 messages.sender_id=3 purchases.user_id=1 send_limits.user_id=1 user_locations.user_id=1 users.id=1');

create table tst.before as select tst.others(:P) as others;

-- 1. Delete P's auth user (what auth.admin.deleteUser does).
delete from auth.users where id = :P;

-- 2. Nothing of P is left.
select tst.check('after: no row anywhere holds P''s id', tst.rows_referencing(:P), 'none');
select tst.check('users row gone', (select count(*)::text from public.users where id = :P), '0');
select tst.check('home city gone', (select count(*)::text from public.user_locations where user_id = :P), '0');
select tst.check('daily send count gone', (select count(*)::text from public.send_limits where user_id = :P), '0');
select tst.check('dev_testers row gone', (select count(*)::text from public.dev_testers where user_id = :P), '0');
select tst.check('purchases gone', (select count(*)::text from public.purchases where user_id = :P), '0');
select tst.check('P''s own contact rows gone (incl. P''s block of R)', (select count(*)::text from public.contacts where user_id = :P), '0');
select tst.check('others'' rows about P gone (Q''s contact, U''s block)', (select count(*)::text from public.contacts where contact_user_id = :P), '0');
select tst.check('planes sent by P gone (delivered + in flight + hello)', (select count(*)::text from public.messages where sender_id = :P), '0');
select tst.check('planes to P gone (incl. T''s waiting hello)', (select count(*)::text from public.messages where recipient_id = :P), '0');
select tst.check('routes of P''s planes gone', (select count(*)::text from public.message_routes where message_id in (select id from tst.p_msgs)), '0');
select tst.check('flight events of P''s planes gone', (select count(*)::text from public.flight_events where message_id in (select id from tst.p_msgs)), '0');
select tst.check('flight state of P''s planes gone', (select count(*)::text from public.message_flight_state where message_id in (select id from tst.p_msgs)), '0');
select tst.check('no flight state without its letter', (select count(*)::text from public.message_flight_state s where not exists (select 1 from public.messages m where m.id = s.message_id)), '0');
select tst.check('holds both ways gone', (select count(*)::text from public.message_holds where message_id in (select id from tst.p_msgs) or sender_id = :P or recipient_id = :P), '0');
select tst.check('P not in the profiles view', (select count(*)::text from public.profiles where id = :P), '0');

-- 3. Everyone else's own data is untouched.
select tst.check('rows not involving P unchanged, table by table', tst.others(:P), (select others from tst.before));
-- send_message logs a 'departed' event; the test added a 'wind' one.
select tst.check('Q''s plane to R still there, with route and both events',
  (select count(*)::text || ' ' || (select count(*) from public.message_routes r where r.message_id = m.id)::text
     || ' ' || (select count(*) from public.flight_events e where e.message_id = m.id)::text
   from public.messages m where sender_id = :Q and recipient_id = :R group by m.id), '1 1 2');
select tst.check('Q''s plane to R keeps its flight state', (select count(*)::text from public.message_flight_state s join public.messages m on m.id = s.message_id where m.sender_id = :Q and m.recipient_id = :R), '1');
select tst.check('U''s hello to Q still waiting', (select state from public.message_holds where sender_id = :U and recipient_id = :Q), 'held');
select tst.check('Q and R still contacts both ways', (select count(*)::text from public.contacts where (user_id = :Q and contact_user_id = :R) or (user_id = :R and contact_user_id = :Q)), '2');
select tst.check('others still have their home cities', (select count(*)::text from public.user_locations where user_id in (:Q, :R, :S, :T, :U)), '5');
select tst.check('Q''s and T''s send counts kept (not refunded)', (select string_agg(free_sends_used::text, ',' order by user_id) from public.send_limits where user_id in (:Q, :T)), '2,1');
select tst.check('flight timing config untouched', (select count(*)::text from public.flight_timing_config), '1');

-- 4. After deletion: the app's views for the others, and starting over.
select tst.check('Q''s inbox no longer shows P''s letters', tst.run('authenticated', :Q, format($$select count(*)::text from public.messages where sender_id = %L or recipient_id = %L$$, :P, :P)), '0');
select tst.check('S has no waiting hello from P', tst.run('authenticated', :S, $$select count(*)::text from public.list_hellos()$$), '0');
select tst.check('U''s blocked list no longer lists P', tst.run('authenticated', :U, $$select count(*)::text from public.list_blocked()$$), '0');
select tst.check('T can now send again to someone else', tst.send(:T, :Q, 'hi quinn'), 'sent');
insert into auth.users (id, phone) values ('70000000-0000-0000-0000-000000000009', '+15550000101');
select tst.check('same phone signs up fresh: empty account',
  tst.rows_referencing('70000000-0000-0000-0000-000000000009'), 'users.id=1');
select tst.check('the old handle is free again', tst.run('authenticated', '70000000-0000-0000-0000-000000000009', $$update public.users set handle = 'pat' where id = auth.uid() returning handle$$), 'pat');

\set QUIET off
select n, case when got = expected then 'PASS' else 'FAIL' end as result, name, case when got = expected then '' else 'got: ' || got || '  expected: ' || expected end as detail from tst.results order by n;
select count(*) filter (where got = expected) as passed, count(*) filter (where got <> expected) as failed from tst.results;
