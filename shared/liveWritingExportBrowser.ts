import { renderLiveWritingPng } from './liveWritingPng.mjs';
import type { ExportDelivery, ExportFile } from './liveWritingExport';
import { fileActionError } from './useLiveWritingExport';

const blobs = new Map<string, Blob>();
function release(files: ExportFile[]) {
  for (const { url } of files) { blobs.delete(url); URL.revokeObjectURL(url); }
}
function shareable(file: ExportFile) {
  const blob = blobs.get(file.url);
  return blob ? new File([blob], file.name, { type: 'image/png' }) : null;
}

export const browserResultDelivery: ExportDelivery = {
  manualPages: true,
  async render(input, name, guard) {
    const files: ExportFile[] = [];
    try {
      await renderLiveWritingPng(input, (blob, page, total, width, height) => {
        const url = URL.createObjectURL(blob);
        blobs.set(url, blob);
        files.push({ name: `${name}${total > 1 ? `-${String(page).padStart(2, '0')}` : ''}.png`, url, width, height });
      }, guard);
      return files;
    } catch (error) { release(files); throw error; }
  },
  release,
  canShare(file) {
    try {
      const image = shareable(file);
      return !!image && typeof navigator.share === 'function' && navigator.canShare?.({ files: [image] }) === true;
    } catch { return false; }
  },
  async download(files, verify) {
    await verify();
    for (const file of files) {
      const blob = blobs.get(file.url);
      if (!blob) throw fileActionError('PNG yeniden hazırlanmalı.');
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.download = file.name;
      link.href = url;
      document.body.appendChild(link);
      try { link.click(); }
      finally { link.remove(); setTimeout(() => URL.revokeObjectURL(url), 30_000); }
    }
    return 'PNG indirme isteği gönderildi.';
  },
  async share(file, verify) {
    await verify();
    const image = shareable(file);
    if (!image || !browserResultDelivery.canShare(file)) throw fileActionError('Bu tarayıcıda dosya paylaşımı kullanılamıyor. PNG’yi indirebilirsin.');
    try { await navigator.share({ files: [image] }); }
    catch (error) {
      if ((error as Error)?.name === 'AbortError') return;
      throw fileActionError('Paylaşım menüsü açılamadı. PNG’yi indirebilirsin.');
    }
  },
};
