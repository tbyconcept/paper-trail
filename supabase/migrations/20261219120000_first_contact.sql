-- D3a: first contact -- Accept / Block.
--
-- Rules:
--   * Anyone can send a plane to anyone (by id, found through a handle).
--   * A plane from someone the recipient has NOT accepted is held: the
--     recipient sees a "hello" (who, and when it lands) but cannot read
--     the plane until they accept. Accept -> it's delivered; Block -> it
--     never is.
--   * A sender has at most one held plane per recipient. A second send is
--     refused with FIRST_PLANE_WAITING, before anything is written or the
--     free-send count is touched.
--   * Sending to someone adds them to the sender's own contacts.
--   * Existing pairs are grandfathered: everyone who has already exchanged
--     a plane becomes an accepted contact of the other, in both
--     directions, before the new rules apply.
--   * Sending to yourself delivers normally (no hold, no contact rows).
--
-- WHERE THE RULES LIVE
--   * contacts.status: each user's own view of another user
--     ('pending' = a hello is waiting, 'accepted', 'blocked'). Clients can
--     read their own rows but no longer write them directly; every change
--     goes through the RPCs below.
--   * message_holds: which planes are held or blocked. A delivered plane
--     has no row. Server-only (RLS on, no policies, no grants), like
--     message_routes -- so a SENDER can never read whether their plane was
--     held, delivered or blocked.
--   * The messages SELECT policy hides held/blocked planes from the
--     recipient (row-level, so content_text/content_strokes are never
--     returned), and flight_events follows it through its own policy's
--     subquery on messages.
--
-- BLOCKS ARE INVISIBLE TO THE BLOCKED PERSON
--   A block must look to the sender exactly like the recipient doing
--   nothing:
--   * Blocked while their hello was waiting (or before they ever wrote):
--     looks like a hello that is never answered. Their next send gets
--     FIRST_PLANE_WAITING, just as it would while waiting.
--   * Blocked after being accepted: their planes keep "flying" and
--     "landing" as before; they just never reach the recipient.
--   * get_flight_view shows the recipient as 'hidden' to anyone they
--     haven't accepted (strangers and blocked people), on every plane
--     between them -- the same as if the recipient had chosen Hidden.
--
-- FIRST-CONTACT TIMING (location privacy): the flat 500 mi
--   A plane to someone who hasn't accepted the sender flies as if the two
--   were flight_timing_config.default_distance_mi (500 mi) apart -- about
--   1.7 days at Standard -- and records no route. The real distance can't
--   be used: anyone who knows a handle can send a hello, and its flight
--   time (to within the ±15% offset) plus its compass heading would tell a
--   complete stranger roughly where the recipient lives -- and several
--   strangers, or one person with several accounts, could triangulate.
--   A fixed distance tells them nothing, and the recipient's hello ETA
--   says nothing about the sender either. Once accepted, planes use the
--   real route. (Planes from someone accepted-then-blocked keep the real
--   route too, so the block changes nothing they can see.)

-- CONTACTS ---------------------------------------------------------------------

alter table public.contacts
  add column status text not null default 'accepted'
    check (status in ('pending', 'accepted', 'blocked')),
  add column updated_at timestamptz not null default now();

-- Existing rows are all people the user added themselves: 'accepted'
-- (the column default above backfills them).

-- source: 'device' (phone contacts, step 9), 'manual' (added by handle,
-- or someone you sent a plane to), 'accepted' (arrived as a hello; the row
-- is 'pending' until you accept).
alter table public.contacts drop constraint contacts_source_check;
alter table public.contacts add constraint contacts_source_check
  check (source in ('device', 'manual', 'accepted'));

