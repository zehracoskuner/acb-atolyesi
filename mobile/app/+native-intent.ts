export function redirectSystemPath({ path }: { path: string; initial: boolean }) {
  try {
    const incoming = new URL(path);
    if (incoming.hostname === 'expo-sharing') return `/shared-note?request=${Date.now()}`;
  } catch { /* Relative and other existing routes are handled by Expo Router. */ }
  return path;
}
