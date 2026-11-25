// MongoDB supplies keyPattern for duplicate key errors; never expose keyValue.
export function characterDuplicateError(error) {
  const keys = Object.keys(error.keyPattern || {});
  if (keys.length === 1 && keys[0] === "email") return {
    code: "CHARACTER_EMAIL_INDEX_CONFLICT",
    message: "Karakter hesabı oluşturulamadı: e-posta indeksi e-posta içermeyen hesaplarla çakışıyor. Yönetici veritabanı indeks geçişini kontrol etmeli.",
  };
  if (keys.includes("kullaniciAdi") || keys.includes("username")) return {
    code: "USERNAME_TAKEN", message: "Bu kullanıcı adı zaten kullanılıyor veya bir başvuruya ayrılmış.",
  };
  if (keys.includes("work") && keys.includes("characterKey")) return {
    code: "CHARACTER_ALREADY_EXISTS", message: "Bu eser ve karakter için zaten bir başvuru veya hesap var.",
  };
  if (keys.includes("code")) return { code: "PLAN_CODE_TAKEN", message: "Bu paket kodu zaten kullanılıyor." };
  return { code: "DUPLICATE_RECORD", message: "Benzersiz bir kayıt çakıştı. Ayrıntılar için sunucu kayıtlarını kontrol edin." };
}
