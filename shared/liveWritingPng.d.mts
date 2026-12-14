import type { PngInput } from './liveWritingExport';
export function renderLiveWritingPng(input: PngInput,
  emit: (png: Blob, page: number, total: number, width: number, height: number) => void | Promise<void>, guard?: () => void): Promise<void>;