-- GRANDFATHER existing pairs, before any of the new rules apply: anyone
-- who has already exchanged a plane becomes an accepted contact of the
-- other, both ways -- the recipient's row for the sender with source
-- 'accepted', the sender's row for the recipient with source 'manual'.
-- Rows that already exist are left as they are. Existing planes get no
-- hold rows, so they all stay delivered.
insert into public.contacts (user_id, contact_user_id, source, status)
select distinct recipient_id, sender_id, 'accepted', 'accepted'
from public.messages
where sender_id <> recipient_id
on conflict (user_id, contact_user_id) do nothing;

insert into public.contacts (user_id, contact_user_id, source, status)
select distinct sender_id, recipient_id, 'manual', 'accepted'
from public.messages
where sender_id <> recipient_id
on conflict (user_id, contact_user_id) do nothing;

-- Settings' blocked list and the Contacts tab filter by status.
create index contacts_user_status_idx on public.contacts (user_id, status);

-- Reads stay owner-only; writes move to the RPCs below.
drop policy "users manage their own contact list" on public.contacts;

create policy "users can view their own contact list"
  on public.contacts for select
  using (auth.uid() = user_id);

revoke insert, update, delete on public.contacts from anon, authenticated;

-- SELF-SEND ------------------------------------------------------------------------
-- A plane to yourself delivers normally (see send_message). Until now the
-- table refused it outright (check sender_id <> recipient_id, from the
-- init schema), so allow it here. contacts keeps its own
-- user_id <> contact_user_id check: a self-send writes no contact rows.
alter table public.messages drop constraint messages_check;

-- MESSAGE_HOLDS ----------------------------------------------------------------

create table public.message_holds (
  message_id uuid primary key references public.messages (id) on delete cascade,
  sender_id uuid not null references public.users (id) on delete cascade,
  recipient_id uuid not null references public.users (id) on delete cascade,
  -- 'held': a hello waiting for Accept/Block. 'blocked': will never be
  -- delivered. (Accepting deletes the row: delivered = no row.)
  state text not null check (state in ('held', 'blocked')),
  created_at timestamptz not null default now(),
  decided_at timestamptz
);

-- One waiting plane per sender -> recipient (backstop for send_message's
-- own check, which runs under an advisory lock).
create unique index message_holds_one_waiting_idx
  on public.message_holds (sender_id, recipient_id) where state = 'held';
create index message_holds_recipient_held_idx
  on public.message_holds (recipient_id) where state = 'held';

alter table public.message_holds enable row level security;
-- No policies, no grants: server functions only.
revoke all on public.message_holds from anon, authenticated;

-- Used by the messages policy. True only when the CALLER is the
-- recipient of a held/blocked plane, so a sender calling it about their
-- own plane always gets false and learns nothing.
create function public.is_held_for_caller(p_message_id uuid)
returns boolean
language sql stable
security definer set search_path = public
as $$
  select exists (
    select 1 from public.message_holds h
    where h.message_id = p_message_id and h.recipient_id = auth.uid()
  );
$$;

revoke all on function public.is_held_for_caller(uuid) from public, anon;
grant execute on function public.is_held_for_caller(uuid) to authenticated;

-- MESSAGES POLICY ---------------------------------------------------------------

drop policy "participants can view their messages" on public.messages;

create policy "senders, and recipients of delivered planes, can view messages"
  on public.messages for select
  using (
    auth.uid() = sender_id
    or (auth.uid() = recipient_id and not public.is_held_for_caller(id))
  );

-- flight_events' policy ("participants can view flight events for their
-- messages") checks `exists (select 1 from public.messages ...)`, which is
-- itself filtered by the policy above, so events of a held plane are hidden
-- from its recipient too. No change needed.

-- INTERNAL HELPERS (server only) ------------------------------------------------

-- p_user accepts p_other: pending -> accepted, and p_other's held plane is
-- delivered.
create function public.contact_accept_internal(p_user uuid, p_other uuid)
returns void
language plpgsql
security definer set search_path = public
as $$
begin
  update public.contacts
    set status = 'accepted', updated_at = now()
    where user_id = p_user and contact_user_id = p_other and status = 'pending';
  delete from public.message_holds
    where recipient_id = p_user and sender_id = p_other and state = 'held';
