-- D3a (first contact: Accept / Block) tests. Run with supabase/tests/run.sh.
-- first_contact_seed.sql runs just before the first-contact migration, so
-- section 0 can check that existing pairs were grandfathered.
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
-- How many of p_from's planes to p_to the caller p_as can see, as a client.
create function tst.visible(p_as uuid, p_from uuid, p_to uuid) returns text language sql as $f$
  select tst.run('authenticated', p_as,
    format($q$select count(*)::text from public.messages where sender_id = %L and recipient_id = %L$q$, p_from, p_to));
$f$;
create function tst.contact(p_user uuid, p_other uuid) returns text language sql as $f$
  select coalesce((select status || '/' || source from public.contacts
                   where user_id = p_user and contact_user_id = p_other), '<none>');
$f$;
create function tst.hellos(p_as uuid) returns text language sql as $f$
  select tst.run('authenticated', p_as,
    $q$select coalesce(string_agg(handle, ',' order by handle), '') from public.list_hellos()$q$);
$f$;
create function tst.reset_caps() returns void language sql as $f$ delete from public.send_limits $f$;

insert into auth.users (id, phone) values
 ('aaaaaaaa-0000-0000-0000-000000000001', '+1'),  -- A: recipient (Toronto)
 ('bbbbbbbb-0000-0000-0000-000000000002', '+2'),  -- B: stranger (New York); later blocked while waiting
 ('cccccccc-0000-0000-0000-000000000003', '+3'),  -- C: in A's contacts already
 ('dddddddd-0000-0000-0000-000000000004', '+4'),  -- D: stranger A accepts, later blocks
 ('eeeeeeee-0000-0000-0000-000000000005', '+5'),  -- E: blocked by A before ever writing
 ('ffffffff-0000-0000-0000-000000000006', '+6'),  -- G: writes first; A replies instead of tapping Accept
 ('99999999-0000-0000-0000-000000000009', '+9');  -- X: bystander
update public.users set handle = 'a' where id = 'aaaaaaaa-0000-0000-0000-000000000001';
update public.users set handle = 'b' where id = 'bbbbbbbb-0000-0000-0000-000000000002';
update public.users set handle = 'c' where id = 'cccccccc-0000-0000-0000-000000000003';
update public.users set handle = 'd' where id = 'dddddddd-0000-0000-0000-000000000004';
update public.users set handle = 'e' where id = 'eeeeeeee-0000-0000-0000-000000000005';
update public.users set handle = 'g' where id = 'ffffffff-0000-0000-0000-000000000006';
update public.users set handle = 'x' where id = '99999999-0000-0000-0000-000000000009';

\set A '''aaaaaaaa-0000-0000-0000-000000000001'''
\set B '''bbbbbbbb-0000-0000-0000-000000000002'''
\set C '''cccccccc-0000-0000-0000-000000000003'''
\set D '''dddddddd-0000-0000-0000-000000000004'''
\set E '''eeeeeeee-0000-0000-0000-000000000005'''
\set G '''ffffffff-0000-0000-0000-000000000006'''
\set X '''99999999-0000-0000-0000-000000000009'''

select tst.run('authenticated', :A, $$select public.set_home_city(6167865, 'Toronto', 'Ontario', 'Canada', 'CA', 43.70011, -79.4163)::text$$);
select tst.run('authenticated', :B, $$select public.set_home_city(5128581, 'New York', 'New York', 'United States', 'US', 40.71427, -74.00597)::text$$);
select tst.run('authenticated', :D, $$select public.set_home_city(5128581, 'New York', 'New York', 'United States', 'US', 40.71427, -74.00597)::text$$);
update public.users set location_visibility = 'city' where id = 'aaaaaaaa-0000-0000-0000-000000000001';

