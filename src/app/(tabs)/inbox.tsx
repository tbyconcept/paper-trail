// Inbox: the "Pigeonholes" wall. A header with counts, an "On the way"
// strip of planes in flight, and one cubby per person (unread first).
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { HelloCard } from '@/components/hello-card';
import { PaperPlane } from '@/components/paper-plane';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import {
  BottomTabInset,
  Fonts,
  inkAlpha,
  LabelSpacing,
  MaxContentWidth,
  PaperColors,
  Spacing,
  WebTopTabInset,
} from '@/constants/theme';
import { useAuth } from '@/lib/auth-context';
import { listContacts, type ContactProfile } from '@/lib/contacts';
import { formatLandsIn } from '@/lib/flight-time';
import { acceptHello, blockUser, listHellos, type Hello } from '@/lib/hellos';
import { hasLanded, listInboxMessages, remainingFlightMs, type InboxEntry } from '@/lib/messages';
import { buildPigeonholes, personLabel, type Pigeonhole } from '@/lib/pigeonholes';
import { loadReadMessageIds } from '@/lib/read-markers';

// Arrival text is rounded (minutes at the finest), so a slow tick is enough.
const ARRIVAL_TICK_MS = 15_000;
const COLUMNS = 3;
const MIN_ROWS = 3;
const SIDE_PADDING = 20;
const STRIP_GAP = 10;

export default function InboxScreen() {
  const { profile } = useAuth();
  const [entries, setEntries] = useState<InboxEntry[]>([]);
  const [contacts, setContacts] = useState<ContactProfile[]>([]);
  const [readIds, setReadIds] = useState<Set<string>>(() => new Set());
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [stripWidth, setStripWidth] = useState(0);
  const [hellos, setHellos] = useState<Hello[]>([]);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ARRIVAL_TICK_MS);
    return () => clearInterval(id);
  }, []);

  // Loads the planes, contacts, read markers and hellos. Runs on every
  // focus (same as Contacts) rather than subscribing to live updates --
  // coming back from the person screen also picks up the planes just
  // marked read there -- and again after Accept or Block.
  const load = useCallback(
    (isCancelled: () => boolean) => {
      if (!profile) return;
      const loadedAt = Date.now();
      setNow(loadedAt);
      Promise.all([
        // Read markers need the planes (first-launch baseline), so they
        // load after the messages.
        listInboxMessages(profile.id).then(
          async (messages) =>
            [messages, await loadReadMessageIds(profile.id, messages, loadedAt)] as const,
        ),
        listContacts(profile.id),
      ])
        .then(
          ([[messages, read], contactList]) => {
            if (isCancelled()) return;
            setEntries(messages);
            setContacts(contactList);
            setReadIds(read);
            setError(null);
          },
          (err) => {
            if (!isCancelled())
              setError(err instanceof Error ? err.message : 'Could not load inbox.');
          },
        )
        .finally(() => {
          if (!isCancelled()) setLoaded(true);
        });
      // Separate from the rest so a failure here never hides the wall.
      listHellos().then(
        (list) => {
          if (!isCancelled()) setHellos(list);
        },
        () => {
          if (!isCancelled()) setHellos([]);
        },
      );
    },
    [profile],
  );

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      load(() => cancelled);
      return () => {
        cancelled = true;
      };
    }, [load]),
  );

  // The card goes at once; the reload then brings in the delivered plane
  // and the person's cubby.
  async function handleAccept(senderId: string) {
    await acceptHello(senderId);
    setHellos((prev) => prev.filter((h) => h.senderId !== senderId));
    load(() => false);
  }

  async function handleBlock(senderId: string) {
    await blockUser(senderId);
    setHellos((prev) => prev.filter((h) => h.senderId !== senderId));
    load(() => false);
  }

  const holes = useMemo(
    () => buildPigeonholes(entries, contacts, readIds, now),
    [entries, contacts, readIds, now],
  );
  const inFlight = useMemo(
    () =>
      entries
        .filter((entry) => !hasLanded(entry.message, now))
        .sort((a, b) => remainingFlightMs(a.message, now) - remainingFlightMs(b.message, now)),
    [entries, now],
  );
  const landedCount = holes.reduce((sum, hole) => sum + hole.unread, 0);

  // Always whole rows, and at least a 3x3 wall.
  const slots = Math.max(MIN_ROWS * COLUMNS, Math.ceil(holes.length / COLUMNS) * COLUMNS);
  const rows: (Pigeonhole | null)[][] = [];
  for (let i = 0; i < slots; i += COLUMNS) {
    rows.push(Array.from({ length: COLUMNS }, (_, j) => holes[i + j] ?? null));
  }

  // Two boxes across. Until the strip has been measured, estimate from the
  // window so a box never sizes itself to its text (and runs wide).
  const { width: windowWidth } = useWindowDimensions();
  const stripOuterWidth =
    stripWidth > 0 ? stripWidth : Math.min(windowWidth, MaxContentWidth) - 2 * SIDE_PADDING;
  const stripItemWidth = Math.max(0, (stripOuterWidth - STRIP_GAP) / 2);

  return (
    <ThemedView style={styles.container}>
      <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
        <ScrollView contentContainerStyle={styles.scrollContent}>
          <ThemedText style={styles.kicker}>PAPER TRAIL</ThemedText>
          <ThemedText style={styles.title}>Inbox</ThemedText>
          <ThemedText style={styles.summary} themeColor="textSecondary">
            {landedCount} landed · {inFlight.length} on the way
          </ThemedText>

          {error ? (
            <ThemedText type="small" themeColor="error" style={styles.error}>
              {error}
            </ThemedText>
          ) : null}

          {inFlight.length > 0 ? (
            <View style={styles.section}>
              <ThemedText style={styles.sectionLabel}>ON THE WAY</ThemedText>
              <View onLayout={(e: LayoutChangeEvent) => setStripWidth(e.nativeEvent.layout.width)}>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.strip}>
                  {inFlight.map((entry) => (
                    <OnTheWayCard
                      key={entry.message.id}
                      entry={entry}
                      now={now}
                      width={stripItemWidth}
                    />
                  ))}
                </ScrollView>
              </View>
            </View>
          ) : null}

          {hellos.length > 0 ? (
            <View style={styles.section}>
              <ThemedText style={styles.sectionLabel}>NEW HELLO</ThemedText>
              <View style={styles.hellos}>
                {hellos.map((hello) => (
                  <HelloCard
                    key={hello.senderId}
                    hello={hello}
                    now={now}
                    onAccept={() => handleAccept(hello.senderId)}
                    onBlock={() => handleBlock(hello.senderId)}
                  />
                ))}
              </View>
            </View>
          ) : null}

          <View style={[styles.section, styles.wall]}>
            {rows.map((row, i) => (
              <View key={i} style={styles.wallRow}>
                {row.map((hole, j) =>
                  hole ? (
                    <Cubby key={hole.person.id} hole={hole} />
                  ) : (
                    <EmptyCubby key={`empty-${j}`} />
                  ),
                )}
              </View>
            ))}
          </View>

          {loaded && !error && holes.length === 0 ? (
            <ThemedText type="small" themeColor="textSecondary" style={styles.emptyNote}>
              Add contacts or send a plane, and each person gets a pigeonhole here.
            </ThemedText>
          ) : null}
        </ScrollView>
      </SafeAreaView>
    </ThemedView>
  );
}

