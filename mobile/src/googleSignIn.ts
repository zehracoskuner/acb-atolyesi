import { Platform } from 'react-native';

const buildWebClientId = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID?.trim();
const iosClientId = process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID?.trim();
const iosConfigured = Platform.OS !== 'ios' || !!iosClientId;

export function canUseGoogleSignIn(serverClientId?: string) {
  return iosConfigured && !!(serverClientId?.trim() || buildWebClientId);
}

export async function chooseGoogleIdentity(serverClientId?: string) {
  if (!iosConfigured) throw new Error('Google girişi bu iOS sürümünde henüz kullanılamıyor.');
  const webClientId = serverClientId?.trim() || buildWebClientId;
  if (!webClientId) throw new Error('Google girişi şu anda kullanılamıyor.');
  const { GoogleSignin } = await import('@react-native-google-signin/google-signin');
  GoogleSignin.configure({ webClientId, iosClientId });
  await GoogleSignin.hasPlayServices();
  const result = await GoogleSignin.signIn();
  return result.type === 'success' ? result.data.idToken : null;
}
