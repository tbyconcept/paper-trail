-- D6 (PR 1): letter stationery -- pen, ink, paper and fold, chosen per
-- letter and shown to the recipient. Cosmetic only: nothing here changes
-- flight time, routes, holds or limits.
--
--   pen_style   handwritten only (null for typed). Pencil is always graphite.
--   ink_color   typed and handwritten. 'graphite' only (and always) with Pencil.
--   paper_style reuses the column from the init schema (never written so far).
--   fold        the plane's shape; all six free.
--
-- WHO MAY USE WHAT: free ids always work. Paid ids only for dev testers
-- until purchases exist (build step 11): grep DEV-ONLY(cosmetics).
--
-- The id lists live in three places: the CHECKs below, cosmetic_tier()
-- and src/lib/stationery-core.ts. supabase/tests/stationery_tests.sql and
-- src/lib/stationery-core.test.mjs keep all three identical.
--
-- SEALED UNTIL IT LANDS (new here)
--   Until now a recipient could select a delivered plane's whole row while
--   it was still in flight, text and strokes included (the policy only
--   hides HELD planes). From here on:
--   * The fold, timing and status of a delivered plane are readable by its
--     recipient while it flies (the "on the way" strip, the cubby, the
--     flight view need them).
--   * content_text, content_strokes, pen_style, ink_color and paper_style
--     are readable by the recipient only once the plane has landed (status
--     'landed', or its arrival time has passed -- the same test
--     land_message uses). The sender always sees their own letter.
--   * Held planes stay invisible to their recipient, every column.
--   Mechanism: authenticated loses SELECT on the content columns of
--   public.messages (column privileges; the row policy is unchanged), and
--   reads letters through the view public.visible_messages, which applies
--   the same row rule as the policy and blanks the content columns until
--   landing. A column added to messages later is NOT readable by the app
--   until it is granted here or exposed through the view.

-- COLUMNS -----------------------------------------------------------------------

alter table public.messages
  add column pen_style text,
  add column ink_color text not null default 'black',
  add column fold text not null default 'dart';

-- Existing letters: handwriting was drawn in the app's ink (#2C3A4A, which
-- is 'black') with the only pen there was; typed letters get no pen.
update public.messages set pen_style = 'ballpoint' where content_type = 'handwritten';

-- paper_style was never sent by the app; anything not in the list is plain.
update public.messages set paper_style = 'plain'
  where paper_style is null
     or paper_style not in ('plain', 'lined', 'kraft', 'graph', 'vellum',
                            'pastel_rose', 'pastel_butter', 'pastel_mint', 'pastel_sky');

alter table public.messages
  alter column paper_style set default 'plain',
  alter column paper_style set not null;

alter table public.messages
  add constraint messages_pen_style_check check (
    pen_style in ('ballpoint', 'pencil', 'fountain', 'brush', 'marker', 'dip')),
  add constraint messages_pen_only_handwritten_check check (
    (content_type = 'handwritten') = (pen_style is not null)),
  add constraint messages_ink_color_check check (
    ink_color in ('black', 'indigo', 'postal_red', 'graphite',
                  'marbled', 'pinstripe', 'chevron', 'wave')),
  add constraint messages_pencil_graphite_check check (
    (pen_style is not distinct from 'pencil') = (ink_color = 'graphite')),
  add constraint messages_paper_style_check check (
    paper_style in ('plain', 'lined', 'kraft', 'graph', 'vellum',
                    'pastel_rose', 'pastel_butter', 'pastel_mint', 'pastel_sky')),
  add constraint messages_fold_check check (
    fold in ('dart', 'glider', 'needle', 'swallow', 'delta', 'stunt'));

-- CATALOG (server only) ---------------------------------------------------------------

-- 'free', 'paid', or null for an id that doesn't exist.
create function public.cosmetic_tier(p_kind text, p_id text)
returns text
language sql immutable
set search_path = public
as $$
  select case
    when p_kind = 'pen' and p_id in ('ballpoint', 'pencil') then 'free'
    when p_kind = 'pen' and p_id in ('fountain', 'brush', 'marker', 'dip') then 'paid'
    when p_kind = 'ink' and p_id in ('black', 'indigo', 'postal_red', 'graphite') then 'free'
    when p_kind = 'ink' and p_id in ('marbled', 'pinstripe', 'chevron', 'wave') then 'paid'
    when p_kind = 'paper' and p_id in ('plain', 'lined') then 'free'
    when p_kind = 'paper' and p_id in ('kraft', 'graph', 'vellum', 'pastel_rose',
                                       'pastel_butter', 'pastel_mint', 'pastel_sky') then 'paid'
    when p_kind = 'fold' and p_id in ('dart', 'glider', 'needle', 'swallow', 'delta', 'stunt') then 'free'
  end;
