import { liveWritingEventPath, liveWritingPath } from './liveWritingEvents.js';
import type { ResultAppearance, ResultThemeInventory } from './liveWritingResultThemes.js';

type Request = <T>(path: string, method: string, body?: unknown) => Promise<T>;

export function resultAppearanceApi(request: Request) {
  const path = `${liveWritingPath}/result-appearance`;
  return {
    read: () => request<ResultAppearance>(path, 'GET'),
    update: (changes: Partial<ResultAppearance>) => request<ResultAppearance>(path, 'PATCH', changes),
  };
}

export function resultThemeAdminApi(request: Request) {
  return {
    inventory: () => request<{ themes: ResultThemeInventory[] }>(`${liveWritingPath}/result-themes`, 'GET'),
    update: (id: string, revision: number, themeId: string) =>
      request<{ themeId: string }>(`${liveWritingEventPath(id)}/result-theme`, 'PATCH', { revision, themeId }),
  };
}

export function resultThemeInventoryLine(row: ResultThemeInventory) {
  const status = (platform: 'web' | 'mobile') => {
    const { still, preview, motion } = row[platform];
    return `sabit ${still ? 'hazır' : 'eksik'}, önizleme ${preview ? 'hazır' : 'eksik'}, animasyon dosyası ${motion ? 'var' : 'eksik'}`;
  };
  return [`Web · ${status('web')}`, `Mobil · ${status('mobile')}`, `Paylaşım · ${row.share.length}/4 sabit kare`];
}
