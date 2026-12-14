import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { findNodeHandle, Platform, View, useWindowDimensions } from 'react-native';
import { WebView } from 'react-native-webview';
import { editorDocument, type EditorFormatting, type EditorPosition } from '../editorDocument';
import { proseSerif, proseSize, proseSpacing } from '../proseStyle';
import { resolveReaderPalette, type ReaderPrefs } from '../readerModel';
import { useUI } from '../ui';
import { useKeyboardFocus } from './KeyboardViewport';
export type FindResult = { count: number; index: number; replaced: number; blocked?: boolean };
export type EditorHandle = { command: (name: string, value?: string) => void; replace: (html: string) => void; flush: () => Promise<void>;
  find: (query: string, operation?: 'find' | 'next' | 'previous' | 'replace' | 'replaceAll', replacement?: string) => void };
// The editor loads an isolated local document, never a website.
export const RichEditor = forwardRef<EditorHandle, { initial: string; title?: string; position?: EditorPosition; preview?: ReaderPrefs; resumeTyping?: boolean; onPosition?: (position: EditorPosition) => void; onUnsupported?: () => void; onPasteBlocked?: () => void; onFindResult?: (result: FindResult) => void; onFormatting?: (formatting: EditorFormatting) => void; onChange: (html: string, organic: boolean, title?: string) => void; onBlur: () => void }>(function RichEditor({ initial, title, position, preview, resumeTyping, onPosition, onUnsupported, onPasteBlocked, onFindResult, onFormatting, onChange, onBlur }, ref) {
  const { colors } = useUI();
  const reveal = useKeyboardFocus();
  const container = useRef<View>(null);
  const web = useRef<WebView>(null); const { fontScale } = useWindowDimensions();
  const requests = useRef(new Map<string, { resolve: () => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>());
  useEffect(() => { const pending = requests.current; return () => { pending.forEach(r => { clearTimeout(r.timer); r.reject(new Error('Editör kapandı.')); }); pending.clear(); }; }, []);
  const palette = preview ? resolveReaderPalette(preview.theme).colors : null;
  const applyAppearance = useCallback(() => {
    const css = {
      backgroundColor: palette?.paper ?? colors.inputSurface, color: palette?.ink ?? colors.textPrimary,
      fontSize: `${(preview?.size ?? proseSize) * fontScale}px`, lineHeight: String(preview?.spacing ?? proseSpacing),
      fontFamily: preview?.serif === false ? 'system-ui, sans-serif' : proseSerif,
    };
    const tokens = {
      '--muted': palette?.muted ?? colors.textSecondary,
      '--placeholder': palette?.muted ?? colors.placeholder,
      '--accent': palette?.accent ?? colors.accent,
      '--selection': palette?.selection ?? colors.selectedSurface,
    };
    web.current?.injectJavaScript(`Object.assign(document.body.style,${JSON.stringify(css)});
      document.documentElement.style.backgroundColor=${JSON.stringify(css.backgroundColor)};
      for(const [name,value] of Object.entries(${JSON.stringify(tokens)})) document.documentElement.style.setProperty(name,value);
      window.editorPreview?.(${!!preview},${!!resumeTyping});true;`);
  }, [palette, colors, fontScale, preview, resumeTyping]);
  useEffect(applyAppearance, [applyAppearance]);
  // Preserve selection/DOM during typing; only explicit conflict resolution replaces the document.
  // A chapter owns this component's lifetime. State/theme/save receipts never reload its DOM.
  const [source] = useState(() => ({ html: editorDocument(initial, fontScale, title, position, colors) }));
  useImperativeHandle(ref, () => ({ command(name, value) { web.current?.injectJavaScript(`window.command(${JSON.stringify(name)},${JSON.stringify(value || '')});true;`); },
    find(query, operation = 'find', replacement = '') { web.current?.injectJavaScript(`window.editorFind?.(${[query, operation, replacement].map(value => JSON.stringify(value)).join(',')});true;`); },
    flush() { return new Promise<void>((resolve, reject) => { const token = `${Date.now()}:${Math.random()}`; const timer = setTimeout(() => { requests.current.delete(token); reject(new Error('Editör yanıt vermedi. Tekrar dene.')); }, 3000); requests.current.set(token, { resolve, reject, timer }); web.current?.injectJavaScript(`window.flush(${JSON.stringify(token)});true;`); }); },
    replace(html) { web.current?.injectJavaScript(`window.replaceContent(${JSON.stringify(html)});true;`); } }));
  return <View ref={container} collapsable={false} style={{ flex: 1 }}><WebView ref={web} source={source} onLoadEnd={applyAppearance} style={{ flex: 1, backgroundColor: palette?.paper ?? colors.inputSurface }} originWhitelist={['about:*']} onShouldStartLoadWithRequest={req => req.url === 'about:blank'}
    javaScriptEnabled domStorageEnabled={false} allowFileAccess={false} allowFileAccessFromFileURLs={false} allowUniversalAccessFromFileURLs={false} mixedContentMode="never" setSupportMultipleWindows={false}
    keyboardDisplayRequiresUserAction={false} hideKeyboardAccessoryView={false} textZoom={100} automaticallyAdjustContentInsets={false}
    onMessage={e => { try { const data = JSON.parse(e.nativeEvent.data); if (data.flushed) { const request = requests.current.get(data.flushed); if (request) { clearTimeout(request.timer); requests.current.delete(data.flushed); if (data.error) request.reject(new Error(data.error)); else request.resolve(); } } else if (data.find) onFindResult?.(data.find); else if (data.formatting) onFormatting?.(data.formatting); else if (data.unsupported) onUnsupported?.(); else if (data.pasteBlocked) onPasteBlocked?.(); else if (data.position) onPosition?.(data.position); else if (data.focused && Platform.OS !== 'web') reveal(findNodeHandle(container.current)); else if (data.blur) { reveal(null); onBlur(); } else if (typeof data.content === 'string') onChange(data.content, data.organic !== false, data.title); } catch { /* Ignore malformed bridge messages. */ } }}/></View>;
});
