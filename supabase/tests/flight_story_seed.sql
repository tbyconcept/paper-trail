-- before: 20261222120000_flight_story_and_progress_anchor.sql
-- Letters as they exist before step 9, so flight_story_tests.sql can check
-- the backfill: landed letters (one with the duplicate 'landed' event the old
-- land_message could write), an in-flight letter, and one past its arrival
-- that nobody has landed yet. run.sh applies this just before the migration.
insert into auth.users (id, phone) values
 ('5eed0000-0000-0000-0000-00000000000a', '+601'),  -- O: wrote them
 ('5eed0000-0000-0000-0000-00000000000b', '+602');  -- P: received them

insert into public.messages
  (id, sender_id, recipient_id, content_type, content_text, departed_at, duration_ms, status, landed_at, delivery_mode)
values
 -- L1: Standard, 3 days, landed a minute late, two 'landed' events.
 ('1a000000-0000-0000-0000-000000000001', '5eed0000-0000-0000-0000-00000000000a', '5eed0000-0000-0000-0000-00000000000b',
  'typed', 'three days', now() - interval '10 days', 259200000, 'landed', now() - interval '7 days' + interval '1 minute', 'standard'),
 -- L2: Express, 5 minutes, landed.
 ('1a000000-0000-0000-0000-000000000002', '5eed0000-0000-0000-0000-00000000000a', '5eed0000-0000-0000-0000-00000000000b',
  'typed', 'express', now() - interval '1 hour', 300000, 'landed', now() - interval '55 minutes', 'express'),
 -- L3: Standard, 10 days, landed (the 5-moment band).
 ('1a000000-0000-0000-0000-000000000003', '5eed0000-0000-0000-0000-00000000000a', '5eed0000-0000-0000-0000-00000000000b',
  'typed', 'ten days', now() - interval '30 days', 864000000, 'landed', now() - interval '20 days', 'standard'),
 -- L4: Standard, 8 days, 2 days into its flight.
 ('1a000000-0000-0000-0000-000000000004', '5eed0000-0000-0000-0000-00000000000a', '5eed0000-0000-0000-0000-00000000000b',
  'typed', 'in flight', now() - interval '2 days', 691200000, 'in_flight', null, 'standard'),
 -- L5: Standard, 1 hour, arrived 10 minutes ago, not landed yet.
 ('1a000000-0000-0000-0000-000000000005', '5eed0000-0000-0000-0000-00000000000a', '5eed0000-0000-0000-0000-00000000000b',
  'typed', 'overdue', now() - interval '70 minutes', 3600000, 'in_flight', null, 'standard');

insert into public.flight_events (message_id, event_type, progress_at_trigger, occurred_at)
select id, 'departed', 0, departed_at from public.messages where id::text like '1a000000-%';
insert into public.flight_events (message_id, event_type, progress_at_trigger, occurred_at)
select id, 'landed', 1, landed_at from public.messages where id::text like '1a000000-%' and status = 'landed';
-- The duplicate, written a second later by the losing side of the race.
insert into public.flight_events (message_id, event_type, progress_at_trigger, occurred_at)
select id, 'landed', 1, landed_at + interval '1 second' from public.messages
where id = '1a000000-0000-0000-0000-000000000001';
