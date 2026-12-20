# Step 9 runbook (real weather): for the owner

Nothing here is run by Claude. Every step below is yours, on the live
project. Nothing secret goes in git or in chat.

One section per step 9 PR: PR 1 (`flight-story`), PR 2 (`real-weather`) and
PR 3 (`weather-schedule`). PR 3's section, **"Turn real weather on"**, is
the step-by-step setup and the switch.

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

### The switch

See PR 3, "Turn real weather on", step g.

## PR 3: Turn real weather on

PR 3 adds `supabase/migrations/20261222140000_weather_sweep_schedule.sql`.
Every 15 minutes it runs `public.weather_sweep_request()`, which calls the
`weather-sweep` Edge Function **only if** weather is switched on **and**
all three Vault secrets below exist. Until then it does nothing at all, and
nothing calls Open-Meteo.

Every step is yours. Each is marked **Terminal** (run in the `PaperTrail`
folder on your Mac) or **Dashboard** (supabase.com, your project).

**Never paste a key, a secret or the database password into chat**, or
into any file in the project folder.

### a. Check the legacy API keys (Dashboard)

1. Open **Project Settings → API Keys**.
2. Look for a **Legacy API keys** tab with an `anon` / `public` key. That
   key is a long value starting with `eyJ`.
   - **If it is there and enabled:** good, carry on.
   - **If there is no legacy anon key**, or it has been disabled, and you
     only have `sb_publishable_…` and `sb_secret_…` keys: **stop here and
     tell Claude.** The weather function keeps JWT verification on, and that
     needs the legacy anon key. Working around it is a decision for you to
     make, not something to do quietly.

You'll copy the anon key into Vault in step d. Copy it from this page
directly; don't put it anywhere else.

### b. Deploy the function (Terminal)

```bash
npx supabase functions deploy weather-sweep
```

JWT verification stays **on**, which is the default. Never add
`--no-verify-jwt`.

### c. Set the function's shared secret (Terminal)

This makes a random value and writes it straight into a file in your home
folder (not the project folder). It never shows it on screen:

```bash
printf 'WEATHER_SWEEP_SECRET=%s\n' "$(openssl rand -hex 32)" > ~/weather-sweep-secret.env
```

Load it into the function's secrets:

```bash
npx supabase secrets set --env-file ~/weather-sweep-secret.env
```

Keep the file until you've finished step d; you need the value there.

You can do this in the Dashboard instead: **Edge Functions → Secrets → Add
new secret**, named `WEATHER_SWEEP_SECRET`.

Optional, only with a paid Open-Meteo plan (see i): add `OPEN_METEO_API_KEY`
and `OPEN_METEO_BASE` the same way.

### d. Create the three Vault secrets (Dashboard)

Open **Integrations → Vault** (on older dashboards, **Project Settings →
Vault**) and add three secrets. The names must be exactly these:

| Name | Value |
| --- | --- |
| `weather_sweep_url` | `https://<project-ref>.supabase.co/functions/v1/weather-sweep` (`<project-ref>` is in your dashboard's address bar) |
| `weather_sweep_anon_key` | the legacy **anon** key from step a (starts with `eyJ`). **Not** the `service_role` key. |
| `weather_sweep_secret` | the value after `WEATHER_SWEEP_SECRET=` in `~/weather-sweep-secret.env` |

To copy the shared secret, open the file in TextEdit:

```bash
open -e ~/weather-sweep-secret.env
```

Copy only the part after the `=`, with no spaces or line break. It must be
exactly the same as the function secret, or every call gets a 401.

When all three are saved, delete the file:

```bash
rm ~/weather-sweep-secret.env
```

### e. Push the schedule (Terminal)

```bash
npx supabase db push
```

Type the database password when it asks.

Before you confirm, check the list of migrations to apply. It should show
**only** `20261222140000_weather_sweep_schedule.sql`. If it also lists
`20261222120000_…` or `20261222130000_…`, stop: do PR 1's and PR 2's
sections first.

After this, the job runs every 15 minutes and does nothing, because weather
is still off.

### f. Dry check (Dashboard → SQL Editor)

Check that the job exists, once, every 15 minutes:

```sql
select jobid, jobname, schedule, command, active
from cron.job where jobname = 'weather-sweep';
```

Its recent runs. Wait 15 minutes after step e; they should say
`succeeded`:

```sql
select start_time, status, return_message
from cron.job_run_details
where jobid = (select jobid from cron.job where jobname = 'weather-sweep')
order by start_time desc limit 10;
```

Check that the three Vault secrets are found. This lists the **names**
only; never select the values:

```sql
select name from vault.decrypted_secrets where name like 'weather_sweep_%' order by name;
```

It should return three rows.

While weather is off there are no calls, so the function's logs stay empty.
Once it's on, see the logs under **Edge Functions → weather-sweep → Logs**
(or Invocations). To see what the function answered (counts only, never
secrets):

```sql
select created, status_code, content
from net._http_response order by created desc limit 10;
```

### g. The switch (SQL Editor)

**Do NOT run this until the new app build is on all of your devices.** An
older build draws the plane jumping backward when a letter is slowed.

On:

```sql
update public.weather_config set enabled = true, updated_at = now();
```

Off:

```sql
update public.weather_config set enabled = false, updated_at = now();
```

Within 15 minutes of switching on, step f's `net._http_response` query
should show a `200` whose content starts `{"ok":true`.

### h. Troubleshooting

- **401 with `{"ok":false,"error":"unauthorized"}`:** the shared secrets
  differ. Re-do steps c and d with a fresh value, and check for a stray
  space or line break in the Vault value.
- **401 with a message like `Invalid JWT` or `Missing authorization
  header`:** the gateway refused the Bearer key. `weather_sweep_anon_key`
  isn't the legacy anon JWT (for example, it's an `sb_publishable_…` key).
  Go back to step a.
- **500 `not_configured`:** the function has no `WEATHER_SWEEP_SECRET`. Do
  step c.
- **No rows in `cron.job`:** step e didn't run, or failed. Run it again.
- **Runs show `failed`:** read their `return_message`.
- **Runs `succeeded` but no calls show up:** either weather is off (step g),
  or a Vault secret is missing or misnamed. Run the names query in step f.
- **Turn it off fast:** run the **Off** line in step g. Nothing is slowed
  from the next check on, and delays already added stay as they are.
- **Stop the job altogether:** `select cron.unschedule('weather-sweep');`.
  Ask Claude before you do: running `db push` again won't bring it back,
  because the migration is already applied.

### i. Open-Meteo licensing (before making money)

Open-Meteo's free API is for **non-commercial use only**. Before the app
earns money (purchases, step 11), do one of these:

- **Use a paid Open-Meteo plan.** Set the `OPEN_METEO_API_KEY` and
  `OPEN_METEO_BASE` function secrets (step c) to the plan's key and
  customer address, then redeploy (step b).
- **Proxy through our own Edge Function**, under a licence that allows
  commercial use.

The same applies to the **city search** in the app (`src/lib/geocoding.ts`).
It calls Open-Meteo's geocoding API straight from the device, so it needs
the same treatment.
