-- D6 (PR 1) letter stationery tests. Run with supabase/tests/run.sh.
-- stationery_seed.sql runs just before the stationery migration, so
-- section 1 can check the backfill of old letters.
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
create function tst.reset_caps() returns void language sql as $f$ delete from public.send_limits $f$;
-- Send as p_from with extra named arguments (e.g. $$p_fold => 'stunt'$$),
-- after clearing today's caps. The new message id, or the error text.
create function tst.send(p_from uuid, p_to uuid, p_type text, p_args text default '') returns text
language plpgsql as $f$
begin
  perform tst.reset_caps();
  return tst.run('authenticated', p_from, format(
    $q$select (public.send_message(p_recipient_id => %L, p_content_type => %L, p_content_text => %L, p_content_strokes => %L%s)).id::text$q$,
    p_to, p_type,
    case when p_type = 'typed' then 'secret words' end,
    case when p_type = 'handwritten' then '{"width":300,"height":200,"strokes":[{"points":[{"x":1,"y":2}]}]}' end,
    case when p_args = '' then '' else ', ' || p_args end));
end $f$;
-- One stored stationery value, read as postgres.
create function tst.col(p_id text, p_col text) returns text language plpgsql as $f$
declare r text;
begin
  if p_id !~ '^[0-9a-f-]{36}$' then return p_id; end if;  -- an error from tst.send
  execute format('select %I::text from public.messages where id = %L', p_col, p_id) into r;
  return coalesce(r, '<null>');
end $f$;
-- pen/ink/paper/fold of a message, as postgres.
create function tst.style(p_id text) returns text language sql as $f$
  select case when p_id !~ '^[0-9a-f-]{36}$' then p_id
    else (select concat_ws('/', coalesce(pen_style, '-'), ink_color, paper_style, fold)
          from public.messages where id = p_id::uuid) end;
$f$;
-- Every row any table holds, for "nothing was written" checks.
create function tst.footprint() returns text language sql as $f$
  select concat_ws(',',
    (select count(*) from public.messages), (select count(*) from public.message_holds),
    (select count(*) from public.contacts), (select count(*) from public.message_routes),
    (select count(*) from public.flight_events), (select count(*) from public.send_limits));
$f$;

insert into auth.users (id, phone) values
 ('aaaaaaaa-0000-0000-0000-000000000001', '+1'),  -- A: writes letters (normal account)
 ('bbbbbbbb-0000-0000-0000-000000000002', '+2'),  -- B: A's accepted contact
 ('dddddddd-0000-0000-0000-000000000004', '+4'),  -- D: dev tester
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

-- A and B have accepted each other, so their planes are delivered.
select tst.run('authenticated', :A, format($$select public.add_contact(%L)::text$$, :B));
select tst.run('authenticated', :B, format($$select public.add_contact(%L)::text$$, :A));
select tst.run('authenticated', :D, format($$select public.add_contact(%L)::text$$, :B));
select tst.run('authenticated', :B, format($$select public.add_contact(%L)::text$$, :D));

-- 1. Backfill of letters written before D6 ---------------------------------------------
select tst.check('old typed letter: no pen, Ink black, Plain, Dart', tst.style('01d00000-0000-0000-0000-000000000001'), '-/black/plain/dart');
select tst.check('old handwritten letter: Ballpoint, Ink black, Plain, Dart', tst.style('01d00000-0000-0000-0000-000000000002'), 'ballpoint/black/plain/dart');
select tst.check('unknown old paper becomes Plain', tst.style('01d00000-0000-0000-0000-000000000003'), '-/black/plain/dart');
select tst.check('any old pen colour becomes Ink black', tst.style('01d00000-0000-0000-0000-000000000004'), 'ballpoint/black/plain/dart');
select tst.check('old letters keep their content', (select content_text from public.messages where id = '01d00000-0000-0000-0000-000000000001'), 'old typed');
select tst.check('pen_color column is gone', (select count(*)::text from information_schema.columns where table_schema = 'public' and table_name = 'messages' and column_name = 'pen_color'), '0');
select tst.check('paper_style is required, default plain', (select is_nullable || '/' || column_default from information_schema.columns where table_schema = 'public' and table_name = 'messages' and column_name = 'paper_style'), 'NO/''plain''::text');

