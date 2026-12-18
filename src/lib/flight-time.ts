// Human-readable, deliberately rounded flight times.
//
// Durations are decided by the server (send_message) and carry a fixed
// privacy offset of up to ±15%, so an exact countdown would be false
// precision -- and a Standard flight can run for weeks. Everything the app
// says about time remaining goes through here.

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

function about(count: number, unit: 'minute' | 'hour' | 'day'): string {
  if (count === 1) return unit === 'hour' ? 'about an hour' : `about a ${unit}`;
  return `about ${count} ${unit}s`;
}

// "less than a minute", "about 12 minutes", "about 5 hours", "about 8 days".
// Each unit is used until its rounded value reaches the next unit
// (59.6 minutes reads "about an hour", 23.6 hours "about a day").
export function formatApproxDuration(ms: number): string {
  if (ms < MINUTE_MS) return 'less than a minute';
  const minutes = Math.round(ms / MINUTE_MS);
  if (minutes < 60) return about(minutes, 'minute');
  const hours = Math.round(ms / HOUR_MS);
  if (hours < 24) return about(hours, 'hour');
  return about(Math.round(ms / DAY_MS), 'day');
}

// What Tracking and Inbox say about an in-flight letter.
export function formatArrival(remainingMs: number): string {
  if (remainingMs <= 0) return 'Landing now';
  return `Arrives in ${formatApproxDuration(remainingMs)}`;
}


// The Inbox "On the way" strip's lowercase variant: "lands in about 5
// hours", "landing now".
export function formatLandsIn(remainingMs: number): string {
  if (remainingMs <= 0) return 'landing now';
  return `lands in ${formatApproxDuration(remainingMs)}`;
}
