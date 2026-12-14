import { Asset } from 'expo-asset';
import { EncodingType, readAsStringAsync } from 'expo-file-system/legacy';

export async function resultFrameSource(module: number) {
  const asset = await Asset.fromModule(module).downloadAsync();
  const base64 = await readAsStringAsync(asset.localUri ?? '', { encoding: EncodingType.Base64 });
  return `data:image/${asset.type === 'jpg' ? 'jpeg' : 'png'};base64,${base64}`;
}
