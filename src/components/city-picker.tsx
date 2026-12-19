import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Linking,
  Pressable,
  StyleSheet,
  TextInput,
} from 'react-native';

import { keyboardListProps } from '@/components/keyboard-scroll-view';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Fonts, PaperColors, Spacing } from '@/constants/theme';
import {
  GEOCODING_CREDIT,
  MIN_QUERY_LENGTH,
  formatCityLine,
  searchCities,
  type CityResult,
} from '@/lib/geocoding';
import { CITY_CHANGE_COOLDOWN_DAYS, CityChangeCooldownError, setHomeCity } from '@/lib/location';

const SEARCH_DEBOUNCE_MS = 300;

// Search-and-select for a home city. Used by onboarding (onboarding/city.tsx)
// and Settings (settings/city.tsx). Saving goes through set_home_city;
// `onSaved` runs after the server accepted it. Tapping a result asks for
// confirmation first, because the city can only change once a week.
export function CityPicker({
  onSaved,
  saveCity = setHomeCity,
}: {
  onSaved: () => void | Promise<void>;
  // DEV-ONLY(onboarding-replay): the dry run passes a no-op here.
  saveCity?: (city: CityResult) => Promise<void>;
}) {
  const [query, setQuery] = useState('');
  // The last answered search, keyed by its query: results, "searching" and
  // search errors are all derived from it for the current query.
  const [answer, setAnswer] = useState<{
    query: string;
    results: CityResult[];
    error: string | null;
  } | null>(null);
  const [confirming, setConfirming] = useState<CityResult | null>(null);
  const [savingId, setSavingId] = useState<number | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  const trimmed = query.trim();
  const searchable = trimmed.length >= MIN_QUERY_LENGTH;
  const current = searchable && answer?.query === trimmed ? answer : null;
  const results = current?.results ?? [];
  const searching = searchable && current === null;
  const error = saveError ?? current?.error ?? null;

  useEffect(() => {
    if (!searchable) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      searchCities(trimmed, controller.signal).then(
        (found) => setAnswer({ query: trimmed, results: found, error: null }),
        () => {
          if (controller.signal.aborted) return;
          setAnswer({
            query: trimmed,
            results: [],
            error: 'City search isn’t working right now. Try again in a moment.',
          });
        },
      );
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [trimmed, searchable]);

  function handleSelect(city: CityResult) {
    setSaveError(null);
    setConfirming(city);
  }

  async function handleConfirm(city: CityResult) {
    setSaveError(null);
    setSavingId(city.geonameId);
    try {
      await saveCity(city);
      await onSaved();
    } catch (err) {
      setConfirming(null);
      setSaveError(
        err instanceof CityChangeCooldownError
          ? err.message
          : 'We couldn’t save your city. Check your connection and try again.',
      );
    } finally {
      setSavingId(null);
    }
  }

  return (
    <ThemedView style={styles.container}>
      <TextInput
        style={styles.input}
        placeholder="Search for your city"
        placeholderTextColor={PaperColors.pencil}
        autoCorrect={false}
        autoFocus
        value={query}
        onChangeText={(text) => {
          setQuery(text);
          setConfirming(null);
        }}
        accessibilityLabel="Search for your city"
      />

      {error ? (
        <ThemedText type="small" themeColor="error">
          {error}
        </ThemedText>
      ) : null}

      {confirming ? (
        <ThemedView
          type="backgroundElement"
          style={styles.confirmCard}
          accessibilityLiveRegion="polite">
          <ThemedText type="smallBold">
            Make {formatCityLine(confirming)} your home city?
          </ThemedText>
          <ThemedText type="small">
            You can only change your home city once a week ({CITY_CHANGE_COOLDOWN_DAYS} days), so
            check it’s the right one.
          </ThemedText>
          <ThemedView style={styles.confirmActions}>
            <Pressable
              onPress={() => setConfirming(null)}
              disabled={savingId !== null}
              accessibilityRole="button"
              hitSlop={8}
              style={({ pressed }) => [styles.secondaryButton, pressed && styles.rowPressed]}>
              <ThemedText type="small">Choose another</ThemedText>
            </Pressable>
            <Pressable
              onPress={() => handleConfirm(confirming)}
              disabled={savingId !== null}
              accessibilityRole="button"
              accessibilityLabel={`Confirm ${formatCityLine(confirming)}`}
              style={({ pressed }) => [styles.primaryButton, pressed && styles.rowPressed]}>
              <ThemedText type="button" style={styles.primaryButtonText}>
                {savingId !== null ? 'Saving…' : 'Confirm'}
              </ThemedText>
            </Pressable>
          </ThemedView>
        </ThemedView>
      ) : (
        <FlatList
          data={results}
          keyExtractor={(item) => String(item.geonameId)}
          // Results below the keyboard can be scrolled into view; a drag
          // dismisses the keyboard; a tap on a city works the first time.
          {...keyboardListProps}
          style={styles.list}
          ListEmptyComponent={
            searching ? (
              <ActivityIndicator color={PaperColors.pencil} style={styles.spinner} />
            ) : searchable && !error ? (
              <ThemedText type="small" themeColor="textSecondary">
                No cities found for “{trimmed}”.
              </ThemedText>
            ) : undefined
          }
          renderItem={({ item }) => (
            <Pressable
              onPress={() => handleSelect(item)}
              accessibilityRole="button"
              accessibilityLabel={formatCityLine(item)}
              style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}>
              <ThemedText type="smallBold">{item.name}</ThemedText>
              <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
                {[item.region, item.country].filter(Boolean).join(', ')}
              </ThemedText>
            </Pressable>
          )}
        />
      )}

      <Pressable
        onPress={() => Linking.openURL(GEOCODING_CREDIT.url)}
        accessibilityRole="link"
        style={styles.creditLink}>
        <ThemedText type="small" themeColor="textSecondary" style={styles.credit}>
          {GEOCODING_CREDIT.text}
        </ThemedText>
      </Pressable>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    gap: Spacing.two,
  },
  input: {
    fontFamily: Fonts.body,
    fontSize: 18,
    borderRadius: Spacing.two,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.three,
    backgroundColor: PaperColors.paperDark,
  },
  list: {
    flex: 1,
  },
  spinner: {
    marginTop: Spacing.three,
  },
  row: {
    paddingVertical: Spacing.two,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: PaperColors.pencil,
  },
  rowPressed: {
    opacity: 0.6,
  },
  confirmCard: {
    borderRadius: Spacing.two,
    padding: Spacing.three,
    gap: Spacing.two,
  },
  confirmActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: Spacing.three,
    backgroundColor: 'transparent',
  },
  // 44 pt minimum tap targets.
  secondaryButton: {
    minHeight: 44,
    justifyContent: 'center',
    paddingVertical: Spacing.two,
    paddingHorizontal: Spacing.two,
  },
  primaryButton: {
    minHeight: 44,
    justifyContent: 'center',
    backgroundColor: PaperColors.gold,
    borderRadius: Spacing.two,
    paddingVertical: Spacing.two,
    paddingHorizontal: Spacing.three,
  },
  primaryButtonText: {
    color: PaperColors.white,
  },
  creditLink: {
    minHeight: 44,
    justifyContent: 'center',
  },
  credit: {
    fontSize: 11,
    lineHeight: 16,
    textAlign: 'center',
  },
});
