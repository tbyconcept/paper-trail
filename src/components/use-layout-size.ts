import { useCallback, useState } from 'react';
import type { LayoutChangeEvent } from 'react-native';

// The current size of a view, from its onLayout events: updated on every
// layout change, not just the first. Skia's useCanvasSize() measures once,
// when the canvas mounts; a canvas that mounts mid-animation (Compose's
// Handwrite area appearing while the keyboard goes down) kept that first,
// too-small size, so lined paper's rules (drawn across the measured size)
// were missing.
export function useLayoutSize() {
  const [size, setSize] = useState({ width: 0, height: 0 });
  const onLayout = useCallback((e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setSize((prev) => (prev.width === width && prev.height === height ? prev : { width, height }));
  }, []);
  return { size, onLayout };
}
