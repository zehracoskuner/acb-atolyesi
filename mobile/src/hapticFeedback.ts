import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';

const key = 'acb.haptic-feedback.v1';

export async function readHapticFeedback() {
  return await AsyncStorage.getItem(key) !== 'off';
}

export async function setHapticFeedback(enabled: boolean) {
  await AsyncStorage.setItem(key, enabled ? 'on' : 'off');
}

export async function hapticSuccess() {
  if (Platform.OS === 'web') return;
  try {
    if (!await readHapticFeedback()) return;
    const Haptics = await import('expo-haptics');
    await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
  } catch { /* Optional feedback must never interrupt a saved action. */ }
}
