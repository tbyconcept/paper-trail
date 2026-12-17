import { useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Linking, Pressable, StyleSheet, TextInput } from 'react-native';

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
import { CityChangeCooldownError, setHomeCity } from '@/lib/location';

const SEARCH_DEBOUNCE_MS = 300;

// Search-and-select for a home city. Used by onboarding (home-city.tsx)
// and Settings (settings/city.tsx). Saving goes through set_home_city;
// `onSaved` runs after the server accepted it.
export function CityPicker({ onSaved }: { onSaved: () => void | Promise<void> }) {
  const [query, setQuery] = useState('');
  // The last answered search, keyed by its query: results, "searching" and
  // search errors are all derived from it for the current query.
  const [answer, setAnswer] = useState<{
    query: string;
    results: CityResult[];
    error: string | null;
  } | null>(null);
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
        (err) => {
          if (controller.signal.aborted) return;
          setAnswer({
            query: trimmed,
            results: [],
            error: err instanceof Error ? err.message : 'City search failed.',
          });
        },
      );
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [trimmed, searchable]);

  async function handleSelect(city: CityResult) {
    setSaveError(null);
    setSavingId(city.geonameId);
    try {
      await setHomeCity(city);
      await onSaved();
    } catch (err) {
      setSaveError(
        err instanceof CityChangeCooldownError
          ? err.message
          : err instanceof Error
            ? err.message
            : 'Could not save your city.',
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
        onChangeText={setQuery}
        accessibilityLabel="Search for your city"
      />

      {error ? (
        <ThemedText type="small" themeColor="accent">
          {error}
        </ThemedText>
      ) : null}

      <FlatList
        data={results}
        keyExtractor={(item) => String(item.geonameId)}
        keyboardShouldPersistTaps="handled"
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
            disabled={savingId !== null}
            accessibilityRole="button"
            accessibilityLabel={formatCityLine(item)}
            style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}>
            <ThemedText type="smallBold">{item.name}</ThemedText>
            <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
              {savingId === item.geonameId
                ? 'Saving…'
                : [item.region, item.country].filter(Boolean).join(', ')}
            </ThemedText>
          </Pressable>
        )}
      />

      <Pressable onPress={() => Linking.openURL(GEOCODING_CREDIT.url)} accessibilityRole="link">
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
  credit: {
    fontSize: 11,
    lineHeight: 16,
    textAlign: 'center',
    paddingBottom: Spacing.two,
  },
});
