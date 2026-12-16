export const NotificationFeedbackType = { Success: 'success' };
export const notificationAsync = async () => {};
export const getAvailableVoicesAsync = async () => [];
export const maxSpeechInputLength = 1600;
export const stop = async () => {};
export const speak = () => {};
export const openDatabaseAsync = async () => { throw new Error('The browser preview has no device database.'); };

// This fixture shows the login poster. The Expo build exercises video playback.
const posterPlayer = { status: 'idle', pause() {} };
export const useVideoPlayer = () => posterPlayer;
export const useEvent = (_emitter, _event, initialValue) => initialValue;
export const VideoView = () => null;
