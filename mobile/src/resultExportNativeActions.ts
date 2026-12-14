import { AppState, Platform } from 'react-native';
import { isAvailableAsync, shareAsync } from 'expo-sharing';
import type { ExportFile } from '../../shared/liveWritingExport';
import { fileActionError } from '../../shared/useLiveWritingExport';

export async function waitForExportForeground() {
  if (!['background', 'inactive'].includes(AppState.currentState)) return;
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => { sub.remove(); reject(new Error('Ekran etkin değil.')); }, 5000);
    const sub = AppState.addEventListener('change', state => {
      if (state === 'active') { sub.remove(); clearTimeout(timer); resolve(); }
    });
  });
}

export async function openResultShare(file: ExportFile, verify: () => Promise<void>) {
  if (!await isAvailableAsync()) throw fileActionError('Paylaşım menüsü kullanılamıyor. PNG’yi Dosyalar’a kaydedebilirsin.');
  await verify();
  await shareAsync(file.url, { mimeType: 'image/png', UTI: 'public.png', dialogTitle: 'Etkinlik hatıranı paylaş' });
}

export async function saveResultGallery(files: ExportFile[], verify: () => Promise<void>) {
  try {
    if (Platform.OS === 'ios') {
      const library = await import('expo-media-library');
      const permission = await library.requestPermissionsAsync(true);
      if (!permission.granted) throw new Error('Photo permission denied');
    }
  } catch { throw fileActionError('Galeri izni verilmedi. PNG’yi Dosyalar’a kaydedebilirsin.'); }
  await waitForExportForeground();
  await verify();
  try {
    for (const file of files) {
      if (Platform.OS === 'ios') await (await import('expo-media-library')).saveToLibraryAsync(file.url);
      else await (await import('expo-media-library/next')).Asset.create(file.url);
    }
  } catch { throw fileActionError('Galeriye kaydedilemedi. PNG’yi Dosyalar’a kaydedebilirsin.'); }
  return 'PNG galeriye kaydedildi.';
}
