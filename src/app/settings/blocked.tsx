import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { CardLink, RowDivider, SettingsSection } from '@/components/settings-ui';
import { TextLink } from '@/components/onboarding-ui';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { MaxContentWidth, PaperColors, Spacing } from '@/constants/theme';
import { listBlocked, unblockUser, type BlockedPerson } from '@/lib/settings';
import { friendlySettingsError, personLabel } from '@/lib/settings-core';

// The people you've blocked (list_blocked), newest first, each with an
// Unblock link (unblock_contact). Unblocking removes the block entirely:
// their next plane arrives as a new hello; planes sent while blocked stay
// undelivered for good.
export default function BlockedPeopleScreen() {
  const [people, setPeople] = useState<BlockedPerson[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rowError, setRowError] = useState<{ id: string; text: string } | null>(null);
  const [unblocked, setUnblocked] = useState<string | null>(null);

  // Load on focus; "Try again" calls it directly.
  const load = useCallback(() => {
    let cancelled = false;
    listBlocked().then(
      (list) => {
        if (cancelled) return;
        setPeople(list);
        setLoadError(null);
      },
      (err) => {
        if (!cancelled) setLoadError(friendlySettingsError('load_blocked', err));
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);
  useFocusEffect(load);

  async function unblock(person: BlockedPerson) {
    setBusyId(person.userId);
    setRowError(null);
    setUnblocked(null);
    try {
      await unblockUser(person.userId);
      setPeople((list) => (list ?? []).filter((p) => p.userId !== person.userId));
      setUnblocked(personLabel(person));
    } catch (err) {
      setRowError({ id: person.userId, text: friendlySettingsError('unblock', err as Error) });
    } finally {
      setBusyId(null);
    }
  }

  return (
    <ThemedView style={styles.container}>
      <SafeAreaView style={styles.safeArea} edges={['left', 'right', 'bottom']}>
        <ScrollView
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={styles.content}>
          <ThemedText type="small" themeColor="textSecondary">
            People you block can’t reach you. They aren’t told.
          </ThemedText>

          {unblocked ? (
            <View style={styles.notice} accessibilityLiveRegion="polite">
              <ThemedText type="smallBold">{unblocked} is unblocked.</ThemedText>
              <ThemedText type="small">
                They can send you a plane again, but they’ll arrive as a new hello.
              </ThemedText>
            </View>
          ) : null}

          {people === null ? (
            loadError ? (
              <View style={styles.status}>
                <ThemedText type="small" themeColor="error" accessibilityLiveRegion="polite">
                  {loadError}
                </ThemedText>
                <TextLink
                  label="Try again"
                  onPress={() => {
                    setLoadError(null);
                    load();
                  }}
                />
              </View>
            ) : (
              <ThemedText type="small" themeColor="textSecondary" style={styles.status}>
                Loading…
              </ThemedText>
            )
          ) : people.length === 0 ? (
            <SettingsSection label="Blocked">
              <ThemedText type="small">No one is blocked.</ThemedText>
            </SettingsSection>
          ) : (
            <SettingsSection label={`Blocked · ${people.length}`} flush>
              {people.map((person, i) => {
                const label = personLabel(person);
                const showHandle = person.handle && label !== `@${person.handle}`;
                return (
                  <View key={person.userId}>
                    {i > 0 ? <RowDivider /> : null}
                    <View style={styles.row}>
                      <View style={styles.rowText}>
                        <ThemedText type="smallBold" numberOfLines={1}>
                          {label}
                        </ThemedText>
                        {showHandle ? (
                          <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
                            @{person.handle}
                          </ThemedText>
                        ) : null}
                        {rowError?.id === person.userId ? (
                          <ThemedText
                            type="small"
                            themeColor="error"
                            accessibilityLiveRegion="polite">
                            {rowError.text}
                          </ThemedText>
                        ) : null}
                      </View>
                      <CardLink
                        label={busyId === person.userId ? 'Unblocking…' : 'Unblock'}
                        accessibilityLabel={`Unblock ${label}`}
                        disabled={busyId !== null}
                        onPress={() => unblock(person)}
                      />
                    </View>
                  </View>
                );
              })}
            </SettingsSection>
          )}
        </ScrollView>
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
    paddingHorizontal: Spacing.three,
    paddingTop: Spacing.three,
    paddingBottom: Spacing.five,
  },
  notice: {
    marginTop: Spacing.three,
    padding: Spacing.three,
    borderRadius: Spacing.two,
    borderLeftWidth: 3,
    borderLeftColor: PaperColors.gold,
    backgroundColor: PaperColors.creamDark,
    gap: 2,
  },
  status: {
    marginTop: Spacing.four,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.one,
    minHeight: 52,
  },
  rowText: {
    flex: 1,
    gap: 2,
  },
});
