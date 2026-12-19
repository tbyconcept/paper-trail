import { ScrollView, StyleSheet } from 'react-native';

import { HandwritingReader } from '@/components/handwriting-reader';
import { ThemedText } from '@/components/themed-text';
import { Fonts, Spacing } from '@/constants/theme';
import type { FlightMessage } from '@/lib/messages';
import { inkDrawColor } from '@/lib/stationery-core';

// The "open the letter" view -- shown in Tracking's flight-canvas slot once
// a message has landed, in place of the (now static) flight animation.
// Drawn in the letter's ink: Ink black is the app's ink (#2C3A4A), so
// letters from before D6 look exactly as they did. Pen and paper styles get
// their renderers in a later step.
export function MessageContent({ message }: { message: FlightMessage }) {
  const ink = inkDrawColor(message.ink_color);
  if (message.content_type === 'handwritten' && message.content_strokes) {
    return <HandwritingReader document={message.content_strokes} penColor={ink} />;
  }

  return (
    <ScrollView contentContainerStyle={styles.textContent}>
      <ThemedText type="default" style={[styles.text, { color: ink }]}>
        {message.content_text}
      </ThemedText>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  textContent: {
    padding: Spacing.three,
  },
  // The letter itself: the one place (with Compose's text box) that uses
  // the letter font.
  text: {
    fontFamily: Fonts.letterFont,
    fontSize: 20,
    lineHeight: 30,
  },
});
