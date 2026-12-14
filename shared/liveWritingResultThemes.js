import { resultThemeFiles } from './liveWritingResultThemeFiles.js';
import { plainResultTheme, resultShareAspects, resultThemePlatforms, resultThemes } from './liveWritingResultThemeCatalog.js';
export { plainResultTheme, resultShareAspects, resultThemeFormats, resultThemePlatforms, resultThemes } from './liveWritingResultThemeCatalog.js';

export function resultTheme(id) {
  return resultThemes.find(theme => theme.id === id);
}

export function resultThemeAvailable(id, platform, files = resultThemeFiles) {
  if (id === plainResultTheme) return true;
  if (!resultTheme(id)) return false;
  return (platform ? [platform] : resultThemePlatforms).some(key => !!files[id]?.[key]?.still);
}

export function resultThemeInventory(files = resultThemeFiles) {
  return resultThemes.filter(theme => theme.id !== plainResultTheme).map(({ id }) => ({
    id,
    ...Object.fromEntries(resultThemePlatforms.map(platform => [platform, {
      still: !!files[id]?.[platform]?.still, preview: !!files[id]?.[platform]?.preview,
      motion: !!files[id]?.[platform]?.motion,
    }])),
    share: resultShareAspects.filter(aspect => !!files[id]?.share?.[aspect]),
  }));
}

export const defaultResultAppearance = { themeId: null, motion: true };

export function resultAppearance(value) {
  return {
    themeId: resultTheme(value?.themeId)?.id ?? null,
    motion: value?.motion !== false,
  };
}

export function resolveResultTheme(preference, eventTheme, isAvailable) {
  const id = preference?.themeId ?? eventTheme;
  return resultTheme(id) && isAvailable(id) ? id : plainResultTheme;
}

export function resultMotionAllowed({ stillReady, hasMotion, motion, reduced, active }) {
  return stillReady && hasMotion && motion && !reduced && active;
}

export function resultShareFrame(id, aspect, files = resultThemeFiles) {
  return resultTheme(id) && resultShareAspects.includes(aspect) ? files[id]?.share?.[aspect] ?? null : null;
}

export function resultCoverFrame(width, height, sourceWidth, sourceHeight, [x, y]) {
  if (!(width > 0 && height > 0 && sourceWidth > 0 && sourceHeight > 0)) return null;
  const scale = Math.max(width / sourceWidth, height / sourceHeight);
  const scaledWidth = sourceWidth * scale;
  const scaledHeight = sourceHeight * scale;
  return { width: scaledWidth, height: scaledHeight, left: (width - scaledWidth) * x, top: (height - scaledHeight) * y };
}