-- 0. Grandfather: pairs from before the migration (first_contact_seed.sql)
\set P '''11111111-0000-0000-0000-000000000011'''
\set Q '''22222222-0000-0000-0000-000000000022'''
\set R '''33333333-0000-0000-0000-000000000033'''
\set S '''44444444-0000-0000-0000-000000000044'''
\set U '''55555555-0000-0000-0000-000000000055'''
\set V '''66666666-0000-0000-0000-000000000066'''
select tst.check('grandfather: recipient Q has sender P (accepted/accepted)', tst.contact(:Q, :P), 'accepted/accepted');
select tst.check('grandfather: sender P has recipient Q (accepted/manual)', tst.contact(:P, :Q), 'accepted/manual');
select tst.check('grandfather: two planes P->Q still one row each way', (select count(*)::text from public.contacts where (user_id, contact_user_id) in ((:P::uuid, :Q::uuid), (:Q::uuid, :P::uuid))), '2');
select tst.check('grandfather: R''s existing device row kept as is', tst.contact(:R, :S), 'accepted/device');
select tst.check('grandfather: S gets R (accepted/accepted)', tst.contact(:S, :R), 'accepted/accepted');
select tst.check('grandfather: contact without planes backfilled accepted', tst.contact(:U, :V), 'accepted/manual');
select tst.check('grandfather: no reverse row without a plane', tst.contact(:V, :U), '<none>');
select tst.check('grandfather: old planes have no holds', (select count(*)::text from public.message_holds), '0');
select tst.check('grandfather: Q still reads P''s old planes', tst.visible(:Q, :P, :Q), '2');
select tst.check('grandfather: P -> Q now delivered directly', tst.send(:P, :Q), 'sent');
select tst.check('grandfather: Q -> P (reverse) delivered directly', tst.send(:Q, :P) || '/' || tst.visible(:P, :Q, :P), 'sent/1');
select tst.check('grandfather: still no holds', (select count(*)::text from public.message_holds), '0');

-- 1. Lock-down: contacts and holds are server-written only
select tst.check('client cannot insert a contact row directly', tst.run('authenticated', :B, format($$insert into public.contacts (user_id, contact_user_id, source) values (%L, %L, 'manual') returning 'x'$$, :B, :A)), 'ERROR: permission denied for table contacts');
select tst.check('client cannot update a contact status directly', tst.run('authenticated', :A, $$update public.contacts set status = 'accepted' returning 'x'$$), 'ERROR: permission denied for table contacts');
select tst.check('client cannot delete contact rows directly', tst.run('authenticated', :A, $$delete from public.contacts returning 'x'$$), 'ERROR: permission denied for table contacts');
select tst.check('client cannot read message_holds', tst.run('authenticated', :A, $$select count(*)::text from public.message_holds$$), 'ERROR: permission denied for table message_holds');
select tst.check('client cannot call contact_accept_internal', tst.run('authenticated', :A, format($$select public.contact_accept_internal(%L, %L)::text$$, :A, :B)), 'ERROR: permission denied for function contact_accept_internal');
select tst.check('client cannot call has_accepted', tst.run('authenticated', :A, format($$select public.has_accepted(%L, %L)::text$$, :A, :B)), 'ERROR: permission denied for function has_accepted');
select tst.check('anon cannot call list_hellos', tst.run('anon', null, $$select count(*)::text from public.list_hellos()$$), 'ERROR: permission denied for function list_hellos');
select tst.check('anon cannot call block_contact', tst.run('anon', null, format($$select public.block_contact(%L)::text$$, :A)), 'ERROR: permission denied for function block_contact');
select tst.check('source check allows accepted', tst.run('postgres', null, format($$insert into public.contacts (user_id, contact_user_id, source, status) values (%L, %L, 'bogus', 'accepted') returning 'x'$$, :X, :A)), 'ERROR: new row for relation "contacts" violates check constraint "contacts_source_check"');

