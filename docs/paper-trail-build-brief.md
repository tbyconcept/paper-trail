# Paper Trail — Build Brief

A real-time paper airplane messaging app. Users write a message (typed or
handwritten), fold it into a paper airplane, and send it on a real flight
to the recipient — subject to wind, rain, and other in-flight events.
Sending is either **Standard** (free, real distance ÷ real speed — a
message to Tokyo takes real weeks, same as actual mail) or **Express**
(paid, a fast courier plane, lands in seconds-to-minutes). Standard is
the app's core identity; Express is a convenience option, not a
replacement for it.

Target stack: **Expo SDK 58 (React Native 0.88)**, **Expo Router**,
**Skia** (`@shopify/react-native-skia`), **Reanimated**, **Supabase**
(Postgres, phone OTP auth, RLS, pg_cron, Edge Functions), **Expo Push
Notifications** (not built yet). Owner: Tomo (T BY CONCEPT LATEST LLC).
Repo: `tbyconcept/paper-trail`. Updated 2026-12-19.

---

## 0. Status and working rules (read this first)

### Built and merged to `main` (33b9e7c)
- Core: phone sign-in, Compose (typed and handwritten), server-authoritative
  flight timing (Standard distance ÷ 12 mph, Express curve, ±15% privacy
  offset), Tracking with flight path and log, landing sweep every minute,
  Inbox, contacts by handle.
- Location: home city (Open-Meteo search), visibility Hidden / Region /
  City, `get_flight_view`, 7-day change cooldown. **The first city save no
  longer starts the cooldown** (migration 20261220120000).
- **New look**: Fraunces everywhere, gold accent, red reserved
  (Section 6), gold **Back pill** on pushed screens, Tracking's Done and
  swipe-back return to where you came from.
- **Pigeonholes inbox** (3×3 cubby wall, "On the way" strip, person
  screen with plane cards).
- **First contact**: strangers' first plane arrives as a held "New hello"
  with Accept / Block (database rules and cards).
- **Onboarding** (Welcome, phone, code, name + handle, home city, first
  flight with a practice plane to yourself) with resume and a dev-only
  dry-run replay.
- **Settings**: profile + Edit name, Planes today, location and privacy,
  Blocked people (unblock), About, Sign out, **Delete account** (screen
  and edge function are built; the **function is not deployed yet**).
- A shared keyboard-aware scroll view so keyboards never cover fields.
- **Stationery in the database (D6 PR 1)**: `pen_style`, `ink_color`,
  `paper_style`, `fold` on every message, server-side free/paid checks,
  and **letters sealed until they land** (see Section 3).
- Tests: 381 SQL checks (`PGHOST=/tmp PGPORT=5499 PGUSER=postgres
  supabase/tests/run.sh`), unit suites via `npm run test:*`.
- **Step 9 real weather: PR 1, 2 and 3 built** (flight story and progress
  anchor; real weather; the 15-minute schedule). **Weather is OFF** until
  Tomo flips the switch, after setting it up with `docs/step9-runbook.md`
  ("Turn real weather on"). Rules as built: Section 4, "Real weather".

### Not built yet (in rough order)
1. **D6 PR 2–5: Compose pickers** (Section 9, "Stationery").
2. Cubby name-plate color labels (small polish, Section 9).
3. D7 Shop screens; D8 icon/splash in the one native rebuild.
4. ~~Step 9 real weather~~ (built, OFF until switched on); step 10 push;
   step 11 purchases + paywall;
   step 12 contacts import; step 13 TestFlight.

### Working rules for Claude Code (these are standing instructions)
- One branch per step, `gh pr create` then the owner merges. **Never merge
  yourself.** Commit and push the branch; report what you could not
  verify without a phone.
- **Never run `supabase db push`, `supabase functions deploy`, or
  `supabase config push`**, and never touch the live project. The owner
  runs `npx supabase db push` himself after the product advisor has read
  the final migration file. **Never run `config push`** (it could
  overwrite the Twilio settings). Don't edit `supabase/config.toml`.
- Database changes: **plan first** (full migration text, tests, risks) and
  wait for approval. Every new function that a client can call needs its
  grants stated; held planes and blocked users must never leak.
- **Never ask for, print or store secrets** (tokens, DB password, service
  key, Twilio credentials). `.env.local` is gitignored.
- Dev-only code is tagged (Section 7) and must be removed at step 11.
- Checks before every push: typecheck, lint (the only allowed error is
  the known `use-color-scheme.web.ts` one), all SQL tests, all unit
  suites, web screenshots at 320 / 375 / 390 where the UI changed.
- Accessibility: 44px tap targets, labels on controls, readable contrast
  (small text on paper uses `goldText` / `errorText`, Section 6).
- Say plainly in every report: what changed, what you verified, what you
  could not (anything iOS-native, keyboards, VoiceOver).

---

## 1. Core Concept