$$;

revoke all on function public.cosmetic_tier(text, text) from public, anon, authenticated;

create function public.can_use_cosmetic(p_user uuid, p_kind text, p_id text)
returns boolean
language sql stable
security definer set search_path = public
as $$
  select case public.cosmetic_tier(p_kind, p_id)
    when 'free' then true
    -- DEV-ONLY(cosmetics): remove at build step 11; replace with ownership
    -- in public.purchases (type 'cosmetic').
    when 'paid' then public.is_dev_tester(p_user)
    else false
  end;
$$;

revoke all on function public.can_use_cosmetic(uuid, text, text) from public, anon, authenticated;

-- GET_SEND_OPTIONS: adds paid_cosmetics_available ---------------------------------

drop function public.get_send_options();

create function public.get_send_options()
returns table (
  express_available boolean,
  dev_time_scale_available boolean,
  paid_cosmetics_available boolean
)
language plpgsql stable
security definer set search_path = public
as $$
declare
  v_dev boolean;
begin
  if auth.uid() is null then
    raise exception 'not authenticated';
  end if;
  v_dev := public.is_dev_tester(auth.uid());
  express_available := v_dev;          -- TODO(step 11): or has Express credit
  dev_time_scale_available := v_dev;   -- DEV-ONLY(time-scale)
  paid_cosmetics_available := v_dev;   -- DEV-ONLY(cosmetics)
  return next;
end;
$$;

revoke all on function public.get_send_options() from public, anon, authenticated;
grant execute on function public.get_send_options() to authenticated;

-- SEND_MESSAGE ------------------------------------------------------------------------
-- New signature: p_pen_color is gone; p_pen_style, p_ink_color and p_fold
-- are new. Everything else is unchanged from 20261219120000_first_contact.sql
-- apart from the STATIONERY block and the insert's column list.
--
-- New errors (raised before anything is written or counted):
--   INVALID_COSMETIC  unknown id, a pen on a typed letter, or graphite
--                     without Pencil
--   COSMETIC_LOCKED   a paid id this account can't use yet

drop function public.send_message(uuid, text, text, jsonb, text, text, text, integer);

create function public.send_message(
  p_recipient_id uuid,
  p_content_type text,
  p_content_text text default null,
  p_content_strokes jsonb default null,
  p_pen_style text default null,
  p_ink_color text default null,
  p_paper_style text default null,
  p_fold text default null,
  p_delivery_mode text default 'standard',
  p_dev_time_scale integer default 1
)
returns public.messages
language plpgsql
security definer set search_path = public
as $$
declare
  v_sender_id uuid := auth.uid();
  v_config public.flight_timing_config;
  v_mode text := coalesce(p_delivery_mode, 'standard');
  v_scale integer := coalesce(p_dev_time_scale, 1);
  v_used integer;
  v_message public.messages;
  v_from public.user_locations;
  v_to public.user_locations;
  v_distance double precision;
  v_duration_sec double precision;
  v_my_status text;     -- sender's row for the recipient
  v_their_status text;  -- recipient's row for the sender
  v_ever_delivered boolean := false;
  v_hold text;          -- null (deliver), 'held' or 'blocked'
  v_real_route boolean;
  v_self boolean := p_recipient_id = auth.uid();
  v_pen text;
  v_ink text;
  v_paper text := coalesce(p_paper_style, 'plain');
  v_fold text := coalesce(p_fold, 'dart');
