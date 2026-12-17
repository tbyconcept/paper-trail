import { useEffect, useState } from 'react';
import { Keyboard, Platform } from 'react-native';

// Whether the on-screen keyboard is up, and how tall it is. iOS gets the
// "will" events so layout changes ride along with the keyboard animation;
// Android only fires "did" events. See use-keyboard.web.ts for the browser.
export function useKeyboard(): { visible: boolean; height: number } {
  const [state, setState] = useState({ visible: false, height: 0 });

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const show = Keyboard.addListener(showEvent, (e) =>
      setState({ visible: true, height: e.endCoordinates.height }),
    );
    const hide = Keyboard.addListener(hideEvent, () => setState({ visible: false, height: 0 }));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  return state;
}