-- 2. Nothing still mentions pen_color or the old send_message ---------------------------
select tst.check('no function body mentions pen_color', (select coalesce(string_agg(n.nspname || '.' || p.proname, ','), '') from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname not in ('pg_catalog', 'information_schema', 'tst') and p.prosrc ilike '%pen_color%'), '');
select tst.check('no view mentions pen_color', (select coalesce(string_agg(viewname, ','), '') from pg_views where schemaname not in ('pg_catalog', 'information_schema') and definition ilike '%pen_color%'), '');
select tst.check('no policy mentions pen_color', (select coalesce(string_agg(policyname, ','), '') from pg_policies where coalesce(qual, '') ilike '%pen_color%' or coalesce(with_check, '') ilike '%pen_color%'), '');
select tst.check('no trigger is defined on pen_color', (select count(*)::text from pg_trigger t where not t.tgisinternal and pg_get_triggerdef(t.oid) ilike '%pen_color%'), '0');
select tst.check('one send_message, with the new signature', (select string_agg(pg_get_function_identity_arguments(oid), ' | ') from pg_proc where proname = 'send_message'), 'p_recipient_id uuid, p_content_type text, p_content_text text, p_content_strokes jsonb, p_pen_style text, p_ink_color text, p_paper_style text, p_fold text, p_delivery_mode text, p_dev_time_scale integer');
select tst.check('old pen_color argument refused', tst.run('authenticated', :A, format($$select (public.send_message(p_recipient_id => %L, p_content_type => 'typed', p_content_text => 'x', p_pen_color => '#2C3A4A')).id::text$$, :B)), 'ERROR: function public.send_message(p_recipient_id => unknown, p_content_type => unknown, p_content_text => unknown, p_pen_color => unknown) does not exist');
select tst.check('anon cannot send', tst.run('anon', null, format($$select (public.send_message(%L, 'typed', 'x')).id::text$$, :B)), 'ERROR: permission denied for function send_message');

-- 3. Defaults and the Pencil rule -----------------------------------------------------
select tst.check('typed, nothing chosen: no pen, black, plain, dart', tst.style(tst.send(:A, :B, 'typed')), '-/black/plain/dart');
select tst.check('handwritten, nothing chosen: ballpoint, black, plain, dart', tst.style(tst.send(:A, :B, 'handwritten')), 'ballpoint/black/plain/dart');
select tst.reset_caps();
select tst.check('positional three-argument call still works', tst.style(tst.run('authenticated', :A, format($$select (public.send_message(%L, 'typed', 'hi')).id::text$$, :B))), '-/black/plain/dart');
select tst.check('all four chosen are stored', tst.style(tst.send(:A, :B, 'handwritten', $$p_pen_style => 'pencil', p_paper_style => 'lined', p_fold => 'swallow'$$)), 'pencil/graphite/lined/swallow');
select tst.check('Pencil writes in graphite even if Indigo was sent', tst.style(tst.send(:A, :B, 'handwritten', $$p_pen_style => 'pencil', p_ink_color => 'indigo'$$)), 'pencil/graphite/plain/dart');
select tst.check('typed letter in Postal red on Lined', tst.style(tst.send(:A, :B, 'typed', $$p_ink_color => 'postal_red', p_paper_style => 'lined', p_fold => 'stunt'$$)), '-/postal_red/lined/stunt');

-- 4. INVALID_COSMETIC -----------------------------------------------------------------
select tst.check('graphite with Ballpoint refused', tst.send(:A, :B, 'handwritten', $$p_pen_style => 'ballpoint', p_ink_color => 'graphite'$$), 'ERROR: INVALID_COSMETIC');
select tst.check('graphite on a typed letter refused', tst.send(:A, :B, 'typed', $$p_ink_color => 'graphite'$$), 'ERROR: INVALID_COSMETIC');
select tst.check('a pen on a typed letter refused', tst.send(:A, :B, 'typed', $$p_pen_style => 'ballpoint'$$), 'ERROR: INVALID_COSMETIC');
select tst.check('unknown pen refused', tst.send(:A, :B, 'handwritten', $$p_pen_style => 'crayon'$$), 'ERROR: INVALID_COSMETIC');
select tst.check('unknown ink refused', tst.send(:A, :B, 'typed', $$p_ink_color => 'gold'$$), 'ERROR: INVALID_COSMETIC');
select tst.check('unknown paper refused', tst.send(:A, :B, 'typed', $$p_paper_style => 'parchment'$$), 'ERROR: INVALID_COSMETIC');
select tst.check('unknown fold refused', tst.send(:A, :B, 'typed', $$p_fold => 'loop'$$), 'ERROR: INVALID_COSMETIC');
select tst.check('a fold id as a paper refused', tst.send(:A, :B, 'typed', $$p_paper_style => 'dart'$$), 'ERROR: INVALID_COSMETIC');
select tst.check('dev testers get INVALID_COSMETIC too', tst.send(:D, :B, 'typed', $$p_fold => 'loop'$$), 'ERROR: INVALID_COSMETIC');

