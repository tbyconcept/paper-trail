-- ============================================================================
-- DEV-ONLY / TEMPORARY -- remove in build step 8 (real purchase flow).
-- grep tag: DEV-ONLY(send-limit)
-- ============================================================================
--
-- Hitting the daily free-send cap routes Compose to the Shop (paywall),
-- which has no purchase flow yet, so testing dead-ends after 3 sends. This
-- adds a way for *allowlisted developer accounts only* to reset their own
-- send count for today.
--
-- Why this can't reach real users:
--   * dev_testers has RLS enabled and NO policies, and no grants to
--     anon/authenticated, so no client can read it or add itself. The only
--     way onto the list is SQL run as the project owner (dashboard SQL
--     editor / psql), by hand.
--   * dev_reset_send_limit() refuses anyone not on that list, so even a
--     client that somehow called it gets 'DEV_ONLY: not a dev tester'.
--   * The in-app button that calls it is wrapped in `__DEV__`, which is
--     false (and stripped) in release builds -- see src/lib/dev-tools.ts.
--
-- To remove (step 8): a new migration with
--   drop function public.dev_reset_send_limit();
--   drop table public.dev_testers;
-- and delete src/lib/dev-tools.ts plus its usage in src/app/paywall.tsx.

create table public.dev_testers (
  user_id uuid primary key references public.users (id) on delete cascade,
  note text,
  added_at timestamptz not null default now()
);

alter table public.dev_testers enable row level security;
-- Deliberately no policies and no grants: unreachable from the client.
revoke all on public.dev_testers from anon, authenticated;

create function public.dev_reset_send_limit()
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
  if not exists (select 1 from public.dev_testers where user_id = v_uid) then
    raise exception 'DEV_ONLY: not a dev tester';
  end if;

  -- Same current_date that send_message keys on, so the next send starts a
  -- fresh row at free_sends_used = 1.
  delete from public.send_limits
    where user_id = v_uid and date = current_date;
end;
$$;

revoke all on function public.dev_reset_send_limit() from public;
grant execute on function public.dev_reset_send_limit() to authenticated;
