-- before: 20261221120000_letter_stationery.sql
-- Letters as they exist before D6: handwriting saved with pen_color set to
-- the app's ink, typed letters with no pen colour, paper_style never set.
-- run.sh applies this just before the stationery migration, so
-- stationery_tests.sql can check the backfill.
insert into auth.users (id, phone) values
 ('5eed0000-0000-0000-0000-000000000001', '+501'),  -- O: wrote the old letters
 ('5eed0000-0000-0000-0000-000000000002', '+502');  -- P: received them
insert into public.messages
  (id, sender_id, recipient_id, content_type, content_text, content_strokes, pen_color, paper_style, duration_ms)
values
 ('01d00000-0000-0000-0000-000000000001', '5eed0000-0000-0000-0000-000000000001', '5eed0000-0000-0000-0000-000000000002',
  'typed', 'old typed', null, null, null, 300000),
 ('01d00000-0000-0000-0000-000000000002', '5eed0000-0000-0000-0000-000000000001', '5eed0000-0000-0000-0000-000000000002',
  'handwritten', null, '{"width":300,"height":200,"strokes":[]}', '#2C3A4A', null, 300000),
 ('01d00000-0000-0000-0000-000000000003', '5eed0000-0000-0000-0000-000000000001', '5eed0000-0000-0000-0000-000000000002',
  'typed', 'odd paper', null, null, 'parchment', 300000),
 ('01d00000-0000-0000-0000-000000000004', '5eed0000-0000-0000-0000-000000000001', '5eed0000-0000-0000-0000-000000000002',
  'handwritten', null, '{"width":300,"height":200,"strokes":[]}', '#FF0000', null, 300000);
