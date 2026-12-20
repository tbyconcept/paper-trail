-- Step 9 (PR 1) flight story, progress anchor and landing tests. Run with
-- supabase/tests/run.sh. flight_story_seed.sql runs just before the
-- migration, so section 1 can check the backfill of existing letters.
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
-- Send as p_from (after clearing today's caps); the new message id or the error.
create function tst.send(p_from uuid, p_to uuid, p_args text default '') returns text
language plpgsql as $f$
begin
  delete from public.send_limits;
  return tst.run('authenticated', p_from, format(
    $q$select (public.send_message(p_recipient_id => %L, p_content_type => 'typed', p_content_text => 'hello'%s)).id::text$q$,
    p_to, case when p_args = '' then '' else ', ' || p_args end));
end $f$;
-- The whole plan of a letter, as text.
create function tst.plan(p_id uuid, p_mode text, p_base bigint) returns text language sql as $f$
  select string_agg(format('%s:%s:%s:%s', seq, event_type, variant, round(at_progress::numeric, 6)), ' ' order by seq)
  from public.flight_story_plan(p_id, p_mode, p_base);
$f$;
create function tst.base(p_id uuid) returns bigint language sql as $f$
  select base_duration_ms from public.message_flight_state where message_id = p_id;
$f$;
-- Put an in-flight letter at progress p (default anchor), as the clock would:
-- the whole flight moves earlier, its events with it.
create function tst.set_progress(p_id uuid, p double precision) returns void language plpgsql as $f$
declare m public.messages; v_shift interval;
begin
  select departed_at - (now() - make_interval(secs => duration_ms / 1000.0 * p)) into v_shift
    from public.messages where id = p_id;
  update public.messages set departed_at = departed_at - v_shift where id = p_id returning * into m;
  update public.flight_events set occurred_at = occurred_at - v_shift where message_id = p_id;
  update public.message_flight_state
    set story_next_at = public.flight_story_next_at(m, story_next_seq, base_duration_ms)
    where message_id = p_id;
end $f$;
create function tst.story_count(p_id uuid) returns text language sql as $f$
  select count(*)::text from public.flight_events where message_id = p_id and story_seq is not null;
$f$;
-- A landed letter's story: every moment of its plan, in order, each stamped
-- after departure, at or before landing, never at the landing event's time,
-- and within 1 ms of the moment the plane passed it (departed_at +
-- duration_ms x progress). 'ok' or what is wrong.
create function tst.story_check(p_id uuid) returns text language plpgsql as $f$
declare m public.messages; v_plan int; v_n int; v_landed timestamptz; v_bad text;
begin
  select * into m from public.messages where id = p_id;
  select count(*) into v_plan from public.flight_story_plan(m.id, m.delivery_mode, tst.base(p_id));
  select count(*) into v_n from public.flight_events where message_id = p_id and story_seq is not null;
  if v_n <> v_plan then return format('%s of %s moments', v_n, v_plan); end if;
  select occurred_at into v_landed from public.flight_events where message_id = p_id and event_type = 'landed';
  select string_agg(format('#%s at %s', x.story_seq, x.occurred_at), '; ') into v_bad from (
    select e.story_seq, e.occurred_at, e.progress_at_trigger, p.at_progress,
           lag(e.occurred_at) over (order by e.story_seq) as prev
    from public.flight_events e
    join public.flight_story_plan(m.id, m.delivery_mode, tst.base(p_id)) p on p.seq = e.story_seq
    where e.message_id = p_id and e.story_seq is not null
  ) x
  where not (x.occurred_at > m.departed_at and x.occurred_at <= m.landed_at
             and x.occurred_at is distinct from v_landed
             and (x.prev is null or x.occurred_at > x.prev)
             and abs(extract(epoch from x.occurred_at
                     - (m.departed_at + make_interval(secs => m.duration_ms / 1000.0 * x.at_progress)))) < 0.001
             and abs(x.progress_at_trigger - x.at_progress) < 1e-6);
  return coalesce(v_bad, 'ok');
end $f$;
-- What the log looks like to someone, for "both see the same" checks.
create function tst.log(p_uid uuid, p_id text) returns text language sql as $f$
  select tst.run('authenticated', p_uid, format($q$select string_agg(concat_ws('|', id, event_type,
    progress_at_trigger, occurred_at, detail, is_real_weather), ' ' order by occurred_at, id)
    from public.get_flight_log(%L)$q$, p_id));
$f$;

insert into auth.users (id, phone) values
 ('aaaaaaaa-0000-0000-0000-000000000001', '+1'),  -- A: writes letters
 ('bbbbbbbb-0000-0000-0000-000000000002', '+2'),  -- B: A's accepted contact
 ('dddddddd-0000-0000-0000-000000000004', '+4'),  -- D: dev tester (Express)
 ('eeeeeeee-0000-0000-0000-000000000005', '+5'),  -- S: stranger who writes to A
 ('99999999-0000-0000-0000-000000000009', '+9');  -- X: bystander
update public.users set handle = 'a' where id = 'aaaaaaaa-0000-0000-0000-000000000001';
update public.users set handle = 'b' where id = 'bbbbbbbb-0000-0000-0000-000000000002';
update public.users set handle = 'd' where id = 'dddddddd-0000-0000-0000-000000000004';
update public.users set handle = 's' where id = 'eeeeeeee-0000-0000-0000-000000000005';
update public.users set handle = 'x' where id = '99999999-0000-0000-0000-000000000009';
insert into public.dev_testers (user_id, note) values ('dddddddd-0000-0000-0000-000000000004', 'test');

\set A '''aaaaaaaa-0000-0000-0000-000000000001'''
\set B '''bbbbbbbb-0000-0000-0000-000000000002'''
\set D '''dddddddd-0000-0000-0000-000000000004'''
\set S '''eeeeeeee-0000-0000-0000-000000000005'''
\set X '''99999999-0000-0000-0000-000000000009'''
\set L1 '''1a000000-0000-0000-0000-000000000001'''
\set L2 '''1a000000-0000-0000-0000-000000000002'''
\set L3 '''1a000000-0000-0000-0000-000000000003'''
\set L4 '''1a000000-0000-0000-0000-000000000004'''
\set L5 '''1a000000-0000-0000-0000-000000000005'''

select tst.run('authenticated', :A, format($$select public.add_contact(%L)::text$$, :B));
select tst.run('authenticated', :B, format($$select public.add_contact(%L)::text$$, :A));
select tst.run('authenticated', :D, format($$select public.add_contact(%L)::text$$, :B));
select tst.run('authenticated', :B, format($$select public.add_contact(%L)::text$$, :D));

-- 1. BACKFILL OF EXISTING LETTERS ----------------------------------------------------------
select tst.check('backfill: every letter has a flight state',
  (select count(*)::text from public.messages m where not exists
     (select 1 from public.message_flight_state s where s.message_id = m.id)), '0');
select tst.check('backfill: base duration = the promised duration',
  (select count(*)::text from public.messages m join public.message_flight_state s on s.message_id = m.id
   where s.base_duration_ms <> m.duration_ms), '0');
select tst.check('backfill: duplicate landed events removed (one per letter)',
  (select string_agg(n::text, ',' order by message_id) from (select message_id, count(*) n from public.flight_events
   where event_type = 'landed' and message_id::text like '1a000000-%' group by message_id) x), '1,1,1');
select tst.check('backfill: the earliest landed event was kept',
  (select (occurred_at = (select landed_at from public.messages where id = :L1))::text
   from public.flight_events where message_id = :L1 and event_type = 'landed'), 'true');
select tst.check('backfill: departed events untouched',
  (select count(*)::text from public.flight_events where event_type = 'departed' and message_id::text like '1a000000-%'), '5');
select tst.check('backfill L1 (Standard, 3 days): 4 moments, timed along its real flight', tst.story_check(:L1), 'ok');
select tst.check('backfill L2 (Express): 3 moments, timed along its real flight', tst.story_check(:L2), 'ok');
select tst.check('backfill L3 (Standard, 10 days): 5 moments, timed along its real flight', tst.story_check(:L3), 'ok');
select tst.check('backfill: L1 has 4 moments, L2 3, L3 5',
  concat_ws(',', tst.story_count(:L1), tst.story_count(:L2), tst.story_count(:L3)), '4,3,5');
select tst.check('backfill: no story moment carries the landing time',
  (select count(*)::text from public.flight_events e join public.messages m on m.id = e.message_id
   where e.story_seq is not null and m.status = 'landed' and e.occurred_at >= m.landed_at), '0');
select tst.check('backfill: landed letters'' stories are finished',
  (select count(*)::text from public.message_flight_state s join public.messages m on m.id = s.message_id
   where m.status = 'landed' and s.story_next_at is not null), '0');
select tst.check('backfill L4 (in flight, 25%): only the moments already passed',
  (select count(*)::text from public.flight_events e where e.message_id = :L4 and e.story_seq is not null)
  || '/' || (select count(*)::text from public.flight_story_plan(:L4, 'standard', 691200000) p
             where p.at_progress <= public.flight_progress_at((select m from public.messages m where m.id = :L4), now())),
  (select count(*)::text from public.flight_story_plan(:L4, 'standard', 691200000) p
   where p.at_progress <= 0.25) || '/' || (select count(*)::text from public.flight_story_plan(:L4, 'standard', 691200000) p
   where p.at_progress <= 0.25));
select tst.check('backfill L4: next moment is in the future',
  (select (story_next_at > now())::text from public.message_flight_state where message_id = :L4), 'true');
select tst.check('backfill L5 (overdue, not landed): whole story written', tst.story_count(:L5), '3');
select tst.check('backfill: no timing, status or landing changed',
  (select count(*)::text from public.messages where id::text like '1a000000-%'
   and (progress_anchor <> 0 or progress_anchor_at is not null)), '0');
select tst.check('backfill: L4/L5 still in flight, durations as sent',
  (select string_agg(status || ':' || duration_ms, ',' order by id) from public.messages where id in (:L4, :L5)),
  'in_flight:691200000,in_flight:3600000');
select tst.check('backfill: story moments are not real weather',
  (select count(*)::text from public.flight_events where story_seq is not null and is_real_weather), '0');
select tst.check('backfill: story detail is only the wording variant',
  (select count(*)::text from public.flight_events where story_seq is not null
   and (detail - 'variant' <> '{}'::jsonb or (detail->>'variant')::int not between 1 and 3)), '0');

-- 2. THE SEEDED PLAN ---------------------------------------------------------------------------
create table tst.ids as select md5('id' || i)::uuid as id from generate_series(1, 200) i;
select tst.check('same letter, same plan',
  (select (tst.plan(id, 'standard', 691200000) = tst.plan(id, 'standard', 691200000))::text from tst.ids limit 1), 'true');
select tst.check('20 letters: several different plans',
  (select (count(distinct tst.plan(id, 'standard', 691200000)) >= 2)::text from (select id from tst.ids limit 20) x), 'true');
select tst.check('plan depends on the salt (server secret)',
  (select (tst.plan(id, 'express', 300000) <> (select string_agg(seq::text, ' ') from generate_series(1, 3) seq))::text
   from tst.ids limit 1), 'true');
select tst.check('counts: Express 3; Standard 2 / 3 / 4 / 5 by length',
  concat_ws(',',
    (select count(*) from public.flight_story_plan(md5('c')::uuid, 'express', 600000)),
    (select count(*) from public.flight_story_plan(md5('c')::uuid, 'standard', 1800000)),
    (select count(*) from public.flight_story_plan(md5('c')::uuid, 'standard', 7200000)),
    (select count(*) from public.flight_story_plan(md5('c')::uuid, 'standard', 2 * 86400000::bigint)),
    (select count(*) from public.flight_story_plan(md5('c')::uuid, 'standard', 8 * 86400000::bigint))),
  '3,2,3,4,5');
create table tst.plans as
  select t.id, b.mode, b.base, p.* from tst.ids t
  cross join (values ('express', 600000::bigint), ('standard', 1800000::bigint), ('standard', 7200000::bigint),
                     ('standard', 172800000::bigint), ('standard', 691200000::bigint)) b(mode, base)
  cross join lateral public.flight_story_plan(t.id, b.mode, b.base) p;
select tst.check('positions all inside 0.05..0.95',
  (select count(*)::text from tst.plans where at_progress < 0.05 or at_progress > 0.95), '0');
select tst.check('positions strictly increasing',
  (select count(*)::text from (select at_progress, lag(at_progress) over (partition by id, mode, base order by seq) prev
   from tst.plans) x where prev is not null and at_progress <= prev), '0');
select tst.check('tree only before 0.3', (select count(*)::text from tst.plans where event_type = 'tree' and at_progress >= 0.3), '0');
select tst.check('never the same moment twice in a row',
  (select count(*)::text from (select event_type, lag(event_type) over (partition by id, mode, base order by seq) prev
   from tst.plans) x where event_type = prev), '0');
select tst.check('Standard has no wind or rain (only real weather brings those)',
  (select count(*)::text from tst.plans where mode = 'standard' and event_type in ('wind', 'rain')), '0');
select tst.check('Standard draws from tree, bird, updraft',
  (select string_agg(distinct event_type, ',') from tst.plans where mode = 'standard'), 'bird,thermal,tree');
select tst.check('Express draws from all five',
  (select string_agg(distinct event_type, ',') from tst.plans where mode = 'express'), 'bird,rain,thermal,tree,wind');
select tst.check('wording variants 1-3, all used',
  (select string_agg(distinct variant::text, ',') from tst.plans), '1,2,3');

-- 3. MOMENTS APPEAR ONLY ONCE REACHED ---------------------------------------------------------
select set_config('tst.m1', tst.send(:A, :B), false);
select tst.check('A -> B sent', (select status from public.messages where id = current_setting('tst.m1')::uuid), 'in_flight');
select tst.check('new letter gets its flight state',
  (select (base_duration_ms = (select duration_ms from public.messages where id = current_setting('tst.m1')::uuid)
           and story_next_seq = 1 and story_next_at > now())::text
   from public.message_flight_state where message_id = current_setting('tst.m1')::uuid), 'true');
select tst.check('new letter: anchor at departure',
  tst.run('authenticated', :B, format($$select concat_ws('/', progress_anchor, coalesce(progress_anchor_at::text, 'null'))
    from public.visible_messages where id = %L$$, current_setting('tst.m1'))), '0/null');
select set_config('tst.at1', (select at_progress::text from public.flight_story_plan(current_setting('tst.m1')::uuid,
  'standard', tst.base(current_setting('tst.m1')::uuid)) where seq = 1), false);
select tst.set_progress(current_setting('tst.m1')::uuid, current_setting('tst.at1')::double precision - 0.01);
select tst.check('just before moment 1: log has only "departed"',
  tst.run('authenticated', :A, format($$select string_agg(event_type, ',') from public.get_flight_log(%L)$$, current_setting('tst.m1'))),
  'departed');
select tst.check('just before moment 1: nothing written ahead of the plane', tst.story_count(current_setting('tst.m1')::uuid), '0');
select tst.set_progress(current_setting('tst.m1')::uuid, current_setting('tst.at1')::double precision + 0.01);
select tst.check('just after moment 1: the recipient''s log shows it',
  tst.run('authenticated', :B, format($$select count(*)::text from public.get_flight_log(%L) where event_type <> 'departed'$$,
    current_setting('tst.m1'))), '1');
select tst.check('moment 1 is stamped when the plane passed it',
  (select (abs(extract(epoch from e.occurred_at - (m.departed_at + make_interval(secs => m.duration_ms / 1000.0
     * current_setting('tst.at1')::double precision)))) < 0.001)::text
   from public.flight_events e join public.messages m on m.id = e.message_id
   where e.message_id = current_setting('tst.m1')::uuid and e.story_seq = 1), 'true');
select tst.check('sender and recipient see identical logs',
  (tst.log(:A, current_setting('tst.m1')) = tst.log(:B, current_setting('tst.m1')))::text, 'true');
select tst.check('log never shows a moment ahead of the plane',
  (select (max(e.progress_at_trigger) <= public.flight_progress_at(m, now()))::text
   from public.flight_events e join public.messages m on m.id = e.message_id
   where e.message_id = current_setting('tst.m1')::uuid and e.story_seq is not null group by m.*), 'true');
select public.flight_story_reveal(current_setting('tst.m1')::uuid);
select public.flight_story_reveal(current_setting('tst.m1')::uuid);
select tst.run('authenticated', :A, format($$select count(*)::text from public.get_flight_log(%L)$$, current_setting('tst.m1')));
select tst.check('revealing again writes nothing twice', tst.story_count(current_setting('tst.m1')::uuid), '1');
select set_config('tst.m2', tst.send(:A, :B), false);
select tst.set_progress(current_setting('tst.m2')::uuid,
  (select at_progress + 0.01 from public.flight_story_plan(current_setting('tst.m2')::uuid, 'standard',
     tst.base(current_setting('tst.m2')::uuid)) where seq = 2));
select count(*) from public.sweep_landed_messages();
select tst.check('unwatched letter: the minute sweep writes the moments reached', tst.story_count(current_setting('tst.m2')::uuid), '2');
select tst.check('sweep: story moments do not land a letter early',
  (select status from public.messages where id = current_setting('tst.m2')::uuid), 'in_flight');

-- 4. LANDING -----------------------------------------------------------------------------------
select tst.check('before arrival: NOT_YET_LANDED',
  tst.run('authenticated', :B, format($$select (public.land_message(%L)).status$$, current_setting('tst.m1'))), 'ERROR: NOT_YET_LANDED');
select tst.check('flight_land_internal before arrival: nothing',
  coalesce((public.flight_land_internal(current_setting('tst.m1')::uuid)).status, 'null'), 'null');
select tst.set_progress(current_setting('tst.m1')::uuid, 1.001);
select tst.check('recipient lands it',
  tst.run('authenticated', :B, format($$select (public.land_message(%L)).status$$, current_setting('tst.m1'))), 'landed');
select tst.check('landing writes the rest of the story, in order, along the real flight',
  tst.story_check(current_setting('tst.m1')::uuid), 'ok');
select tst.check('exactly one landed event',
  (select count(*)::text from public.flight_events where message_id = current_setting('tst.m1')::uuid and event_type = 'landed'), '1');
select tst.check('landing again (sender): no new events',
  tst.run('authenticated', :A, format($$select (public.land_message(%L)).status || '/' || (select count(*) from public.flight_events
    where message_id = %L)$$, current_setting('tst.m1'), current_setting('tst.m1'))),
  'landed/' || (select count(*) from public.flight_events where message_id = current_setting('tst.m1')::uuid));
select tst.check('the race: the losing landing writes nothing',
  coalesce((public.flight_land_internal(current_setting('tst.m1')::uuid)).status, 'null'), 'null');
select count(*) from public.sweep_landed_messages();
select tst.check('sweep after landing: still one landed event',
  (select count(*)::text from public.flight_events where message_id = current_setting('tst.m1')::uuid and event_type = 'landed'), '1');
select tst.check('a second landed event is refused by the database',
  tst.run('postgres', null, format($$insert into public.flight_events (message_id, event_type) values (%L, 'landed') returning 'x'$$,
    current_setting('tst.m1'))), 'ERROR: duplicate key value violates unique constraint "flight_events_one_landed"');
select tst.set_progress(current_setting('tst.m2')::uuid, 1.001);
select tst.check('sweep lands an unwatched letter',
  (select count(*)::text from public.sweep_landed_messages() s where s.id = current_setting('tst.m2')::uuid), '1');
select tst.check('swept letter: full story, one landed event',
  tst.story_check(current_setting('tst.m2')::uuid) || '/' || (select count(*) from public.flight_events
    where message_id = current_setting('tst.m2')::uuid and event_type = 'landed'), 'ok/1');
select tst.check('L5 (overdue in the seed) landed by the sweep, story intact',
  (select status from public.messages where id = :L5) || '/' || tst.story_check(:L5), 'landed/ok');
select tst.check('landed log shows the whole story to the recipient',
  tst.run('authenticated', :B, format($$select count(*)::text from public.get_flight_log(%L)$$, current_setting('tst.m1'))),
  ((select count(*) from public.flight_story_plan(current_setting('tst.m1')::uuid, 'standard',
     tst.base(current_setting('tst.m1')::uuid))) + 2)::text);

-- 5. EXPRESS -----------------------------------------------------------------------------------
select set_config('tst.e1', tst.send(:D, :B, $$p_delivery_mode => 'express'$$), false);
select set_config('tst.e2', tst.send(:D, :B, $$p_delivery_mode => 'express'$$), false);
select tst.check('two Express letters sent',
  (select count(*)::text from public.messages where id in (current_setting('tst.e1')::uuid, current_setting('tst.e2')::uuid)
   and delivery_mode = 'express'), '2');
select tst.set_progress(current_setting('tst.e1')::uuid, 1.001);
select tst.set_progress(current_setting('tst.e2')::uuid, 1.001);
select count(*) from public.sweep_landed_messages();
select tst.check('Express: 3 moments each, timed along the flight',
  tst.story_check(current_setting('tst.e1')::uuid) || '/' || tst.story_check(current_setting('tst.e2')::uuid), 'ok/ok');
select tst.check('Express: the same story for sender and recipient',
  (tst.log(:D, current_setting('tst.e1')) = tst.log(:B, current_setting('tst.e1')))::text, 'true');

-- 6. HELD PLANES, BYSTANDERS, GRANTS ------------------------------------------------------------
select set_config('tst.h', tst.send(:S, :A), false);
select tst.check('stranger''s plane is held', (select state from public.message_holds where message_id = current_setting('tst.h')::uuid), 'held');
select tst.check('held: no route, so the flat timing',
  (select count(*)::text from public.message_routes where message_id = current_setting('tst.h')::uuid), '0');
select tst.check('held: recipient gets "message not found"',
  tst.run('authenticated', :A, format($$select count(*)::text from public.get_flight_log(%L)$$, current_setting('tst.h'))),
  'ERROR: message not found');
select tst.check('held: recipient sees no events',
  tst.run('authenticated', :A, format($$select count(*)::text from public.flight_events where message_id = %L$$, current_setting('tst.h'))), '0');
select tst.check('held: sender sees their own log',
  tst.run('authenticated', :S, format($$select string_agg(event_type, ',') from public.get_flight_log(%L)$$, current_setting('tst.h'))),
  'departed');
select tst.check('bystander: "message not found"',
  tst.run('authenticated', :X, format($$select count(*)::text from public.get_flight_log(%L)$$, current_setting('tst.m1'))),
  'ERROR: message not found');
select tst.check('unknown id: "message not found"',
  tst.run('authenticated', :A, $$select count(*)::text from public.get_flight_log(gen_random_uuid())$$), 'ERROR: message not found');
select tst.check('anon cannot call get_flight_log',
  tst.run('anon', null, format($$select count(*)::text from public.get_flight_log(%L)$$, current_setting('tst.m1'))),
  'ERROR: permission denied for function get_flight_log');
select tst.check('anon cannot read flight_events',
  tst.run('anon', null, $$select count(*)::text from public.flight_events$$), 'ERROR: permission denied for table flight_events');
select tst.check('client reads the listed flight_events columns',
  tst.run('authenticated', :A, format($$select count(*)::text from (select id, message_id, event_type, progress_at_trigger,
    occurred_at, detail, is_real_weather from public.flight_events where message_id = %L) x$$, current_setting('tst.m1'))),
  (select count(*)::text from public.flight_events where message_id = current_setting('tst.m1')::uuid));
select tst.check('client cannot read story_seq',
  tst.run('authenticated', :A, $$select count(story_seq)::text from public.flight_events$$), 'ERROR: permission denied for table flight_events');
select tst.check('select * on flight_events is refused (see the runbook)',
  tst.run('authenticated', :A, $$select count(*)::text from (select * from public.flight_events) x$$), 'ERROR: permission denied for table flight_events');
select tst.check('client cannot write flight_events',
  tst.run('authenticated', :A, format($$insert into public.flight_events (message_id, event_type) values (%L, 'bird') returning 'x'$$,
    current_setting('tst.m1'))), 'ERROR: permission denied for table flight_events');
select tst.check('client cannot delete flight_events',
  tst.run('authenticated', :A, $$delete from public.flight_events returning 'x'$$), 'ERROR: permission denied for table flight_events');
select tst.check('client cannot read message_flight_state',
  tst.run('authenticated', :A, $$select count(*)::text from public.message_flight_state$$), 'ERROR: permission denied for table message_flight_state');
select tst.check('client cannot read the story salt',
  tst.run('authenticated', :A, $$select story_salt from public.flight_timing_config$$), 'ERROR: permission denied for table flight_timing_config');
select tst.check('client cannot read route coordinates',
  tst.run('authenticated', :A, $$select count(origin_lat)::text from public.message_routes$$), 'ERROR: permission denied for table message_routes');
select tst.check('client cannot see the plan', tst.run('authenticated', :A,
  format($$select count(*)::text from public.flight_story_plan(%L, 'standard', 1000)$$, current_setting('tst.m1'))),
  'ERROR: permission denied for function flight_story_plan');
select tst.check('client cannot reveal', tst.run('authenticated', :A,
  format($$select public.flight_story_reveal(%L, 1)::text$$, current_setting('tst.m2'))), 'ERROR: permission denied for function flight_story_reveal');
select tst.check('client cannot call story_rand', tst.run('authenticated', :A,
  $$select public.story_rand('x', gen_random_uuid(), 1, 'at')::text$$), 'ERROR: permission denied for function story_rand');
select tst.check('client cannot call flight_story_next_at', tst.run('authenticated', :A,
  $$select public.flight_story_next_at(null::public.messages, 1::smallint, 1)::text$$), 'ERROR: permission denied for function flight_story_next_at');
select tst.check('client cannot land through the internal function', tst.run('authenticated', :A,
  format($$select (public.flight_land_internal(%L)).status$$, current_setting('tst.m2'))), 'ERROR: permission denied for function flight_land_internal');
select tst.check('client cannot call the timing helpers', tst.run('authenticated', :A,
  $$select public.flight_progress_at(null::public.messages, now())::text$$), 'ERROR: permission denied for function flight_progress_at');
select tst.check('client cannot call the sweep', tst.run('authenticated', :A,
  $$select count(*)::text from public.sweep_landed_messages()$$), 'ERROR: permission denied for function sweep_landed_messages');
select tst.check('anon cannot land', tst.run('anon', null,
  format($$select (public.land_message(%L)).status$$, current_setting('tst.m2'))), 'ERROR: permission denied for function land_message');

-- 7. TIMING MATHS --------------------------------------------------------------------------------
-- A made-up anchored flight: 0..100 s, re-anchored at 40% at t = 50 s, arriving at 110 s.
create table tst.fm as select jsonb_populate_record(m, jsonb_build_object('departed_at', '2026-01-01 00:00:00+00',
  'duration_ms', 110000, 'progress_anchor', 0.4, 'progress_anchor_at', '2026-01-01 00:00:50+00')) as m
  from public.messages m limit 1;
select tst.check('anchor: progress continuous at the anchor',
  (select public.flight_progress_at(m, '2026-01-01 00:00:50+00')::text from tst.fm), '0.4');
select tst.check('anchor: after it, (1 - a) over the rest of the flight',
  (select round(public.flight_progress_at(m, '2026-01-01 00:01:20+00')::numeric, 6)::text from tst.fm), '0.700000');
select tst.check('anchor: before it, interpolated from departure',
  (select round(public.flight_progress_at(m, '2026-01-01 00:00:25+00')::numeric, 6)::text from tst.fm), '0.200000');
select tst.check('anchor: arrival is departed_at + duration_ms',
  (select public.flight_arrival_at(m)::text from tst.fm), '2026-01-01 00:01:50+00');
select tst.check('anchor: progress 1 at and after arrival',
  (select public.flight_progress_at(m, '2026-01-01 00:01:50+00')::text || '/' || public.flight_progress_at(m, '2026-01-02 00:00:00+00')::text
   from tst.fm), '1/1');
select tst.check('anchor: time_at_progress inverts progress_at (both sides of the anchor)',
  (select (abs(extract(epoch from public.flight_time_at_progress(m, 0.2) - '2026-01-01 00:00:25+00'::timestamptz)) < 1e-6
       and abs(extract(epoch from public.flight_time_at_progress(m, 0.7) - '2026-01-01 00:01:20+00'::timestamptz)) < 1e-6)::text
   from tst.fm), 'true');
select tst.check('anchor: progress never decreases over the flight',
  (select count(*)::text from (select public.flight_progress_at(m, '2026-01-01 00:00:00+00'::timestamptz + make_interval(secs => s)) p,
     lag(public.flight_progress_at(m, '2026-01-01 00:00:00+00'::timestamptz + make_interval(secs => s))) over (order by s) prev
     from tst.fm, generate_series(-5, 120, 0.5) s) x where p < prev), '0');

-- 8. LOCK ORDER: MESSAGE FIRST, THEN ITS FLIGHT STATE -------------------------------------------
-- A real second session (dblink) runs each path while this session is in the
-- middle of a delay-style update, which (like PR 2's flight_add_delay_internal)
-- holds the MESSAGE row and then wants the STATE row. Under the old order (state
-- first) the other path would already hold the state row and wait for the
-- message: a deadlock. Message-first means it waits holding nothing, so this
-- session gets the state row at once, finishes, and then the other path runs.
-- The last case is a control: a state-first function does deadlock-block.
create extension if not exists dblink;
create function tst.conn() returns text language sql as $f$
  select format('host=%s port=%s dbname=%s user=postgres',
    split_part(current_setting('unix_socket_directories'), ',', 1), current_setting('port'), current_database()) $f$;
-- What the other session is waiting on ('Lock' while blocked on a row lock).
create function tst.b_wait() returns text language plpgsql as $f$
begin
  perform pg_stat_clear_snapshot();
  return (select coalesce(wait_event_type, 'none') from pg_stat_activity where pid = current_setting('tst.bpid')::int);
end $f$;
-- Try to take a row lock without waiting: 'got it' or 'blocked'.
create function tst.try_lock(p_what text, p_id uuid) returns text language plpgsql as $f$
begin
  if p_what = 'state' then
    perform 1 from public.message_flight_state where message_id = p_id for update nowait;
  else
    perform 1 from public.messages where id = p_id for update nowait;
  end if;
  return 'got it';
exception when lock_not_available then return 'blocked';
end $f$;
-- The control: the old, wrong order (state, then message).
create function tst.state_first(p_id uuid) returns text language plpgsql as $f$
begin
  perform 1 from public.message_flight_state where message_id = p_id for update;
  perform 1 from public.messages where id = p_id for update;
  return 'done';
end $f$;

select set_config('tst.k1', tst.send(:A, :B), false);
select tst.set_progress(current_setting('tst.k1')::uuid,
  (select at_progress + 0.01 from public.flight_story_plan(current_setting('tst.k1')::uuid, 'standard',
     tst.base(current_setting('tst.k1')::uuid)) where seq = 1));
select dblink_connect('b', tst.conn());
select dblink_exec('b', 'set request.jwt.claim.sub = ''bbbbbbbb-0000-0000-0000-000000000002''');
select set_config('tst.bpid', (select p::text from dblink('b', 'select pg_backend_pid()') t(p int)), false);
begin;
select id from public.messages where id = current_setting('tst.k1')::uuid for update;
select dblink_send_query('b', 'select count(*)::text from public.sweep_landed_messages()');
select pg_sleep(0.5);
select tst.check('lock order, the minute sweep: waits for the message row', tst.b_wait(), 'Lock');
select tst.check('lock order, the minute sweep: holds no state row meanwhile, so the delay gets it at once', tst.try_lock('state', current_setting('tst.k1')::uuid), 'got it');
commit;
select tst.check('lock order, the minute sweep: then finishes without error', (select (x is not null)::text from dblink_get_result('b') t(x text)), 'true');
select tst.check('lock order, the minute sweep: and wrote the moment reached', tst.story_count(current_setting('tst.k1')::uuid), '1');
select dblink_disconnect('b');

select set_config('tst.k2', tst.send(:A, :B), false);
select tst.set_progress(current_setting('tst.k2')::uuid,
  (select at_progress + 0.01 from public.flight_story_plan(current_setting('tst.k2')::uuid, 'standard',
     tst.base(current_setting('tst.k2')::uuid)) where seq = 1));
select dblink_connect('b', tst.conn());
select dblink_exec('b', 'set request.jwt.claim.sub = ''bbbbbbbb-0000-0000-0000-000000000002''');
select set_config('tst.bpid', (select p::text from dblink('b', 'select pg_backend_pid()') t(p int)), false);
begin;
select id from public.messages where id = current_setting('tst.k2')::uuid for update;
select dblink_send_query('b', 'select count(*)::text from public.get_flight_log(''' || current_setting('tst.k2') || ''')');
select pg_sleep(0.5);
select tst.check('lock order, get_flight_log (recipient opens Tracking): waits for the message row', tst.b_wait(), 'Lock');
select tst.check('lock order, get_flight_log (recipient opens Tracking): holds no state row meanwhile, so the delay gets it at once', tst.try_lock('state', current_setting('tst.k2')::uuid), 'got it');
commit;
select tst.check('lock order, get_flight_log (recipient opens Tracking): then finishes without error', (select (x is not null)::text from dblink_get_result('b') t(x text)), 'true');
select tst.check('lock order, get_flight_log (recipient opens Tracking): and wrote the moment reached', tst.story_count(current_setting('tst.k2')::uuid), '1');
select dblink_disconnect('b');

select set_config('tst.k3', tst.send(:A, :B), false);
select tst.set_progress(current_setting('tst.k3')::uuid,
  (select at_progress + 0.01 from public.flight_story_plan(current_setting('tst.k3')::uuid, 'standard',
     tst.base(current_setting('tst.k3')::uuid)) where seq = 1));
select dblink_connect('b', tst.conn());
select dblink_exec('b', 'set request.jwt.claim.sub = ''bbbbbbbb-0000-0000-0000-000000000002''');
select set_config('tst.bpid', (select p::text from dblink('b', 'select pg_backend_pid()') t(p int)), false);
begin;
select id from public.messages where id = current_setting('tst.k3')::uuid for update;
select dblink_send_query('b', 'select public.flight_story_reveal(''' || current_setting('tst.k3') || ''')::text');
select pg_sleep(0.5);
select tst.check('lock order, flight_story_reveal: waits for the message row', tst.b_wait(), 'Lock');
select tst.check('lock order, flight_story_reveal: holds no state row meanwhile, so the delay gets it at once', tst.try_lock('state', current_setting('tst.k3')::uuid), 'got it');
commit;
select tst.check('lock order, flight_story_reveal: then finishes without error', (select (x is not null)::text from dblink_get_result('b') t(x text)), 'true');
select tst.check('lock order, flight_story_reveal: and wrote the moment reached', tst.story_count(current_setting('tst.k3')::uuid), '1');
select dblink_disconnect('b');

select set_config('tst.k4', tst.send(:A, :B), false);
select tst.set_progress(current_setting('tst.k4')::uuid, 1.001);
select dblink_connect('b', tst.conn());
select dblink_exec('b', 'set request.jwt.claim.sub = ''bbbbbbbb-0000-0000-0000-000000000002''');
select set_config('tst.bpid', (select p::text from dblink('b', 'select pg_backend_pid()') t(p int)), false);
begin;
select id from public.messages where id = current_setting('tst.k4')::uuid for update;
select dblink_send_query('b', 'select (public.land_message(''' || current_setting('tst.k4') || ''')).status');
select pg_sleep(0.5);
select tst.check('lock order, land_message (recipient): waits for the message row', tst.b_wait(), 'Lock');
select tst.check('lock order, land_message (recipient): holds no state row meanwhile, so the delay gets it at once', tst.try_lock('state', current_setting('tst.k4')::uuid), 'got it');
commit;
select tst.check('lock order, land_message (recipient): then finishes without error', (select (x is not null)::text from dblink_get_result('b') t(x text)), 'true');
select tst.check('lock order, land_message (recipient): and landed it with its whole story', (select status from public.messages where id = current_setting('tst.k4')::uuid) || '/' || tst.story_check(current_setting('tst.k4')::uuid), 'landed/ok');
select dblink_disconnect('b');

select set_config('tst.k5', tst.send(:A, :B), false);
select tst.set_progress(current_setting('tst.k5')::uuid, 1.001);
select dblink_connect('b', tst.conn());
select dblink_exec('b', 'set request.jwt.claim.sub = ''bbbbbbbb-0000-0000-0000-000000000002''');
select set_config('tst.bpid', (select p::text from dblink('b', 'select pg_backend_pid()') t(p int)), false);
begin;
select id from public.messages where id = current_setting('tst.k5')::uuid for update;
select dblink_send_query('b', 'select (public.flight_land_internal(''' || current_setting('tst.k5') || ''')).status');
select pg_sleep(0.5);
select tst.check('lock order, flight_land_internal: waits for the message row', tst.b_wait(), 'Lock');
select tst.check('lock order, flight_land_internal: holds no state row meanwhile, so the delay gets it at once', tst.try_lock('state', current_setting('tst.k5')::uuid), 'got it');
commit;
select tst.check('lock order, flight_land_internal: then finishes without error', (select (x is not null)::text from dblink_get_result('b') t(x text)), 'true');
select tst.check('lock order, flight_land_internal: and landed it with its whole story', (select status from public.messages where id = current_setting('tst.k5')::uuid) || '/' || tst.story_check(current_setting('tst.k5')::uuid), 'landed/ok');
select dblink_disconnect('b');

select set_config('tst.k6', tst.send(:A, :B), false);
select tst.set_progress(current_setting('tst.k6')::uuid,
  (select at_progress + 0.01 from public.flight_story_plan(current_setting('tst.k6')::uuid, 'standard',
     tst.base(current_setting('tst.k6')::uuid)) where seq = 1));
select dblink_connect('b', tst.conn());
select dblink_exec('b', 'set request.jwt.claim.sub = ''bbbbbbbb-0000-0000-0000-000000000002''');
select set_config('tst.bpid', (select p::text from dblink('b', 'select pg_backend_pid()') t(p int)), false);
begin;
select id from public.messages where id = current_setting('tst.k6')::uuid for update;
select dblink_send_query('b', 'select tst.state_first(''' || current_setting('tst.k6') || ''')');
select pg_sleep(0.5);
select tst.check('lock order, control: a state-first function: waits for the message row', tst.b_wait(), 'Lock');
select tst.check('lock order, control: a state-first function: holds the state row while waiting (would deadlock)', tst.try_lock('state', current_setting('tst.k6')::uuid), 'blocked');
commit;
select tst.check('lock order, control: a state-first function: finishes once the message is free', (select x from dblink_get_result('b') t(x text)), 'done');
select dblink_disconnect('b');

\set QUIET off
select n, case when got is not distinct from expected then 'PASS' else 'FAIL' end as result, name, case when got is not distinct from expected then '' else 'got: ' || coalesce(got, '<null>') || '  expected: ' || coalesce(expected, '<null>') end as detail from tst.results order by n;
select count(*) filter (where got is not distinct from expected) as passed, count(*) filter (where got is distinct from expected) as failed from tst.results;