begin
  if v_sender_id is null then
    raise exception 'not authenticated';
  end if;

  if v_mode not in ('standard', 'express') then
    raise exception 'INVALID_DELIVERY_MODE';
  end if;
  if v_mode = 'express' and not public.is_dev_tester(v_sender_id) then
    raise exception 'EXPRESS_NOT_AVAILABLE';
  end if;

  select * into v_config from public.flight_timing_config;

  -- DEV-ONLY(time-scale)
  if v_scale <> 1 then
    if not public.is_dev_tester(v_sender_id) then
      raise exception 'DEV_ONLY: time scale is for dev testers';
    end if;
    if v_scale < 1 or v_scale > v_config.dev_time_scale_max then
      raise exception 'DEV_ONLY: time scale must be between 1 and %', v_config.dev_time_scale_max;
    end if;
  end if;

  -- STATIONERY ---------------------------------------------------------------
  -- Depends only on the sender, so it tells nobody anything about the
  -- recipient. Cosmetic only: nothing below reads these values.
  if p_content_type = 'handwritten' then
    v_pen := coalesce(p_pen_style, 'ballpoint');
  elsif p_pen_style is not null then
    raise exception 'INVALID_COSMETIC';
  end if;

  if v_pen = 'pencil' then
    v_ink := 'graphite';  -- Pencil is always graphite, whatever ink was picked
  else
    v_ink := coalesce(p_ink_color, 'black');
    if v_ink = 'graphite' then
      raise exception 'INVALID_COSMETIC';
    end if;
  end if;

  if (v_pen is not null and public.cosmetic_tier('pen', v_pen) is null)
     or public.cosmetic_tier('ink', v_ink) is null
     or public.cosmetic_tier('paper', v_paper) is null
     or public.cosmetic_tier('fold', v_fold) is null then
    raise exception 'INVALID_COSMETIC';
  end if;

  if (v_pen is not null and not public.can_use_cosmetic(v_sender_id, 'pen', v_pen))
     or not public.can_use_cosmetic(v_sender_id, 'ink', v_ink)
     or not public.can_use_cosmetic(v_sender_id, 'paper', v_paper)
     or not public.can_use_cosmetic(v_sender_id, 'fold', v_fold) then
    raise exception 'COSMETIC_LOCKED';
  end if;

  -- FIRST CONTACT (unchanged) --------------------------------------------------
  -- (Skipped for a plane to yourself: v_hold stays null, so it delivers.)
  if not v_self then
    -- Serialise sends for this pair so two at once can't both become the
    -- one waiting plane.
    perform pg_advisory_xact_lock(
      hashtextextended(v_sender_id::text || '>' || p_recipient_id::text, 0)
    );

    select status into v_my_status from public.contacts
      where user_id = v_sender_id and contact_user_id = p_recipient_id;
    if v_my_status = 'blocked' then
      raise exception 'RECIPIENT_BLOCKED_BY_YOU';
    end if;

    select status into v_their_status from public.contacts
      where user_id = p_recipient_id and contact_user_id = v_sender_id;

    if v_their_status is distinct from 'accepted' then
      v_ever_delivered := exists (
        select 1 from public.messages m
        where m.sender_id = v_sender_id and m.recipient_id = p_recipient_id
          and not exists (select 1 from public.message_holds h where h.message_id = m.id)
      );

      if v_their_status = 'blocked' then
        if v_ever_delivered then
          -- Blocked after being accepted: keeps "arriving" as before.
          v_hold := 'blocked';
        elsif exists (select 1 from public.message_holds
                      where sender_id = v_sender_id and recipient_id = p_recipient_id) then
          -- Blocked before being accepted: same as a hello still waiting.
          raise exception 'FIRST_PLANE_WAITING';
        else
          v_hold := 'blocked';
        end if;
      else
        -- No row, or 'pending'.
        if exists (select 1 from public.message_holds
                   where sender_id = v_sender_id and recipient_id = p_recipient_id
                     and state = 'held') then
          raise exception 'FIRST_PLANE_WAITING';
        end if;
        v_hold := 'held';
      end if;
    end if;
  end if;  -- not v_self

  -- Real route for accepted contacts, and for accepted-then-blocked
  -- senders (so the block changes nothing they can see). Strangers get the
  -- default distance and no route.
  v_real_route := v_hold is null or (v_hold = 'blocked' and v_ever_delivered);

  -- Daily free-send cap (unchanged).
  insert into public.send_limits (user_id, date, free_sends_used)
  values (v_sender_id, current_date, 1)
  on conflict (user_id, date) do update
    set free_sends_used = send_limits.free_sends_used + 1
    where send_limits.free_sends_used < send_limits.free_sends_cap
  returning free_sends_used into v_used;

  if v_used is null then
    raise exception 'SEND_LIMIT_EXCEEDED';
  end if;

  select * into v_from from public.user_locations where user_id = v_sender_id;
  select * into v_to from public.user_locations where user_id = p_recipient_id;

  if v_real_route and v_from.user_id is not null and v_to.user_id is not null then
    v_distance := public.geo_distance_miles(v_from.city_lat, v_from.city_lon, v_to.city_lat, v_to.city_lon);
  else
    v_distance := v_config.default_distance_mi;
  end if;

  v_duration_sec := public.flight_base_duration_sec(v_distance, v_mode)
    * (1 + public.flight_offset_fraction(v_sender_id, p_recipient_id, v_from.city_geoname_id));

  -- DEV-ONLY(time-scale)
  if v_scale > 1 then
    v_duration_sec := greatest(v_duration_sec / v_scale, v_config.dev_scaled_min_sec);
  end if;

  insert into public.messages (
    sender_id, recipient_id, content_type, content_text, content_strokes,
    pen_style, ink_color, paper_style, fold,
    departed_at, duration_ms, status, delivery_mode, dev_time_scale
  ) values (
    v_sender_id, p_recipient_id, p_content_type, p_content_text, p_content_strokes,
    v_pen, v_ink, v_paper, v_fold,
    now(), round(v_duration_sec * 1000)::bigint, 'in_flight',
    v_mode, case when v_scale > 1 then v_scale end
  )
  returning * into v_message;

  insert into public.flight_events (message_id, event_type, progress_at_trigger)
  values (v_message.id, 'departed', 0);

  if v_real_route and v_from.user_id is not null and v_to.user_id is not null then
    insert into public.message_routes (
      message_id, distance_miles, bearing_deg, arrival_from_deg,
      origin_geoname_id, destination_geoname_id
    ) values (
      v_message.id,
      v_distance,
      case when v_distance >= 1
        then public.geo_initial_bearing_deg(v_from.city_lat, v_from.city_lon, v_to.city_lat, v_to.city_lon) end,
      case when v_distance >= 1
        then public.geo_initial_bearing_deg(v_to.city_lat, v_to.city_lon, v_from.city_lat, v_from.city_lon) end,
      v_from.city_geoname_id,
      v_to.city_geoname_id
    );
  end if;

  -- Hold, and the recipient's pending row for the hello.
  if v_hold is not null then
    insert into public.message_holds (message_id, sender_id, recipient_id, state, decided_at)
    values (v_message.id, v_sender_id, p_recipient_id, v_hold,
            case when v_hold = 'blocked' then now() end);
  end if;
  if v_hold = 'held' then
    insert into public.contacts (user_id, contact_user_id, source, status)
    values (p_recipient_id, v_sender_id, 'accepted', 'pending')
    on conflict (user_id, contact_user_id) do nothing;
  end if;

  -- The sender's own contacts: add the recipient (not yourself). Writing
  -- back to someone whose hello is waiting counts as accepting it.
  if v_self then
    null;
  elsif v_my_status is null then
    insert into public.contacts (user_id, contact_user_id, source, status)
    values (v_sender_id, p_recipient_id, 'manual', 'accepted')
    on conflict (user_id, contact_user_id) do nothing;
  elsif v_my_status = 'pending' then
    perform public.contact_accept_internal(v_sender_id, p_recipient_id);
  end if;

  return v_message;
