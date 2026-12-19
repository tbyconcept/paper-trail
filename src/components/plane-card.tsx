// One plane as a card: the plane in its letter's fold, direction, status,
// text preview and time. The styling is the old Inbox list row's, now used
// on the person screen.
import { Pressable, StyleSheet, View } from 'react-native';

import { PaperPlane } from '@/components/paper-plane';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { PaperColors, Spacing } from '@/constants/theme';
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
        <PaperPlane
          width={36}
          fill={PaperColors.cream}
          stroke={PaperColors.ink}
          fold={message.fold}
          style={styles.plane}
        />
        <View style={styles.text}>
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
        </View>
      </ThemedView>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing.three,
    padding: Spacing.three,
    borderRadius: Spacing.two,
  },
  plane: {
    marginTop: Spacing.one,
  },
  text: {
    flex: 1,
    minWidth: 0,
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
