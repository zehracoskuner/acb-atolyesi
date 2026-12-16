import { Image } from 'react-native';

export async function resultFrameSource(module: number | string) {
  return typeof module === 'string' ? module : Image.resolveAssetSource(module).uri;
}
