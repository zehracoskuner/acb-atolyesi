// Browser-only fixtures for previewing native screens. The app uses Expo's Android/iOS modules.
export const WHEN_UNLOCKED_THIS_DEVICE_ONLY = 'preview';
export const getItemAsync = async key => sessionStorage.getItem(`preview-vault-key:${key}`);
export const setItemAsync = async (key, value) => { sessionStorage.setItem(`preview-vault-key:${key}`, value); };
export const deleteItemAsync = async key => { sessionStorage.removeItem(`preview-vault-key:${key}`); };
export const randomUUID = () => crypto.randomUUID();

const keyObject = key => ({ key, async encoded() {
  const bytes = new Uint8Array(await crypto.subtle.exportKey('raw', key));
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
} });
export const AESEncryptionKey = {
  async generate() { return keyObject(await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt'])); },
  async import(hex) {
    const bytes = Uint8Array.from(hex.match(/.{2}/g), pair => parseInt(pair, 16));
    return keyObject(await crypto.subtle.importKey('raw', bytes, 'AES-GCM', true, ['encrypt', 'decrypt']));
  },
};
export const AESSealedData = { fromCombined: bytes => bytes };
export async function aesEncryptAsync(bytes, { key }, { additionalData }) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData }, key, bytes));
  return { async combined() {
    let result = '';
    for (const byte of iv) result += String.fromCharCode(byte);
    for (const byte of data) result += String.fromCharCode(byte);
    return btoa(result);
  } };
}
export async function aesDecryptAsync(bytes, { key }, { additionalData }) {
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.subarray(0, 12), additionalData }, key, bytes.subarray(12)));
}
