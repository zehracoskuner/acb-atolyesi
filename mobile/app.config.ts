import type { ExpoConfig } from 'expo/config';
const host = process.env.EXPO_PUBLIC_APP_LINK_HOST?.trim().toLowerCase();
if (host && !/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(host)) {
  throw new Error('EXPO_PUBLIC_APP_LINK_HOST must be a DNS hostname without a scheme, port, or path.');
}
const projectId = process.env.EXPO_PUBLIC_EAS_PROJECT_ID;
const allowHttp = process.env.ACB_ALLOW_HTTP === '1' && process.env.EXPO_PUBLIC_API_URL?.startsWith('http://') === true;
const splashImage = './assets/splash-icon.png';
const splash = { image: splashImage, resizeMode: 'contain' as const, backgroundColor: '#F6F3EE',
  dark: { image: splashImage, backgroundColor: '#1B1918' } };
const iosGoogleScheme = process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID ? `com.googleusercontent.apps.${process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID.replace('.apps.googleusercontent.com', '')}` : undefined;
const config: ExpoConfig = {
  name: 'ACB Atölyesi', slug: 'acb-atolyesi', version: '1.0.5', scheme: 'acbatolyesi',
  icon: './assets/icon.png', backgroundColor: splash.backgroundColor, splash,
  orientation: 'default', userInterfaceStyle: 'automatic', platforms: ['ios', 'android', 'web'],
  ios: { bundleIdentifier: 'com.acbatolyesi.mobile', buildNumber: '6', supportsTablet: true, splash,
    infoPlist: { NSAppTransportSecurity: { NSAllowsArbitraryLoads: allowHttp }, NSLocalNetworkUsageDescription: 'Geliştirme sırasında yerel ACB sunucusuna bağlanır.',
      NSPhotoLibraryAddUsageDescription: 'Etkinlik hatıranı Fotoğraflar’a kaydetmene izin verir.' },
    ...(host ? { associatedDomains: [`applinks:${host}`] } : {}) },
  android: { package: 'com.acbatolyesi.mobile', versionCode: 8, softwareKeyboardLayoutMode: 'resize', blockedPermissions: ['android.permission.READ_EXTERNAL_STORAGE', 'android.permission.WRITE_EXTERNAL_STORAGE', 'android.permission.READ_MEDIA_VISUAL_USER_SELECTED'],
    adaptiveIcon: {
      foregroundImage: './assets/adaptive-icon.png',
      monochromeImage: './assets/adaptive-icon-monochrome.png',
      backgroundColor: '#FBDA58',
    }, splash,
    ...(process.env.GOOGLE_SERVICES_JSON ? { googleServicesFile: process.env.GOOGLE_SERVICES_JSON } : {}),
    ...(host ? { intentFilters: [{ action: 'VIEW', autoVerify: true,
      data: [{ scheme: 'https', host, pathPrefix: '/mobile-link' }], category: ['BROWSABLE', 'DEFAULT'] }] } : {}) },
  plugins: ['./plugins/withAndroidSigning.cjs', 'expo-router', 'expo-secure-store', ['expo-notifications', { color: '#633F40' }], 'expo-system-ui', ['expo-image-picker', { photosPermission: 'Atölyene bir kapak veya profil fotoğrafı seçmek için fotoğraflarını kullanır.', cameraPermission: false, microphonePermission: false }],
    ['expo-build-properties', { android: { usesCleartextTraffic: allowHttp } }],
    ['expo-sqlite', { enableFTS: true }],
    ['expo-sharing', {
      android: { enabled: true, singleShareMimeTypes: ['text/plain', 'text/uri-list'] },
      ios: { enabled: true, activationRule: { supportsText: true, supportsWebUrlWithMaxCount: 1 } },
    }],
    ...(iosGoogleScheme ? [['@react-native-google-signin/google-signin', { iosUrlScheme: iosGoogleScheme }] as [string, Record<string, unknown>]] : [])],
  experiments: { typedRoutes: false },
  extra: projectId ? { eas: { projectId } } : {},
};
export default config;
