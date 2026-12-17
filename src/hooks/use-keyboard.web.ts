import { useEffect, useState } from 'react';

// Browsers have no keyboard events, but on phones the on-screen keyboard
// shrinks the *visual* viewport while the layout viewport stays put, so the
// keyboard covers the bottom of the page. The covered height is what's left
// between the bottom of the visual viewport and the bottom of the window.
// Below this, a change is browser chrome (URL bar), not a keyboard.
const MIN_KEYBOARD_PX = 120;

function measure(): { visible: boolean; height: number } {
  const vv = typeof window !== 'undefined' ? window.visualViewport : null;
  if (!vv) return { visible: false, height: 0 };
  const covered = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
  return covered >= MIN_KEYBOARD_PX ? { visible: true, height: covered } : { visible: false, height: 0 };
}

export function useKeyboard(): { visible: boolean; height: number } {
  const [state, setState] = useState(measure);

  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const update = () =>
      setState((prev) => {
        const next = measure();
        return prev.visible === next.visible && prev.height === next.height ? prev : next;
      });
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
    };
  }, []);

  return state;
}