end;
$$;

revoke all on function public.contact_accept_internal(uuid, uuid) from public, anon, authenticated;

-- Has p_other accepted p_user? (Their row for p_user says 'accepted'.)
create function public.has_accepted(p_other uuid, p_user uuid)
returns boolean
language sql stable
security definer set search_path = public
as $$
  select exists (
    select 1 from public.contacts
    where user_id = p_other and contact_user_id = p_user and status = 'accepted'
  );
$$;

revoke all on function public.has_accepted(uuid, uuid) from public, anon, authenticated;

-- SEND_MESSAGE -------------------------------------------------------------------
-- Same signature as 20261218120000_flight_timing.sql (create or replace
-- keeps its grants). New: the first-contact block before the send-limit
-- check, the hold/contact writes after the insert, and stranger timing.
--
-- Sending to yourself skips the first-contact rules entirely: no hold, no
-- pending or contact rows, the real route (distance 0 when you have a home
-- city), and the usual send limit.
--
-- New errors (raised before anything is written or counted):
--   FIRST_PLANE_WAITING       a plane to this person is already waiting
--                             (also what a sender blocked before being
--                             accepted gets -- see the file header)
--   RECIPIENT_BLOCKED_BY_YOU  the sender has blocked this recipient

create or replace function public.send_message(
  p_recipient_id uuid,
  p_content_type text,
  p_content_text text default null,
  p_content_strokes jsonb default null,
  p_pen_color text default null,
  p_paper_style text default null,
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

  -- FIRST CONTACT ---------------------------------------------------------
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
    pen_color, paper_style, departed_at, duration_ms, status,
    delivery_mode, dev_time_scale
  ) values (
    v_sender_id, p_recipient_id, p_content_type, p_content_text, p_content_strokes,
    p_pen_color, p_paper_style, now(), round(v_duration_sec * 1000)::bigint, 'in_flight',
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

-- LAND_MESSAGE -------------------------------------------------------------------
-- Unchanged, except a recipient can't land (or probe) a held plane: they
-- get the same error as for a message that doesn't exist.

create or replace function public.land_message(p_message_id uuid)
returns public.messages
language plpgsql
security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_message public.messages;
begin
  select * into v_message from public.messages where id = p_message_id;

  if v_message is null
     or (v_uid = v_message.recipient_id
         and exists (select 1 from public.message_holds where message_id = p_message_id)) then
    raise exception 'message not found';
  end if;
  if v_uid is null or (v_uid <> v_message.sender_id and v_uid <> v_message.recipient_id) then
    raise exception 'not authorized';
  end if;
  if v_message.status = 'landed' then
    return v_message;
  end if;
  if now() < v_message.departed_at + make_interval(secs => v_message.duration_ms / 1000.0) then
    raise exception 'NOT_YET_LANDED';
  end if;

  update public.messages
    set status = 'landed', landed_at = now()
    where id = p_message_id
    returning * into v_message;

  insert into public.flight_events (message_id, event_type, progress_at_trigger)
  values (p_message_id, 'landed', 1);

  return v_message;
end;
$$;

-- GET_FLIGHT_VIEW ----------------------------------------------------------------
-- Two changes from 20261217120100:
--   * The recipient of a held plane gets 'message not found'.
--   * The other person's location is shown only if they have accepted the
--     caller; otherwise exactly what 'hidden' shows. Covers strangers'
--     hellos and blocked people, on every plane between the two.
--   * A plane to yourself uses your own visibility setting.

create or replace function public.get_flight_view(p_message_id uuid)
returns table (
  counterpart_role text,
  visibility text,
  place_label text,
  heading text,
  distance_miles integer,
  distance_precision text
)
language plpgsql
stable
security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_message public.messages;
  v_other uuid;
  v_role text;
  v_visibility text;
  v_loc public.user_locations;
  v_route public.message_routes;
  v_heading text;
begin
  if v_uid is null then
    raise exception 'not authenticated';
  end if;

  select * into v_message from public.messages where id = p_message_id;
  if v_message.id is null
     or (v_uid = v_message.recipient_id
         and exists (select 1 from public.message_holds where message_id = p_message_id)) then
    raise exception 'message not found';
  end if;
  if v_uid <> v_message.sender_id and v_uid <> v_message.recipient_id then
    raise exception 'not authorized';
  end if;

  if v_uid = v_message.sender_id then
    v_other := v_message.recipient_id;
    v_role := 'recipient';
  else
    v_other := v_message.sender_id;
    v_role := 'sender';
  end if;

  if v_other = v_uid or public.has_accepted(v_other, v_uid) then
    select location_visibility into v_visibility from public.users where id = v_other;
  end if;
  v_visibility := coalesce(v_visibility, 'hidden');
  select * into v_loc from public.user_locations where user_id = v_other;
  select * into v_route from public.message_routes where message_id = p_message_id;

  if v_route.message_id is not null then
    v_heading := public.compass_8(
      case when v_role = 'recipient' then v_route.bearing_deg else v_route.arrival_from_deg end
    );
  end if;

  counterpart_role := v_role;
  visibility := v_visibility;
  heading := v_heading;
  place_label := null;
  distance_miles := null;
  distance_precision := 'none';

  if v_visibility = 'region' then
    if v_loc.user_id is not null then
      place_label := coalesce(v_loc.region_name || ', ', '') || v_loc.country_name;
    end if;
    if v_route.message_id is not null then
      distance_miles := (round(v_route.distance_miles / 100) * 100)::int;
      distance_precision := 'nearest_100';
    end if;
  elsif v_visibility in ('city', 'precise') then
    if v_loc.user_id is not null then
      place_label := v_loc.city_name || ', ' || v_loc.country_name;
    end if;
    if v_route.message_id is not null then
      if v_visibility = 'city' then
        distance_miles := (round(v_route.distance_miles / 10) * 10)::int;
        distance_precision := 'nearest_10';
      else
        distance_miles := round(v_route.distance_miles)::int;
        distance_precision := 'exact';
      end if;
    end if;
  end if;

  return next;
end;
$$;

-- CONTACT RPCs (client API) --------------------------------------------------------
-- Errors: NOTHING_TO_ACCEPT, BLOCKED, INVALID_SOURCE, 'user not found',
-- 'cannot add yourself'.

-- Accept a waiting hello: the sender becomes an accepted contact and their
-- held plane is delivered. Idempotent for someone already accepted.
create function public.accept_contact(p_user_id uuid)
returns void
language plpgsql
security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_status text;
begin
  if v_uid is null then
    raise exception 'not authenticated';
  end if;
  select status into v_status from public.contacts
    where user_id = v_uid and contact_user_id = p_user_id;
  if v_status is null then
    raise exception 'NOTHING_TO_ACCEPT';
  elsif v_status = 'blocked' then
    raise exception 'BLOCKED';
  elsif v_status = 'pending' then
    perform public.contact_accept_internal(v_uid, p_user_id);
  end if;
end;
$$;

-- Block anyone (from a hello now; from Contacts later). Their waiting
-- plane, if any, will never be delivered. They are not told.
create function public.block_contact(p_user_id uuid)
returns void
language plpgsql
security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not authenticated';
  end if;
  if p_user_id = v_uid then
    raise exception 'cannot block yourself';
  end if;
  if not exists (select 1 from public.users where id = p_user_id) then
    raise exception 'user not found';
  end if;

  insert into public.contacts (user_id, contact_user_id, source, status)
  values (v_uid, p_user_id, 'manual', 'blocked')
  on conflict (user_id, contact_user_id) do update
    set status = 'blocked', updated_at = now();

  update public.message_holds
    set state = 'blocked', decided_at = now()
    where recipient_id = v_uid and sender_id = p_user_id and state = 'held';
end;
$$;

-- Unblock (for the Settings list, later): removes the block entirely, so
-- their next plane arrives as a new hello. Planes sent while blocked stay
-- undelivered for good.
create function public.unblock_contact(p_user_id uuid)
returns void
language plpgsql
security definer set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'not authenticated';
  end if;
  delete from public.contacts
    where user_id = auth.uid() and contact_user_id = p_user_id and status = 'blocked';
end;
$$;

-- Add a contact (replaces the app's direct insert). Adding someone whose
-- hello is waiting accepts it. Refuses someone you've blocked (unblock
-- first).
create function public.add_contact(p_user_id uuid, p_source text default 'manual')
returns void
language plpgsql
security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_status text;
begin
  if v_uid is null then
    raise exception 'not authenticated';
  end if;
  if p_source not in ('device', 'manual') then
    raise exception 'INVALID_SOURCE';
  end if;
  if p_user_id = v_uid then
    raise exception 'cannot add yourself';
  end if;
  if not exists (select 1 from public.users where id = p_user_id) then
    raise exception 'user not found';
  end if;

  select status into v_status from public.contacts
    where user_id = v_uid and contact_user_id = p_user_id;
  if v_status = 'blocked' then
    raise exception 'BLOCKED';
  elsif v_status = 'pending' then
    perform public.contact_accept_internal(v_uid, p_user_id);
  elsif v_status is null then
    insert into public.contacts (user_id, contact_user_id, source, status)
    values (v_uid, p_user_id, p_source, 'accepted');
  end if;
end;
$$;

-- Remove an accepted contact (the old ALL policy allowed deletes; this
-- keeps that possible). Their next plane arrives as a hello.
create function public.remove_contact(p_user_id uuid)
returns void
language plpgsql
security definer set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'not authenticated';
  end if;
  delete from public.contacts
    where user_id = auth.uid() and contact_user_id = p_user_id and status = 'accepted';
end;
$$;

-- The caller's waiting hellos: who, and when the plane lands. Never the
-- message id, text, strokes, pen or paper, and no location.
create function public.list_hellos()
returns table (
  sender_id uuid,
  handle text,
  display_name text,
  departed_at timestamptz,
  arrives_at timestamptz
)
language sql stable
security definer set search_path = public
as $$
  select h.sender_id, u.handle, u.display_name, m.departed_at,
         m.departed_at + make_interval(secs => m.duration_ms / 1000.0)
  from public.message_holds h
  join public.messages m on m.id = h.message_id
  join public.users u on u.id = h.sender_id
  where h.recipient_id = auth.uid() and h.state = 'held'
  order by m.departed_at desc;
$$;

-- The caller's blocked list (Settings, later).
create function public.list_blocked()
returns table (user_id uuid, handle text, display_name text, blocked_at timestamptz)
language sql stable
security definer set search_path = public
as $$
  select c.contact_user_id, u.handle, u.display_name, c.updated_at
  from public.contacts c
  join public.users u on u.id = c.contact_user_id
  where c.user_id = auth.uid() and c.status = 'blocked'
  order by c.updated_at desc;
$$;

revoke all on function public.accept_contact(uuid) from public, anon;
revoke all on function public.block_contact(uuid) from public, anon;
revoke all on function public.unblock_contact(uuid) from public, anon;
revoke all on function public.add_contact(uuid, text) from public, anon;
revoke all on function public.remove_contact(uuid) from public, anon;
revoke all on function public.list_hellos() from public, anon;
revoke all on function public.list_blocked() from public, anon;
grant execute on function public.accept_contact(uuid) to authenticated;
grant execute on function public.block_contact(uuid) to authenticated;
grant execute on function public.unblock_contact(uuid) to authenticated;
grant execute on function public.add_contact(uuid, text) to authenticated;
grant execute on function public.remove_contact(uuid) to authenticated;
grant execute on function public.list_hellos() to authenticated;
grant execute on function public.list_blocked() to authenticated;