function OnTheWayCard({ entry, now, width }: { entry: InboxEntry; now: number; width: number }) {
  const name = personLabel(entry.otherParty);
  const eta = formatLandsIn(remainingFlightMs(entry.message, now));
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() =>
        router.push({
          pathname: '/tracking/[messageId]',
          params: { messageId: entry.message.id },
        })
      }
      accessibilityLabel={`${entry.direction === 'sent' ? 'To' : 'From'} ${name}, ${eta}`}
      style={({ pressed }) => [styles.onTheWay, { width }, pressed && styles.pressed]}>
      <PaperPlane
        width={30}
        fill={PaperColors.sky}
        fold={entry.message.fold}
        style={styles.onTheWayIcon}
      />
      <View style={styles.onTheWayText}>
        <ThemedText style={styles.onTheWayName} numberOfLines={1}>
          {name}
        </ThemedText>
        <ThemedText style={styles.onTheWayEta} themeColor="textSecondary" numberOfLines={2}>
          {eta}
        </ThemedText>
      </View>
    </Pressable>
  );
}

function Cubby({ hole }: { hole: Pigeonhole }) {
  const name = personLabel(hole.person);
  const planes = Math.min(hole.unread, 2);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={hole.unread > 0 ? `${name}, ${hole.unread} unread` : name}
      onPress={() =>
        router.push({
          pathname: '/person/[userId]',
          params: { userId: hole.person.id, name },
        })
      }
      style={({ pressed }) => [styles.cubby, pressed && styles.pressed]}>
      {/* Each in its letter's fold: the newest in front, the next behind. */}
      {planes >= 2 ? (
        <PaperPlane
          width={48}
          fill={PaperColors.creamDeep}
          stroke={PaperColors.ink}
          fold={hole.unreadFolds[1]}
          style={[styles.plane, styles.planeBack]}
        />
      ) : null}
      {planes >= 1 ? (
        <PaperPlane
          width={48}
          fill={PaperColors.cream}
          stroke={PaperColors.ink}
          fold={hole.unreadFolds[0]}
          style={[styles.plane, styles.planeFront]}
        />
      ) : null}
      {hole.unread > 0 ? (
        <View style={styles.badge}>
          <ThemedText style={styles.badgeText}>{hole.unread}</ThemedText>
        </View>
      ) : null}
      <View style={styles.namePlate}>
        <ThemedText style={styles.name} numberOfLines={1}>
          {name}
        </ThemedText>
      </View>
    </Pressable>
  );
}

