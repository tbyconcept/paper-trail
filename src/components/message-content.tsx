import { ScrollView, StyleSheet, View } from 'react-native';

import { HandwritingReader } from '@/components/handwriting-reader';
import { LetterPaper } from '@/components/letter-paper';
import { ThemedText } from '@/components/themed-text';
import { Fonts, Spacing } from '@/constants/theme';
import type { FlightMessage } from '@/lib/messages';
import { letterLook } from '@/lib/stationery-core';

// The "open the letter" view -- shown in Tracking's flight-canvas slot once
// a message has landed, in place of the (now static) flight animation.
// Drawn in the letter's pen, ink and paper (letterLook: anything this build
// can't draw falls back to the nearest free look). Ballpoint, Ink black on
// Plain is exactly the look from before D6, so older letters are unchanged.
export function MessageContent({ message }: { message: FlightMessage }) {
  const look = letterLook({
    contentType: message.content_type,
    pen: message.pen_style,
    ink: message.ink_color,
    paper: message.paper_style,
    fold: message.fold,
  });

  if (message.content_type === 'handwritten' && message.content_strokes) {
    return (
      <View style={[styles.fill, { backgroundColor: look.paperColor }]}>
        <HandwritingReader
          document={message.content_strokes}
          penColor={look.inkColor}
          pen={look.pen}
          paper={look.paper}
        />
      </View>
    );
  }

  return (
    <ScrollView
      style={{ backgroundColor: look.paperColor }}
      contentContainerStyle={styles.textScroll}>
      <LetterPaper
        paper={look.paper}
        paperColor={look.paperColor}
        lineHeight={LINE_HEIGHT}
        firstLineTop={Spacing.three}
        style={styles.textContent}>
        <ThemedText type="default" style={[styles.text, { color: look.inkColor }]}>
          {message.content_text}
        </ThemedText>
      </LetterPaper>
    </ScrollView>
  );
}

const LINE_HEIGHT = 30;

const styles = StyleSheet.create({
  fill: {
    flex: 1,
  },
  textScroll: {
    flexGrow: 1,
  },
  textContent: {
    flexGrow: 1,
    padding: Spacing.three,
  },
  // The letter itself: the one place (with Compose's text box) that uses
  // the letter font.
  text: {
    fontFamily: Fonts.letterFont,
    fontSize: 20,
    lineHeight: LINE_HEIGHT,
  },
});
