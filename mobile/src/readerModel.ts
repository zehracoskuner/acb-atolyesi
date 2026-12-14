import { proseSize, proseSpacing } from './proseStyle';
import type { PaletteId } from './palette';
import type { Href } from 'expo-router';
import type { Progress } from './types';

export type ReaderTheme = 'paper' | 'mist' | 'night' | 'sepia';
export type ReaderPrefs = { size: number; spacing: number; serif: boolean; theme: ReaderTheme; markers: boolean };
export const defaultReaderPrefs: ReaderPrefs = { size: proseSize, spacing: proseSpacing, serif: true, theme: 'paper', markers: true };
export const readerPrefsKey = (userId?: string) => `reader.preferences.v2:${userId || 'guest'}`;
export type ReaderPalette = Record<'paper' | 'ink' | 'muted' | 'accent' | 'line' | 'soft' | 'onAccent' | 'toolbar' | 'panel' | 'marker' | 'selection' | 'bookmark', string>;
export const readerPalettes = {
  paper: { paper: '#F6F3EC', ink: '#302D28', muted: '#655D51', toolbar: '#F4F0E7', panel: '#FAF7F0',
    accent: '#64492C', line: '#D9D0C1', soft: '#EBE2D4', onAccent: '#FFFFFF', marker: '#72614D', selection: '#DED0AE', bookmark: '#835321' },
  mist: { paper: '#E8E9E6', ink: '#353936', muted: '#525A54', toolbar: '#E4E6E2', panel: '#F1F2EF',
    accent: '#3B554D', line: '#CBCFC8', soft: '#D6DDD7', onAccent: '#FFFFFF', marker: '#546A5F', selection: '#C3D6CC', bookmark: '#3E6352' },
  night: { paper: '#171819', ink: '#D5D2CB', muted: '#AAA69D', toolbar: '#202122', panel: '#252627',
    accent: '#DFBD91', line: '#484542', soft: '#363230', onAccent: '#231D16', marker: '#BCA78C', selection: '#5B4A39', bookmark: '#E0AD70' },
  // Sepia was the only palette already independent of the app theme.
  sepia: { paper: '#F4EAD6', ink: '#40372B', muted: '#74614A', accent: '#77512E', line: '#D9C9AD', soft: '#EBDDC4', onAccent: '#FFFFFF',
    toolbar: '#F0E4CD', panel: '#FAF1DF', marker: '#74614A', selection: '#DFC99E', bookmark: '#855521' },
} satisfies Record<ReaderTheme, ReaderPalette>;
export const readerThemes = [{ id: 'paper', title: 'Doğal kâğıt' }, { id: 'mist', title: 'Sis' }, { id: 'night', title: 'Gece' }] as const;

function readerTheme(value: unknown): ReaderTheme {
  if (value === 'dark' || value === 'night') return 'night';
  return value === 'mist' || value === 'sepia' ? value : 'paper';
}

// The editor's reader preview still calls this with its app theme arguments.
export function resolveReaderPalette(theme: ReaderTheme | 'light' | 'dark' | 'system', _paletteId?: PaletteId, _appDark?: boolean) {
  const id = readerTheme(theme);
  return { colors: readerPalettes[id], dark: id === 'night' };
}
export type ReaderBlock = { id: string; index: number; html: string; text: string; paragraphId?: string; anchorScale?: number };
export type ReaderLocation = { scrollPosition: number; anchor?: { id: string; fraction: number; paragraphId?: string } };
export type ReaderCommentText = { id: string; author: string; content: string; replies?: ReaderCommentText[] };
export type ChapterEndComments = { items: ReaderCommentText[]; loading: boolean; more: boolean; error?: string };
export function parseReaderPrefs(value: string | null): ReaderPrefs {
  try { const p = JSON.parse(value || '{}'); return {
    size: Math.max(14, Math.min(34, Number(p.size) || proseSize)), spacing: Math.max(1.4, Math.min(2.2, Number(p.spacing) || proseSpacing)),
    serif: p.serif !== false, markers: p.markers !== false,
    theme: readerTheme(p.theme),
  }; } catch { return defaultReaderPrefs; }
}
export function resumeLocation(mode: string | undefined, chapterId: string, saved: (ReaderLocation & { chapterId: string }) | null): ReaderLocation {
  return mode === 'resume' && saved?.chapterId === chapterId ? saved : { scrollPosition: 0 };
}
export function readingContinuation(entry: Progress): { percent: number; title: string; action: string; route: Href } {
  const { story, chapter, nextChapter, scrollPosition } = entry;
  const percent = !Number.isFinite(scrollPosition) ? 0 : scrollPosition >= 100 ? 100 : Math.max(0, Math.min(99, Math.round(scrollPosition)));
  if (percent === 100 && !nextChapter) return { percent, title: nextChapter === null ? 'Yayımlanan son bölüm tamamlandı' : 'Bölüm tamamlandı', action: 'Eseri aç', route: `/work/${story._id}` };
  const target = percent === 100 && nextChapter ? nextChapter : chapter;
  return {
    percent, title: target.title, action: percent === 100 ? 'Sonraki bölümü oku' : 'Okumaya devam et',
    route: { pathname: '/read/[workId]/[chapterId]', params: { workId: story._id, chapterId: target._id, mode: percent === 100 ? 'start' : 'resume' } },
  };
}
