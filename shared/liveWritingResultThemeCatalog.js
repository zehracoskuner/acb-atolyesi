export const plainResultTheme = 'plain';
export const resultShareAspects = ['9x16', '4x5', '1x1', '16x9'];
export const resultThemePlatforms = ['web', 'mobile'];
export const resultThemeFormats = {
  web: { still: ['webp', 'jpg', 'png'], motion: ['mp4', 'webm'] },
  mobile: { still: ['jpg', 'png'], motion: ['mp4'] },
  share: ['png', 'jpg'],
};

export const resultThemes = [
  { id: plainResultTheme, name: 'Sade', description: 'Atölyenin açık veya koyu kâğıt görünümü.' },
  { id: 'boslukta-harabeler', name: 'Boşlukta Birleşmeyi Bekleyen Harabeler', description: 'Sis içinde süzülen taş kemerler ve harabeler.',
    focal: { web: [.13, .5], mobile: [.13, .5] }, scrim: { light: .24, dark: .28 } },
  { id: 'yagmur-sokagi', name: 'Yağmur Sokağı', description: 'Yağmur altındaki bir sokağın sakin atmosferi.',
    focal: { web: [.58, .48], mobile: [.5, .42] }, scrim: { light: .4, dark: .46 } },
  { id: 'yildizli-gece', name: 'Yıldızlı Gece', description: 'Yıldızların aydınlattığı sakin bir gece.',
    focal: { web: [.5, .36], mobile: [.5, .33] }, scrim: { light: .38, dark: .42 } },
  { id: 'calisma-odasi', name: 'Çalışma Odası', description: 'Bir çalışma odasının sıcak ışığı.',
    focal: { web: [.57, .5], mobile: [.5, .47] }, scrim: { light: .38, dark: .46 } },
  { id: 'kar-gecesi', name: 'Kar Gecesi', description: 'Kar altındaki sessiz bir gece.',
    focal: { web: [.52, .44], mobile: [.5, .41] }, scrim: { light: .4, dark: .5 } },
];
