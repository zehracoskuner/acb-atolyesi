export const googleSignInAvailable = !!process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID;

export async function chooseGoogleIdentity() {
  const { GoogleSignin } = await import('@react-native-google-signin/google-signin');
  GoogleSignin.configure({ webClientId: process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID, iosClientId: process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID });
  await GoogleSignin.hasPlayServices();
  const result = await GoogleSignin.signIn();
  return result.type === 'success' ? result.data.idToken : null;
}
