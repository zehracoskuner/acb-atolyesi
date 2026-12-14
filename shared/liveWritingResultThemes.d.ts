export type ResultThemeId = string;
export type ResultThemePlatform = 'web' | 'mobile';
export type ResultShareAspect = '9x16' | '4x5' | '1x1' | '16x9';
export type ResultAppearance = { themeId: ResultThemeId | null; motion: boolean };
export type ResultTheme = {
  id: ResultThemeId; name: string; description: string;
  focal?: Record<ResultThemePlatform, [number, number]>;
  scrim?: { light: number; dark: number };
};
type PlatformFiles<T> = { still?: T; preview?: T; motion?: T };
export type ResultThemeFiles<T = string> = Record<string,
  Partial<Record<ResultThemePlatform, PlatformFiles<T>>> & { share?: Partial<Record<ResultShareAspect, T>> }>;
export type ResultThemeInventory = { id: string; web: Record<keyof PlatformFiles<string>, boolean>;
  mobile: Record<keyof PlatformFiles<string>, boolean>; share: ResultShareAspect[] };
export const plainResultTheme: 'plain';
export const resultShareAspects: ResultShareAspect[];
export const resultThemePlatforms: ResultThemePlatform[];
export const resultThemeFormats: Record<ResultThemePlatform, Record<'still' | 'motion', string[]>> & { share: string[] };
export const resultThemes: ResultTheme[];
export function resultTheme(id: unknown): ResultTheme | undefined;
export function resultThemeAvailable(id: unknown, platform?: ResultThemePlatform, files?: ResultThemeFiles): boolean;
export function resultThemeInventory(files?: ResultThemeFiles): ResultThemeInventory[];
export const defaultResultAppearance: ResultAppearance;
export function resultAppearance(value: unknown): ResultAppearance;
export function resolveResultTheme(preference: ResultAppearance | null | undefined, eventTheme: unknown,
  isAvailable: (id: string) => boolean): string;
export function resultMotionAllowed(input: { stillReady: boolean; hasMotion: boolean; motion: boolean; reduced: boolean; active: boolean }): boolean;
export function resultShareFrame<T = string>(id: unknown, aspect: ResultShareAspect, files?: ResultThemeFiles<T>): T | null;
export function resultCoverFrame(width: number, height: number, sourceWidth: number, sourceHeight: number, focal: [number, number]):
  { width: number; height: number; left: number; top: number } | null;
