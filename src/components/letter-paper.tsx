import { useState, type ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { RULE_COLOR, type DrawnPaper } from '@/lib/stationery-core';

// The paper under a typed letter (Compose's text box and the reader): the
// paper color, and on Lined, a thin quiet rule under every line of text.
// The rules sit at the bottom of each line box (firstLineTop + n *
// lineHeight), so they line up with text that uses the same lineHeight and
// starts at firstLineTop; scrollY moves them with text that scrolls inside
// its own box (Compose's TextInput).
export function LetterPaper({
  paper,
  paperColor,
  lineHeight,
  firstLineTop,
  scrollY = 0,
  style,
  children,
}: {
  paper: DrawnPaper;
  paperColor: string;
  lineHeight: number;
  firstLineTop: number;
  scrollY?: number;
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  const [height, setHeight] = useState(0);
  const rules: number[] = [];
  if (paper === 'lined' && height > 0) {
    // The first rule still on screen, then one per line to the bottom.
    const first = Math.max(1, Math.ceil((scrollY - firstLineTop) / lineHeight));
    for (let n = first; ; n++) {
      const y = firstLineTop + n * lineHeight - scrollY;
      if (y > height) break;
      if (y > 0) rules.push(y);
    }
  }
  return (
    <View
      style={[{ backgroundColor: paperColor }, style]}
      onLayout={(e) => setHeight(e.nativeEvent.layout.height)}>
      {rules.map((y) => (
        <View key={y} pointerEvents="none" style={[styles.rule, { top: y - 1 }]} />
      ))}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  rule: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: 1,
    backgroundColor: RULE_COLOR,
  },
});
