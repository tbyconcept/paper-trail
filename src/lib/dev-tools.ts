// ============================================================================
// DEV-ONLY / TEMPORARY -- remove in build step 8 (real purchase flow).
// grep tag: DEV-ONLY(send-limit)
// ============================================================================
//
// Lets an allowlisted developer account reset today's free-send count so
// testing doesn't dead-end at the Shop screen. Server side is
// public.dev_reset_send_limit() -- see
// supabase/migrations/20261216120000_dev_reset_send_limit.sql, which also
// explains why it refuses any account not in public.dev_testers.
//
// Callers must only render UI for this behind `__DEV__` (false in release
// builds), so the button never exists in a shipped app.

import { supabase } from '@/lib/supabase';

export async function devResetSendLimit(): Promise<void> {
  if (!__DEV__) {
    throw new Error('devResetSendLimit is dev-only');
  }
  const { error } = await supabase.rpc('dev_reset_send_limit');
  if (error) {
    if (error.message.includes('DEV_ONLY')) {
      throw new Error(
        'This account is not in public.dev_testers — add it in the Supabase SQL editor first.',
      );
    }
    throw error;
  }
}

// ============================================================================
// DEV-ONLY / TEMPORARY -- grep tag: DEV-ONLY(time-scale)
// ============================================================================
//
// Speed-ups a dev tester can pick in Compose, so a multi-day Standard
// flight can be watched end to end in minutes. send_message divides the
// flight time by the factor, and refuses any factor but 1 from an account
// not in public.dev_testers (see 20261218120000_flight_timing.sql). The
// picker is rendered only behind `__DEV__` and only for accounts whose
// get_send_options() says devTimeScaleAvailable.
//
// Remove together with dev_testers.

export const DEV_TIME_SCALES: { factor: number; label: string }[] = [
  { factor: 1, label: 'Real time' },
  { factor: 60, label: '1 h → 1 min' },
  { factor: 1440, label: '1 day → 1 min' },
  { factor: 10080, label: '1 week → 1 min' },
];

// ============================================================================
// DEV-ONLY / TEMPORARY -- grep tag: DEV-ONLY(weather)
// ============================================================================
//
// "Simulate headwind" in Tracking: delays the dev tester's OWN in-flight
// Standard letter as real weather would, so the weather line, the badge and
// the re-timed plane can be seen without waiting for a forecast. Server side
// is public.dev_apply_weather (20261222130000_real_weather.sql): it refuses
// accounts not in dev_testers, letters they didn't send and held planes, and
// stays inside the same cap as real weather. Rendered only behind `__DEV__`
// and only for accounts whose get_send_options() says devTimeScaleAvailable.
//
// Remove together with dev_testers.

export const DEV_WEATHER_DELAY_MIN = 30;

// Returns how many milliseconds were added (0: nothing to add -- Express,
// landed, or the cap is used up).
export async function devApplyWeather(messageId: string): Promise<number> {
  if (!__DEV__) {
    throw new Error('devApplyWeather is dev-only');
  }
  const { data, error } = await supabase.rpc('dev_apply_weather', {
    p_message_id: messageId,
    p_delay_min: DEV_WEATHER_DELAY_MIN,
    p_condition: 'wind',
    p_severity: 'strong',
  });
  if (error) {
    if (error.message.includes('DEV_ONLY')) {
      throw new Error('Not allowed: dev testers only, on your own in-flight Standard letters.');
    }
    throw error;
  }
  return typeof data === 'number' ? data : Number(data ?? 0);
}