- Every message becomes a paper airplane with a real flight: a fixed
  departure time, a computed duration, and a path between sender and
  recipient.
- Position is **derived from elapsed time**, not pushed continuously from
  the server. Client recomputes position each frame (or on each screen
  visit, for long flights) from `(now - departedAt) / durationMs`. This
  keeps tracking accurate without needing a live connection open at all
  times — only event pushes (diversions, landing) need real-time delivery.
- **Server is the timing authority.** Departure time and duration are
  computed and stored server-side at send time so a client can't fake an
  early landing.

### Delivery modes (chosen by sender at Compose time)

- **Standard (default, free)** — the honest flight. Duration is computed
  from real distance at real paper-airplane cruising speed
  (`STANDARD_SPEED_MPH = 12`), so `duration_hours = distance_miles / 12`.
  A message to Tokyo genuinely takes on the order of weeks. This is the
  app's core identity: waiting for something to actually arrive, same as
  real mail — the anticipation *is* the point, not a limitation to hide.
  - Diversions (wind/rain/thermal/bird/tree) are pulled from **real
    weather along the real route on the real days the flight is
    airborne** — not a stylized zone. This requires periodically
    re-checking conditions for long-running in-flight messages (a
    scheduled sweep, not just a one-time check at send time — see
    Flight Logic below), appending new `flight_events` as real
    conditions change along the route.
  - The message is always revisitable: Inbox lists every in-flight
    message, tappable anytime, recomputing current position/ETA from
    stored timestamps — check in on day 1, then again on day 12, and
    see it having actually moved.
- **Express (paid, per-send)** — a courier plane catching a favorable
  jet stream. Uses the compressed time curve (see below) so flights land
  in seconds to minutes regardless of distance. Diversions still fire
  (same event types, for visual/emotional continuity) but are
  **stylized/decorative** rather than tied to real conditions, since a
  short flight can't meaningfully sample real multi-day weather.
  Narratively this is a *different, faster plane* — not Standard sped
  up — so Standard's honesty isn't undercut by Express existing.

**Express compression curve** (distance-aware, capped so nothing takes
unreasonably long):
```
MIN_DURATION_SEC = 20     // floor — even next-door has a minimum flight feel
MAX_DURATION_SEC = 600    // 10 min cap — longest possible Express flight
REFERENCE_DISTANCE_MI = 12000  // ~max real-world distance between two points

express_duration_sec = MIN_DURATION_SEC
  + (MAX_DURATION_SEC - MIN_DURATION_SEC) * sqrt(distance_mi / REFERENCE_DISTANCE_MI)
```
Both constants (`STANDARD_SPEED_MPH`, the Express curve constants) should
be config values, not hardcoded, so they can be tuned after real-world
testing.

### Recipient-controlled location privacy

The destination shown on a sender's Tracking screen is **not the
recipient's literal live location by default**. Each user sets their own
standing visibility preference (in Settings, applies to all incoming
flights toward them — not chosen per-conversation or by the sender):

- **Hidden (default)** — no destination marker at all. Tracking shows
  only heading/direction and ETA (e.g. "flying east, ETA 3 days"). This
  is the default for every new user; nothing about a recipient's
  whereabouts is inferable from watching the flight.
- **Region-level** — a general area is shown as the destination (e.g.
  "somewhere in the Kanto region"), not a precise point.
- **City-level** — the recipient's city is shown as a labeled point on
  the map, similar to the original prototype's fixed city labels.
- **Precise/live** — a real destination marker, closest to a
  delivery-tracker experience (opt-in only, never default).

This preference lives on the recipient's `users` row and is read at
render time by the sender's Tracking screen — it is not baked into
`messages` at send time, so a recipient can change their mind and it
applies retroactively to any message still in flight, not just future
ones. `distance_miles` (used for duration/weather calculations) is
always computed from the recipient's real location server-side
regardless of this setting — the privacy setting only controls what's
**displayed**, never what's used for the underlying physics.

**DECIDED (2026-12-16): where location comes from.**
- Every user picks a **home city** (search + select; geocoded to a city
  center point plus region/country labels). That city is the default
  location used for distance, duration and weather, and for the
  Region/City display levels. No device location permission needed.
- **Precise/live is included in v1 as an opt-in**: the user can allow
  exact (GPS) location in Settings. Foreground-only (updated when the app
  is open) — no background location tracking.
- `location_visibility` still defaults to **hidden** for everyone; the
  chosen city is the location *used*, not necessarily *shown*.
- Location columns must never be readable by other users directly: RLS
  blocks it, and senders get only what the recipient's visibility allows
  through a server function. Precise coordinates are stored only for users
  who opted in, and are deleted when they switch back.
- A flight keeps the distance computed at send time; if the recipient
  moves mid-flight, the route is not recomputed.