-- 2. Existing contacts: delivered normally
select tst.check('A adds C (add_contact)', tst.run('authenticated', :A, format($$select public.add_contact(%L)::text$$, :C)), '');
select tst.check('A''s row for C', tst.contact(:A, :C), 'accepted/manual');
select tst.check('C -> A sends', tst.send(:C, :A), 'sent');
select tst.check('A can read C''s plane', tst.visible(:A, :C, :A), '1');
select tst.check('C''s plane has no hold', (select count(*)::text from public.message_holds where sender_id = :C), '0');
select tst.check('C now has A as a contact (sender auto-add)', tst.contact(:C, :A), 'accepted/manual');

-- 3. A stranger's first plane is held as a hello
select tst.check('B -> A (stranger) sends', tst.send(:B, :A, 'secret words'), 'sent');
select tst.check('hold is held', (select state from public.message_holds where sender_id = :B and recipient_id = :A), 'held');
select tst.check('A''s row for B is pending', tst.contact(:A, :B), 'pending/accepted');
select tst.check('B''s row for A (auto-added)', tst.contact(:B, :A), 'accepted/manual');
select tst.check('A cannot see the held row', tst.visible(:A, :B, :A), '0');
select tst.check('A cannot read its text by id either', tst.run('authenticated', :A, format($$select coalesce(string_agg(content_text, ','), '') from public.visible_messages where id = %L$$, (select message_id from public.message_holds where sender_id = :B))), '');
select tst.check('A cannot see its flight events', tst.run('authenticated', :A, format($$select count(*)::text from public.flight_events where message_id = %L$$, (select message_id from public.message_holds where sender_id = :B))), '0');
select tst.check('A: get_flight_view -> not found', tst.run('authenticated', :A, format($$select row(v.*)::text from public.get_flight_view(%L) v$$, (select message_id from public.message_holds where sender_id = :B))), 'ERROR: message not found');
select tst.check('A: land_message -> not found', tst.run('authenticated', :A, format($$select (public.land_message(%L)).status$$, (select message_id from public.message_holds where sender_id = :B))), 'ERROR: message not found');
select tst.check('A sees the hello: handle only', tst.hellos(:A), 'b');
select tst.check('hello columns: no id, no content, no place', (select pg_get_function_result('public.list_hellos()'::regprocedure)), 'TABLE(sender_id uuid, handle text, display_name text, departed_at timestamp with time zone, arrives_at timestamp with time zone)');
select tst.check('hello arrives_at = departed + duration', tst.run('authenticated', :A, format($$select (arrives_at = %L::timestamptz)::text from public.list_hellos()$$, (select departed_at + make_interval(secs => duration_ms / 1000.0) from public.messages where sender_id = :B))), 'true');
select tst.check('bystander X sees no hellos', tst.hellos(:X), '');
select tst.check('B (sender) still sees its plane', tst.visible(:B, :B, :A), '1');
select tst.check('B is_held_for_caller on own plane -> false', tst.run('authenticated', :B, format($$select public.is_held_for_caller(%L)::text$$, (select message_id from public.message_holds where sender_id = :B))), 'false');
select tst.check('stranger plane: default distance, no route', (select (m.duration_ms = round(public.flight_base_duration_sec(500, 'standard') * (1 + public.flight_offset_fraction(:B, :A, 5128581)) * 1000))::text || '/' || (select count(*) from public.message_routes r where r.message_id = m.id)::text from public.messages m where sender_id = :B), 'true/0');
select tst.check('B sees A as hidden, no heading', tst.run('authenticated', :B, format($$select row(v.visibility, v.place_label, v.heading)::text from public.get_flight_view(%L) v$$, (select message_id from public.message_holds where sender_id = :B))), '(hidden,,)');

-- 4. One waiting plane per stranger
select tst.reset_caps();
select tst.check('second B -> A refused', tst.send(:B, :A), 'ERROR: FIRST_PLANE_WAITING');
select tst.check('refused send cost nothing', (select count(*)::text from public.send_limits where user_id = :B), '0');
select tst.check('still exactly one held plane', (select count(*)::text from public.message_holds where sender_id = :B and recipient_id = :A), '1');
select tst.check('unique index backstop', tst.run('postgres', null, format($$insert into public.message_holds (message_id, sender_id, recipient_id, state) values ((select id from public.messages where sender_id = %L), %L, %L, 'held') returning 'x'$$, :C, :B, :A)), 'ERROR: duplicate key value violates unique constraint "message_holds_one_waiting_idx"');

