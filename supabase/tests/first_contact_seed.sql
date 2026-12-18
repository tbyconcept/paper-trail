-- before: 20261219120000_first_contact.sql
-- Data as it could exist before first contact (D3a): planes between people
-- who never added each other, and old-style contact rows. run.sh applies
-- this just before that migration, so first_contact_tests.sql can check
-- the grandfathering.
insert into auth.users (id, phone) values
 ('11111111-0000-0000-0000-000000000011', '+11'),  -- P: sent Q two planes, no contacts
 ('22222222-0000-0000-0000-000000000022', '+22'),  -- Q
 ('33333333-0000-0000-0000-000000000033', '+33'),  -- R: had S as a device contact, sent S a plane
 ('44444444-0000-0000-0000-000000000044', '+44'),  -- S
 ('55555555-0000-0000-0000-000000000055', '+55'),  -- U: had V as a contact, no planes
 ('66666666-0000-0000-0000-000000000066', '+66');  -- V
insert into public.contacts (user_id, contact_user_id, source) values
 ('33333333-0000-0000-0000-000000000033', '44444444-0000-0000-0000-000000000044', 'device'),
 ('55555555-0000-0000-0000-000000000055', '66666666-0000-0000-0000-000000000066', 'manual');
insert into public.messages (sender_id, recipient_id, content_type, content_text, duration_ms) values
 ('11111111-0000-0000-0000-000000000011', '22222222-0000-0000-0000-000000000022', 'typed', 'old 1', 60000),
 ('11111111-0000-0000-0000-000000000011', '22222222-0000-0000-0000-000000000022', 'typed', 'old 2', 60000),
 ('33333333-0000-0000-0000-000000000033', '44444444-0000-0000-0000-000000000044', 'typed', 'old 3', 60000);