function EmptyCubby() {
  return (
    <View
      style={[styles.cubby, styles.cubbyEmpty]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants">
      <View style={styles.namePlate} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  safeArea: {
    flex: 1,
  },
  scrollContent: {
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
    paddingHorizontal: SIDE_PADDING,
    paddingTop: Spacing.three + WebTopTabInset,
    paddingBottom: BottomTabInset + Spacing.four,
  },
  kicker: {
    fontFamily: Fonts.display,
    fontSize: 12,
    lineHeight: 16,
    letterSpacing: LabelSpacing.kicker,
    color: PaperColors.mutedText,
  },
  title: {
    fontFamily: Fonts.display,
    fontSize: 46,
    lineHeight: 54,
    marginTop: Spacing.one,
  },
  summary: {
    fontFamily: Fonts.body,
    fontSize: 14,
    lineHeight: 20,
  },
  error: {
    marginTop: Spacing.two,
  },
  section: {
    marginTop: Spacing.four,
  },
  sectionLabel: {
    fontFamily: Fonts.display,
    fontSize: 12,
    lineHeight: 16,
    letterSpacing: LabelSpacing.section,
    color: PaperColors.mutedText,
    marginBottom: Spacing.two,
  },
  hellos: {
    gap: 10,
  },
  strip: {
    gap: STRIP_GAP,
  },
  onTheWay: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 10,
    borderRadius: 6,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: inkAlpha(0.55),
  },
  onTheWayIcon: {
    flexShrink: 0,
  },
  // Takes the rest of the box and shrinks to fit it: the name truncates,
  // the ETA wraps (up to two lines) instead of running past the edge.
  onTheWayText: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 0,
    minWidth: 0,
  },
  onTheWayName: {
    fontFamily: Fonts.bodyEmphasis,
    fontSize: 14,
    lineHeight: 18,
  },
  onTheWayEta: {
    fontFamily: Fonts.body,
    fontSize: 12,
    lineHeight: 16,
    flexShrink: 1,
  },
  wall: {
    backgroundColor: PaperColors.paperDark,
    borderWidth: 2,
    borderColor: PaperColors.ink,
    borderRadius: 6,
    padding: 10,
    gap: 8,
  },
  wallRow: {
    flexDirection: 'row',
    gap: 8,
  },
  cubby: {
    flex: 1,
    height: 124,
    borderRadius: 3,
    backgroundColor: PaperColors.cubby,
    // Recessed: shade falling from the top edge, light catching the bottom
    // lip. boxShadow (inset included) is supported on web and on native
    // with the New Architecture.
    boxShadow: [
      {
        offsetX: 0,
        offsetY: 6,
        blurRadius: 8,
        spreadDistance: -2,
        color: inkAlpha(0.35),
        inset: true,
      },
      {
        offsetX: 0,
        offsetY: -1,
        blurRadius: 0,
        color: 'rgba(255, 255, 255, 0.5)',
        inset: true,
      },
    ],
  },
  cubbyEmpty: {
    opacity: 0.45,
  },
  plane: {
    position: 'absolute',
  },
  // Tucked into the cubby opening, below the top edge and clear of the
  // count badge (top-right). The first (newest) plane sits left and in
  // front; the second sits right, a little lower, behind it.
  planeFront: {
    top: 26,
    left: 12,
    transform: [{ rotate: '-10deg' }],
  },
  planeBack: {
    top: 40,
    right: 8,
    transform: [{ rotate: '8deg' }],
  },
  badge: {
    position: 'absolute',
    top: 6,
    right: 6,
    minWidth: 22,
    height: 22,
    paddingHorizontal: 6,
    borderRadius: 11,
    backgroundColor: PaperColors.postalRed,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: {
    fontFamily: Fonts.display,
    fontSize: 13,
    lineHeight: 16,
    color: PaperColors.white,
  },
  namePlate: {
    position: 'absolute',
    left: 6,
    right: 6,
    bottom: 6,
    height: 30,
    borderRadius: 2,
    borderWidth: 1,
    borderColor: inkAlpha(0.4),
    backgroundColor: PaperColors.creamDark,
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  name: {
    fontFamily: Fonts.bodyEmphasis,
    fontSize: 13,
    lineHeight: 16,
    textAlign: 'center',
  },
  emptyNote: {
    marginTop: Spacing.three,
    textAlign: 'center',
  },
  pressed: {
    opacity: 0.7,
  },
});