end;
$$;

revoke all on function public.send_message(uuid, text, text, jsonb, text, text, text, text, text, integer)
  from public, anon, authenticated;
grant execute on function public.send_message(uuid, text, text, jsonb, text, text, text, text, text, integer)
  to authenticated;

-- PEN_COLOR: replaced by ink_color (every existing value was the app's ink).
alter table public.messages drop column pen_color;

-- SEALED UNTIL IT LANDS --------------------------------------------------------------
-- See the file header. The row policy ("senders, and recipients of
-- delivered planes, can view messages") stays as it is; these grants
-- narrow which COLUMNS a client may read straight from the table. The
-- flight_events policy only reads id/sender_id/recipient_id, so it keeps
-- working.

revoke select on public.messages from anon, authenticated;
grant select (
  id, sender_id, recipient_id, content_type, fold,
  departed_at, duration_ms, landed_at, status, delivery_mode, dev_time_scale, created_at
) on public.messages to authenticated;

-- What the app reads letters through. Runs as its owner (like
-- public.profiles), so it applies the policy's row rule itself: your own
-- planes, and planes to you that aren't held or blocked. The content
-- columns are null for a recipient until the plane has landed.
create view public.visible_messages with (security_barrier = true) as
select
  m.id,
  m.sender_id,
  m.recipient_id,
  m.content_type,
  case when o.open then m.content_text end as content_text,
  case when o.open then m.content_strokes end as content_strokes,
  case when o.open then m.pen_style end as pen_style,
  case when o.open then m.ink_color end as ink_color,
  case when o.open then m.paper_style end as paper_style,
  m.fold,
  m.departed_at,
  m.duration_ms,
  m.landed_at,
  m.status,
  m.delivery_mode,
  m.dev_time_scale,
  m.created_at
from public.messages m
cross join lateral (
  select m.sender_id = auth.uid()
      or m.status = 'landed'
      or now() >= m.departed_at + make_interval(secs => m.duration_ms / 1000.0) as open
) o
where m.sender_id = auth.uid()
   or (m.recipient_id = auth.uid()
       and not exists (select 1 from public.message_holds h where h.message_id = m.id));

revoke all on public.visible_messages from anon, authenticated;
grant select on public.visible_messages to authenticated;
