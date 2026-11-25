export const characterImageAccept = "image/jpeg,image/png,image/webp";

export function validateCharacterImage(file) {
  if (file.size > 3 * 1024 * 1024) return "Dosya boyutu 3 MB sınırını aşıyor.";
  if (!file.size) return "Dosya boş. Açılabilen bir görsel seçin.";
  if (file.type && !characterImageAccept.split(",").includes(file.type)) {
    return "JPEG, PNG veya WebP biçiminde bir görsel seçin.";
  }
  return "";
}
