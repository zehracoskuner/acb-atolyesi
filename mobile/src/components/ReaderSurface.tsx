import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Linking, useWindowDimensions } from 'react-native';
import { WebView } from 'react-native-webview';
import { readerDocument, type ReaderDocumentData } from '../readerDocument';
import type { ChapterEndComments, ReaderBlock, ReaderLocation, ReaderPalette, ReaderPrefs } from '../readerModel';
import { normalizeQuote, type QuoteSelection } from '../../../shared/quoteSource.js';
export type ReaderMessage = { ready?: boolean; action?: string; paragraph?: number; paragraphId?: string; selection?: string; excerpt?: QuoteSelection | null; position?: ReaderLocation; direction?: number; link?: string };
export type ReaderSurfaceProps = { data: ReaderDocumentData; prefs: ReaderPrefs; palette: ReaderPalette; location: ReaderLocation; jump?: ReaderLocation; counts: Record<number, number>; activePassage?: Pick<ReaderBlock, 'index' | 'paragraphId'>; commentTotal?: number; comments: ChapterEndComments; bookmarkBlocks: string[]; toolsVisible: boolean; likeBusy?: boolean; like?: { liked: boolean; likeCount: number }; onMessage: (data: ReaderMessage) => void };
export const ReaderSurface = forwardRef<{ captureBookmark: () => void; clearSelection: () => void }, ReaderSurfaceProps>(function ReaderSurface(props, ref) {
  const { fontScale } = useWindowDimensions(); const web = useRef<WebView>(null);
  const selected = useRef<QuoteSelection | null>(null);
  const [source] = useState(() => ({ html: readerDocument(props.data, props.prefs, props.palette, fontScale, props.location) }));
  const applyPrefs = () => web.current?.injectJavaScript(`window.readerPrefs?.(${JSON.stringify(props.prefs)},${JSON.stringify(props.palette)},${fontScale});true;`);
  const applySocial = () => web.current?.injectJavaScript(`window.readerCounts?.(${JSON.stringify(props.counts)});window.readerTotal?.(${JSON.stringify(props.commentTotal ?? null)});window.readerLike?.(${props.like?.liked || false},${props.like?.likeCount ?? 'null'},${!!props.likeBusy});true;`);
  const paragraphIndex = props.activePassage?.index, paragraphId = props.activePassage?.paragraphId;
  const applyDiscussion = () => web.current?.injectJavaScript(`window.readerDiscussion?.(${JSON.stringify(paragraphIndex === undefined ? null : { index: paragraphIndex, paragraphId })});true;`);
  const applyComments = () => web.current?.injectJavaScript(`window.readerComments?.(${JSON.stringify(props.comments)});true;`);
  const applyBookmarks = () => web.current?.injectJavaScript(`window.readerBookmarks?.(${JSON.stringify(props.bookmarkBlocks)});true;`);
  const applyTools = () => web.current?.injectJavaScript(`window.readerTools?.(${props.toolsVisible});true;`);
  const apply = () => { applyPrefs(); applySocial(); applyDiscussion(); applyComments(); applyBookmarks(); applyTools(); };
  useImperativeHandle(ref, () => ({
    captureBookmark() { web.current?.injectJavaScript('window.readerBookmark?.();true;'); },
    clearSelection() { selected.current = null; web.current?.injectJavaScript('window.readerClearSelection?.();true;'); },
  }), []);
  useEffect(applyPrefs, [props.prefs, props.palette, fontScale]);
  useEffect(applySocial, [props.counts, props.like, props.commentTotal, props.likeBusy]);
  useEffect(applyDiscussion, [paragraphIndex, paragraphId]);
  useEffect(applyComments, [props.comments]);
  useEffect(applyBookmarks, [props.bookmarkBlocks]);
  useEffect(applyTools, [props.toolsVisible]);
  useEffect(() => { if (props.jump) web.current?.injectJavaScript(`window.readerJump?.(${JSON.stringify(props.jump)});true;`); }, [props.jump]);
  return <WebView ref={web} source={source} onLoadEnd={apply} style={{ flex: 1, backgroundColor: props.palette.paper }} originWhitelist={['about:*']}
    onShouldStartLoadWithRequest={req => req.url === 'about:blank'} javaScriptEnabled domStorageEnabled={false} allowFileAccess={false} allowFileAccessFromFileURLs={false} allowUniversalAccessFromFileURLs={false} mixedContentMode="never" setSupportMultipleWindows={false} textZoom={100} automaticallyAdjustContentInsets={false}
    menuItems={props.data.protectedText ? (props.data.offline ? [] : [{ label: 'Alıntılarıma ekle', key: 'quote' }]) : undefined}
    suppressMenuItems={props.data.protectedText ? ['copy', 'cut', 'paste', 'share', 'selectAll', 'translate', 'lookup'] : undefined}
    onCustomMenuSelection={({ nativeEvent }) => {
      const candidate = selected.current;
      const excerpt = candidate && candidate.text === normalizeQuote(nativeEvent.selectedText) ? candidate : null;
      props.onMessage({ excerpt, action: 'quote' });
    }}
    onMessage={event => { try { const data = JSON.parse(event.nativeEvent.data) as ReaderMessage; if (data.link && /^https?:\/\//.test(data.link)) { void Linking.openURL(data.link); return; }
      if (data.excerpt) selected.current = data.excerpt;
      props.onMessage(data);
    } catch { /* Ignore malformed bridge messages. */ } }}/ >;
});