-- 5. Block while waiting: looks like a hello never answered
create table tst.snap as select tst.run('authenticated', :B, $$select string_agg(row(m.*)::text, ';') from public.messages m$$) as rows,
  tst.run('authenticated', :B, format($$select row(v.*)::text from public.get_flight_view(%L) v$$, (select message_id from public.message_holds where sender_id = :B))) as fv;
select tst.check('A blocks B', tst.run('authenticated', :A, format($$select public.block_contact(%L)::text$$, :B)), '');
select tst.check('A''s row for B is blocked', tst.contact(:A, :B), 'blocked/accepted');
select tst.check('B''s plane now blocked', (select state from public.message_holds where sender_id = :B), 'blocked');
select tst.check('A''s hellos now empty', tst.hellos(:A), '');
select tst.check('A still cannot see it', tst.visible(:A, :B, :A), '0');
select tst.check('B: its rows look the same after the block', (select (tst.run('authenticated', :B, $$select string_agg(row(m.*)::text, ';') from public.messages m$$) = rows)::text from tst.snap), 'true');
select tst.check('B: flight view the same after the block', (select (tst.run('authenticated', :B, format($$select row(v.*)::text from public.get_flight_view(%L) v$$, (select message_id from public.message_holds where sender_id = :B))) = fv)::text from tst.snap), 'true');
select tst.check('blocked B: same error as while waiting', tst.send(:B, :A), 'ERROR: FIRST_PLANE_WAITING');
select tst.check('accept_contact on a blocked user refused', tst.run('authenticated', :A, format($$select public.accept_contact(%L)::text$$, :B)), 'ERROR: BLOCKED');
select tst.check('add_contact on a blocked user refused', tst.run('authenticated', :A, format($$select public.add_contact(%L)::text$$, :B)), 'ERROR: BLOCKED');
select tst.check('A sees B in list_blocked', tst.run('authenticated', :A, $$select string_agg(handle, ',') from public.list_blocked()$$), 'b');
select tst.check('A sending to B (whom A blocked) refused', tst.send(:A, :B), 'ERROR: RECIPIENT_BLOCKED_BY_YOU');

-- 6. Accept
select tst.reset_caps();
select tst.check('D -> A hello', tst.send(:D, :A, 'hello from D'), 'sent');
select tst.check('accept with nothing waiting refused', tst.run('authenticated', :A, format($$select public.accept_contact(%L)::text$$, :X)), 'ERROR: NOTHING_TO_ACCEPT');
select tst.check('A accepts D', tst.run('authenticated', :A, format($$select public.accept_contact(%L)::text$$, :D)), '');
select tst.check('A''s row for D accepted (source accepted)', tst.contact(:A, :D), 'accepted/accepted');
select tst.check('D''s hello delivered: A sees the plane', tst.run('authenticated', :A, format($$select count(*)::text from public.visible_messages where sender_id = %L$$, :D)), '1');
-- D6: the letter itself stays sealed until it lands.
select tst.check('D''s hello delivered: sealed while it flies', tst.run('authenticated', :A, format($$select coalesce(content_text, 'sealed') from public.visible_messages where sender_id = %L$$, :D)), 'sealed');
update public.messages set departed_at = now() - interval '60 days' where sender_id = :D and recipient_id = :A;
select tst.check('D''s hello delivered: A can read it once landed', tst.run('authenticated', :A, format($$select content_text from public.visible_messages where sender_id = %L$$, :D)), 'hello from D');
select tst.check('A can see its flight events now', tst.run('authenticated', :A, format($$select count(*)::text from public.flight_events e join public.messages m on m.id = e.message_id where m.sender_id = %L$$, :D)), '1');
select tst.check('accept again is a no-op', tst.run('authenticated', :A, format($$select public.accept_contact(%L)::text$$, :D)), '');
select tst.check('D''s next plane arrives directly', tst.send(:D, :A), 'sent');
select tst.check('A sees both of D''s planes', tst.visible(:A, :D, :A), '2');
select tst.check('accepted D: real route on the new plane', (select count(*)::text from public.message_routes r join public.messages m on m.id = r.message_id where m.sender_id = :D), '1');
select tst.check('D now sees A''s city', tst.run('authenticated', :D, format($$select row(v.visibility, v.place_label)::text from public.get_flight_view(%L) v$$, (select id from public.messages where sender_id = :D order by departed_at desc limit 1))), '(city,"Toronto, Canada")');

