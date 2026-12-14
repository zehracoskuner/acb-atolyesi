import { Image } from 'react-native';

export async function resultFrameSource(module: number) {
  return Image.resolveAssetSource(module).uri;
}
