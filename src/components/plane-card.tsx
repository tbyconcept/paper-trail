// One plane as a card: direction, status, text preview and time. The
// styling is the old Inbox list row's, now used on the person screen.
import { Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Spacing } from '@/constants/theme';
import { formatArrival } from '@/lib/flight-time';
import { hasLanded, remainingFlightMs, type InboxEntry } from '@/lib/messages';

export function PlaneCard({
  entry,
  now,
  unread = false,
  onPress,
}: {
  entry: InboxEntry;
  now: number;
  unread?: boolean;
  onPress: () => void;
}) {
  const { message, direction } = entry;
  const landed = hasLanded(message, now);
  const timestamp = message.landed_at ?? message.departed_at;
  const preview = message.content_type === 'typed' ? message.content_text : 'Handwritten note';
  const status = landed ? (unread ? 'Landed · new' : 'Landed') : 'In flight';

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => [pressed && styles.pressed]}>
      <ThemedView type="backgroundElement" style={styles.row}>
        <View style={styles.rowHeader}>
          <ThemedText type="default">
            {direction === 'sent' ? 'You sent' : 'You received'}
          </ThemedText>
          <ThemedText
            type="smallBold"
            themeColor={landed && !unread ? 'textSecondary' : 'accentOnCard'}>
            {status}
          </ThemedText>
        </View>
        {preview ? (
          <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
            {preview}
          </ThemedText>
        ) : null}
        <ThemedText type="small" themeColor="textSecondary">
          {landed
            ? new Date(timestamp).toLocaleString()
            : `${formatArrival(remainingFlightMs(message, now))} · sent ${new Date(timestamp).toLocaleString()}`}
        </ThemedText>
      </ThemedView>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    padding: Spacing.three,
    borderRadius: Spacing.two,
    gap: Spacing.half,
  },
  rowHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  pressed: {
    opacity: 0.7,
  },
});