-- 7. Accepted, then blocked: planes keep "arriving", never delivered
select tst.reset_caps();
select tst.check('A blocks D', tst.run('authenticated', :A, format($$select public.block_contact(%L)::text$$, :D)), '');
select tst.check('D can still send (not refused)', tst.send(:D, :A, 'after block'), 'sent');
select tst.check('A does not see the new plane', tst.visible(:A, :D, :A), '2');
select tst.check('new plane held as blocked', (select h.state from public.message_holds h join public.messages m on m.id = h.message_id where m.content_text = 'after block'), 'blocked');
select tst.check('blocked-after-accept keeps the real route', (select count(*)::text from public.message_routes r join public.messages m on m.id = r.message_id where m.content_text = 'after block'), '1');
select tst.check('D sees A as hidden on every plane', tst.run('authenticated', :D, format($$select string_agg(distinct v.visibility, ',') from public.messages m, lateral public.get_flight_view(m.id) v where m.sender_id = %L$$, :D)), 'hidden');
select tst.check('D sending again: still not refused', tst.send(:D, :A), 'sent');

-- 8. Unblock: the next plane is a new hello
select tst.reset_caps();
select tst.check('A unblocks B', tst.run('authenticated', :A, format($$select public.unblock_contact(%L)::text$$, :B)), '');
select tst.check('A''s row for B removed', tst.contact(:A, :B), '<none>');
select tst.check('B can send again', tst.send(:B, :A, 'second try'), 'sent');
select tst.check('it is a new hello', tst.hellos(:A), 'b');
select tst.check('the plane sent before the block stays hidden after accept', (select tst.run('authenticated', :A, format($$select public.accept_contact(%L)::text$$, :B)) || '/' || tst.run('authenticated', :A, format($$select string_agg(id::text, ',') from public.visible_messages where sender_id = %L$$, :B))), (select '/' || id::text from public.messages where content_text = 'second try'));

-- 9. Blocked before ever writing
select tst.check('A blocks E (never wrote)', tst.run('authenticated', :A, format($$select public.block_contact(%L)::text$$, :E)), '');
select tst.check('E''s first plane: "sent"', tst.send(:E, :A), 'sent');
select tst.check('A never sees it', tst.visible(:A, :E, :A), '0');
select tst.check('E''s second: same as an unanswered hello', tst.send(:E, :A), 'ERROR: FIRST_PLANE_WAITING');

-- 10. Writing back counts as accepting
select tst.reset_caps();
select tst.check('G -> A hello', tst.send(:G, :A, 'from G'), 'sent');
select tst.check('A -> G (reply)', tst.send(:A, :G), 'sent');
select tst.check('A''s row for G accepted', tst.contact(:A, :G), 'accepted/accepted');
select tst.check('G''s hello delivered to A', tst.visible(:A, :G, :A), '1');
select tst.check('A''s reply delivered to G (G wrote first)', tst.visible(:G, :A, :G), '1');

