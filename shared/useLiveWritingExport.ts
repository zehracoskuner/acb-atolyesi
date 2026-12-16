import type * as React from 'react';
import { exportError, exportFileName, keepsakeDescriptionForScreenReader, keepsakeInput, personalInput, staleExport, type ExportActions, type ExportDelivery,
  type ExportFile, type PngArtwork, type PngInput } from './liveWritingExport';
import { resultShareDefaults, resultShareKey, shareSelection, validResultExcerpt, type ResultShareField } from './liveWritingPersonalResult';
import type { ResultShareAspect } from './liveWritingResultThemes.js';

type Options = Omit<ExportActions, 'result'> & {
  result?: ExportActions['result']; delivery: ExportDelivery; initialAspect: ResultShareAspect; dark: boolean;
  defaultThemeId?: string; personalArtwork?: { key: string; load: () => PngArtwork | Promise<PngArtwork> };
};
type Image = { files: ExportFile[]; key: string; verify: () => Promise<void>; description?: string };
const changed = () => Object.assign(new Error(staleExport), { status: 409 });
export const fileActionError = (message: string) => Object.assign(new Error(message), { fileAction: true });

// Bind hooks to the host app's React instance. Web and Expo use different React versions.
export function bindResultExport({ useEffect, useRef, useState }: Pick<typeof React, 'useRef' | 'useState'> & {
  useEffect: (effect: () => void | (() => void), dependencies: readonly unknown[]) => void;
}) {
  return function useResultExport(options: Options) {
    const { result, dark, delivery } = options;
    const [aspect, setAspect] = useState(options.initialAspect);
    const [themeId, setTheme] = useState<string>();
    const [draft, setDraft] = useState<Partial<Record<ResultShareField, boolean>>>({});
    const [excerpt, setExcerpt] = useState('');
    const [busy, setBusy] = useState<'preview' | 'save' | 'share' | 'personal'>();
    const [status, setStatus] = useState('');
    const [error, setError] = useState('');
    const [stale, setStale] = useState(false);
    const [rendered, setRendered] = useState<Image>();
    const [personalCopy, setPersonalCopy] = useState<Image>();
    const currentImage = useRef<Image>(undefined);
    const currentCopy = useRef<Image>(undefined);
    const live = useRef(options);
    const mounted = useRef(false);
    const pending = useRef(false);
    const selection = result ? { ...resultShareDefaults(result), ...draft } : draft;
    const valid = !!result && (!selection.excerpt || validResultExcerpt(result.text, excerpt));
    const key = result && JSON.stringify([result.version, resultShareKey(result), aspect,
      themeId ?? options.defaultThemeId ?? result.event.resultThemeId, dark, selection, excerpt]);
    const personalKey = result && JSON.stringify([result.version, resultShareKey(result), dark, options.personalArtwork?.key]);
    const liveKey = useRef(key);
    const livePersonalKey = useRef(personalKey);
    live.current = options;
    liveKey.current = key;
    livePersonalKey.current = personalKey;

    function clearImage() {
      if (currentImage.current) delivery.release(currentImage.current.files);
      currentImage.current = undefined;
      setRendered(undefined);
    }
    function clearCopy() {
      if (currentCopy.current) delivery.release(currentCopy.current.files);
      currentCopy.current = undefined;
      setPersonalCopy(undefined);
    }
    useEffect(() => {
      mounted.current = true;
      return () => {
        mounted.current = false;
        if (currentImage.current) live.current.delivery.release(currentImage.current.files);
        if (currentCopy.current) live.current.delivery.release(currentCopy.current.files);
        currentImage.current = undefined;
        currentCopy.current = undefined;
      };
    }, []);
    useEffect(() => {
      const image = currentImage.current;
      if (image && image.key !== key && !pending.current) {
        delivery.release(image.files);
        currentImage.current = undefined;
        setRendered(undefined);
      }
      const copy = currentCopy.current;
      if (copy && copy.key !== personalKey && !pending.current) {
        delivery.release(copy.files);
        currentCopy.current = undefined;
        setPersonalCopy(undefined);
      }
    }, [delivery, key, personalKey]);

    function guard(expected?: string) {
      if (!mounted.current || !live.current.allowed()) throw fileActionError('Oturum değişti veya işlem kesildi. Yeniden deneyebilirsin.');
      if (expected && liveKey.current && expected !== liveKey.current) throw changed();
    }

    async function run(operation: NonNullable<typeof busy>, work: () => Promise<void>) {
      if (pending.current || !live.current.allowed()) return;
      pending.current = true;
      setBusy(operation); setError(''); setStatus(''); setStale(false);
      try { await work(); }
      catch (failure) {
        if (!mounted.current) return;
        const code = (failure as { status?: number })?.status;
        if (code === 404 || code === 409) {
          clearImage(); clearCopy(); setError(staleExport); setStale(true);
        } else if ((failure as { name?: string })?.name !== 'AbortError') {
          const detail = (failure as { fileAction?: boolean })?.fileAction || code === 400;
          setError(detail && failure instanceof Error ? failure.message : exportError);
        }
      } finally {
        pending.current = false;
        if (mounted.current) {
          if (currentImage.current && currentImage.current.key !== liveKey.current) clearImage();
          if (currentCopy.current && currentCopy.current.key !== livePersonalKey.current) clearCopy();
          setBusy(undefined);
        }
      }
    }

    const preview = (render: (input: PngInput) => Promise<PngInput>) => run('preview', async () => {
      if (!result || !key || !valid) return;
      clearImage();
      function verifyResult() {
        return options.api.preview(result!.version, shareSelection(result!, selection), excerpt);
      }
      guard(key);
      const original = await verifyResult();
      guard(key);
      if (original.version !== result.version) throw changed();
      const verify = async () => {
        guard(key);
        const next = await verifyResult();
        guard(key);
        if (next.version !== original.version || JSON.stringify(next.fields) !== JSON.stringify(original.fields)) throw changed();
      };
      const input = await render(keepsakeInput(original.fields, aspect, dark, result.event.organizationKind === 'contest'));
      guard(key);
      const files = await delivery.render(input, exportFileName(result.event, original.fields), () => guard(key));
      try {
        await verify();
        const image = { key, files, verify, description: keepsakeDescriptionForScreenReader(input) };
        currentImage.current = image;
        setRendered(image);
      } catch (error) { delivery.release(files); throw error; }
    });

    const image = rendered?.key === key ? rendered : undefined;
    const file = image?.files[0];
    const save = (saveFiles = delivery.download) => run('save', async () => {
      if (!image) return;
      const message = await saveFiles(image.files, image.verify, () => guard(image.key));
      if (mounted.current && message) setStatus(message);
    });
    const share = () => run('share', async () => {
      if (file && image && delivery.canShare(file)) await delivery.share(file, image.verify);
    });
    const personal = () => run('personal', async () => {
      if (!result || !personalKey) return;
      clearCopy();
      const created = new Date().toISOString();
      const check = () => {
        guard();
        if (livePersonalKey.current !== personalKey) throw changed();
      };
      check();
      const artwork = await options.personalArtwork?.load();
      check();
      const read = async () => {
        check();
        const value = await options.api.read();
        check();
        if (value.state !== 'ready' || value.event.id !== result.event.id || value.version !== result.version) throw changed();
        return { ...personalInput(value, dark, created), artwork };
      };
      const payload = await read();
      const files = await delivery.render(payload, `${exportFileName(result.event)}-v${result.version}`, check);
      const verify = async () => {
        if (JSON.stringify(await read()) !== JSON.stringify(payload)) throw changed();
      };
      try {
        if (delivery.manualPages && files.length > 1) {
          await verify();
          const copy = { files, verify, key: personalKey };
          currentCopy.current = copy;
          setPersonalCopy(copy);
          return;
        }
        const message = await delivery.download(files, verify, check);
        if (mounted.current && message) setStatus(message);
      } finally { if (currentCopy.current?.files !== files) delivery.release(files); }
    });
    const pages = personalCopy?.key === personalKey ? personalCopy : undefined;
    const personalPage = (file: ExportFile) => run('save', async () => {
      if (!pages?.files.includes(file)) return;
      const message = await delivery.download([file], pages.verify, guard);
      if (mounted.current && message) setStatus(message);
    });

    return { aspect, setAspect, themeId, setTheme, selection, excerpt, setExcerpt, valid, busy, error, status, stale, file, preview,
      description: image?.description,
      select: (field: ResultShareField) => setDraft({ ...draft, [field]: !selection[field] }),
      canShare: !!file && delivery.canShare(file), save, share, personal, pages: pages?.files, personalPage };
  };
}
