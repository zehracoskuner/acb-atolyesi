# MongoDB yayın ve bakım adımları

Backend ve bildirim işçileri otomatik koleksiyon ve indeks oluşturmaz. Backend, trafik kabul etmeden önce koleksiyonları, beklenen indeksleri ve eski veri adımlarının durumunu okur. Eksik veya uyumsuz bir tanım bulunursa uygulama başlamaz. Normal arka plan işleri dinleyici açıldıktan sonra çalışır. Atölye koleksiyonları ve Atölye'ye özel ortak koleksiyon indeksleri bu bakımın dışında kalır.

## Üretim öncesi kontrol

1. Railway ve Vercel'de son sağlıklı dağıtımları ve geri dönüş seçeneklerini kaydet. Commit'i uzak depoya göndermeden önce otomatik üretim dağıtımlarını kontrol et.
2. Release commit'inin yerel kopyasından aşağıdaki salt okunur denetimi çalıştır. `ACB_MAINTENANCE_MONGO_URI` değerini güvenli biçimde yalnızca ilgili komut oturumuna ver. Denetim hesabı ilgili veritabanında koleksiyon ve indeksleri listeleyebilmeli ve gerekli durum sorgularını okuyabilmeli. Başarısız denetim sıfırdan farklı çıkış kodu verir ve yalnızca şema adlarını ve bakım durumunu gösterir.

   ```powershell
   node --experimental-strip-types backend/scripts/database-release.mjs --check
   ```

3. Eksik indeks varsa çıktıyı incele. Benzersiz indekslerde çakışmaları kontrol et. TTL indeksi eklemek, süresi geçmiş kayıtların MongoDB tarafından silinmesini başlatabilir. Bu nedenle yalnızca onaylanmış bakım kapsamında ve beklenen kayıt etkisi doğrulandıktan sonra yazma yetkili bakım hesabıyla çalıştır.

   ```powershell
   node --experimental-strip-types backend/scripts/database-release.mjs --create-indexes
   ```

   Bu komut eksik koleksiyonları ve indeksleri ekler. Mevcut indeksleri ve kayıtları doğrudan değiştirmez. `plots` ve `worlds` için yeni benzersiz indeksler, mevcut `work_1` indeksleri yanında kurulabilir. İndeks oluşturma çakışırsa ilgili kayıtları veya indeksleri otomatik silme.

4. `pendingMigrations` doluysa bekleyen adımları incele. Yedeği ve geri dönüş yöntemini doğrula, ilgili yazıcıları durdur ve tek operatörle çalıştır. Komut önce gerekli indeksleri doğrular. Ardından yalnızca planlanan eski e-posta ve rapor indekslerini kaldırır, bekleyen moderasyon işaretlerini düzeltir ve eksikse eski yayın tarihleri için Keşif hazırlığını tamamlar.

   ```powershell
   node --experimental-strip-types backend/scripts/database-release.mjs --migrate-legacy
   ```

5. Yazma erişimini kapat ve yeniden `--check` çalıştır. Tüm listelerin boş olması gerekir. Bakım komutlarını Railway başlangıç veya ön dağıtım komutuna ekleme. Kimlik doğrulama geçişini [AUTH_ROLLOUT.md](AUTH_ROLLOUT.md) ile birlikte yürüt.

## Railway ve Vercel

1. Doğrulanmış Git commit'ini iki hizmetin erişeceği dala gönder. Railway'de kaynak dalını ve commit'i doğrula. Root Directory `/` (depo kökü), Config File `/railway.json`, Builder Dockerfile ve Dockerfile Path `Dockerfile` olmalı. Backend servisinde `RAILWAY_DOCKERFILE_PATH` ayarlıysa `Dockerfile` ile eşleştir. Özel Build, Start ve Pre-deploy Command alanlarını boş bırak. Etkin başlangıç komutu `node --experimental-strip-types /app/backend/server.js` olmalı. Healthcheck Path `/api/ready`, timeout 300 saniye olmalı. Kimlik doğrulama trafiğini eski ve yeni backendlere aynı anda açma.
2. Railway'de o commit'i yayımla. `GET /api/ready` yanıtının 200 olduğunu ve varsa `X-ACB-Release` üstbilgisinin beklenen commit'i gösterdiğini kontrol et. `GET /api/live-writing-events/pinned` 404 dönmeli.
3. Vercel'de aynı commit'i seç. Proje kökü `frontend` ise yapı bağlamı `shared/` dizinine de erişmeli. Üretim API adresini ve mevcut ortam ayarlarını doğrula. Web sürümünü aynı geçişte üretime al.
4. Uygulama hatası çıkarsa kaydettiğin sağlıklı Railway ve Vercel dağıtımlarına dön. Sağlık ve Atölye erişim kontrollerini tekrarla. Veritabanı geri dönüşünü ayrıca değerlendir.
