# Step 9 runbook (real weather): for the owner

Nothing here is run by Claude. Every step below is yours, on the live
project. Nothing secret goes in git or in chat.

This file grows with each step 9 PR. PR 1 (`flight-story`) adds the first
section; PR 3 adds deploying the `weather-sweep` function, its secrets and
the switch.

## PR 1: flight story and progress anchor

**Read the migration first:**
`supabase/migrations/20261222120000_flight_story_and_progress_anchor.sql`.
It changes existing rows, so read its "EXISTING LETTERS" header before
pushing. Then:

```bash
npx supabase db push
```

### What it does to existing letters

- Duplicate `landed` events (two rows for one landing, from the old race
  between the minute sweep and the app) are deleted. The earliest of each
  letter is kept.
- Every letter gets a server-only `message_flight_state` row and its seeded
  story:
  - **Landed letters** get the whole story at once. Each moment is stamped
    with when the plane really passed it (`departed_at + duration_ms ×
    progress`), never with the landing time.
  - **In-flight letters** get the moments already passed; the rest appear
    as the plane reaches them.
- Old letters' flight logs change, in the new app, from the fixed script
  (tree line, birds, crosswind, rain, updraft) to their own 2–5 moments.
- Timing, content, status and `landed_at` don't change. Every letter's
  progress anchor starts at `0` / `null`, which is exactly the old flight.

### Old app builds (anything built before this PR)

Old builds keep working. Here is exactly what they see after the push:

- **`flight_events`:** old builds never read it, so the new column-level
  grant doesn't affect them.
  - Anything else that reads it directly with `select=*` now gets
    `permission denied for table flight_events`. That covers a REST call,
    a script, or a tool in the SQL editor run as `authenticated`.
  - Such a reader must list its columns (`id, message_id, event_type,
    progress_at_trigger, occurred_at, detail, is_real_weather`) or call
    `get_flight_log`.
- **Writes:** clients lose every write grant on `messages` and
  `flight_events`. Old builds never wrote them directly (only through
  `send_message` and `land_message`), so nothing breaks.
- **`visible_messages`:** gains two columns, `progress_anchor` and
  `progress_anchor_at`. Old builds read it with `select *` and ignore them.
- **The flight log:** old builds still show their fixed script, not the
  letter's seeded story. If the two people are on different builds, their
  logs differ.
- **Landing:** works on old builds. `land_message` behaves as before, except
  that it now never writes a second `landed` event. Anonymous callers are
  refused outright; before, they got "not authorized".
- **After real weather is switched on (PR 3, not yet):** an old build's
  plane **jumps backward** when a delay is added to a letter. Its ETA is
  right again after it reloads the letter. This is why weather stays off
  until the new build is on every device.

### What the new build needs

The new app reads `get_flight_log`, so install the new build only after this
migration is on the project. If it's installed first, Tracking's log shows
only "Departed" and the map has no markers until the push.