- Build order: (A) city picker + `location_visibility` + Settings +
  Tracking display, (B) Precise/GPS opt-in (needs expo-location, native
  rebuild), (C) step 7 real distance-based duration + Standard/Express
  toggle. Step 9 (real weather) follows.

---

## 2. Screens

**The visual source of truth is the design canvas** ("Paper Trail: Inbox
cubbies and display type" artifact, 390×844 phone boards, which still show
Courier Prime in places; **this brief wins**). Section 9 records every
design decision; this list is the functional summary.

1. **Inbox** (home tab) — the **Pigeonholes** 3×3 cubby wall; "New hello"
   cards for first contacts; "On the way" strip.
2. **Contacts** (tab) — list of accepted contacts, add by handle, Settings
   link. A contact page and optional device import are still to come.
3. **Person screen** — one person's plane cards (newest first) and a gold
   "Send a plane to <name>" button.
4. **Compose** — Type or Handwrite; Standard/Express; Send. **Pickers
   (D6)**: Pen (handwriting only), Ink, Paper, Fold, in a slim bar that
   stays **above the keyboard** so nothing is hidden while typing.
5. **Tracking** (per message) — Message / Flight toggle, flight path, ETA,
   event badge, flight log. Destination honors the recipient's
   `location_visibility`, read at render time. Done and swipe-back return
   to the screen that opened it (Inbox after sending).
6. **Shop** (D7, not built) — tabs Pens / Colors / Paper / Planes
   (cosmetic only), extra sends.
7. **Settings** — profile, planes today, location and privacy, Blocked
   people, About, Sign out, Delete account. Later rows: Pen and paper
   (defaults), default fold, notifications (arrive with their features).
8. **Onboarding** — see Section 9.
9. **App icon and splash** — final art exported (Section 9).

---

## 3. Data Model (Supabase / Postgres)

Actual tables and the rules that matter. Migrations live in
`supabase/migrations/`; the SQL tests in `supabase/tests/` document the
intended behavior.

```
users
  id, handle, display_name, location_visibility
  ('hidden' default | 'region' | 'city'; 'precise' is rejected until GPS
  part B), created_at. Clients may update their own display_name.

user_locations
  user_id, city_geoname_id, city_name, region_name, country_name,
  country_code, city_lat, city_lon, timezone, created_at,
  city_changed_at (NULL = never changed; one change per 7 days; the FIRST
  save does not start the cooldown; dev testers exempt)

contacts
  user_id, contact_user_id, source ('device'|'manual'|'accepted'),
  status ('pending'|'accepted'|'blocked'), updated_at
  -- clients can only SELECT their own rows; every change goes through
  -- server functions: accept_contact, block_contact, unblock_contact,
  -- add_contact, remove_contact, list_hellos, list_blocked

message_holds   (server-only: RLS on, no policies, no grants)
  message_id, sender_id, recipient_id, state ('held'|'blocked'),
  decided_at. One 'held' per sender→recipient. A held or blocked plane is
  invisible to its recipient in every column.

messages
  id, sender_id, recipient_id,
  content_type ('typed'|'handwritten'), content_text, content_strokes
  (jsonb vector strokes),
  pen_style (handwritten only: ballpoint|pencil|fountain|brush|marker|dip),
  ink_color (black|indigo|postal_red|graphite|marbled|pinstripe|chevron|
  wave; graphite only with Pencil and always with Pencil),
  paper_style (plain|lined|kraft|graph|vellum|pastel_rose|pastel_butter|
  pastel_mint|pastel_sky),
  fold (dart|glider|needle|swallow|delta|stunt),
  delivery_mode ('standard'|'express'), dev_time_scale,
  departed_at, duration_ms, landed_at, status ('in_flight'|'landed'),
  created_at.   (`plane_type` for photos is NOT created yet; add it with
  the photo feature after launch.)

  SEALED UNTIL IT LANDS: clients have no SELECT on the content columns
  of `messages`. They read letters through the view
  `public.visible_messages`, which applies the row rule (own planes; planes
  to you that are not held or blocked) and returns content_text,
  content_strokes, pen, ink and paper as NULL for a recipient until the
  plane has landed. The fold, timing and status stay readable in flight
  (the strip, cubby and flight view need them). A column added to
  `messages` later is not readable by the app until granted or exposed
  through the view.

message_routes
  message_id, distance_miles, bearing_deg, arrival_from_deg, origin and
  destination geoname ids. Held first planes have NO route (flat
  `default_distance_mi` = 500 timing, ~1.7 days Standard, and that plane
  keeps its flat duration even after Accept).

flight_events (message_id, event_type, progress_at_trigger, occurred_at,
  detail, is_real_weather) — today only 'departed'/'landed' are persisted;
  the in-flight log is a client-side stand-in until step 9.
flight_timing_config — server-only constants (speed, floors, offsets,
  default_distance_mi, dev scaled minimum).
send_limits (user_id, date, free_sends_used, free_sends_cap=3).
  NOTE: the day boundary is the database date (UTC). At launch switch it
  to each person's own local midnight (their home city timezone is saved).
purchases (id, user_id, product_id, type 'extra_sends'|'cosmetic',
  purchased_at) — exists, not used yet.
dev_testers — DEV-ONLY, see Section 7.
```

