// A "new hello" on the Inbox: the first plane from someone you haven't
// accepted. Shows who sent it and when it lands -- the plane stays closed
// (nothing about its contents is ever loaded) -- with Accept, or Block
// after a confirmation.
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { PaperPlane } from '@/components/paper-plane';
import { ThemedText } from '@/components/themed-text';
import { Fonts, PaperColors, Spacing } from '@/constants/theme';
import { formatLandsIn } from '@/lib/flight-time';
import type { Hello } from '@/lib/hellos';
import { personLabel } from '@/lib/pigeonholes';

export function HelloCard({
  hello,
  now,
  onAccept,
  onBlock,
}: {
  hello: Hello;
  now: number;
  // Resolve when done (the Inbox then removes the card); throw to show an
  // error on the card.
  onAccept: () => Promise<void>;
  onBlock: () => Promise<void>;
}) {
  const [confirmingBlock, setConfirmingBlock] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const name = personLabel(hello);
  const remainingMs = new Date(hello.arrivesAt).getTime() - now;
  const eta = remainingMs <= 0 ? 'has landed' : formatLandsIn(remainingMs);

  async function run(action: () => Promise<void>, failure: string) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch {
      setError(failure);
      setBusy(false);
    }
  }

  return (
    <View style={styles.card}>
      <View style={styles.who}>
        <PaperPlane
          width={34}
          fill={PaperColors.cream}
          stroke={PaperColors.ink}
          style={styles.icon}
        />
        <View style={styles.whoText}>
          <ThemedText style={styles.name} numberOfLines={1}>
            {name}
          </ThemedText>
          {/* The handle, unless the name already is the handle. */}
          {hello.handle && hello.displayName ? (
            <ThemedText style={styles.meta} themeColor="textSecondary" numberOfLines={1}>
              @{hello.handle}
            </ThemedText>
          ) : null}
          <ThemedText style={styles.meta} themeColor="textSecondary">
            {eta}
          </ThemedText>
        </View>
      </View>

      {confirmingBlock ? (
        <View style={styles.confirm}>
          <ThemedText type="small">
            Block {name}? They won’t be told, and their planes will never reach you.
          </ThemedText>
          <View style={styles.actions}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Block ${name}`}
              disabled={busy}
              onPress={() => run(onBlock, 'Couldn’t block — try again.')}
              style={({ pressed }) => [
                styles.button,
                styles.blockButton,
                (pressed || busy) && styles.pressed,
              ]}>
              <ThemedText type="smallBold" themeColor="onAccent">
                Block
              </ThemedText>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={() => {
                setConfirmingBlock(false);
                setError(null);
              }}
              hitSlop={8}>
              <ThemedText type="link">Cancel</ThemedText>
            </Pressable>
          </View>
        </View>
      ) : (
        <View style={styles.actions}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Accept ${name}`}
            disabled={busy}
            onPress={() => run(onAccept, 'Couldn’t accept — try again.')}
            style={({ pressed }) => [
              styles.button,
              styles.acceptButton,
              (pressed || busy) && styles.pressed,
            ]}>
            <ThemedText type="smallBold" themeColor="onAccent">
              {busy ? 'Accepting…' : 'Accept'}
            </ThemedText>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Block ${name}`}
            disabled={busy}
            onPress={() => {
              setConfirmingBlock(true);
              setError(null);
            }}
            hitSlop={8}>
            <ThemedText type="link" style={styles.blockLink}>
              Block
            </ThemedText>
          </Pressable>
        </View>
      )}

      {error ? (
        <ThemedText type="small" themeColor="error">
          {error}
        </ThemedText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: PaperColors.creamDark,
    borderWidth: 1.5,
    borderColor: PaperColors.gold,
    borderRadius: 6,
    padding: 12,
    gap: Spacing.three,
  },
  who: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  icon: {
    flexShrink: 0,
  },
  whoText: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 0,
    minWidth: 0,
  },
  name: {
    fontFamily: Fonts.bodyBold,
    fontSize: 14,
    lineHeight: 18,
  },
  meta: {
    fontFamily: Fonts.body,
    fontSize: 12,
    lineHeight: 16,
  },
  confirm: {
    gap: Spacing.two,
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.four,
  },
  button: {
    borderRadius: Spacing.three,
    paddingVertical: 10,
    paddingHorizontal: Spacing.four,
    alignItems: 'center',
  },
  acceptButton: {
    backgroundColor: PaperColors.gold,
  },
  blockButton: {
    backgroundColor: PaperColors.postalRed,
  },
  blockLink: {
    color: PaperColors.errorText,
  },
  pressed: {
    opacity: 0.7,
  },
});
