# Step 9 runbook (real weather): for the owner

Nothing here is run by Claude. Every step below is yours, on the live
project. Nothing secret goes in git or in chat.

This file grows with each step 9 PR. PR 1 (`flight-story`) adds the first
section, PR 2 (`real-weather`) the second; PR 3 adds the schedule,
deploying the `weather-sweep` function, its secrets and the switch.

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

## PR 2: real weather (still OFF)

**Read the migration first:**
`supabase/migrations/20261222130000_real_weather.sql`. Then:

```bash
npx supabase db push
```

**Weather stays OFF after this push.** `public.weather_config.enabled` is
`false`. While it is off, `weather_claim_due` returns nothing, so nothing is
ever slowed. Nothing calls the sweep yet either: the schedule is PR 3, and
the `weather-sweep` Edge Function is in the repo but **not deployed**.

### What it adds

- `weather_config` (one row; server-only). It holds the switch and the
  numbers:
  - the cap is 15% of the promised flight, and never more than 24 h;
  - at most 30% slower per check, and nothing under 5 minutes;
  - nothing in a flight's final 5 minutes;
  - checks every promised/8, between 1 h and 6 h;
  - forecast points rounded to 0.25°.
- Server-only weather columns on `message_flight_state`: eligibility, the
  delay added so far, the next check, failures, the claim and the sampled
  point.
- Which letters can get real weather: Standard letters on a real route of at
  least 1 mile with a promised flight of 3 h or more, never sent to
  yourself, and not dev-scaled. Express, held planes and letters to yourself
  never can.
- Functions:
  - Service-role only: `weather_claim_due`, `weather_apply_batch` and
    `weather_defer`, which the Edge Function calls.
  - Nobody can call: the internal helpers, including the shared delay
    writer `flight_add_delay_internal`.
  - DEV-ONLY(weather): `dev_apply_weather(message, minutes, condition,
    severity)` for dev testers, on their own in-flight Standard letters.
- A real-weather event in the log holds only `{severity, delay_min}`, never
  a place.

### What it changes for existing letters

Nothing visible. No letter's timing, content, status or log changes. In-flight
Standard letters that qualify get `weather_eligible = true`, and their first
check is due at once. That does nothing while weather is off.

### The new build

- It shows real-weather lines ("Strong headwinds, about 45 min slower").
- It shows a "Real weather" badge on the map and "· slowed by weather" on
  the arrival line.
- It never draws the plane further back than it already showed it.
- In development builds only, dev testers get a "Simulate headwind" button
  in Tracking. It calls `dev_apply_weather`.

Old builds don't read the flight log (they keep their fixed script), so they
never show weather lines. While weather is off, nothing is slowed, so old
builds see no change at all.

`dev_apply_weather` works as soon as this is pushed, even with weather off.
Use it on letters to yourself, or to someone on the new build: an old build's
plane jumps backward when its letter is delayed (see PR 1, "Old app builds").

### Trying it before switching it on

As a dev tester on a development build, open one of your own in-flight
Standard letters (even a short one sent to yourself) and press "Simulate
headwind". The added delay stays inside the same 15% cap; on a 5-minute
letter that is about 45 seconds.

### The switch (do NOT run yet: PR 3)

Only once the new build is on every device and PR 3's schedule and function
are live:

```sql
update public.weather_config set enabled = true, updated_at = now();
```

To switch it off again:

```sql
update public.weather_config set enabled = false, updated_at = now();
```

### Still to come in PR 3

- Migration 3: the schedule (`pg_cron` + `pg_net`). It reads three Vault
  secrets: `weather_sweep_url`, `weather_sweep_anon_key` and
  `weather_sweep_secret`.
- Deploying `weather-sweep` with JWT verification ON. Its function secret is
  `WEATHER_SWEEP_SECRET`; `OPEN_METEO_BASE` and `OPEN_METEO_API_KEY` are
  optional.
- Creating the Vault secrets (yours; nothing secret in git or chat).
- The switch above.
