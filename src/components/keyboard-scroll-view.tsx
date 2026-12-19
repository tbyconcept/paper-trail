import { forwardRef, useEffect, useImperativeHandle, useRef, type RefObject } from 'react';
import {
  Keyboard,
  Platform,
  ScrollView,
  type HostInstance,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ScrollViewInstance,
  type ScrollViewProps,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

// Shared keyboard behaviour for screens with a text field, so the keyboard
// never covers what you are typing.
//
// - iOS: automaticallyAdjustKeyboardInsets gives the scroll view a bottom
//   inset the height of the keyboard and scrolls the focused field above it,
//   so everything below the field can still be scrolled into view.
// - Drag the content to dismiss the keyboard (interactive on iOS: it follows
//   your finger). Tapping outside the field also dismisses it.
// - keyboardShouldPersistTaps="handled": a tap on a button while the keyboard
//   is up works on the FIRST tap (it isn't eaten dismissing the keyboard).
//
// Spread keyboardListProps onto a FlatList; use KeyboardScrollView in place of
// a ScrollView.
export const keyboardListProps = {
  automaticallyAdjustKeyboardInsets: true,
  keyboardShouldPersistTaps: 'handled',
  keyboardDismissMode: Platform.OS === 'ios' ? 'interactive' : 'on-drag',
} as const satisfies ScrollViewProps;

// Gap kept between the revealed block and the top of the keyboard.
const REVEAL_GAP = 12;
// Room left for a navigation bar under the status bar, so the block's top
// (the field you are typing in) is never scrolled up behind the header.
const HEADER_ROOM = 60;

type Props = ScrollViewProps & {
  // When the keyboard opens, also scroll this block (e.g. the field plus the
  // button that acts on it) fully above the keyboard, as far as it fits
  // without pushing the block's top out of view. The native inset only
  // brings the focused field itself into view.
  revealOnKeyboard?: RefObject<HostInstance | null>;
};

export const KeyboardScrollView = forwardRef<ScrollViewInstance, Props>(function KeyboardScrollView(
  { revealOnKeyboard, onScroll, scrollEventThrottle, ...rest },
  ref,
) {
  const scrollRef = useRef<ScrollViewInstance>(null);
  useImperativeHandle(ref, () => scrollRef.current as ScrollViewInstance);
  const offsetY = useRef(0);
  const insets = useSafeAreaInsets();
  const topLimit = insets.top + HEADER_ROOM;

  useEffect(() => {
    if (!revealOnKeyboard) return;
    const sub = Keyboard.addListener('keyboardDidShow', (event) => {
      const block = revealOnKeyboard.current;
      if (!block) return;
      const keyboardTop = event.endCoordinates.screenY;
      block.measureInWindow((_x, y, _width, height) => {
        const overflow = y + height - (keyboardTop - REVEAL_GAP);
        if (overflow <= 0) return;
        const room = Math.max(0, y - topLimit);
        const by = Math.min(overflow, room);
        if (by <= 0) return;
        scrollRef.current?.scrollTo({ y: offsetY.current + by, animated: true });
      });
    });
    return () => sub.remove();
  }, [revealOnKeyboard, topLimit]);

  function handleScroll(event: NativeSyntheticEvent<NativeScrollEvent>) {
    offsetY.current = event.nativeEvent.contentOffset.y;
    onScroll?.(event);
  }

  return (
    <ScrollView
      ref={scrollRef}
      {...keyboardListProps}
      {...rest}
      onScroll={handleScroll}
      scrollEventThrottle={scrollEventThrottle ?? 16}
    />
  );
});