Server functions clients call: `send_message`, `land_message`,
`get_flight_view`, `get_send_options`, `set_home_city`,
`set_location_visibility`, and the contact functions above. Errors the
app maps to friendly text: `FIRST_PLANE_WAITING`,
`RECIPIENT_BLOCKED_BY_YOU`, `SEND_LIMIT_EXCEEDED`, `CITY_CHANGE_COOLDOWN`,
`INVALID_COSMETIC`, `COSMETIC_LOCKED`, `EXPRESS_NOT_AVAILABLE`.

**Edge Function `delete-account`** (built, **not deployed**): POST only,
requires the caller's sign-in token, deletes that auth user with the admin
API; database cascades remove everything of theirs (letters sent and
received, planes in flight, contacts, holds, location, send counts).
Deploy with `npx supabase functions deploy delete-account` (JWT
verification stays ON; never `--no-verify-jwt`). Test only on a throwaway
account.

---

## 4. Flight Logic

**On send:**
1. Compute distance between sender/recipient (approximate location or a
   stored city/region per user — decide based on how much precision you
   want to expose; exact GPS may be more than this app needs).
2. Compute `duration_ms`:
   - **Standard**: `distance_miles / STANDARD_SPEED_MPH` (hours → ms)
   - **Express**: the compression curve from section 1
3. **Standard only**: fetch real wind/rain data along the route (weather
   API, e.g. Open-Meteo) for conditions expected on the days the flight
   will be airborne, and schedule diversion events accordingly.
   **Express only**: pick stylized diversion zones as `progress` ranges
   (0–1) along the path, same as before — decorative, not weather-driven.
4. Insert `messages` row with `departed_at = now()`, `duration_ms`,
   `delivery_mode`, `status = 'in_flight'`.
5. Insert a `departed` flight_event.

**DECIDED (2026-12-16): Standard weather is real AND it changes arrival
time.** Unpredictability is a feature: real mail has no exact minute, and
in an age of predictability that is part of the appeal. Consequences:
- The ETA for Standard is an *estimate* ("expected in about 3 days"), never a
  promise, and it may move as the weather sweep re-checks conditions.
  Express stays predictable (fixed compressed duration, stylized zones) —
  that is what the user pays for.
- The **server remains the only timing authority**: the sweep adjusts
  `duration_ms` server-side and logs a `flight_event` explaining why. The
  client still only derives progress from server values.
- **Never move the plane backward or make it jump.** An adjustment changes
  the *remaining* time only: current progress is preserved at the moment of
  adjustment and the rest of the flight is re-timed (e.g. re-anchor
  `departed_at`/`duration_ms` or store a progress checkpoint).
- **Bound it**: cap total weather delay and speed-up (e.g. a % of base
  duration — exact value TBD at step 9) so a letter always arrives.