-- 5. Free items work for everyone; paid ones are locked for normal accounts -------------
create function tst.try_all(p_from uuid, p_tier text) returns text language plpgsql as $f$
declare
  k text; i text; r text; bad text := '';
  lists jsonb := '{"pen":["ballpoint","pencil","fountain","brush","marker","dip"],
                   "ink":["black","indigo","postal_red","marbled","pinstripe","chevron","wave"],
                   "paper":["plain","lined","kraft","graph","vellum","pastel_rose","pastel_butter","pastel_mint","pastel_sky"],
                   "fold":["dart","glider","needle","swallow","delta","stunt"]}';
begin
  for k in select jsonb_object_keys(lists) loop
    for i in select jsonb_array_elements_text(lists -> k) loop
      continue when public.cosmetic_tier(k, i) <> p_tier;
      r := tst.send(p_from, 'bbbbbbbb-0000-0000-0000-000000000002',
        case when k = 'pen' then 'handwritten' else 'typed' end,
        format('p_%s => %L', case k when 'pen' then 'pen_style' when 'ink' then 'ink_color'
                                    when 'paper' then 'paper_style' else 'fold' end, i));
      if r !~ '^[0-9a-f-]{36}$' then r := r; else r := 'sent'; end if;
      bad := bad || k || ':' || i || '=' || r || ';';
    end loop;
  end loop;
  return bad;
end $f$;
select tst.check('normal account: every free id sends',
  (select string_agg(x, '; ' order by x) from regexp_split_to_table(rtrim(tst.try_all(:A, 'free'), ';'), ';') x where x !~ '=sent$'), null);
select tst.check('normal account: every free id was tried (2 pens, 4 inks less graphite, 2 papers, 6 folds)',
  (select count(*)::text from regexp_split_to_table(rtrim(tst.try_all(:A, 'free'), ';'), ';')), '13');
select tst.check('normal account: every paid id is COSMETIC_LOCKED',
  (select string_agg(x, '; ' order by x) from regexp_split_to_table(rtrim(tst.try_all(:A, 'paid'), ';'), ';') x where x !~ '=ERROR: COSMETIC_LOCKED$'), null);
select tst.check('normal account: every paid id was tried (4 pens, 4 inks, 7 papers)',
  (select count(*)::text from regexp_split_to_table(rtrim(tst.try_all(:A, 'paid'), ';'), ';')), '15');
-- DEV-ONLY(cosmetics)
select tst.check('dev tester: every paid id sends',
  (select string_agg(x, '; ' order by x) from regexp_split_to_table(rtrim(tst.try_all(:D, 'paid'), ';'), ';') x where x !~ '=sent$'), null);
select tst.check('dev tester: paid items stored as chosen', tst.style(tst.send(:D, :B, 'handwritten', $$p_pen_style => 'fountain', p_ink_color => 'marbled', p_paper_style => 'pastel_mint', p_fold => 'glider'$$)), 'fountain/marbled/pastel_mint/glider');
select tst.check('one paid item among free ones is still locked', tst.send(:A, :B, 'handwritten', $$p_pen_style => 'ballpoint', p_ink_color => 'black', p_paper_style => 'vellum', p_fold => 'dart'$$), 'ERROR: COSMETIC_LOCKED');
select tst.check('get_send_options: normal account has no paid cosmetics', tst.run('authenticated', :A, $$select paid_cosmetics_available::text from public.get_send_options()$$), 'false');
select tst.check('get_send_options: dev tester has paid cosmetics', tst.run('authenticated', :D, $$select paid_cosmetics_available::text from public.get_send_options()$$), 'true');
select tst.check('client cannot call cosmetic_tier', tst.run('authenticated', :A, $$select public.cosmetic_tier('pen', 'fountain')$$), 'ERROR: permission denied for function cosmetic_tier');
select tst.check('client cannot call can_use_cosmetic', tst.run('authenticated', :A, format($$select public.can_use_cosmetic(%L, 'pen', 'fountain')::text$$, :A)), 'ERROR: permission denied for function can_use_cosmetic');