-- 11. add_contact accepts a waiting hello; bad input
select tst.check('X -> A hello', tst.send(:X, :A), 'sent');
select tst.check('A add_contact(X) on a waiting hello', tst.run('authenticated', :A, format($$select public.add_contact(%L)::text$$, :X)), '');
select tst.check('X''s hello is now delivered to A', tst.visible(:A, :X, :A), '1');
select tst.check('A''s row for X accepted', tst.contact(:A, :X), 'accepted/accepted');
select tst.check('add_contact rejects source accepted', tst.run('authenticated', :C, format($$select public.add_contact(%L, 'accepted')::text$$, :X)), 'ERROR: INVALID_SOURCE');
select tst.check('cannot add yourself', tst.run('authenticated', :C, format($$select public.add_contact(%L)::text$$, :C)), 'ERROR: cannot add yourself');

-- 12. Sending to yourself
select tst.reset_caps();
select tst.check('contacts still refuses a self row', tst.run('postgres', null, format($$insert into public.contacts (user_id, contact_user_id, source, status) values (%L, %L, 'manual', 'accepted') returning 'x'$$, :A, :A)), 'ERROR: new row for relation "contacts" violates check constraint "contacts_check"');
select tst.check('messages no longer refuses self-sends', (select count(*)::text from pg_constraint where conname = 'messages_check'), '0');
select tst.check('A -> A sends', tst.send(:A, :A, 'note to self'), 'sent');
select tst.check('self-send counted like any send', (select free_sends_used::text from public.send_limits where user_id = :A), '1');
select tst.check('A can read it', tst.run('authenticated', :A, format($$select content_text from public.visible_messages where sender_id = %L and recipient_id = %L$$, :A, :A)), 'note to self');
select tst.check('self-send: no hold', (select count(*)::text from public.message_holds where sender_id = :A and recipient_id = :A), '0');
select tst.check('self-send: no contact rows', (select count(*)::text from public.contacts where user_id = :A and contact_user_id = :A), '0');
select tst.check('self-send: real route, distance 0', (select r.distance_miles::text from public.message_routes r join public.messages m on m.id = r.message_id where m.sender_id = :A and m.recipient_id = :A), '0');
select tst.check('self-send: same-city timing (5-minute floor ± offset)', (select (m.duration_ms = round(300 * (1 + public.flight_offset_fraction(:A, :A, 6167865)) * 1000))::text from public.messages m where m.sender_id = :A and m.recipient_id = :A), 'true');
select tst.check('self-send: flight view uses own visibility (city)', tst.run('authenticated', :A, format($$select row(v.*)::text from public.get_flight_view(%L) v$$, (select id from public.messages where sender_id = :A and recipient_id = :A))), '(recipient,city,"Toronto, Canada",,0,nearest_10)');
select tst.check('self-send again: not refused', tst.send(:A, :A), 'sent');
select tst.check('self-send 3rd', tst.send(:A, :A), 'sent');
select tst.check('self-send: send cap still applies', tst.send(:A, :A), 'ERROR: SEND_LIMIT_EXCEEDED');
select tst.reset_caps();
update public.users set location_visibility = 'hidden' where id = 'cccccccc-0000-0000-0000-000000000003';
select tst.check('C -> C with no home city sends', tst.send(:C, :C), 'sent');
select tst.check('C self-send: hidden setting, no city -> hidden', tst.run('authenticated', :C, format($$select row(v.visibility, v.place_label)::text from public.get_flight_view(%L) v$$, (select id from public.messages where sender_id = :C and recipient_id = :C))), '(hidden,)');
update public.users set location_visibility = 'precise' where id = 'cccccccc-0000-0000-0000-000000000003';
select tst.check('C self-send: own setting changes it (precise, no city)', tst.run('authenticated', :C, format($$select v.visibility from public.get_flight_view(%L) v$$, (select id from public.messages where sender_id = :C and recipient_id = :C))), 'precise');

\set QUIET off
select n, case when got = expected then 'PASS' else 'FAIL' end as result, name, case when got = expected then '' else 'got: ' || got || '  expected: ' || expected end as detail from tst.results order by n;
select count(*) filter (where got = expected) as passed, count(*) filter (where got <> expected) as failed from tst.results;
