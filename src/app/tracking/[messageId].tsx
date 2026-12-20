import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { FlightCanvas } from '@/components/flight-canvas';
import { FlightLegend } from '@/components/flight-legend';
import { MessageContent } from '@/components/message-content';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Spacing } from '@/constants/theme';
import { useAuth } from '@/lib/auth-context';
import { flightEndpoints, flightSummary } from '@/lib/flight-labels';
import { fetchFlightView, formatDistance, type FlightView } from '@/lib/location';
import { arrivalMs, flightTiming } from '@/lib/flight-progress';
import {
  flightLogLine,
  flightLogRefreshMs,
  legendTypes,
  storyMarkers,
  type FlightLogRow,
} from '@/lib/flight-story';
import { formatArrival } from '@/lib/flight-time';
import {
  fetchFlightLog,
  fetchMessage,
  landMessage,
  NotYetLandedError,
  type FlightMessage,
} from '@/lib/messages';
import { supabase } from '@/lib/supabase';

type OtherParty = { handle: string | null; displayName: string | null };

const FLIGHT_VIEW_REFRESH_MS = 30_000;
type TrackingView = 'message' | 'flight';

// Progress comes only from the server's timing on the letter (departed_at,
// duration_ms and, from step 9, the progress anchor): the server is the
// timing authority. The flight log and the map's markers come from
// public.get_flight_log -- the same rows for sender and recipient, holding
// only story moments the plane has already passed. While the letter flies,
// both are re-read every 30 s (5 s for Express) and on focus, so a re-timed
// flight or a newly reached moment shows up on its own.
export default function TrackingScreen() {
  // Done goes back to whatever opened this screen, the same place the iOS
  // back swipe goes: a person's screen (their plane cards), the Inbox (the
  // "on the way" strip), or the Inbox under the onboarding practice plane
  // (from=onboarding; first-flight pushes this on top of the Inbox).
  //   from=compose: Compose replaces itself with this screen after a send,
  //   so going back would land on whatever opened Compose. Done goes to
  //   the Inbox instead, where the new plane shows on its way.
  //   Nothing to go back to (opened from a link or on a cold start): the
  //   Inbox.
  const { messageId, from } = useLocalSearchParams<{ messageId: string; from?: string }>();
  const leave = () => {
    if (from === 'compose') router.dismissTo('/inbox');
    else if (router.canGoBack()) router.back();
    else router.replace('/inbox');
  };
  const { profile } = useAuth();
  const [message, setMessage] = useState<FlightMessage | null>(null);
  const [otherParty, setOtherParty] = useState<OtherParty | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  // null until the first get_flight_log answer.
  const [flightLogRows, setFlightLogRows] = useState<FlightLogRow[] | null>(null);
  // Which of the two views ("open the letter" vs. the flight path/log) is
  // showing once landed -- message-first is the default, with a way back to
  // the flight side. Meaningless (and hidden) until landed.
  const [view, setView] = useState<TrackingView>('message');
  const landAttempted = useRef(false);

  useEffect(() => {
    let cancelled = false;
    fetchMessage(messageId).then(
      (data) => {
        if (!cancelled) {
          setMessage(data);
          setView('message');
        }
      },
      (err) => {
        if (!cancelled) setLoadError(err instanceof Error ? err.message : 'Could not load flight.');
      },
    );
    return () => {
      cancelled = true;
    };
  }, [messageId]);

  // What we may see about the other participant's location, by THEIR
  // current visibility (get_flight_view). Re-fetched on focus and every
  // 30 s, so a change of setting reaches an open Tracking screen within
  // ~30 s -- it applies retroactively to letters already in flight. Until
  // it loads (or if it fails) the other person is treated as hidden.
  const [flightView, setFlightView] = useState<FlightView | null>(null);
  const refreshFlightView = useCallback(() => {
    let cancelled = false;
    fetchFlightView(messageId).then(
      (next) => {
        if (!cancelled) setFlightView(next);
      },
      (err) => console.warn('Could not load flight view', err),
    );
    return () => {
      cancelled = true;
    };
  }, [messageId]);
  useFocusEffect(refreshFlightView);
  useEffect(() => {
    const id = setInterval(refreshFlightView, FLIGHT_VIEW_REFRESH_MS);
    return () => clearInterval(id);
  }, [refreshFlightView]);

  // The letter (its timing may have been re-timed by the server) and its
  // flight log, re-read together. Failures keep what is shown.
  const refreshFlight = useCallback(() => {
    let cancelled = false;
    fetchFlightLog(messageId).then(
      (rows) => {
        if (!cancelled) setFlightLogRows(rows);
      },
      (err) => console.warn('Could not load flight log', err),
    );
    fetchMessage(messageId).then(
      (data) => {
        if (!cancelled) setMessage(data);
      },
      (err) => console.warn('Could not refresh flight', err),
    );
    return () => {
      cancelled = true;
    };
  }, [messageId]);
  useFocusEffect(refreshFlight);
  const refreshMs = message ? flightLogRefreshMs(message.delivery_mode, message.status === 'landed') : null;
  useEffect(() => {
    if (refreshMs === null) return;
    const id = setInterval(refreshFlight, refreshMs);
    return () => clearInterval(id);
  }, [refreshFlight, refreshMs]);

  useEffect(() => {
    if (!message || !profile) return;
    const otherId = message.sender_id === profile.id ? message.recipient_id : message.sender_id;
    let cancelled = false;
    supabase
      .from('profiles')
      .select('handle, display_name')
      .eq('id', otherId)
      .maybeSingle()
      .then(({ data }) => {
        if (!cancelled && data) setOtherParty({ handle: data.handle, displayName: data.display_name });
      });
    return () => {
      cancelled = true;
    };
  }, [message, profile]);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, []);

  // Rebuilt only when the timing itself changes, not on every re-read of
  // the letter, so the canvas keeps its "never go back" floor.
  const departedAt = message?.departed_at ?? null;
  const durationMs = message?.duration_ms ?? null;
  const anchor = message?.progress_anchor ?? 0;
  const anchorAt = message?.progress_anchor_at ?? null;
  const timing = useMemo(
    () =>
      departedAt !== null && durationMs !== null
        ? flightTiming({
            departed_at: departedAt,
            duration_ms: durationMs,
            progress_anchor: anchor,
            progress_anchor_at: anchorAt,
          })
        : null,
    [departedAt, durationMs, anchor, anchorAt],
  );
  const landed = message?.status === 'landed';
  // Start = sender, end = recipient; whoever is viewing is "You". The other
  // person's marker/place follow their visibility -- see the PRIVACY note
  // in src/lib/flight-labels.ts.
  const viewerIsSender = !!message && !!profile && message.sender_id === profile.id;
  const toSelf = !!message && message.sender_id === message.recipient_id;
  const otherName = toSelf ? 'yourself' : (otherParty?.displayName ?? otherParty?.handle ?? '…');
  const { start, end } = flightEndpoints(viewerIsSender, otherParty, flightView);
  const summary = flightSummary(viewerIsSender, flightView, flightView ? formatDistance(flightView) : null);
  // Rounded on purpose ("Arrives in about 8 days"): the server adds a fixed
  // privacy offset of up to ±15% to every duration, so an exact countdown
  // would be false precision. See src/lib/flight-time.ts.
  const remainingMs = timing ? arrivalMs(timing) - now : null;
  const timingTags = [
    message?.delivery_mode === 'express' ? 'Express' : null,
    // DEV-ONLY(time-scale): make a sped-up test flight obvious.
    message?.dev_time_scale ? `Dev ×${message.dev_time_scale}` : null,
  ].filter(Boolean);

  // Small buffer past the server's own duration to avoid a NOT_YET_LANDED
  // round trip from client/server clock skew.
  // NOT_YET_LANDED: the server's arrival is later than our copy of the
  // timing says (it was re-timed); re-read the letter and try again then.
  useEffect(() => {
    if (!message || landed || !timing) return;
    if (now < arrivalMs(timing) + 750) return;
    if (landAttempted.current) return;

    landAttempted.current = true;
    landMessage(message.id).then(
      (landedMessage) => {
        setMessage(landedMessage);
        refreshFlight();
      },
      (err) => {
        landAttempted.current = false;
        if (err instanceof NotYetLandedError) refreshFlight();
      },
    );
  }, [message, landed, now, timing, refreshFlight]);

  const markers = useMemo(() => storyMarkers(flightLogRows ?? []), [flightLogRows]);
  const markerTypes = useMemo(() => legendTypes(markers), [markers]);
  // Until the log loads, its first line is already known.
  const flightLog = useMemo(() => {
    if (flightLogRows) {
      return flightLogRows.map((row) => ({
        key: row.id,
        label: flightLogLine(row),
        at: new Date(row.occurred_at).getTime(),
      }));
    }
    return departedAt ? [{ key: 'departed', label: 'Departed', at: new Date(departedAt).getTime() }] : [];
  }, [flightLogRows, departedAt]);

  if (loadError) {
    return (
      <ThemedView style={styles.container}>
        <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right', 'bottom']}>
          <ThemedText themeColor="error">{loadError}</ThemedText>
          <Pressable onPress={leave} hitSlop={12}>
            <ThemedText type="link">Done</ThemedText>
          </Pressable>
        </SafeAreaView>
      </ThemedView>
    );
  }

  if (!message) {
    return (
      <ThemedView style={styles.container}>
        <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right', 'bottom']}>
          <ThemedText themeColor="textSecondary">Loading flight…</ThemedText>
        </SafeAreaView>
      </ThemedView>
    );
  }

  return (
    <ThemedView style={styles.container}>
      <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right', 'bottom']}>
        <ThemedView style={styles.header}>
          <ThemedText type="smallBold">
            {viewerIsSender
              ? `${landed ? 'Delivered to' : 'In flight to'} ${otherName}`
              : `${landed ? 'Delivered from' : 'In flight from'} ${otherName}`}
          </ThemedText>
          <Pressable onPress={leave} hitSlop={12}>
            <ThemedText type="link">Done</ThemedText>
          </Pressable>
        </ThemedView>

        {landed ? (
          <ThemedView style={styles.viewToggle}>
            <ViewToggleButton label="Message" active={view === 'message'} onPress={() => setView('message')} />
            <ViewToggleButton label="Flight" active={view === 'flight'} onPress={() => setView('flight')} />
          </ThemedView>
        ) : null}

        <ThemedView type="backgroundElement" style={styles.flightCanvasCard}>
          {landed && view === 'message' ? (
            // "Message" is the default view once landed -- "open the
            // letter" in place of the (now static) flight animation, with
            // the toggle above as the way back to the flight side.
            <MessageContent message={message} />
          ) : timing ? (
            <>
              <FlightCanvas
                fold={message.fold}
                timing={timing}
                landed={landed}
                start={start}
                end={end}
                markers={markers}
              />
              <FlightLegend types={markerTypes} />
            </>
          ) : null}
        </ThemedView>

        <ThemedText type="default">
          {[
            summary,
            landed ? 'Landed' : remainingMs !== null ? formatArrival(remainingMs) : null,
          ]
            .filter(Boolean)
            .join(' · ')}
        </ThemedText>
        {timingTags.length > 0 ? (
          <ThemedText type="small" themeColor="textSecondary">
            {timingTags.join(' · ')}
          </ThemedText>
        ) : null}

        <ThemedView style={styles.log}>
          <ThemedText type="smallBold">Flight log</ThemedText>
          {flightLog.map((entry) => (
            <ThemedText key={entry.key} type="small" themeColor="textSecondary">
              {formatLogTime(entry.at, durationMs ?? 0)} — {entry.label}
            </ThemedText>
          ))}
        </ThemedView>
      </SafeAreaView>
    </ThemedView>
  );
}

// A flight of a day or more spans dates, so its log lines carry the date.
function formatLogTime(at: number, durationMs: number): string {
  const date = new Date(at);
  if (durationMs < 24 * 60 * 60 * 1000) return date.toLocaleTimeString();
  return date.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function ViewToggleButton({
  label,
  active,
  onPress,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable onPress={onPress} style={styles.viewToggleButtonPressable}>
      <ThemedView type={active ? 'backgroundSelected' : 'backgroundElement'} style={styles.viewToggleButton}>
        <ThemedText type="small">{label}</ThemedText>
      </ThemedView>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  safeArea: {
    flex: 1,
    paddingHorizontal: Spacing.four,
    gap: Spacing.three,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: Spacing.two,
  },
  viewToggle: {
    flexDirection: 'row',
    gap: Spacing.two,
  },
  viewToggleButtonPressable: {
    flex: 1,
  },
  viewToggleButton: {
    paddingVertical: Spacing.two,
    alignItems: 'center',
    borderRadius: Spacing.two,
  },
  flightCanvasCard: {
    flex: 1,
    borderRadius: Spacing.three,
    overflow: 'hidden',
    padding: Spacing.two,
  },
  log: {
    gap: Spacing.one,
    paddingBottom: Spacing.four,
  },
});