-- 6. A refused send writes nothing and uses no free send ------------------------------------
select tst.reset_caps();
select tst.run('authenticated', :A, format($$select (public.send_message(%L, 'typed', 'one')).id::text$$, :B));
create table tst.before as select tst.footprint() f, (select free_sends_used from public.send_limits where user_id = 'aaaaaaaa-0000-0000-0000-000000000001') used;
select tst.check('locked: refused', tst.run('authenticated', :A, format($$select (public.send_message(%L, 'typed', 'x', p_fold => 'dart', p_paper_style => 'kraft')).id::text$$, :B)), 'ERROR: COSMETIC_LOCKED');
select tst.check('invalid: refused', tst.run('authenticated', :A, format($$select (public.send_message(%L, 'typed', 'x', p_fold => 'loop')).id::text$$, :B)), 'ERROR: INVALID_COSMETIC');
select tst.check('locked to a stranger: refused the same way, no hold', tst.run('authenticated', :A, format($$select (public.send_message(%L, 'typed', 'x', p_ink_color => 'wave')).id::text$$, :X)), 'ERROR: COSMETIC_LOCKED');
select tst.check('nothing written by the refused sends', tst.footprint(), (select f from tst.before));
select tst.check('no free send used by them', (select free_sends_used::text from public.send_limits where user_id = :A), (select used::text from tst.before));

-- 7. The table enforces the rules on its own ------------------------------------------------
create function tst.raw(p_type text, p_pen text, p_ink text, p_paper text, p_fold text) returns text language plpgsql as $f$
begin
  begin
    insert into public.messages (sender_id, recipient_id, content_type, content_text, pen_style, ink_color, paper_style, fold, duration_ms)
    values ('aaaaaaaa-0000-0000-0000-000000000001', 'bbbbbbbb-0000-0000-0000-000000000002', p_type, 'raw', p_pen, p_ink, p_paper, p_fold, 1000);
    raise exception 'ok-rollback';
  exception when others then
    return case when sqlerrm = 'ok-rollback' then 'ok' else regexp_replace(sqlerrm, '.*constraint "([^"]+)".*', '\1') end;
  end;
end $f$;
select tst.check('table: typed with a pen', tst.raw('typed', 'ballpoint', 'black', 'plain', 'dart'), 'messages_pen_only_handwritten_check');
select tst.check('table: handwritten without a pen', tst.raw('handwritten', null, 'black', 'plain', 'dart'), 'messages_pen_only_handwritten_check');
select tst.check('table: Pencil in black', tst.raw('handwritten', 'pencil', 'black', 'plain', 'dart'), 'messages_pencil_graphite_check');
select tst.check('table: graphite without Pencil', tst.raw('typed', null, 'graphite', 'plain', 'dart'), 'messages_pencil_graphite_check');
select tst.check('table: unknown pen', tst.raw('handwritten', 'crayon', 'black', 'plain', 'dart'), 'messages_pen_style_check');
select tst.check('table: unknown ink', tst.raw('typed', null, 'gold', 'plain', 'dart'), 'messages_ink_color_check');
select tst.check('table: unknown paper', tst.raw('typed', null, 'black', 'parchment', 'dart'), 'messages_paper_style_check');
select tst.check('table: unknown fold', tst.raw('typed', null, 'black', 'plain', 'loop'), 'messages_fold_check');
select tst.check('table: a valid row', tst.raw('handwritten', 'dip', 'chevron', 'graph', 'needle'), 'ok');

-- cosmetic_tier() knows exactly the ids each CHECK allows.
create function tst.check_ids(p_con text) returns text[] language sql as $f$
  select array(select m[1] from regexp_matches(pg_get_constraintdef(c.oid), '''([a-z_]+)''', 'g') m)
  from pg_constraint c where c.conname = p_con;
$f$;
select tst.check('every CHECK id has a tier (pen, ink, paper, fold)',
  (select concat_ws('/',
     (select count(*) from unnest(tst.check_ids('messages_pen_style_check')) i where public.cosmetic_tier('pen', i) is not null),
     (select count(*) from unnest(tst.check_ids('messages_ink_color_check')) i where public.cosmetic_tier('ink', i) is not null),
     (select count(*) from unnest(tst.check_ids('messages_paper_style_check')) i where public.cosmetic_tier('paper', i) is not null),
     (select count(*) from unnest(tst.check_ids('messages_fold_check')) i where public.cosmetic_tier('fold', i) is not null))),
  '6/8/9/6');
