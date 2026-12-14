export type ThemeMode = 'system' | 'light' | 'dark';
export type ColorScheme = Exclude<ThemeMode, 'system'>;

const neutral = {
  light: {
    background: '#F6F3EE', surface: '#FCFAF6', surfaceSecondary: '#EFEAE3',
    surfaceRaised: '#FFFDFA', inputSurface: '#FFFDFA', modalSurface: '#FFFDFA',
    navigationSurface: '#FAF7F2', pressedSurface: '#E7E0D7', disabledSurface: '#E8E2DA',
    textPrimary: '#282522', textSecondary: '#514A43', textHelper: '#655C53',
    placeholder: '#6D6258', textDisabled: '#665E55', iconPrimary: '#352F2B',
    iconSecondary: '#655C53', border: '#CFC5B9', divider: '#DFD7CE', inputBorder: '#87786A',
    success: '#345947', successSurface: '#E8EFE8',
    error: '#91382F', errorSurface: '#F8E9E3',
    warning: '#694C24', warningSurface: '#F4EAD5',
    info: '#36536C', infoSurface: '#E7EEF2',
  },
  dark: {
    background: '#1B1918', surface: '#24211F', surfaceSecondary: '#2C2825',
    surfaceRaised: '#2E2A27', inputSurface: '#211E1C', modalSurface: '#302C29',
    navigationSurface: '#23201E', pressedSurface: '#3A342F', disabledSurface: '#332F2B',
    textPrimary: '#F0EAE2', textSecondary: '#D4C9BC', textHelper: '#BFB2A4',
    placeholder: '#B1A498', textDisabled: '#B6A99B', iconPrimary: '#E8DED3',
    iconSecondary: '#BFB2A4', border: '#51483F', divider: '#403830', inputBorder: '#968475',
    success: '#B5D5BF', successSurface: '#293931',
    error: '#F2B4A5', errorSurface: '#432D28',
    warning: '#E8C490', warningSurface: '#3F3426',
    info: '#AFCBE0', infoSurface: '#293945',
  },
};

type AccentColors = {
  accent: string;
  accentSecondary: string;
  accentPressed: string;
  onAccent: string;
  selectedSurface: string;
};
type SemanticColors = typeof neutral.light & AccentColors & { focusBorder: string; selectedBorder: string };
export type AppColors = SemanticColors & {
  paper: string; card: string; ink: string; muted: string; rust: string;
  line: string; soft: string; pale: string;
};

export const overlayColors = { scrim: '#00000066', subtleScrim: '#00000038', shadow: '#000000' };

export const paletteOptions = {
  classic: {
    name: 'Klasik',
    light: { accent: '#633F40', accentSecondary: '#775853', accentPressed: '#4C2E32', onAccent: '#FFF9F1', selectedSurface: '#EEE1DD' },
    dark: { accent: '#E5B9B5', accentSecondary: '#C6A69B', accentPressed: '#F1D0C8', onAccent: '#2D1C1D', selectedSurface: '#473332' },
  },
  vanilla: {
    name: 'Kehribar',
    light: { accent: '#684A23', accentSecondary: '#765732', accentPressed: '#503613', onAccent: '#FFF9ED', selectedSurface: '#F0E6D4' },
    dark: { accent: '#E1BD87', accentSecondary: '#C5AA81', accentPressed: '#F1D1A0', onAccent: '#2C2116', selectedSurface: '#453727' },
  },
  lilac: {
    name: 'Leylak',
    light: { accent: '#634873', accentSecondary: '#735980', accentPressed: '#4C345C', onAccent: '#FFF8FE', selectedSurface: '#EBE3F0' },
    dark: { accent: '#D8BEE8', accentSecondary: '#C2ABD0', accentPressed: '#EDDAF4', onAccent: '#291E31', selectedSurface: '#403349' },
  },
  sky: {
    name: 'Bulut mavisi',
    light: { accent: '#365671', accentSecondary: '#4C6176', accentPressed: '#294259', onAccent: '#F7FCFF', selectedSurface: '#E1EAF0' },
    dark: { accent: '#B1CCEA', accentSecondary: '#A4BBD4', accentPressed: '#C9DDF0', onAccent: '#192732', selectedSurface: '#303D4B' },
  },
} satisfies Record<string, { name: string } & Record<ColorScheme, AccentColors>>;

export type PaletteId = keyof typeof paletteOptions;
export const paletteIds = Object.keys(paletteOptions) as PaletteId[];
export const defaultPalette: PaletteId = 'classic';

function createColors(id: PaletteId, scheme: ColorScheme): AppColors {
  const surface = neutral[scheme];
  const accent = paletteOptions[id][scheme];
  return {
    ...surface,
    ...accent,
    focusBorder: accent.accent,
    selectedBorder: accent.accent,
    // Existing consumers take these names from the same semantic colors.
    paper: surface.background,
    card: surface.surface,
    ink: surface.textPrimary,
    muted: surface.textSecondary,
    rust: surface.error,
    line: surface.border,
    soft: surface.surfaceSecondary,
    pale: accent.selectedSurface,
  };
}

const colorsByScheme = {
  light: new Map(paletteIds.map(id => [id, createColors(id, 'light')])),
  dark: new Map(paletteIds.map(id => [id, createColors(id, 'dark')])),
};

export function parsePalette(value: string | null): PaletteId {
  return value && Object.hasOwn(paletteOptions, value) ? value as PaletteId : defaultPalette;
}

export function parseThemeMode(value: string | null): ThemeMode {
  return value === 'light' || value === 'dark' ? value : 'system';
}

export function resolveColorScheme(mode: ThemeMode, system: ColorScheme | 'unspecified' | null | undefined): ColorScheme {
  if (mode !== 'system') return mode;
  return system === 'dark' ? 'dark' : 'light';
}

export function appColors(id: PaletteId, scheme: ColorScheme): AppColors {
  const colors = colorsByScheme[scheme];
  return colors.get(id) ?? colors.get(defaultPalette)!;
}
