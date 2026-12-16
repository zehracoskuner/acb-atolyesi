// Font scaling emulation for browser layout QA; native scaling needs a device.
import React from 'react';
import * as RN from 'react-native-web';
export * from 'react-native-web';
export const Alert = { alert: (title, message, buttons) => { if (window.confirm(`${title}\n${message}`)) buttons?.at(-1)?.onPress?.(); } };
const scale = Number(new URLSearchParams(location.search).get('fontScale')) || 1;
const scaled = props => { const style = RN.StyleSheet.flatten(props.style) || {}; return { ...props, style: [props.style, props.allowFontScaling === false ? {} : { ...(style.fontSize ? { fontSize: style.fontSize * scale } : {}), ...(style.lineHeight ? { lineHeight: style.lineHeight * scale } : {}) }] }; };
export const Text = React.forwardRef((props, ref) => <RN.Text {...scaled(props)} ref={ref}/>);
export const TextInput = React.forwardRef((props, ref) => <RN.TextInput {...scaled(props)} ref={ref}/>);
export function useWindowDimensions() { return { ...RN.useWindowDimensions(), fontScale: scale }; }

// React Native Web has no pull-to-refresh gesture. Exercise the native callback
// contract by delivering a test event to the RefreshControl wrapping each list.
export function RefreshControl({ children, onRefresh, refreshing, style }) {
  const ref = React.useRef(null);
  React.useEffect(() => {
    const view = ref.current;
    const refresh = () => { if (!refreshing) onRefresh?.(); };
    view.addEventListener('qa:pull-refresh', refresh);
    return () => view.removeEventListener('qa:pull-refresh', refresh);
  }, [onRefresh, refreshing]);
  return <RN.View ref={ref} style={style}>{children}</RN.View>;
}
