export type ThemeMode = 'system' | 'light' | 'dark';
export type ColorScheme = Exclude<ThemeMode, 'system'>;
export const defaultThemeMode: ThemeMode = 'light';

const neutral = {
  light: {
    background: '#F5EFE3', surface: '#FEF9F0', surfaceSecondary: '#EDE2D2',
    surfaceRaised: '#FFFDF8', inputSurface: '#FFFCF5', modalSurface: '#FFF9EC',
    navigationSurface: '#FBF4E7', pressedSurface: '#EBDECB', disabledSurface: '#ECE1D2',
    textPrimary: '#202C39', textSecondary: '#4C443D', textHelper: '#554C42',
    placeholder: '#62574B', textDisabled: '#62574B', iconPrimary: '#2A3846',
    iconSecondary: '#5B5146', border: '#CDBDA7', divider: '#DFD1BC', inputBorder: '#7C6B58',
    success: '#345947', successSurface: '#E8EFE8',
    error: '#91382F', errorSurface: '#F8E9E3',
    warning: '#694C24', warningSurface: '#F4EAD5',
    info: '#36536C', infoSurface: '#E7EEF2',
  },
  dark: {
    background: '#0E1824', surface: '#211C18', surfaceSecondary: '#2D251D',
    surfaceRaised: '#29221D', inputSurface: '#14212D', modalSurface: '#2B231D',
    navigationSurface: '#12202D', pressedSurface: '#3B3025', disabledSurface: '#322A22',
    textPrimary: '#F5EADD', textSecondary: '#D7CABC', textHelper: '#BCAB9A',
    placeholder: '#B6A797', textDisabled: '#B5A492', iconPrimary: '#F2E3D0',
    iconSecondary: '#C6B6A2', border: '#55493D', divider: '#3E372F', inputBorder: '#A18C76',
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
  buttonSurface?: string;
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
    light: { accent: '#715027', accentSecondary: '#785533', accentPressed: '#503613', onAccent: '#FFF9ED', selectedSurface: '#F0DFC3' },
    dark: { accent: '#E5BF86', accentSecondary: '#D2B48C', accentPressed: '#F1D1A0', onAccent: '#2C2116', selectedSurface: '#283B4D' },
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
export const defaultPalette: PaletteId = 'vanilla';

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
  return value === 'dark' || value === 'system' ? value : defaultThemeMode;
}

export function resolveColorScheme(mode: ThemeMode, system: ColorScheme | 'unspecified' | null | undefined): ColorScheme {
  if (mode !== 'system') return mode;
  return system === 'dark' ? 'dark' : 'light';
}

export function appColors(id: PaletteId, scheme: ColorScheme): AppColors {
  const colors = colorsByScheme[scheme];
  return colors.get(id) ?? colors.get(defaultPalette)!;
}