select tst.check('CHECK lists have no extra ids (pen, ink, paper, fold)',
  concat_ws('/', cardinality(tst.check_ids('messages_pen_style_check')), cardinality(tst.check_ids('messages_ink_color_check')),
            cardinality(tst.check_ids('messages_paper_style_check')), cardinality(tst.check_ids('messages_fold_check'))),
  '6/8/9/6');

-- 8. Cosmetic only: stationery never changes flight time ------------------------------------
select tst.check('same pair, different stationery: same duration',
  (select count(distinct tst.col(id, 'duration_ms'))::text from (
     select tst.send(:A, :B, 'typed', $$p_fold => 'dart'$$) id
     union all select tst.send(:A, :B, 'typed', $$p_fold => 'stunt', p_ink_color => 'postal_red'$$)
     union all select tst.send(:A, :B, 'handwritten', $$p_pen_style => 'pencil', p_paper_style => 'lined', p_fold => 'needle'$$)) s),
  '1');

-- 9. In flight: the recipient sees the fold, never the letter -------------------------------
select set_config('tst.inflight', tst.send(:A, :B, 'handwritten', $$p_pen_style => 'ballpoint', p_ink_color => 'indigo', p_paper_style => 'lined', p_fold => 'swallow'$$), false);
select tst.check('the plane is in flight', tst.col(current_setting('tst.inflight'), 'status'), 'in_flight');
select tst.check('recipient sees the fold of an incoming plane (view)', tst.run('authenticated', :B, format($$select fold from public.visible_messages where id = %L$$, current_setting('tst.inflight'))), 'swallow');
select tst.check('recipient sees the fold of an incoming plane (table)', tst.run('authenticated', :B, format($$select fold from public.messages where id = %L$$, current_setting('tst.inflight'))), 'swallow');
select tst.check('recipient sees its timing and type while it flies', tst.run('authenticated', :B, format($$select concat_ws('/', content_type, status, (duration_ms > 0)::text) from public.visible_messages where id = %L$$, current_setting('tst.inflight'))), 'handwritten/in_flight/true');
select tst.check('recipient sees NO text, strokes, pen, ink or paper before landing', tst.run('authenticated', :B, format($$select concat_ws('/', coalesce(content_text, '-'), coalesce(content_strokes::text, '-'), coalesce(pen_style, '-'), coalesce(ink_color, '-'), coalesce(paper_style, '-')) from public.visible_messages where id = %L$$, current_setting('tst.inflight'))), '-/-/-/-/-');
select tst.check('recipient cannot select content_text from the table', tst.run('authenticated', :B, format($$select content_text from public.messages where id = %L$$, current_setting('tst.inflight'))), 'ERROR: permission denied for table messages');
select tst.check('recipient cannot select content_strokes from the table', tst.run('authenticated', :B, format($$select content_strokes::text from public.messages where id = %L$$, current_setting('tst.inflight'))), 'ERROR: permission denied for table messages');
select tst.check('recipient cannot select pen/ink/paper from the table', tst.run('authenticated', :B, format($$select concat(pen_style, ink_color, paper_style) from public.messages where id = %L$$, current_setting('tst.inflight'))), 'ERROR: permission denied for table messages');
select tst.check('select * on the table is refused (content columns)', tst.run('authenticated', :B, $$select count(*)::text from (select * from public.messages) m$$), 'ERROR: permission denied for table messages');
select tst.check('recipient cannot land it early', tst.run('authenticated', :B, format($$select (public.land_message(%L)).id::text$$, current_setting('tst.inflight'))), 'ERROR: NOT_YET_LANDED');
select tst.check('recipient''s flight view works while it flies', tst.run('authenticated', :B, format($$select counterpart_role from public.get_flight_view(%L)$$, current_setting('tst.inflight'))), 'sender');
select tst.check('sender sees their own letter in flight', tst.run('authenticated', :A, format($$select concat_ws('/', content_text is null, content_strokes is not null, pen_style, ink_color, paper_style, fold) from public.visible_messages where id = %L$$, current_setting('tst.inflight'))), 't/t/ballpoint/indigo/lined/swallow');
select tst.check('bystander sees nothing', tst.run('authenticated', :X, format($$select count(*)::text from public.visible_messages where id = %L$$, current_setting('tst.inflight'))), '0');
select tst.check('anon cannot read the view', tst.run('anon', null, $$select count(*)::text from public.visible_messages$$), 'ERROR: permission denied for view visible_messages');
select tst.check('anon cannot read the table', tst.run('anon', null, $$select count(id)::text from public.messages$$), 'ERROR: permission denied for table messages');
-- Its arrival time passes (the sweep hasn't run yet): the letter opens.
update public.messages set departed_at = now() - interval '60 days' where id = current_setting('tst.inflight')::uuid;
select tst.check('after its arrival time the recipient reads everything', tst.run('authenticated', :B, format($$select concat_ws('/', content_strokes is not null, pen_style, ink_color, paper_style, fold) from public.visible_messages where id = %L$$, current_setting('tst.inflight'))), 't/ballpoint/indigo/lined/swallow');
select tst.check('recipient lands it', tst.run('authenticated', :B, format($$select (public.land_message(%L)).status$$, current_setting('tst.inflight'))), 'landed');

-- 10. Held planes show nothing at all ---------------------------------------------------------
select set_config('tst.held', tst.send(:S, :A, 'typed', $$p_fold => 'needle', p_ink_color => 'postal_red'$$), false);
select tst.check('S -> A is held', (select state from public.message_holds where message_id = current_setting('tst.held')::uuid), 'held');
select tst.check('held: recipient sees no row in the view', tst.run('authenticated', :A, format($$select count(*)::text from public.visible_messages where id = %L$$, current_setting('tst.held'))), '0');
select tst.check('held: recipient sees no row in the table (no fold)', tst.run('authenticated', :A, format($$select count(*)::text from public.messages where id = %L$$, current_setting('tst.held'))), '0');
update public.messages set departed_at = now() - interval '60 days' where id = current_setting('tst.held')::uuid;
select tst.check('held: recipient sees no fold even after its arrival time', tst.run('authenticated', :A, format($$select count(*)::text from public.visible_messages where id = %L$$, current_setting('tst.held'))), '0');
select tst.check('held: list_hellos returns no stationery', (select pg_get_function_result(oid) from pg_proc where proname = 'list_hellos'), 'TABLE(sender_id uuid, handle text, display_name text, departed_at timestamp with time zone, arrives_at timestamp with time zone)');
select tst.check('held: flight view says not found', tst.run('authenticated', :A, format($$select counterpart_role from public.get_flight_view(%L)$$, current_setting('tst.held'))), 'ERROR: message not found');
select tst.check('held: land_message says not found', tst.run('authenticated', :A, format($$select (public.land_message(%L)).id::text$$, current_setting('tst.held'))), 'ERROR: message not found');
select tst.check('held: the sender still sees their own fold', tst.run('authenticated', :S, format($$select fold from public.visible_messages where id = %L$$, current_setting('tst.held'))), 'needle');
select tst.run('authenticated', :A, format($$select public.accept_contact(%L)::text$$, :S));
select tst.check('after Accept: recipient sees the fold and the letter (it has landed)', tst.run('authenticated', :A, format($$select concat_ws('/', fold, ink_color, content_text) from public.visible_messages where id = %L$$, current_setting('tst.held'))), 'needle/postal_red/secret words');

-- 11. Blocked after acceptance: never reaches the recipient --------------------------------------
select tst.run('authenticated', :B, format($$select public.block_contact(%L)::text$$, :D));
select set_config('tst.blocked', tst.send(:D, :B, 'typed', $$p_fold => 'delta'$$), false);
select tst.check('D -> B (blocked) still "sends"', (select state from public.message_holds where message_id = current_setting('tst.blocked')::uuid), 'blocked');
select tst.check('blocked: recipient never sees it, fold included', tst.run('authenticated', :B, format($$select count(*)::text from public.messages where id = %L$$, current_setting('tst.blocked'))), '0');

\set QUIET off
select n, case when got is not distinct from expected then 'PASS' else 'FAIL' end as result, name, case when got is not distinct from expected then '' else 'got: ' || coalesce(got, '<null>') || '  expected: ' || coalesce(expected, '<null>') end as detail from tst.results order by n;
select count(*) filter (where got is not distinct from expected) as passed, count(*) filter (where got is distinct from expected) as failed from tst.results;
