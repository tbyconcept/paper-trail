// Where a plane is along its flight, from the server's timing alone.
//
// The server is the timing authority: it picks departed_at and duration_ms
// (send_message) and, from step 9, may re-time a Standard flight for real
// weather by re-anchoring progress at "now" and adding to duration_ms. The
// app only reads these values; it never changes them. The maths here is the
// same as public.flight_progress_at in
// supabase/migrations/20261222120000_flight_story_and_progress_anchor.sql:
//
//   arrival     = departed_at + duration_ms
//   progress(t) = a + (1 - a) * (t - anchor_at) / (arrival - anchor_at)   (t >= anchor_at)
//
// With the default anchor (a = 0, anchor_at = departed_at) this is the old
// (t - departed_at) / duration_ms. Kept free of imports so node --test can
// load it, and marked as worklets so the flight canvas can run it per frame.

export type FlightTimingFields = {
  departed_at: string;
  duration_ms: number;
  progress_anchor?: number | null;
  progress_anchor_at?: string | null;
};

// The same timing as plain numbers (what a worklet can hold).
export type FlightTiming = {
  departedMs: number;
  durationMs: number;
  anchor: number;
  anchorAtMs: number;
};

export function flightTiming(message: FlightTimingFields): FlightTiming {
  const departedMs = new Date(message.departed_at).getTime();
  return {
    departedMs,
    durationMs: message.duration_ms,
    anchor: message.progress_anchor ?? 0,
    anchorAtMs: message.progress_anchor_at
      ? new Date(message.progress_anchor_at).getTime()
      : departedMs,
  };
}

export function arrivalMs(timing: FlightTiming): number {
  'worklet';
  return timing.departedMs + timing.durationMs;
}

// Progress 0..1 at time nowMs.
export function progressAt(timing: FlightTiming, nowMs: number): number {
  'worklet';
  const arrival = timing.departedMs + timing.durationMs;
  if (nowMs >= arrival) return 1;
  if (nowMs <= timing.anchorAtMs) {
    // Before the last re-timing (history): from departure to the anchor.
    const span = timing.anchorAtMs - timing.departedMs;
    if (span <= 0) return 0;
    return (timing.anchor * Math.max(0, nowMs - timing.departedMs)) / span;
  }
  return (
    timing.anchor +
    ((1 - timing.anchor) * (nowMs - timing.anchorAtMs)) / (arrival - timing.anchorAtMs)
  );
}

// What the screen shows: never less than what it showed before for the same
// letter. A re-timed flight read a little late (the app polls) would
// otherwise step back by a hair; this makes it pause instead.
export function nextShownProgress(previous: number, timing: FlightTiming, nowMs: number): number {
  'worklet';
  return Math.max(previous, progressAt(timing, nowMs));
}

// The highest progress shown for each letter so far, across every place the
// plane is drawn in this app session (Tracking's flight card, and any later
// view of the same letter). A screen opened again after the server re-timed
// the flight starts from here instead of a hair behind it. Plain JS (not a
// worklet): read when a canvas mounts, written by Tracking's clock and when
// a canvas unmounts.
const lastShown = new Map<string, number>();

export function lastShownProgress(id: string): number {
  return lastShown.get(id) ?? 0;
}

export function rememberShownProgress(id: string, progress: number): number {
  const next = Math.max(lastShown.get(id) ?? 0, Math.min(1, Math.max(0, progress)));
  lastShown.set(id, next);
  return next;
}

// What to show for letter `id` now: the anchor maths, never below what was
// shown before. Records it.
export function shownProgress(id: string, timing: FlightTiming, nowMs: number): number {
  return rememberShownProgress(id, progressAt(timing, nowMs));
}

// Tests only.
export function forgetShownProgress(): void {
  lastShown.clear();
}