- Notify sparingly: push on notable changes (e.g. "headwinds — arrival slips a
  day"), not on every sweep (ties to step 10).
- Build **after** location privacy (step 8): what the sender sees about the
  weather must respect the recipient's `location_visibility`.

**Diversion rules** (each defined by a progress range + effect — applies
to both modes, but Standard's are real-weather-sourced and Express's are
stylized, per above):
- **Wind**: lateral offset from the direct path proportional to wind
  speed; adds fixed delay to `duration_ms` once triggered.
- **Rain**: triggers stroke-distortion accumulation on handwritten
  content (or letter-jitter on typed content) — smear is **permanent**
  for that flight once triggered, capped at a max intensity so it stays
  legible.
- **Thermal**: reduces remaining `duration_ms` slightly (small speed
  boost) — narrative counterbalance to wind delay.
- **Bird encounter**: brief evasive loop animation client-side; small or
  no duration change — mostly a visual beat.
- **Stuck in a tree**: pauses progress for a fixed window (comic delay)
  before resuming — implemented as a duration increase equal to the
  pause length, triggered at a fixed or randomized progress point.

**Standard weather-sweep job** (new, needed because of real multi-day
flights): a scheduled server job (pg_cron or equivalent) that periodically
sweeps `in_flight` Standard messages whose `last_weather_check_at` is
stale, re-checks real weather along their remaining route, and appends
new `flight_events` as conditions change. This is the same kind of
infrastructure discussed for landing sweeps — one job can reasonably
cover both concerns once built.

### Real weather (step 9, as built)

Built in PRs 1–3: migrations `20261222120000`, `20261222130000`,
`20261222140000`, and the `weather-sweep` Edge Function. **OFF until Tomo
flips the switch** (`weather_config.enabled`; see the runbook). Where this
differs from the plans above, this is what the app does.

- **Standard only, and server-side only.** The `weather-sweep` Edge Function
  runs every 15 minutes (pg_cron). It asks Open-Meteo about one point,
  rounded to 0.25°, ahead of each plane, and only the server changes timing.
- **Express stays stylized**: its crosswind and rain are story moments that
  never change timing.
- **No real weather** for held planes, letters to yourself, dev-scaled
  flights or flights promised under 3 hours (nor routes under a mile).
- **Never backward.** A delay re-anchors progress at "now" and stretches
  only the rest of the flight. The app also never draws the plane behind
  where it already showed it.
- **Delay only, capped.** The total is at most min(15% of the promised time,
  24 h). Each check slows by at most 30% (headwind 1% per mph, rain 5% or
  10%, thunderstorm 15%). Delays under 5 minutes are ignored, nothing is
  re-timed in a flight's last 5 minutes, and there are no speed-ups.
- **Log lines** look like "Strong headwinds, about 45 min slower". Both
  people see the same lines. Weather text never names places, and the
  event stores only `{severity, delay_min}`.
- **Story moments** (trees, birds, updrafts and Express weather) are
  decoration only. They never change timing, and the map shows only moments
  the plane has already passed.
- **Not built:** rain smear on the letter, and weather push notifications
  (step 10).
- **DEV-ONLY(weather):** `dev_apply_weather` and the "Simulate headwind"
  button in Tracking. Remove at step 11.

**On landing** (client detects `progress >= 1` on open, or the scheduled
server job marks it independently — Standard flights especially need the
server-side sweep, since no one has the app open for weeks at a time):
update `status = 'landed'`, `landed_at = now()`, insert `landed`
flight_event, send push notification to recipient.

---

## 5. Monetization Logic

- `send_limits` tracks a **daily total** cap (not per-recipient) —
  e.g. 3 free sends/day across all recipients, resets at local midnight.
- Sending beyond the cap requires a purchased "extra send" (consumable)
  or an active subscription tier (if you add one later) — check
  `send_limits` before allowing Compose → Send.
- Cosmetics are one-time unlocks stored in `purchases`, applied as
  options in Compose. **Cosmetic only, always**: nothing in the Shop
  changes flight speed or delivery time; that belongs entirely to
  delivery mode (below). What is free vs paid is listed in Section 9.
- **Express delivery is a second, separate paid lever** — a per-send
  charge (not a cosmetic unlock) for choosing Express over the free
  default Standard mode. Justified narratively as a courier premium
  (jet-stream routing), not as "Standard sped up," so Standard's
  honesty as the default isn't undercut by Express's existence.
- No ads. No paywall on tracking, receiving, or reading messages, and no
  paywall on Standard delivery — only on sending beyond the free daily
  cap, on Express delivery, and on cosmetics.

---

## 6. Design Tokens

All tokens live in `src/constants/theme.ts` (the single place for fonts and
colors).

```
Colors:
  paper:        #EFE6D3
  paper-dark:   #E2D5B8
  ink:          #2C3A4A   (navy; "Ink black" stored as id 'black')
  gold:         #8C5E12   ACCENT: tab-bar active bar, primary buttons
                          (white/cream text), links
  goldText:     #7F5510   small gold text on cards / paper-dark (4.5:1)
  gold-light:   #F0D9A0 / #D9A441
  cream:        #F6EEDC / #FBF6EA / #F3E9D2   (cards, plane)
  postal-red:   #B5432E   ONLY for unread count badges, the red landing
                          ring, Block (confirm), Delete account, the red
                          ink choice, and the flown trail on Tracking
  errorText:    #A13C29   small error text and the hello card's Block
                          link (passes 4.5:1 on paper, paper-dark, cream)
  cubby:        #D3C39D   recessed cubby fill
  sky:          #7FA6C4 / #D5E3EE
  rain:         #56707D
  pencil:       #9C9280
  muted-text:   #5C5648

Fonts:
  EVERYTHING in Fraunces: 400 (reading text), 600 (names, emphasis,
  back pill), 700 (headings, buttons, badges, small caps labels).
  EXCEPTION `letterFont` = Courier Prime 400, only for: typed letter text
  (Compose input and the reader) and the phone-number and verification-
  code fields (Fraunces only has old-style numerals, so digits dip below
  the line; digits elsewhere, such as times and badges, keep Fraunces).
  Switching the letter font later is one line in theme.ts.
  Load per-weight with expo-font (not @import). Special Elite is retired.
  The native iOS tab bar uses the system font.

Back button: gold pill (#8C5E12) with cream "Back" and a drawn chevron,
  44pt tall, on every pushed screen (src/components/back-pill.tsx).
  Slide-up sheets (Add contact, Shop) have no back, only Done/Close.

Motifs:
  - torn-paper edges on cards
  - dashed flight path lines
  - folded-paper plane icon (not an emoji or generic aircraft icon)
```

A working browser reference implementation of the flight animation and
visual language exists (`paper-trail.jsx`, React + SVG); the app has
since ported the flight to Skia/Reanimated.

---

## 7. Build Order

1. ✅ Expo scaffold and navigation
2. ✅ Supabase project, schema, phone auth
3. ✅ Compose (typed), send → tracking, real recipient resolution
4. ✅ Flight animation in Skia/Reanimated; duration is server-authoritative
   (the client never changes `duration_ms`)
5. ✅ Handwriting canvas (Skia strokes, pressure/tilt), Inbox, read view,
   flight log reconstruction (client stand-in, `TODO(step 9)`)
6. ✅ Server landing sweep (`sweep_landed_messages`, pg_cron every minute)
7. ✅ Distance-based timing: Standard 12 mph (floor 300 s, no cap), Express
   curve (`20 + 580·√(min(distance/12000, 1))` s), ±15% seeded offset.
   Express is dev-tester-only until step 11.
8. ✅ (part A) Home city + visibility + `get_flight_view`.
   **Part B (Precise/GPS opt-in) still to build** (expo-location,
   foreground only, native rebuild, coordinates deleted on opt-out).
9. **Real weather.** Decision (2026-12-16): real weather adjusts **Standard**
   remaining time **server-side only**; the plane never jumps backward;
   total delay is capped (cap TBD); Express stays stylized. Whimsical
   moments (birds, trees) stay but must **vary per letter** (seeded so
   sender and recipient see the same story); today the in-flight story is
   a fixed script. Replace the synthesized flight log with real
   `flight_events` rows.
10. Push notifications for landing, from inside the sweep job. Notifications
    for a held first plane say only "new hello", never the content.
11. Send limits + paywall + cosmetic purchases + Express per-send charge;
    **remove the dev-only pieces below**.
12. Contacts import (optional, hashed matching) and invite flow.
13. TestFlight / internal testing.

### Design implementation
- ✅ D1 new look; D1b all-Fraunces; D2 Pigeonholes; D3 first contact
  (database + Accept/Block cards); D4 onboarding; D4c Settings + gold Back
  pill; D4d Delete account screen and function (function not deployed);
  keyboard-safe fields; Tracking Done fix.
- ⏳ **D6 Compose pickers** (Section 9, "Stationery"):
  PR 1 ✅ database + plumbing + sealing (merged).
  PR 2 folds end to end: `src/components/plane-folds.ts` (one swappable
  file for all six shapes, plus a small forward-pointing version for the
  flight view), shown in flight, cubby, strip, plane cards; the Fold
  picker; slim bar above the keyboard; remembers the last choices per
  account on the device.
  PR 3 free pen / ink / paper: Ballpoint, Pencil, Ink black / Indigo /
  Postal red, Plain, Lined; sheets; locked items open a quiet "Coming soon
  in the Shop" sheet; contrast fixes; optional per-point timestamps
  (needed later for Brush).
  PR 4 paid pens (Fountain, Marker, then Dip, Brush).
  PR 5 paid papers (pastels, Graph, Kraft, Vellum), then paid inks
  (Pinstripe, Wave, Chevron, Marbled, and patterned ink on typed text
  drawn as a Skia mask with a hidden copy for VoiceOver).
  Paid items stay locked even for dev testers until their renderer
  exists; an id with no renderer falls back to the nearest free look.
- D5 Contacts: list is restyled; a contact page (with Express once on
  sale) and import remain.
- Small polish: cubby name-plate color labels (about six muted colors,
  stored on the server per contact so they follow you to a new phone).
- D7 Shop tabs (browse first; purchases at step 11).
- D8 icon / adaptive icon / splash (final files exist) in the **single
  batched native rebuild** with push, GPS and contacts. Also set
  `app.json` splash/Android colors to #8C5E12.

### After launch (decided, not in v1)
- **Photos** (first update): moderation / UGC rules, EXIF GPS stripping,
  private storage with a link valid only after landing, only between
  accepted contacts; add `plane_type`.
- **Travel mode** (temporary city, own limit); Precise/GPS opt-in.
- Dark/tinted icon variants. Optional: keep delivered letters from deleted
  accounts as "Deleted account" (today deleting removes them).

### Dev-only pieces to remove at step 11 (grep the tags)
- `DEV-ONLY(send-limit)`: dev_reset_send_limit() and the Shop reset button
- `DEV-ONLY(time-scale)`: dev time scale (server + debug-build picker)
- `DEV-ONLY(city-cooldown)`: dev_testers exempt from the 7-day city rule
- `DEV-ONLY(cosmetics)`: dev testers may use paid ids (in
  `can_use_cosmetic` and `get_send_options`); becomes "owns it" via
  `purchases`
- `DEV-ONLY(onboarding-replay)`: Settings row for the dry-run replay
- `DEV-ONLY(weather)`: `dev_apply_weather()` and the Tracking "Simulate
  headwind" button
- `dev_testers` table itself; Express limited to dev_testers

### Launch checklist (not yet done)
- **Profiles enumeration** (D3c): the app can still list profiles; replace
  with an exact-handle search function before TestFlight.
- **Real hello test**: needs a second account on a second phone number
  (not the first account's contact) and the first push notification test.
- Optional cap on hellos to new people per day; spam via many accounts.
- **Deploy and test `delete-account`** on a throwaway account. Reports
  (when built) must keep their own copy of an offending message; a
  deleted user's handle becomes free; narrow CORS from `*` once a web
  domain exists.
- **Send-count day boundary**: reset at each person's local midnight, not
  UTC. The onboarding practice plane uses one of the 3 free sends: decide
  whether to exempt it when the paywall is built.
- One free home-city change before the first cooldown is allowed (a small
  loosening of the location privacy rule); revisit if abused.
- Privacy policy and Terms pages (Settings shows "Coming soon").
- **Open-Meteo free tier is non-commercial**: move place search behind a
  paid Edge Function before the Shop sells anything; keep attribution.
- **Repository is public**: make it private before launch (or now).
- **Free Apple signing expires every 7 days**; the paid organization
  account (T BY CONCEPT, enrollment in progress) is needed for TestFlight
  and push. After activation switch Xcode to the org team and rebuild.
- Regenerate the Twilio Auth Token if not done; real Twilio spend is
  deferred.
- Server-side `read_at` (unread state is local markers today,
  `TODO(read-state)`).
- Re-check an unexplained "3 days" flight result from earlier testing and
  full multi-minute landing of time-scaled flights.
- Known nits: the 320px Inbox ETA clipping; Tracking opened from a
  notification has no screen under it (falls back to Inbox).

### Deferred polish ideas (not scheduled)
- **Message / Flight toggle** on landed letters ✅ exists; **replay** of
  the flight and handwriting (needs stroke timing stored; per-point
  timestamps in PR 3 would enable it).
- Ghost in-flight planes inside cubbies; ordering by recent activity and
  scrolling past 9 cubbies.
- Home-screen theme customization — **declined** (single designed
  aesthetic). Cubby name-plate colors are a label, not a theme.

---

## 8. Web Beta (parallel launch surface, not a separate build)

Expo Router already targets web, and this has been the actual dev/test
surface for most of this build so far (`npx expo start --web`) — so a
web version isn't starting from zero. Worth treating as a real,
lower-friction launch path alongside the native apps, not just a dev
convenience:

- **Already working today**: Contacts, Compose (typed), Tracking, and
  Inbox have all run in a browser during testing.
- **Skia on web**: already architected correctly via the native/web split
  pattern (`flight-canvas-impl.tsx` / `.web.tsx`, `handwriting-canvas-
  impl.tsx` / `.web.tsx`), gated on `LoadSkiaWeb()` resolving before the
  web implementation is dynamically imported. Nothing new needed here —
  just keep following this pattern as new canvas-based features are added.
- **Handwriting on web**: works via mouse/trackpad, falls back to the
  same uniform-stroke-weight path already used for finger input (no
  pressure/tilt data available, same as on a phone without a stylus).
- **Phone auth on web**: same Supabase phone OTP flow, no changes needed.
- **Push notifications on web**: genuinely different API (web push vs.
  native push) — will need separate handling whenever push notifications
  (step 10) are built; not a blocker before then.
- **No app-store review needed for web** — a web beta could plausibly
  ship *before* Apple/Google review, as an earlier route to real user
  feedback while store submission is still in progress.

---


## 9. Design Decisions (finalized 2026-12-18, updated 2026-12-19)

Where this section and older sections disagree, **this section wins**.

### Look
- **Fraunces for the whole interface** (Section 6). Courier Prime only for
  typed letter text and the phone/code fields. Accent **gold #8C5E12**.
  Postal red is reserved. Gold Back pill on pushed screens.

### Inbox: "Pigeonholes"
- 3×3 recessed cubby wall, each cubby one person, up to 2 planes poking
  out in their folds, red count badge on unread, name plate; an "On the
  way" strip for in-flight planes; "New hello" cards above the wall.
- Idea accepted for later: users can **color-label the name plates**
  (about six muted colors, plain cream default) to find people fast;
  stored per contact on the server.
- Undecided extras: ghost in-flight planes; ordering and scrolling past 9.

### Contacts and first contact
- Anyone who knows your handle can send you a plane.
- A stranger's **first plane arrives held** as "New hello" with Accept /
  Block. The hello's content stays closed until Accept. A stranger can
  have only ONE waiting plane per recipient. **Block is invisible to the
  blocked sender.** Held planes use flat 500 mi timing (~1.7 days) with no
  route (location privacy); that first plane keeps its flat duration even
  after Accept. After Accept, later planes use real distance. Location is
  shown only to people who accepted you. Replying counts as accepting.
  Unblocking resets to "no relationship" (they arrive as a new hello).
- Existing pairs were grandfathered as accepted. Sending to yourself
  delivers normally with no hold or contact rows.
- Contacts import is optional, hashed matching, off-app people are never
  saved or contacted; adding by handle always works. Express will appear
  on the contact page once on sale.

### Stationery (D6): pen, ink, paper, fold
Four per-letter choices, stored on the message and shown to the recipient
once the letter lands (the fold shows in flight too). **Cosmetic only:
nothing changes flight time.**
- **Pen** (handwriting only; typed letters have no pen): Ballpoint,
  Pencil free; Fountain, Brush, Marker, Dip pen paid. **Pencil is always
  graphite** (its ink is fixed).
- **Ink color** (typed and handwritten): free Ink black, Indigo, Postal
  red; paid Marbled, Pinstripe, Chevron, Wave. Any pen with any ink
  except Pencil.
- **Paper**: Plain and Lined free; paid Kraft, Graph, Vellum, and Pastels
  (rose / butter / mint / sky, one color per send). Works with any fold.
- **Fold**: all six free (Dart, Glider, Needle, Swallow, Delta, Stunt),
  picked per send, same speed for all. Fold art is placeholder and will be
  redrawn (Needle especially); keep shapes in one file.
- Defaults: Ballpoint, Ink black, Plain, Dart. The last choices are
  remembered per account on the device; a saved paid choice the account can
  no longer use resets to the default.
- Locked (paid) items show a small lock; tapping opens "Coming soon in the
  Shop". Until step 11 only dev testers could use paid ids, and even they
  see items locked until each renderer exists.
- **UI**: a slim bar of four small buttons (Pen, Ink, Paper, Fold, showing
  the current choice) **above the keyboard**, plus Standard/Express, so
  nothing is hidden while typing. Each opens a bottom sheet with swatches
  (44pt+, free first, then an "In the Shop" divider). Type mode shows Ink,
  Paper, Fold only; with Pencil the Ink button reads "Graphite".
- Contrast: every ink on every paper must pass 4.5:1 for small text:
  use a lighter Kraft and slightly deeper red / graphite on the papers
  where they fail; a unit test checks the whole grid.
- Typed letters stay Courier Prime in the chosen ink on the chosen paper.
  Patterned ink on typed text is drawn as a Skia mask; the Compose box
  shows the pattern's base color while typing.
- Photos are not in v1.

### Shop (cosmetic only, never changes flight speed)
Tabs: **Pens / Colors / Paper / Planes** (Planes shows the six free
folds). Prices are placeholders ("[price]") until step 11. Packs and
patterned inks need Skia shader work.

### Onboarding (built)
Welcome ("Letters that fly."), phone, code, name + handle (live
availability check), home city (planes take off from here; others never
see it unless you choose in Settings), first flight (a practice plane to
yourself, about 5 minutes, optional "Skip for now"). Five progress dots
after Welcome. It resumes at the first unfinished step; complete users
never see it. The **alerts step is added with push notifications**
(step 10).

### Settings (built)
Profile card (+ Edit name), Planes today ("2 of 3 left" with dots; resets
at the database day boundary, to become local midnight), Location and
privacy (home city, 7-day rule, visibility choices Hidden / Region / City),
People: Blocked people (Unblock), About (version, Privacy policy and Terms
"Coming soon", Open-Meteo / GeoNames credit), Account: Sign out (with
confirm), **Delete account** (postal red; type your handle to confirm;
deletes everything, including letters you already delivered, which
disappear for recipients).
Rows to add with their features: Pen and paper (defaults), default fold,
notifications (plane lands, new hello, big weather changes, quiet hours
10 PM to 8 AM), Restore purchases, Get more planes.

### Location decisions
- Planes start from the **home city**, not live location.
- The 7-day home-city change cooldown stays; the first save does not
  start it.
- Travel mode after launch; GPS opt-in later (part B).

### Flight story
- Standard: real weather at step 9; Express: stylized. Both people see
  the same story per letter. Whimsical events vary per letter.
- Compose hides nothing important behind the keyboard (see Stationery UI).

### App icon and splash (final)
- Gold #8C5E12 background, cream #FBF6EA plane, a thin gold crease clipped
  to the plane's outline, dotted trail #F0D9A0. Splash: plain gold with
  the plane and trail, no wordmark.
- Files (final): `icon.png` (1024, no alpha), `adaptive-foreground.png`
  (1024, transparent; Android background #8C5E12), `splash-icon.png`
  (1024, transparent, on gold #8C5E12). Applied in the batched native
  rebuild (D8).
