import { createContext, useCallback, useContext, useEffect, useRef, useState, type PropsWithChildren, type RefObject } from 'react';
import {
  findNodeHandle, Keyboard, KeyboardAvoidingView, Platform, ScrollView, TextInput, View,
  type ScrollViewProps, type TextInputProps,
} from 'react-native';

const FocusContext = createContext<(target: number | null) => void>(() => {});
export const useKeyboardFocus = () => useContext(FocusContext);

export function KeyboardViewport({ children, offset = 0, androidWindowTop = 0 }: PropsWithChildren<{
  offset?: number;
  androidWindowTop?: number;
}>) {
  const container = useRef<View>(null);
  const keyboardTop = useRef<number | undefined>(undefined);
  const [overlap, setOverlap] = useState(0);
  const update = () => {
    container.current?.measureInWindow((_x, y, _width, height) => {
      const top = keyboardTop.current;
      // Android measures from the visible window origin, while keyboard events use screen coordinates.
      setOverlap(top === undefined ? 0 : Math.max(0, Math.round(y + height + androidWindowTop - top)));
    });
  };
  const measure = useRef(update);
  measure.current = update;
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    // Dialog windows can retain their full height under edge-to-edge. Measure
    // the actual overlap so a window already resized by Android gets no inset.
    keyboardTop.current = Keyboard.metrics()?.screenY;
    const show = Keyboard.addListener('keyboardDidShow', event => {
      keyboardTop.current = event.endCoordinates.screenY;
      measure.current();
    });
    const hide = Keyboard.addListener('keyboardDidHide', () => {
      keyboardTop.current = undefined;
      setOverlap(0);
    });
    return () => { show.remove(); hide.remove(); };
  }, []);
  return <View ref={container} collapsable={false} onLayout={Platform.OS === 'android' ? update : undefined} style={{ flex: 1 }}>
    <KeyboardAvoidingView style={{ flex: 1, paddingBottom: overlap }} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={offset}>
      {children}
    </KeyboardAvoidingView>
  </View>;
}

export function FocusedScrollView({ scrollRef, keyboardRevealInset, ...props }: ScrollViewProps & {
  scrollRef?: RefObject<ScrollView | null>; keyboardRevealInset?: number;
}) {
  const internal = useRef<ScrollView>(null);
  const scroll = scrollRef ?? internal;
  const target = useRef<number | null>(null);
  const frame = useRef<number | undefined>(undefined);
  const reveal = useCallback(() => {
    if (Platform.OS === 'web' || !Keyboard.isVisible() || target.current === null) return;
    if (frame.current !== undefined) cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const field = target.current;
      const view = scroll.current;
      if (field === null || !view) return;
      if (Platform.OS === 'android' && keyboardRevealInset !== undefined) {
        // The native responder assumes the scroll view starts at the top of the
        // screen. The profile sits below the connection banner when offline.
        view.getNativeScrollRef()?.measureInWindow((_x, top) => {
          if (target.current === field && Keyboard.isVisible())
            view.scrollResponderScrollNativeHandleToKeyboard(field, keyboardRevealInset + Math.max(0, top), true);
        });
      } else view.scrollResponderScrollNativeHandleToKeyboard(field, keyboardRevealInset ?? 14, true);
    });
  }, [scroll, keyboardRevealInset]);
  useEffect(() => {
    const sub = Keyboard.addListener('keyboardDidShow', reveal);
    return () => { sub.remove(); if (frame.current !== undefined) cancelAnimationFrame(frame.current); };
  }, [reveal]);
  return <FocusContext.Provider value={value => { target.current = value; reveal(); }}>
    <ScrollView {...props} ref={scroll} onLayout={event => { props.onLayout?.(event); reveal(); }} keyboardShouldPersistTaps={props.keyboardShouldPersistTaps ?? 'handled'}/>
  </FocusContext.Provider>;
}

export function FocusedInput({ onFocus, onBlur, onLayout, ...props }: TextInputProps) {
  const input = useRef<TextInput>(null);
  const focus = useKeyboardFocus();
  return <TextInput {...props} ref={input}
    onFocus={event => { if (Platform.OS !== 'web') focus(findNodeHandle(input.current)); onFocus?.(event); }}
    onLayout={event => {
      if (Platform.OS !== 'web' && input.current?.isFocused()) focus(findNodeHandle(input.current));
      onLayout?.(event);
    }}
    onBlur={event => { focus(null); onBlur?.(event); }}/>;
}
