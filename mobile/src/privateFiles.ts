import * as FileSystem from 'expo-file-system/legacy';

function location(account: string) {
  if (!FileSystem.documentDirectory) throw new Error('Cihazdaki özel dosya alanı açılamadı.');
  return `${FileSystem.documentDirectory}acb-private-v1/${encodeURIComponent(account)}/`;
}

export const readPrivateFile = (account: string, file: string) => FileSystem.readAsStringAsync(location(account) + file);
export async function writePrivateFile(account: string, file: string, data: string) {
  await FileSystem.makeDirectoryAsync(location(account), { intermediates: true });
  await FileSystem.writeAsStringAsync(location(account) + file, data);
}
export const removePrivateFile = (account: string, file: string) => FileSystem.deleteAsync(location(account) + file, { idempotent: true });
export const removePrivateDirectory = (account: string) => FileSystem.deleteAsync(location(account), { idempotent: true });
export async function listPrivateFiles(account: string) {
  return (await FileSystem.getInfoAsync(location(account))).exists ? FileSystem.readDirectoryAsync(location(account)) : [];
}
