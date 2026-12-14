import { useEffect, useMemo, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import { Directory, File } from 'expo-file-system';
import * as fs from 'expo-file-system/legacy';
import { randomUUID } from 'expo-crypto';
import * as sharing from 'expo-sharing';
import type { ExportDelivery, ExportFile, PngInput } from '../../shared/liveWritingExport';
import { fileActionError } from '../../shared/useLiveWritingExport';
import pngSource from './liveWritingPngSource.generated';
import { openResultShare, saveResultGallery, waitForExportForeground } from './resultExportNativeActions';

const prefix = 'acb-result-png-';
const handoffPrefix = `${prefix}shared-`;
const handoffMs = 5 * 60 * 1000;
const owned = new Set<string>();
const erase = async (uri: string) => {
  await fs.deleteAsync(uri, { idempotent: true }).catch(() => {});
  owned.delete(uri);
};
export async function pruneResultPngCache() {
  if (!fs.cacheDirectory) return;
  const folders = await fs.readDirectoryAsync(fs.cacheDirectory).catch(() => []);
  await Promise.all(folders.filter(name => /^acb-result-png-(shared-)?[a-f\d-]{36}$/i.test(name)).map(async name => {
    const path = `${fs.cacheDirectory}${name}/`;
    if (owned.has(path)) return;
    if (name.startsWith(handoffPrefix)) {
      const info = await fs.getInfoAsync(path).catch(() => null);
      if (info?.exists && Date.now() - info.modificationTime * 1000 < handoffMs) return;
    }
    await erase(path);
  }));
}

function release(files: ExportFile[]) {
  const url = files[0]?.url;
  if (url) void erase(url.slice(0, url.lastIndexOf('/') + 1));
}
type Job = { input: PngInput; name: string; dir: string; guard: () => void; finish: (error?: unknown) => void;
  files: ExportFile[]; parts: string[]; started: boolean };
type Message = { type: 'part'; data: string } | { type: 'page'; page: number; total: number; width: number; height: number } | { type: 'done' | 'error' };
const workerPage = { html: '<!doctype html><html lang="tr"><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:"><title>PNG</title></html>' };

export function useResultPngDelivery() {
  const job = useRef<Job>(null);
  const view = useRef<WebView>(null);
  const disposed = useRef(false);
  const [runnerId, setRunnerId] = useState<string>();
  const [shareAvailable, setShareAvailable] = useState(false);
  useEffect(() => {
    disposed.current = false;
    void pruneResultPngCache();
    void sharing.isAvailableAsync().then(value => { if (!disposed.current) setShareAvailable(value); }, () => {});
    return () => { disposed.current = true; job.current?.finish(new Error('PNG preparation stopped')); };
  }, []);

  const delivery = useMemo<ExportDelivery>(() => ({
    render(input, name, guard) {
      return new Promise((resolve, reject) => {
        if (disposed.current || job.current || !fs.cacheDirectory) { reject(new Error('PNG preparation unavailable')); return; }
        const id = randomUUID();
        const dir = `${fs.cacheDirectory}${prefix}${id}/`;
        owned.add(dir);
        const files: ExportFile[] = [];
        const timer = setTimeout(() => job.current?.finish(new Error('PNG preparation timed out')), 180_000);
        const current: Job = { input, name, dir, guard, files, parts: [], started: false, finish(error?: unknown) {
          if (job.current !== current) return;
          clearTimeout(timer);
          job.current = null;
          if (!disposed.current) setRunnerId(undefined);
          if (error || !files.length) { void erase(dir); reject(error ?? new Error('Missing PNG')); }
          else resolve(files);
        } };
        job.current = current;
        void fs.makeDirectoryAsync(dir).then(() => {
          if (job.current === current) setRunnerId(id);
          else void erase(dir);
        }, current.finish);
      });
    },
    release,
    canShare: () => shareAvailable,
    async download(files, verify, guard) {
      let directory: Directory;
      try { directory = await Directory.pickDirectoryAsync(); }
      catch (error) {
        if (/cancel/i.test(String(error))) return;
        throw fileActionError('Dosyalar klasörü açılamadı. Tekrar deneyebilirsin.');
      }
      await waitForExportForeground();
      await verify();
      let saved = 0;
      try {
        for (const file of files) {
          const data = await new File(file.url).bytes();
          guard();
          const candidate = new File(directory, file.name);
          const target = directory.createFile(candidate.exists ? file.name.replace(/\.png$/, `-${randomUUID().slice(0, 8)}.png`) : file.name, 'image/png');
          try { target.write(data); }
          catch (error) { try { target.delete(); } catch { /* The document provider may already have removed it. */ } throw error; }
          saved++;
        }
      } catch { throw fileActionError(`${saved ? `${saved} PNG kaydedildi. ` : ''}Klasöre yazma tamamlanamadı. Başka bir klasör seçip tekrar deneyebilirsin.`); }
      return files.length > 1 ? `${files.length} PNG Dosyalar’a kaydedildi.` : 'PNG Dosyalar’a kaydedildi.';
    },
    async share(file, verify) {
      if (!fs.cacheDirectory) throw fileActionError('Paylaşım dosyası açılamadı. PNG’yi Dosyalar’a kaydedebilirsin.');
      const path = `${fs.cacheDirectory}${handoffPrefix}${randomUUID()}/`;
      const url = path + file.name;
      owned.add(path);
      let validated = false;
      try {
        await fs.makeDirectoryAsync(path);
        await fs.copyAsync({ from: file.url, to: url });
        await openResultShare({ ...file, url }, async () => { await verify(); validated = true; });
      } finally {
        // A receiving Android app may open the granted URI after the chooser closes.
        if (validated) setTimeout(() => void erase(path), handoffMs);
        else await erase(path);
      }
    },
  }), [shareAvailable]);

  function load() {
    const current = job.current;
    if (!current || current.started) return;
    current.started = true;
    view.current?.injectJavaScript(`
      (() => {
        const send = message => window.ReactNativeWebView.postMessage(JSON.stringify(message));
        const render = ${pngSource};
        render(${JSON.stringify(current.input)}, async (blob, page, total, width, height) => {
          const base64 = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result.split(',')[1]);
            reader.onerror = reject;
            reader.readAsDataURL(blob);
          });
          for (let offset = 0; offset < base64.length; offset += 196608)
            send({ type: 'part', data: base64.slice(offset, offset + 196608) });
          await new Promise(resolve => {
            window.__acbResultSaved = resolve;
            send({ type: 'page', page, total, width, height });
          });
        }).then(() => send({ type: 'done' }), () => send({ type: 'error' }));
      })(); true;`);
  }

  async function message(event: WebViewMessageEvent) {
    const current = job.current;
    if (!current) return;
    try {
      current.guard();
      const value: Message = JSON.parse(event.nativeEvent.data);
      if (value.type === 'part') { current.parts.push(value.data); return; }
      if (value.type === 'error') throw new Error('PNG creation failed');
      if (value.type === 'done') { current.finish(); return; }
      if (value.type !== 'page' || !current.parts[0]?.startsWith('iVBORw0KGgo')) throw new Error('Invalid PNG');
      const { page, total, width, height } = value;
      const name = `${current.name}${total > 1 ? `-${String(page).padStart(2, '0')}` : ''}.png`;
      const url = current.dir + name;
      await fs.writeAsStringAsync(url, current.parts.join(''), { encoding: fs.EncodingType.Base64 });
      if (job.current !== current) { await erase(current.dir); return; }
      current.files.push({ name, url, width, height });
      current.parts = [];
      view.current?.injectJavaScript('window.__acbResultSaved(); true;');
    } catch (error) { current.finish(error); }
  }

  const runner = runnerId && <WebView key={runnerId} ref={view} source={workerPage} onLoad={load} onMessage={event => void message(event)}
    onError={() => job.current?.finish(new Error('PNG view failed'))} onContentProcessDidTerminate={() => job.current?.finish(new Error('PNG view stopped'))}
    originWhitelist={['about:blank']} onShouldStartLoadWithRequest={({ url }) => url === 'about:blank'}
    allowFileAccess={false} mixedContentMode="never" javaScriptEnabled domStorageEnabled={false} cacheEnabled={false}
    accessible={false} importantForAccessibility="no-hide-descendants" containerStyle={{ position: 'absolute', width: 1, height: 1, opacity: 0 }}/>;
  return { delivery, runner, gallery: Platform.OS === 'ios' || Number(Platform.Version) >= 30 ? saveResultGallery : undefined, native: true };
}
