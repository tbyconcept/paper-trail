// One person's pigeonhole: every plane between us, newest first. Opened
// from a cubby on the Inbox wall.
import { router, Stack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { PlaneCard } from '@/components/plane-card';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { MaxContentWidth, PaperColors, Spacing } from '@/constants/theme';
import { useAuth } from '@/lib/auth-context';
import { hasLanded, listInboxMessages, type InboxEntry } from '@/lib/messages';
import { personLabel } from '@/lib/pigeonholes';
import { loadReadMessageIds, markMessageRead } from '@/lib/read-markers';

const ARRIVAL_TICK_MS = 15_000;

export default function PersonScreen() {
  const { userId, name } = useLocalSearchParams<{
    userId: string;
    name?: string;
  }>();
  const { profile } = useAuth();
  const [entries, setEntries] = useState<InboxEntry[]>([]);
  const [readIds, setReadIds] = useState<Set<string>>(() => new Set());
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ARRIVAL_TICK_MS);
    return () => clearInterval(id);
  }, []);

  useFocusEffect(
    useCallback(() => {
      if (!profile || !userId) return;
      let cancelled = false;
      const loadedAt = Date.now();
      setNow(loadedAt);
      // listInboxMessages is newest first already; this person's planes are
      // a filter of it (one query shape for both screens). Read markers get
      // all planes, for the first-launch baseline.
      listInboxMessages(profile.id)
        .then(async (all) => [all, await loadReadMessageIds(profile.id, all, loadedAt)] as const)
        .then(
          ([all, read]) => {
            if (cancelled) return;
            setEntries(all.filter((entry) => entry.otherParty.id === userId));
            setReadIds(read);
            setError(null);
          },
          (err) => {
            if (!cancelled) setError(err instanceof Error ? err.message : 'Could not load planes.');
          },
        )
        .finally(() => {
          if (!cancelled) setLoaded(true);
        });
      return () => {
        cancelled = true;
      };
    }, [profile, userId]),
  );

  const title = name || (entries[0] ? personLabel(entries[0].otherParty) : '');
  // "Maya Chen" -> "Maya"; a handle-only label ("@maya") is kept whole.
  const firstName = title.split(/\s+/)[0] ?? '';

  async function open(entry: InboxEntry) {
    const landed = hasLanded(entry.message, now);
    if (profile && landed && entry.direction === 'received' && !readIds.has(entry.message.id)) {
      // TODO(read-state): on-device marker until the server stores reads.
      setReadIds((prev) => new Set(prev).add(entry.message.id));
      await markMessageRead(profile.id, entry.message.id).catch(() => {});
    }
    // Tracking is also the reader: a landed plane opens on its message.
    router.push({
      pathname: '/tracking/[messageId]',
      params: { messageId: entry.message.id },
    });
  }

  return (
    <ThemedView style={styles.container}>
      <Stack.Screen options={{ title }} />
      <SafeAreaView style={styles.safeArea} edges={['left', 'right', 'bottom']}>
        <ScrollView
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={styles.content}>
          {error ? (
            <ThemedText type="small" themeColor="error">
              {error}
            </ThemedText>
          ) : null}
          {loaded && !error && entries.length === 0 ? (
            <ThemedText type="default" themeColor="textSecondary" style={styles.empty}>
              No planes between you yet.
            </ThemedText>
          ) : null}
          {entries.map((entry) => (
            <PlaneCard
              key={entry.message.id}
              entry={entry}
              now={now}
              unread={
                entry.direction === 'received' &&
                hasLanded(entry.message, now) &&
                !readIds.has(entry.message.id)
              }
              onPress={() => void open(entry)}
            />
          ))}
        </ScrollView>
        {/* Always shown, also before any planes: opens Compose the same
            way the Contacts tab does. */}
        <View style={styles.footer}>
          <Pressable
            accessibilityRole="button"
            onPress={() =>
              router.push({ pathname: '/compose/[contactId]', params: { contactId: userId } })
            }
            style={({ pressed }) => [styles.sendButton, pressed && styles.pressed]}>
            <ThemedText type="button" themeColor="onAccent" numberOfLines={1}>
              {firstName ? `Send a plane to ${firstName}` : 'Send a plane'}
            </ThemedText>
          </Pressable>
        </View>
      </SafeAreaView>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  safeArea: {
    flex: 1,
  },
  content: {
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
    padding: Spacing.four,
    gap: Spacing.two,
  },
  footer: {
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
    paddingHorizontal: Spacing.four,
    paddingTop: Spacing.two,
    paddingBottom: Spacing.three,
  },
  // Same primary button as Compose's Send.
  sendButton: {
    backgroundColor: PaperColors.gold,
    borderRadius: Spacing.three,
    paddingVertical: Spacing.three,
    paddingHorizontal: Spacing.three,
    alignItems: 'center',
  },
  pressed: {
    opacity: 0.7,
  },
  empty: {
    textAlign: 'center',
    marginTop: Spacing.five,
  },
});
