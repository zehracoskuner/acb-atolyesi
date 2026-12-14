import * as ImagePicker from 'expo-image-picker';
import { api } from './api';
export async function pickAndUpload<T>(endpoint: string, field = 'file', options?: { maxBytes: number; formats: string[] }): Promise<T | null> {
  const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.85 });
  if (result.canceled || !result.assets[0]) return null;
  const image = result.assets[0];
  const maxBytes = options?.maxBytes ?? 5 * 1024 * 1024;
  const formats = options?.formats ?? (['avatar', 'banner'].includes(field) ? ['image/jpeg', 'image/png', 'image/webp'] : undefined);
  if (image.fileSize && image.fileSize > maxBytes) throw new Error('En fazla ' + maxBytes / (1024 * 1024) + ' MB olan bir görsel seç.');
  if (image.mimeType && formats && !formats.includes(image.mimeType)) throw new Error('JPEG, PNG veya WebP türünde bir görsel seç.');
  const form = new FormData();
  form.append(field, { uri: image.uri, name: image.fileName || 'image.jpg', type: image.mimeType || 'image/jpeg' } as unknown as Blob);
  return api<T>(endpoint, 'POST', form, 60000);
}
