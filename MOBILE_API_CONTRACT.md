# MOBILE API CONTRACT — ACB Atölyesi
> Gerçek dosyalardan türetilmiştir. Tarih: 2026-06-16.  
> Flutter client için eksiksiz referans. Hafızadan tahmin içermez.

---

## 1. BASE URL + ROUTE MOUNT YAPISI

```
Prod backend  : https://xn--acbatlyesi-icb.com   (SITE_URL env)
Railway domain: process.env.RAILWAY_PUBLIC_DOMAIN  (otomatik)
Dev backend   : http://localhost:5000

Tüm API uçları : <baseUrl>/api/...
```

**Route mount tablosu** (server.js'den):

| Prefix | Dosya | Auth |
|--------|-------|------|
| `/api/auth` | routes/auth.js | Karma (login/register=açık) |
| `/api/public` | routes/public.js | Açık (opsiyonel Bearer) |
| `/api/user` | routes/user.js | Zorunlu auth (tümü) |
| `/api/profile` | routes/profile.js | Açık |
| `/api/works` | routes/works.js | Karma |
| `/api/characters` | routes/characters.js | Oturum ve eser sahipliği |
| `/api/relationships` | routes/relationships.js | Oturum ve eser sahipliği |
| `/api/chapters` | routes/chapter.js | Zorunlu auth |
| `/api/upload` | routes/upload.js | Açık (rate-limited) |
| `/api/feed` | routes/feed.js | `/` = auth, `/discover` = açık |
| `/api/search` | routes/search.js | Açık |
| `/api/notifications` | routes/notifications.js | Zorunlu auth |
| `/api/library` | routes/library.js | Zorunlu auth |

### Karakter Evreni

- Karakter listesi `GET /api/characters?workId=…` için mevcut `{ items }` zarfını ve `x`, `y` alanlarını kullanır. `imageUrl` ve `positionMode` opsiyoneldir. `positionMode` değeri `auto` veya `manual` olabilir. Eski kayıtların mevcut konumu webde sabit kabul edilir. `PATCH /api/characters/:id/position` gövdesi `{ workId, x, y, positionMode? }` kabul eder; mod verilmezse konum elle taşınmış sayılır.
- `POST /api/characters/:id/portrait?workId=…` bir `file` alanıyla multipart yükleme kabul eder (JPEG, PNG, WebP, en çok 3 MB). Sunucu portreyi en uzun kenarı 1600 px olacak şekilde WebP olarak hazırlar ve erişimi kısıtlı Cloudinary depolamasına yazar. `DELETE /api/characters/:id/portrait?workId=…` fotoğrafı kaldırır. Her ikisi `{ item }` döndürür. `imageUrl` mevcutsa API origin’ine göre çözülür ve görsel isteğinde geçerli Cookie veya Bearer kimliği gerekir.
- `GET /api/relationships?workId=…` mevcut `{ items }` zarfını kullanır. Özel türlerin görünen adı için `typeName` opsiyoneldir. `POST /api/relationships` için opsiyonel `upsert: true`, aynı iki uçta ve aynı yönde normalleştirilmiş tür adı eşleşirse mevcut kaydı günceller. Yönsüz bağlarda uçların sırası eşleşmeyi etkilemez. Yalnızca gönderilen `label`, `strength` ve `color` alanları güncellenir. Yanıt yeni kayıtta `201`, güncellemede `200` ve `{ item, updated }` olur. Bu seçenek gönderilmediğinde mevcut `201` ve `REL_DUPLICATE` davranışı geçerlidir. `PATCH /api/relationships/:id` gövdesi `{ workId, type?, label?, strength?, directed? }` kabul eder ve `{ item }` döndürür.
- `GET /api/public/works/:id` yanıtındaki opsiyonel `item.hasCharacterGuide` eserin okura açık rehberi olduğunu belirtir. Web rehberi `GET /api/public/works/:id/character-guide` üzerinden okurun kayıtlı ilerlemesine göre süzülmüş `{ item: { title, characters, relationships } }` alır. Opsiyonel `duringChapter=chapterId` veya `duringChapter=start` yalnızca görünürlüğü kısıtlar. Rehber portrelerinin göreli `imageUrl` adresleri aynı erişim kurallarını uygular.
- Yazarın webdeki İlişki Notu ekranı `GET /api/works/:id/character-guide/relationships/:relationshipId` ile `{ draft: { writerNote, milestones, revision }, chapters }` alır. Aynı yola `PUT` işlemi `{ writerNote, milestones, revision }` kabul eder ve güncellenmiş `{ draft }` döndürür. Geçersiz veya eski `revision` için `409` döner. Yalnızca eser sahibi erişebilir. `writerNote` özel kalır. Bu ekrandan düzenlenen dönüm noktaları, okur rehberinde yeniden paylaşılması seçilene kadar özel kalır.

---

## 2. AUTH

### 2.1 Register

```
POST /api/auth/register
Content-Type: application/json

Body:
{
  "kullaniciAdi": "string",   // 3-30 kar, /^[a-zA-Z0-9_]{3,30}$/
  "email":        "string",   // format + MX kaydı kontrolü yapılır
  "sifre":        "string"    // min 6 karakter
}

Başarı → 201
{ "message": "Hesap oluşturuldu. Doğrulama e-postası gönderildi." }

Hata örnekleri:
400 { "message": "Tüm alanları doldurun." }
400 { "message": "Şifre en az 6 karakter olmalı." }
400 { "message": "Kullanıcı adında geçersiz karakter var (3-30 karakter, harf/rakam/_)." }
400 { "message": "Bu e-posta adresi geçersiz veya mevcut değil." }   ← MX kaydı yok
409 { "message": "E-posta zaten kullanılıyor." }
409 { "message": "Kullanıcı adı zaten kullanılıyor." }
```

> NOT: Kayıt sonrası **token döndürülmez**. E-posta doğrulandıktan sonra login yapılmalı.

---

### 2.2 Login

```
POST /api/auth/login
Content-Type: application/json

Body:
{
  "email": "string",
  "sifre": "string"
}

Başarı → 200
{
  "token": "eyJhbGci...",        // JWT, 30 gün geçerli
  "user": {
    "_id":             "6654abc123...",
    "kullaniciAdi":    "yazar42",
    "email":           "yazar@example.com",
    "avatarUrl":       "https://res.cloudinary.com/...",
    "emailVerified":   true,
    "authProvider":    "local",    // "local" | "google" | "both"
    "profileComplete": true,
    "tourCompleted":   false,
    "role":            "user"      // "user" | "moderator" | "admin" | "banned"
  }
}

Hata örnekleri:
401 { "message": "E-posta veya şifre hatalı." }
403 {
      "code":    "EMAIL_NOT_VERIFIED",
      "message": "E-posta adresiniz henüz doğrulanmadı. Lütfen gelen kutunuzu kontrol edin."
    }
400 {
      "message":  "Bu e-posta adresiyle şifre belirlenmemiş. Google ile giriş yapabilirsin.",
      "provider": "google"
    }
```

---

### 2.3 E-posta Doğrulama

```
// Link e-postada gelir, tarayıcıda açılır. Mobil derin link desteği gerekebilir.
GET /api/auth/verify-email?token=<hex-token>
→ Redirect: <SITE_URL>/verify-email?status=success | invalid | error
```

```
// Yeniden gönder
POST /api/auth/resend-verification
Body: { "email": "string" }

200 { "message": "Doğrulama e-postası tekrar gönderildi." }
// Güvenlik: hesap yoksa veya zaten doğrulandıysa aynı yanıt döner (enumeration koruması)
```

---

### 2.4 Kullanıcı adı müsaitlik kontrolü

```
GET /api/auth/check-username?q=<kullaniciAdi>
→ 200 { "available": true,  "message": "Kullanıcı adı müsait!" }
→ 200 { "available": false, "message": "Bu kullanıcı adı alınmış." }
→ 200 { "available": false, "message": "En az 3 karakter olmalı." }
```

---

### 2.5 Şifre Sıfırlama

```
POST /api/auth/forgot-password
Body: { "email": "string" }
200 { "message": "Eğer bu e-posta kayıtlıysa sıfırlama bağlantısı gönderildi." }

POST /api/auth/reset-password
Body: { "token": "string", "newPassword": "string" }
200 { "message": "Şifren başarıyla güncellendi." }
400 { "message": "Geçersiz veya süresi dolmuş bağlantı." }
```

---

### 2.6 /auth/me

```
GET /api/auth/me
Authorization: Bearer <token>

200 {
  "user": {
    "_id":             "6654abc123...",
    "kullaniciAdi":    "yazar42",
    "email":           "yazar@example.com",
    "avatarUrl":       "https://...",
    "emailVerified":   true,
    "authProvider":    "local",
    "profileComplete": true,
    "tourCompleted":   false,
    "role":            "user"
  }
}
```

---

### 2.7 Google OAuth — MOBİL İÇİN ÖNEMLİ

**Mevcut durum:** Sunucuda `passport-google-oauth20` ile browser redirect akışı kullanılıyor.  
- `GET /api/auth/google` → Google'a yönlendirir  
- `GET /api/auth/google/callback` → JWT'yi `#token=...` fragment ile SITE_URL'e yönlendirir

**Mobil için `id_token` doğrulayan endpoint MEVCUT DEĞİL.**  
Flutter'dan Google Sign-In ile giriş yapmak için backend'e ek endpoint eklenmeli:

```javascript
// Eklenecek endpoint — backend/routes/auth.js
import { OAuth2Client } from "google-auth-library";
const gClient = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);

router.post("/google/mobile", async (req, res) => {
  const { idToken } = req.body;
  const ticket = await gClient.verifyIdToken({
    idToken,
    audience: process.env.GOOGLE_CLIENT_ID,
  });
  const payload = ticket.getPayload();
  // payload.email, payload.sub (googleId), payload.picture
  // ... mevcut passport-google stratejisindeki aynı upsert mantığı
});
```

**Flutter tarafında:**
- `google_sign_in` paketi kullanılır
- `googleUser.authentication.idToken` sunucuya gönderilir
- `google-services.json` içinde `android_client_id` (SHA-1 fingerprint ile oluşturulan)
- `GOOGLE_CLIENT_ID` env değişkeni → Flutter'ın `serverClientId` parametresi

---

### 2.8 Profil Tamamlama (Google kullanıcısı)

Google ile ilk kayıtta `profileComplete: false` döner. Token zaten verilmiştir  
(callback fragment'ında). Bu token ile:

```
POST /api/auth/complete-profile
Authorization: Bearer <token>
Body: { "kullaniciAdi": "string" }   // 3-30 kar, /^[a-zA-Z0-9_]{3,30}$/

200 {
  "token": "eyJhbGci...",   // YENİ token (kullaniciAdi artık belirli)
  "user": { /* login ile aynı şekil */ }
}

400 { "message": "Geçerli bir kullanıcı adı gir (3-30 karakter, harf/rakam/_)." }
400 { "message": "Profil zaten tamamlanmış." }
409 { "message": "Bu kullanıcı adı alınmış." }
```

**Mobil akış:**
1. Google Sign-In → id_token → `POST /api/auth/google/mobile`
2. Yanıttaki `user.profileComplete === false` ise → kullanıcı adı ekranı
3. `POST /api/auth/complete-profile` → yeni token → ana ekran

---

### 2.9 Token Mekanizması

`ensureAuth` middleware'i (`middlewares/ensureAuth.js`):
- **Önce** `req.cookies.token` kontrol edilir
- **Sonra** `Authorization: Bearer <token>` header'ı kontrol edilir
- **Çerez OLMADAN**, yalnızca `Authorization: Bearer <token>` header'ı tek başına **çalışır**
- Native mobil uygulamada çerez yoktur → Bearer token yeterlidir
- Token payload: `{ id, email, role }`, imza `JWT_SECRET`, süre `30d`
- `role: "banned"` ise `ensureAuth` direkt `403` döner

---

## 3. ESER OKUMA

### 3.1 Explore Feed (Auth gerektirmez)

```
GET /api/public/explore
(veya)
GET /api/feed/discover?genres=Fantastik,Gotik

// /api/public/explore
200 {
  "items": [
    {
      "_id":          "6654...",
      "title":        "Karanlık Orman",
      "description":  "Bir dedektifin...",
      "coverImage":   "https://res.cloudinary.com/...",
      "isAnonymous":  false,
      "author": {
        "_id":      "6642...",
        "username": "yazar42",
        "avatarUrl": "https://..."
      },
      "chapterCount": 5,
      "genre":        "Gotik",       ← universe.genre (tekil, eski alan)
      "updatedAt":    "2026-06-10T..."
    }
  ]
}
```

```
// /api/feed/discover (önerilen — daha zengin)
GET /api/feed/discover?genres=Fantastik,Gotik

200 {
  "works": [
    {
      "_id":          "6654...",
      "title":        "Karanlık Orman",
      "coverImage":   "https://...",
      "chapterCount": 5,
      "universe":     { "genres": ["Gotik", "Korku & Karanlık"] },
      "isAnonymous":  false,
      "author": {
        "_id":          "6642...",
        "kullaniciAdi": "yazar42",
        "avatarUrl":    "https://..."
      },
      "updatedAt": "2026-06-10T..."
    }
  ],
  "writers": [
    {
      "_id":          "6642...",
      "kullaniciAdi": "yazar42",
      "avatarUrl":    "https://...",
      "bio":          "Karanlık kurgu yazarı",
      "followerCount": 128
    }
  ]
}
```

---

### 3.2 Discover (Sayfalandırmalı, filtreli)

```
GET /api/works/discover
Query parametreleri (hepsi opsiyonel):
  q       = "arama metni"         // title veya description'da regex arama
  genres  = "Fantastik,Gotik"     // virgülle ayrılmış, ALL_GENRES listesine göre filtrelenir
  page    = 1                     // varsayılan 1
  limit   = 20                    // varsayılan 20, max 50
  sort    = "newest" | "popular"  // varsayılan "newest"

200 {
  "items": [ /* serializeWork() formatı — bkz. §3.4 */ ],
  "pagination": {
    "total":      142,
    "page":       1,
    "limit":      20,
    "totalPages": 8
  }
}
```

---

### 3.3 Takip Akışı (Auth gerekli)

```
GET /api/feed?page=1
Authorization: Bearer <token>

200 {
  "items": [
    // ─── LOG tipi ───
    {
      "_id":       "665a...",
      "type":      "log",
      "createdAt": "2026-06-10T...",
      "author": {
        "_id":          "6642...",
        "kullaniciAdi": "yazar42",
        "avatarUrl":    "https://..."
      },
      "content":     "Bugün 2000 kelime yazdım!",
      "visibility":  "public",
      "relatedWork": { "_id": "6654...", "title": "Karanlık Orman" },
      "likeCount":   7,
      "likedByMe":   false
    },
    // ─── CHAPTER tipi ───
    {
      "_id":       "665b...",
      "type":      "chapter",
      "createdAt": "2026-06-09T...",
      "author": {
        "_id":          "6643...",
        "kullaniciAdi": "roman_yazar",
        "avatarUrl":    "https://..."
      },
      "chapter": { "_id": "665c...", "title": "Fırtınadan Önce", "order": 3 },
      "work":    { "_id": "6655...", "title": "Sis Vadisi",      "coverImage": "https://..." }
    }
  ],
  "hasMore": true,
  "total":   45,
  "isEmpty": false
}
// Sayfa başına 15 öğe; merge = log + chapter, tarih sıralı
```

---

### 3.4 Eser Detayı (Public — Auth gerekmez)

```
GET /api/public/works/:id       // _id (MongoDB ObjectId) kullanılır — slug YOK

200 {
  "item": {
    "_id":                 "6654abc...",
    "title":               "Karanlık Orman",
    "description":         "Eski bir dedektifin...",
    "preface":             "<p>Bu hikaye...</p>",
    "coverImage":          "https://res.cloudinary.com/acb-covers/image/upload/...",
    "isAnonymous":         false,
    "author": {
      "_id":      "6642...",       // isAnonymous=true ise { _id: null, username: "Anonim" }
      "username": "yazar42",
      "avatarUrl": "https://..."
    },
    "universe": {
      "genres": ["Gotik", "Polisiye"],
      "tone":   "Karanlık",
      "rules":  "",
      "themes": "Kader, ihanet"
    },
    "publishedChapterIds": ["665c...", "665d...", "665e..."],
    "customChapterTitles": {
      "665c...": "Prologue: Sis"
    },
    "updatedAt": "2026-06-10T..."
  }
}
```

---

### 3.5 Work Nesnesinin TAM Alan Listesi (Model)

| Alan | Tip | Açıklama |
|------|-----|---------|
| `_id` | ObjectId | MongoDB kimliği |
| `id` | ObjectId | _id ile aynı (serializeWork alias) |
| `title` | String | Eser adı |
| `description` | String | Kısa açıklama |
| `status` | `"draft"` \| `"published"` \| `"archived"` | Otomatik: 0 published bölüm → draft |
| `universe.genres` | String[] | Max 5, ALL_GENRES listesinden |
| `universe.tone` | String | "Karanlık", "Mizahi" vb. |
| `universe.rules` | String | Evren kuralları |
| `universe.themes` | String | "Kader, ihanet" vb. |
| `language` | String | Varsayılan "tr" |
| `tags` | String[] | Serbest etiketler |
| `color` | String | UI rengi, varsayılan "purple" |
| `preface` | String | Önsöz (HTML olabilir) |
| `isAnonymous` | Boolean | Yazar adı gizli mi? |
| `contentWarning` | Boolean | İçerik uyarısı var mı? |
| `coverImage` | String | Cloudinary URL |
| `publishedChapterIds` | ObjectId[] | Yayınlanan bölüm ID sırası |
| `customChapterTitles` | `{ [chapterId]: string }` | Özel bölüm başlıkları |
| `likeCount` | Number | Toplam beğeni |
| `createdAt` | Date | ISO 8601 |
| `updatedAt` | Date | ISO 8601 |
| `author` | Object | Populate: `{_id, kullaniciAdi, avatarUrl}` |

**ALL_GENRES tam listesi:**
```
"Fantastik", "Bilim Kurgu", "Distopya / Ütopya", "Tarihi Kurgu",
"Mitolojik Kurgu", "Alternatif Tarih",
"Polisiye", "Psikolojik Gerilim", "Suç Kurgu", "Korku & Karanlık",
"Gotik", "Gizem",
"Romantizm", "Aile & Nesil", "Büyüme Romanı", "Trajedi", "Dram",
"Mizah & Yergi", "Dini", "Spritüel",
"Lirik Şiir", "Epik Şiir", "Deneme", "Anı & Otobiyografi", "Günlük",
"Macera", "Seyahat Yazını", "Destansı Fantezi", "Açık Dünya"
```

---

### 3.6 Eser Arama

```
GET /api/search/works?q=karanlık&genre=Gotik

200 {
  "items": [
    {
      "_id":          "6654...",
      "title":        "Karanlık Orman",
      "description":  "...",
      "coverImage":   "https://...",
      "chapterCount": 5,
      "genre":        "Gotik",
      "author":       { "_id": "...", "kullaniciAdi": "yazar42", "avatarUrl": "..." },
      "updatedAt":    "..."
    }
  ]
}
// Minimum 2 karakter, max 20 sonuç
```

---

### 3.7 Tür Listesi (Sayı ile)

```
GET /api/works/genres

200 {
  "genres": [
    { "genre": "Fantastik",   "count": 45 },
    { "genre": "Bilim Kurgu", "count": 23 },
    ...
  ]
}
```

---

## 4. ESER YAZMA

### 4.1 Eser Oluştur

```
POST /api/works
Authorization: Bearer <token>

Body:
{
  "title":       "Yeni Hikayem",
  "genres":      ["Fantastik", "Gotik"],   // ALL_GENRES içinden, max 5
  "description": "Hikayenin özeti",
  "coverImage":  "https://..."             // opsiyonel, önce /api/upload yap
}

201 {
  "item": { /* serializeWork() — §3.4 şekli */ }
}
```

---

### 4.2 Eser Güncelle

```
PATCH /api/works/:id
Authorization: Bearer <token>

Body (hepsi opsiyonel, yalnızca gönderilen güncellenir):
{
  "title":               "Güncellendi",
  "description":         "Yeni özet",
  "genres":              ["Gotik"],
  "language":            "tr",
  "tags":                ["vampir", "karanlık"],
  "color":               "purple",
  "preface":             "<p>Önsöz metni</p>",
  "isAnonymous":         false,
  "contentWarning":      true,
  "coverImage":          "https://res.cloudinary.com/...",
  "publishedChapterIds": ["665c...", "665d..."],   // SIRA ÖNEMLİ
  "customChapterTitles": { "665c...": "Prologue" }
}

200 {
  "message": "Çalışma güncellendi.",
  "item":    { /* serializeWork() */ }
}
```

> **KRİTİK — publishedChapterIds güvenlik kuralı:**  
> Backend, listedeki ID'lerin gerçekten bu esere ait VE `status: "published"` olduğunu doğrular.  
> Taslak veya reddedilmiş bölüm ID'si gönderirseniz listeden sessizce çıkarılır.  
> `work.status` bu listeden otomatik türetilir: boş → `"draft"`, 1+ → `"published"`.  
> Frontend'den `status` göndermek etkisizdir.

---

### 4.3 Eser Sil

```
DELETE /api/works/:id
Authorization: Bearer <token>

200 { "message": "Çalışma ve bölümleri silindi." }
// Bölümler de CASCADE silinir
```

---

### 4.4 Tüm Bölümleri Taslağa Al (Yayından Çek)

```
PUT /api/works/:id/unpublish-all
Authorization: Bearer <token>

200 {
  "message":        "Hikaye ve tüm bölümler taslağa alındı.",
  "etkilenenBolum": 3
}
```

---

### 4.5 Kapak Görseli Yükleme

```
POST /api/upload
// ensureAuth YOKTUR — rate limit ile korunuyor (20/saat/IP)
// Body: multipart/form-data
// Alan adı: "file"
// İzin verilen türler: image/jpeg, image/png, image/webp, image/gif
// Max boyut: 5 MB

200 {
  "url":     "https://res.cloudinary.com/acb-covers/image/upload/v.../dosya.jpg",
  "message": "Resim başarıyla yüklendi!"
}

400 { "message": "Dosya 5MB'dan büyük olamaz." }
400 { "message": "Sadece JPEG, PNG, WEBP veya GIF yüklenebilir." }
400 {
  "message":  "Kapak fotoğrafı uygun değil: Açık cinsel içerik tespit edildi.",
  "rejected": true
}
```

> **Akış:** multipart → AI kapak kontrolü → Cloudinary upload → URL döner.  
> AI hata verirse kapak yükleme engellenmez (fail-open).  
> Base64 YOKTUR; yalnızca `multipart/form-data`.  
> Dönen URL'yi `PATCH /api/works/:id` gövdesindeki `coverImage` alanına yaz.

---

## 5. BÖLÜM OKUMA

### 5.1 Yayınlanmış Bölüm Listesi (Public — Auth gerekmez)

```
GET /api/public/works/:workId/chapters

200 {
  "items": [
    {
      "_id":        "665c...",
      "work":       "6654...",
      "title":      "Fırtınadan Önce",
      "content":    "<p>Orman karanlıktı...</p>",  // HTML string
      "order":      1,
      "status":     "published",
      "reviewNote": "",
      "createdAt":  "2026-06-01T...",
      "updatedAt":  "2026-06-05T..."
    }
  ]
}
// Yalnızca publishedChapterIds içinde VE status="published" olan bölümler döner
// Sıralama: chapter.order ASC (yayın sırası değil, anlatı sırası)
// Eser draft ise [] döner
```

---

### 5.2 Yazarın Kendi Bölümleri (Auth gerekli — tüm statüler)

```
// Yol 1 — work sahibi için tüm bölümler
GET /api/chapters?workId=<workId>
Authorization: Bearer <token>

200 {
  "items": [
    {
      "_id":        "665c...",
      "title":      "Fırtınadan Önce",
      "order":      1,
      "status":     "draft",          // draft | published | pending_review | rejected
      "content":    "<p>...</p>",
      "updatedAt":  "...",
      "reviewNote": ""               // red/uyarı notu
    }
  ]
}

// Yol 2 — work rotasından
GET /api/works/:workId/chapters
Authorization: Bearer <token>

200 { "items": [ /* aynı yapı */ ] }
```

---

### 5.3 Tek Bölüm (Yazar — Auth gerekli)

```
GET /api/chapters/:id
Authorization: Bearer <token>

200 {
  "item": {
    "_id":        "665c...",
    "work":       "6654...",
    "title":      "Fırtınadan Önce",
    "content":    "<p>Orman karanlıktı ve...</p>",
    "order":      1,
    "status":     "rejected",
    "reviewNote": "Grafik şiddet ihlali.",
    "reviewedBy": "6610...",
    "reviewedAt": "2026-06-08T...",
    "createdAt":  "2026-06-01T...",
    "updatedAt":  "2026-06-09T..."
  }
}
```

---

### 5.4 Content Alanı Formatı

- `content` alanı **HTML string**'dir.
- Okuyucu tarafında `WebView` veya Flutter HTML render kütüphanesi gerekir (`flutter_html` vb.).
- İzin verilen taglar §7'de listelenmiştir.

---

## 6. BÖLÜM YAZMA + YAYINLAMA

### 6.1 Yeni Bölüm Oluştur (Taslak)

```
POST /api/chapters
Authorization: Bearer <token>

Body:
{
  "workId": "6654...",
  "title":  "Fırtınadan Önce"    // opsiyonel; yoksa "Bölüm N" atanır
}

201 {
  "item": {
    "_id":    "665c...",
    "work":   "6654...",
    "title":  "Fırtınadan Önce",
    "content": "",
    "order":  4,
    "status": "draft",
    ...
  }
}
```

---

### 6.2 Bölüm Güncelle (İçerik Kaydet)

```
PUT /api/chapters/:id
Authorization: Bearer <token>

Body:
{
  "title":   "Yeni Başlık",         // opsiyonel
  "content": "<p>Yeni içerik...</p>" // opsiyonel; sanitizer'dan geçer (§7)
}

200 {
  "item":               { /* chapter nesnesi */ },
  "message":            "Kaydedildi.",
  "draftedFromPublished": false
}

// Eğer bölüm yayında/incelemede/reddedilmişti VE content değiştirildiyse:
200 {
  "item":               { "status": "draft", ... },
  "message":            "Kaydedildi. Değişikliklerin yayına girmesi için bölümü tekrar yayınlaman gerekiyor.",
  "draftedFromPublished": true
}
```

> **ÖNEMLİ:** Yayında veya incelemede olan bölümde `content` değiştirilirse  
> bölüm otomatik `"draft"` statüsüne düşer ve `publishedChapterIds`'den çıkarılır.  
> `work.status` da yeniden hesaplanır.

---

### 6.3 Yayınlama / Taslağa Alma

```
PATCH /api/chapters/:id/status
Authorization: Bearer <token>

Body:
{
  "status": "published",   // veya "draft"
  "workId": "6654..."      // opsiyonel — chapter.work'tan alınır
}
```

**Olası yanıtlar:**

#### A) Taslağa Al

```
Body: { "status": "draft" }

200 { "item": { "status": "draft", ... }, "message": "Bölüm taslağa alındı." }
```

#### B) Yayınla → TEMİZ (AI: clean)

```
Body: { "status": "published" }

200 {
  "item":    { "status": "published", ... },
  "message": "Bölüm yayınlandı.",
  "status":  "published"
}
// work.publishedChapterIds'e eklenir, work.status → "published"
```

#### C) Yayınla → İNCELEMEDE (AI: review VEYA contentBanned kullanıcı)

```
202 {
  "item":    { "status": "pending_review", ... },
  "status":  "pending_review",
  "pending": true,
  "message": "Bölümünüz incelemeye alındı. 6 saat içinde size geri dönüş yapılacaktır."
  // contentBanned ise: "Bölümünüz moderatör onayına gönderildi..."
}
// work'a eklenmez — moderatör onayı gerekli
```

#### D) Yayınla → REDDEDİLDİ (AI: reject)

```
422 {
  "item":     { "status": "rejected", "reviewNote": "Grafik şiddet ihlali.", ... },
  "status":   "rejected",
  "rejected": true,
  "message":  "Bölüm içerik politikamıza aykırı olduğu için yayınlanamıyor. Düzenleyerek tekrar deneyebilirsiniz."
}
```

#### E) İçerik boş → Yayınlanamaz

```
400 { "message": "Bölüm içeriği boş, yayınlanamaz." }
```

---

### 6.4 Mobil Durum Ayrımı — Bölüm Status Haritası

```
chapter.status    HTTP kod  pending  rejected  Kullanıcıya göster
─────────────────────────────────────────────────────────────────
"published"       200       —        —         ✓ Yayında
"pending_review"  202       true     —         ⏳ İncelemede
"rejected"        422       —        true      ✗ Reddedildi (reviewNote okunabilir)
"draft"           200       —        —         ✎ Taslak
```

---

### 6.5 syncWorkStatus ve publishedChapterIds Kuralı

- `work.status` doğrudan set edilemez — **tek kural:** `publishedChapterIds.length > 0` → `"published"`, `0` → `"draft"`
- Bölüm silindiğinde, taslağa alındığında veya düzenlendiğinde backend otomatik olarak `publishedChapterIds`'den çıkarır ve `work.status`'u günceller
- Mobilde `work.status`'u asla manuel hesaplamayın; sunucudan gelen değere güvenin

---

### 6.6 Bölüm Sil

```
DELETE /api/chapters/:id
Authorization: Bearer <token>

200 { "message": "Bölüm silindi." }
// work.publishedChapterIds'den otomatik çıkarılır
```

---

## 7. İÇERİK SANİTİZASYON KONTRATI (KRİTİK)

`utils/sanitizeHtml.js` — mobil editörün ürettiği HTML burada süzülür.  
Flutter editörü **yalnızca aşağıdaki tag ve style değerlerini** üretmeli.

### 7.1 İzin Verilen HTML Taglar (Tam Liste)

```
Blok:  p, div, br, h1, h2, h3, blockquote, ul, ol, li
Inline: span, b, strong, i, em, u, s, strike, del
```

### 7.2 İzin Verilen Attribute'lar

- **Yalnızca** `style` attribute'u tüm taglarda kabul edilir.
- `href`, `src`, `class`, `id`, `on*` (tüm event handlerlar) → düşürülür.
- Hiçbir URL şemasına (`http://`, `javascript:` vb.) izin verilmez.

### 7.3 İzin Verilen `style` Değerleri (Tam Liste)

| CSS Özelliği | İzin Verilen Değerler |
|---|---|
| `text-align` | `left`, `right`, `center`, `justify` |
| `text-decoration` | `underline`, `line-through`, `none` |
| `font-weight` | `normal`, `bold`, `100`–`900` (100'er artım) |
| `font-style` | `normal`, `italic` |

Diğer tüm CSS özellikleri (`color`, `font-size`, `background`, `margin` vb.) → düşürülür.

### 7.4 Mobil Editör Uyumu Özeti

```
İZİN VERİLEN:
<p>Normal paragraf</p>
<p style="text-align:center">Ortalanmış</p>
<strong>Kalın</strong>
<em>İtalik</em>
<u>Altı çizili</u>
<s>Üstü çizili</s>
<h1>Başlık 1</h1>
<h2>Başlık 2</h2>
<h3>Başlık 3</h3>
<ul><li>Madde</li></ul>
<ol><li>Numara</li></ol>
<blockquote>Alıntı</blockquote>
<span style="font-weight:bold">Kalın span</span>
<br>

ENGELLENECEK (sanitizer siler):
<a href="...">Link</a>            ← href düşürülür, metin kalır
<img src="...">                   ← img tag yok
<div style="color:red">           ← color düşürülür, div kalır
<p style="font-size:18px">        ← font-size düşürülür
<script>...</script>              ← tag + içerik birlikte silinir
```

**Flutter editör önerisi:** `flutter_quill` Delta formatından HTML üretirken  
yukarıdaki allowlist'e uygun bir serializer kullanın. `quill_html_editor` veya  
`re_editor` gibi HTML-native çalışan kütüphaneler tercih edilebilir.

---

## 8. MODERASYON

### 8.1 AI Moderasyon Motoru

- **Model:** Gemini 2.5 Flash Lite (`gemini-2.5-flash-lite`)
- **API:** Google Generative AI (`@google/generative-ai`)
- **Kuyruklama:** Async seri kuyruk, istek arası min 3.5 sn bekleme
- **Kuyruk dolunca:** Bypass → `severity: "clean"` (fail-open)

### 8.2 Severity Akışları

```
severity     Bölüm status     work'a eklenir  Kullanıcıya bildirim
──────────────────────────────────────────────────────────────────
clean        → published      EVET            —
review       → pending_review HAYIR           "6 saat içinde dönüş" bildirimi
reject       → rejected       HAYIR           E-posta + bildirim + reviewNote
```

### 8.3 Fail-Open Davranışı

AI API hata verirse (timeout, rate limit, ağ hatası):
```javascript
return { severity: "clean", violations: [], reason: null };
```
Bölüm doğrudan yayınlanır. Admin e-posta ile bilgilendirilir (15 dk cooldown).

### 8.4 contentBanned Kullanıcı Akışı

Kullanıcının `contentBanned: true` flag'i varsa:
- AI moderasyon **atlanır**
- Bölüm direkt `"pending_review"` statüsüne düşer
- Mod kuyruğuna yazılır, staff e-posta + bildirim alır
- Kullanıcıya `202` + `pending: true` yanıtı döner
- Kullanıcı banlandığını **bilmez** — sadece "incelemeye alındı" görür

### 8.5 Kapak Moderasyonu

```
POST /api/upload sonrasında AI kapak kontrolü yapılır:
reject → 400 { "message": "Kapak fotoğrafı uygun değil: ...", "rejected": true }
review → upload devam eder (şüphede engelleme yapılmaz)
clean  → upload devam eder
```

---

## 9. BİLDİRİMLER

### 9.1 Liste

```
GET /api/notifications?limit=30
Authorization: Bearer <token>

200 {
  "items": [
    {
      "_id":       "665f...",
      "recipient": "6642...",
      "sender": {
        "_id":          "6643...",
        "username":     "roman_yazar",
        "kullaniciAdi": "roman_yazar"
      },
      "type":      "chapter_approved",
      "work":      { "_id": "6654...", "title": "Karanlık Orman" },
      "log":       null,
      "text":      "\"Fırtınadan Önce\" bölümünüz onaylandı ve yayına alındı! ✓",
      "read":      false,
      "createdAt": "2026-06-10T..."
    }
  ],
  "unreadCount": 3
}
// TTL: 90 gün sonra otomatik silinir
```

`GET /api/notifications?eventNotice=<bildirim-kimliği>` sistem bildirimi açıldığında ilgili atölye kaydını çözer. Aynı yanıt biçiminde `items` en fazla bir kayıt içerir. Kayıt mevcut hesaba ait olmalı ve bildirim saklama süresi içinde olmalıdır. Canlı Yazı Atölyesi kapalıysa `items` boş döner.

### 9.2 Bildirim Tipleri (Tam Enum)

| type | Açıklama | sender |
|------|----------|--------|
| `like` | Eser beğenildi | Kullanıcı |
| `comment` | Yorum yapıldı | Kullanıcı |
| `follow` | Takip edildi | Kullanıcı |
| `log_like` | Günlük beğenildi | Kullanıcı |
| `log_comment` | Günlük yorumu | Kullanıcı |
| `chapter_pending` | Bölüm incelemeye alındı | `null` (sistem) |
| `chapter_approved` | Bölüm onaylandı | `null` (sistem) |
| `chapter_rejected` | Bölüm reddedildi | `null` (sistem) |
| `comment_removed` | Yorum moderatörce kaldırıldı | `null` (sistem) |
| `warning` | Kullanıcıya uyarı | `null` (sistem) |

### 9.3 Okundu İşaretleme

```
PATCH /api/notifications/:id/read
Authorization: Bearer <token>
200 { "ok": true }

PATCH /api/notifications/read-all
Authorization: Bearer <token>
200 { "ok": true }
```

---

## 10. PROFİL

### 10.1 Başka Kullanıcının Profili (Public — Auth opsiyonel)

```
// :id = ObjectId VEYA kullaniciAdi (büyük/küçük harf duyarsız)
GET /api/public/profile/:id
Authorization: Bearer <token>   // opsiyonel — isFollowedByMe için gerekli

200 {
  "user": {
    "_id":           "6642...",
    "username":      "yazar42",
    "kullaniciAdi":  "yazar42",
    "bio":           "Karanlık kurgu yazarı",
    "location":      "İstanbul",
    "website":       "https://...",
    "avatarUrl":     "https://res.cloudinary.com/...",
    "bannerImage":   "https://...",
    "followerCount": 128,
    "followingCount": 34,
    "followers":     ["6643...", "6644..."],   // ObjectId dizisi
    "following":     ["6641..."],
    "createdAt":     "2025-01-15T...",
    "isAdmin":       false,  // Profil tacını yalnızca yönetici hesaplarında gösterir
    "isFollowedByMe": false   // Bearer token yoksa her zaman false
  }
}
```

### 10.2 Başka Kullanıcının Eserleri (Public)

```
GET /api/public/profile/:id/works

200 {
  "items": [
    {
      "_id":          "6654...",
      "title":        "Karanlık Orman",
      "coverImage":   "https://...",
      "status":       "published",
      "chapterCount": 5,
      "totalWords":   0,
      "genre":        "Gotik",
      "updatedAt":    "..."
    }
  ]
}
// Yalnızca status="published" eserler
```

### 10.3 Takip Et / Takipten Çık (Toggle)

```
POST /api/public/profile/:id/follow
Authorization: Bearer <token>

// Takip etmiyorsa → takip eder
200 { "following": true,  "followerCount": 129 }

// Zaten takip ediyorsa → takipten çıkar
200 { "following": false, "followerCount": 128 }

400 { "message": "Kendinizi takip edemezsiniz." }
```

### 10.4 Kendi Profili (Auth gerekli)

```
GET /api/user/profile
Authorization: Bearer <token>

200 {
  "user": {
    "_id":           "6642...",
    "kullaniciAdi":  "yazar42",
    "email":         "yazar@example.com",
    "avatarUrl":     "https://...",
    "bannerImage":   "https://...",
    "bio":           "...",
    "location":      "İstanbul",
    "website":       "https://...",
    "followers":     [...],
    "following":     [...],
    "followerCount": 128,
    "followingCount": 34,
    "role":          "user",
    "contentBanned": false,
    "commentBanned": false,
    "currentStreak": 5,
    "longestStreak": 12,
    "lastWriteDate": "2026-06-15T...",
    "createdAt":     "2025-01-15T..."
  },
  "stats": {
    "totalWorks": 3,
    "totalWords": 0,
    "totalViews": 0,
    "totalLikes": 0
  }
}
```

### 10.5 Profil Güncelle

```
PATCH /api/user/profile
Authorization: Bearer <token>

Body (hepsi opsiyonel):
{
  "kullaniciAdi": "yeni_ad",   // veya "username" (her ikisi de kabul edilir)
  "bio":          "Yeni bio",
  "location":     "Ankara",
  "website":      "https://..."
}

200 { "user": { /* güncellenmiş user */ }, "message": "Profil güncellendi." }
409 { "message": "Bu kullanıcı adı zaten kullanılıyor." }
```

> NOT: Profildeki kullanıcı adı kuralı (auth/register'dan farklı):  
> `PATCH /api/user/profile`'da Türkçe karakterlere (`çÇğĞıİöÖşŞüÜ`) de izin verilir.

### 10.6 Avatar Yükleme

```
POST /api/user/avatar
Authorization: Bearer <token>
Content-Type: multipart/form-data
Alan adı: "avatar"

200 { "message": "Avatar güncellendi.", "avatarUrl": "https://res.cloudinary.com/..." }
400 { "message": "Dosya seçilmedi." }

// Silmek için:
DELETE /api/user/avatar
200 { "message": "Profil resmi kaldırıldı." }
```

### 10.7 Banner Yükleme

```
POST /api/user/banner
Authorization: Bearer <token>
Content-Type: multipart/form-data
Alan adı: "banner"

200 { "message": "Banner güncellendi.", "bannerImage": "https://..." }

DELETE /api/user/banner
200 { "message": "Kapak resmi kaldırıldı." }
```

> Avatar ve banner yüklemeleri `/api/upload` değil, `/api/user/avatar|banner` üzerinden yapılır.  
> `uploadLimiter` UYGULANMAZ; `generalLimiter` uygulanır (800/15dk).

### 10.8 Kütüphane (Kayıtlı Eserler)

```
GET /api/library
Authorization: Bearer <token>

200 {
  "items": [
    {
      "_id":          "6654...",
      "title":        "Karanlık Orman",
      "coverImage":   "https://...",
      "chapterCount": 5,
      "author":       { "_id": "6642...", "username": "yazar42" },
      "addedAt":      "2026-05-01T..."
    }
  ]
}
// Yalnızca hâlâ yayında olan eserler döner

// Kütüphanede var mı?
GET /api/library/check/:workId
Authorization: Bearer <token>
200 { "inLibrary": true }

// Ekle
POST /api/library
Body: { "workId": "6654..." }
201 { "message": "Kütüphaneye eklendi." }
409 { "message": "Bu eser zaten kütüphanende." }

// Çıkar
DELETE /api/library/:workId
200 { "message": "Kütüphaneden çıkarıldı." }
```

### 10.9 Diğer Kullanıcı Profili (auth gerekli, eski endpoint)

```
GET /api/profile/:id
// User._id ile alınır, library populate edilir
// email döndürülmez
200 { "profile": { ...user, "followerCount": N, "followingCount": M } }
```

---

## 11. HATA & LİMİTLER

### 11.1 Standart Hata Yanıtı

```json
// Tüm hatalar bu yapıdayı izler:
{ "message": "Hata açıklaması." }

// Tek istisna — e-posta doğrulama hatası:
{ "code": "EMAIL_NOT_VERIFIED", "message": "..." }

// Google provider hatası:
{ "message": "...", "provider": "google" }
```

### 11.2 HTTP Durum Kodları

| Kod | Anlam |
|-----|-------|
| 200 | Başarılı |
| 201 | Oluşturuldu |
| 202 | Kabul edildi (incelemeye alındı) |
| 400 | Geçersiz istek / eksik alan |
| 401 | Token yok veya geçersiz |
| 403 | Yetkisiz / banned |
| 404 | Kayıt bulunamadı |
| 409 | Çakışma (duplicate) |
| 422 | İşlem yapılamadı (reject) |
| 429 | Rate limit aşıldı |
| 500 | Sunucu hatası (prod'da stack trace gelmez) |

### 11.3 Rate Limiter Tablosu

| Limiter | Path | Pencere | Max | Anahtar |
|---------|------|---------|-----|---------|
| `generalLimiter` | `/api/*` | 15 dk | 800 | IP |
| `authLimiter` | `/api/auth/login` | 15 dk | 10 | IP (başarılılar sayılmaz) |
| `registerLimiter` | `/api/auth/register` | 60 dk | 5 | IP |
| `writeLimiter` | `/api/logs`, `/api/comments`, `/api/likes`, `/api/inline-comments`, `/api/quotes` | 1 dk | 30 | IP |
| `uploadLimiter` | `/api/upload` | 60 dk | 20 | IP |
| `aiLimiter` | `/api/ai` | 60 dk | 30 | Kullanıcı ID (veya IP) |

### 11.4 429 Yanıt Yapısı

```json
// Express-rate-limit standardHeaders: true ayarında:
{ "message": "Çok fazla istek gönderildi. Lütfen biraz bekle." }

// Header'lar:
RateLimit-Limit:     800
RateLimit-Remaining: 0
RateLimit-Reset:     1749900000   // Unix epoch

// Mobilde: Retry-After veya RateLimit-Reset header'ını okuyarak kullanıcıya
//          kalan süreyi gösterin.
```

---

## 12. MOBİLDE DİKKAT

### 12.1 Çerez Yokluğu

Sunucu cookie hem set eder hem de `Authorization: Bearer` kabul eder.  
Native mobil uygulamada çerez olmadığından **Bearer token yeterlidir**.  
Token'ı Flutter'da `flutter_secure_storage` ile saklayın.

### 12.2 HTML İçerik Render

`chapter.content` ve `work.preface` HTML string'dir.  
Flutter'da render seçenekleri:
- `flutter_html` (önerilen, hafif)
- `webview_flutter` (tam browser ama ağır)
- Allowlist'e uygun custom widget

### 12.3 Editörden HTML Üretme

Mobil editörün ürettiği HTML mutlaka §7'deki allowlist ile sınırlı olmalı.  
Sunucu zaten sanitize eder ama editör de kısıtlanırsa kullanıcı kaybettiği  
formatlamayı görmeden fark eder.

### 12.4 CORS

```javascript
// server.js — kritik satır:
if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
```

`origin` yoksa (curl, mobil native) **CORS izni verilir**. Flutter HTTP  
isteklerinde `Origin` header'ı oluşmaz — CORS sorunu yaşanmaz.

### 12.5 Google Sign-In Kurulumu (Yapılması Gereken)

**Android tarafı:**
1. Firebase Console → SHA-1 fingerprint ekle (debug + release imzası)
2. `google-services.json` indir → `android/app/` altına koy
3. `build.gradle`'da `id 'com.google.gms.google-services'` ekle
4. `google_sign_in` paketi: `serverClientId` → `process.env.GOOGLE_CLIENT_ID` değeri

**Backend tarafı (eklenmesi gerekiyor):**
```javascript
// Aşağıdaki endpoint auth.js'ye eklenmeli:
// POST /api/auth/google/mobile
// Body: { "idToken": "eyJhbGci..." }
// → google-auth-library ile doğrula
// → passport-google stratejisindeki upsert mantığını çalıştır
// → { token, user } döndür
```

**iOS tarafı:**
- `GoogleService-Info.plist` → `ios/Runner/` altına
- `Info.plist`'e `CFBundleURLSchemes` ekle (reversed client ID)

### 12.6 Cloudinary Görselleri

- Tüm `avatarUrl`, `bannerImage`, `coverImage` alanları Cloudinary URL'sidir
- Format: `https://res.cloudinary.com/<cloud_name>/image/upload/<version>/<path>`
- Yeniden boyutlandırma için URL transform eklenebilir: `/w_400,h_600,c_fill/`
- Örnek: `https://res.cloudinary.com/acb-covers/image/upload/w_400,h_400,c_fill/v1/profile/avatar.jpg`

### 12.7 Rate Limit IP Paylaşımı

`app.set("trust proxy", 1)` aktif; Railway proxy'sinin `X-Forwarded-For` başlığına güvenilir.  
Aynı 4G APN'i paylaşan birden fazla kullanıcı `uploadLimiter`'ı aşabilir.  
`aiLimiter` kullanıcı ID'ye göre (IP değil) çalışır — bu sorun yaşanmaz.

### 12.8 Şifre ve E-posta Değişikliği

```
PATCH /api/user/password
Body: { "currentPassword": "...", "newPassword": "..." }   // min 6 kar

PATCH /api/user/change-email
Body: { "newEmail": "...", "currentPassword": "..." }      // şifresi olanlar için zorunlu

// Google kullanıcısı ilk kez şifre belirler:
PATCH /api/user/set-password
Body: { "newPassword": "..." }
→ authProvider "google" → "both" olur
```

### 12.9 Yazma Serisi (Streak)

```
GET /api/user/streak
200 { "currentStreak": 5, "longestStreak": 12, "lastWriteDate": "2026-06-15T..." }

POST /api/user/streak/checkin
200 { "currentStreak": 6, "longestStreak": 12, "lastWriteDate": "2026-06-16T..." }
```

### 12.10 Tur / Onboarding

```
PATCH /api/user/tour-complete
200 { "tourCompleted": true }
```

---

## EK A — Örnek Akışlar (Flutter)

### Kayıt → Giriş Akışı

```
1. POST /api/auth/register       → 201 (token YOK)
2. Kullanıcı e-postayı onaylar   → deep link veya uygulama yeniden açılır
3. POST /api/auth/login          → { token, user }
4. Token'ı SecureStorage'a yaz
5. Sonraki tüm isteklerde: Authorization: Bearer <token>
```

### Google Sign-In Akışı (Backend Endpoint Eklendikten Sonra)

```
1. GoogleSignIn().signIn() → GoogleSignInAuthentication
2. POST /api/auth/google/mobile  { idToken }
3. Yanıttaki user.profileComplete === false ise:
   a. Kullanıcı adı ekranı
   b. POST /api/auth/complete-profile { kullaniciAdi }
   c. Yeni token'ı kaydet
4. Ana ekrana geç
```

### Bölüm Yayınlama Akışı

```
1. POST /api/chapters { workId, title }           → chapter._id alın
2. PUT  /api/chapters/:id { content: "<p>...</p>" } → kaydet
3. PATCH /api/chapters/:id/status { status: "published" }
   → 200 status=published → "Yayınlandı!" toast
   → 202 pending=true     → "İncelemede" banner
   → 422 rejected=true    → "Reddedildi" + chapter.reviewNote göster
4. Reddedildiyse: kullanıcı düzeltir → tekrar PUT (draft'a düşer) → PATCH status
```

### Kapak Yükleme Akışı

```
1. POST /api/upload (multipart, alan: "file")
   → 200 { url: "https://res.cloudinary.com/..." }
   → 400 rejected=true → "Uygunsuz kapak" uyarısı
2. PATCH /api/works/:id { coverImage: url }
```

## Canlı Yazı Atölyesi sonuçları ve başarıları

Web ve mobil aynı yolları kullanır. Etkinlik listeleri ve detayları sunucunun oluşturduğu kalıcı `eventNumber` tam sayısını döndürür. İstek gövdesinden etkinlik numarası alınmaz. Üye API’leri `LIVE_WRITING_EVENTS_ENABLED` ile açılır. Lider tablosu, başarılar ve profil API’leri ayrıca `LIVE_WRITING_RESULT_EXTRAS_ENABLED` gerektirir. Bu yollar `Cache-Control: private, no-store` döndürür.

`GET /api/live-writing-events/:id/reviews` atamaları `items` içinde verir. `GET /api/live-writing-events/:id/reviews/:assignment` aynı atamayı `{ item }` içinde döndürür. Açık aşamadaki satır `assignment`, `status`, `revision`, `extra`, `receipt`, `review` ve atanmış `text` alanlarını taşır. Duraklatmada metin gönderilmez. Geç geri bildirim penceresindeki satır `assignment`, `status`, `revision`, `receipt` ve `lateReceipt` alanlarını taşır. `review` yalnızca oturum sahibinin yazdığı değerlendirmedir. Yazar, değerlendirici ve teslim kimliği üye yanıtında yer almaz. Yetkili yönetici kendi metni veya kendi değerlendirmesi üzerinde moderasyon yaparsa sunucu `403` döndürür.

| Yöntem ve yol | Erişim ve sözleşme |
| --- | --- |
| `POST /api/live-writing-events/:id/participation/join` | Eski etkinlikte `leaderboardConsent` isteğe bağlıdır. Modern etkinlikte `leaderboardConsent: true`, `publicationNoticeVersion: 2` ve `constructiveNoticeVersion: 1` ayrı onaylarla gönderilir. Sürüm duyurudan okunur. |
| `PATCH /api/live-writing-events/:id/leaderboard-consent` | Katılımcı `{ allowed: boolean, publicationNoticeVersion? }` gönderir. Modern kayıt açılırken güncel sürüm gerekir. Yanıt `{ allowed, changedAt, noticeVersion }`. Resmî yayından sonra `true` ile yeniden açma `409` döndürür. |
| `GET /api/live-writing-events/:id/results` | Üye, kendi açıklanmış nihai sonucunu `{ publishedAt, version, items }` biçiminde alır. Tek satır `rank`, `group`, `reviewCount`, `averageScore`, `criterionAverages`, `achievements`, `limited` alanlarını taşır. `code` ve `author` varsa yalnız oturum sahibine aittir. |
| `GET /api/live-writing-events/:id/leaderboard` | Resmî yayından sonra `{ event, publishedAt, version, items }` döner. Modern yarışmada izinli satırda grup, derece ve özgün metin yayımlanabilir. Modern buluşmada beta döneminde `404`, sonrasında izinli metin seçkisi mümkündür. Modern yayın kişisel puanları içermez. Eski etkinlik alanları korunur. Anonim yazar `author: null` olur. |
| `GET /api/live-writing-events/:id/leaderboard?format=summary` | Kalem Ustaları için geçerli yönetici yayımına sahip oturumları `sessions`, açılan oturumun ilk üç derecesini `groups` alanında döndürür. İzinli satırda `rank`, varsa `tied`, onaylı `trophy`, `author` ve metin için `ref` bulunur. İzni kapalı satır grup sırasını ve yer tutucuyu taşır. |
| `GET /api/live-writing-events/:id/leaderboard/text/:ref` | Yarışma, oturum, sürüm, sıralama ve güncel izin yeniden doğrulanır. `{ event, text, author }` döner. Anonim yazar `null` olur. İzin geri çekildiğinde veya sürüm değiştiğinde eski bağlantı `404` döner. |
| `GET /api/live-writing-events/:id/achievements` | Sahibe `{ items, identityLinkNotice, maxPinned }` döner. Her öğede başlık, `event`, `group`, `groupLabel`, `earnedAt`, `kind`, `id`, `version`, `valid`, `preferences` ve kupa ya da ölçüt alanları bulunur. |
| `PATCH /api/live-writing-events/:id/achievements/:achievement` | Sahip `showAward`, `shareText`, `pinned` alanlarını bağımsız gönderebilir. Ödülü veya metni ilk kez açan değişiklikte `acknowledgeIdentityLink: true` gerekir. Yanıt `{ item }`. Sınır üç sabitlemedir. |
| `GET /api/public/profile/:id/workshop-achievements?organization=contest&view=awards&page=1` | Herkese açık. `awards` izinli ödül başlıklarını, oturum bilgisini ve sabitleme durumunu döndürür. `view=texts&format=summary` ayrı izinli metinleri `{ event, excerpt, hasMore, words? }` biçiminde listeler. Eski metin istemcilerine `{ text }` biçimi sunulur. Liste zarfı `{ items, nextPage }`. |
| `GET /api/public/profile/:id/workshop-achievements/text/:event` | İlgili hesabın o oturumda geçerli ödüle bağlı açık profil metni onayı yeniden doğrulanır. `{ event, text }` döner. |
| `GET /api/live-writing-events/archive?view=works&organization=all&page=1` | Not Defteri için kişisel çalışma listesi. `organization` değerleri `all`, `meetup` ve `contest`. Oturumlar tarihe göre sıralanır. `result` alanı `ready`, `pending` veya `recovery` olur. Özgün teslim varsa kelime sayısı ve mevcut çalışma kopyası varsa `noteId` alınabilir. |
| `GET /api/live-writing-events/:id/archive/work` | Hesap sahibinin o oturumdaki `{ event, manuscript, copies, exercise, ready }` verisini okur. İptal kaydındaki taslak ve geçersiz teslimler kişisel kopya olarak taşınır. |
| `POST /api/live-writing-events/:id/archive/recovery-note` | `{ key }` ile arşivden düzenlenebilir not oluşturur. Anahtar, dönen kurtarma anahtarı veya `original` değeridir. Aynı kaynak tekrar istendiğinde `{ noteId, created: false }` döner. |

Kupa alanları `trophy` (`gold`, `silver`, `bronze`), `trophyLabel` ve `rank` değerleridir. Ölçüt başarısı `criterion` değerini kullanır. Paylaşım değişikliği kesinleşmiş puanları ve sıralamayı etkilemez.

Kalem Ustaları’nda `shareText: false`, aynı teslim için önceki ödül kayıtlarında tutulmuş profil metni izinlerini de kaldırır. `showAward: false` ilgili sabitlemeyi kaldırır. Metin izni ve resmî yayım izni kendi ayarlarıyla yönetilir.

Sıralamada varsayılan eşik üç geçerli ve farklı değerlendirmedir. `minRankingReviews` için izin verilen alt sınır üçtür. Eski bir sonuçta üçten az değerlendirmeyle kaydedilmiş derece varsa kişisel yanıtta `rank: null` ve `limited: true` döner. Bu derece lider tablosunda ve profil başarısı olarak gösterilmez. Kişisel puan, metin ve geri bildirim saklanır.

`/api/admin/live-writing-events` altında `GET /:id/leaderboard` önizlemeyi, `POST /:id/leaderboard` `{ revision }` ile resmî yayını sunar. Kişisel sonuçlar `POST /:id/reviews` işleminin `publish` eylemiyle açıklanır. `GET /:id/achievements?page=1` denetim geçmişini ve tercihleri gösterir. `POST /discovery-preview` `{ workId, baseline }` ile gölge katkıyı döndürür. `baseline` aralığı `0–1` ve gölge özellik anahtarı varsayılan olarak kapalıdır. Bu uçlar `admin` rolü gerektirir.

`POST /api/admin/live-writing-events/:id/reviews` isteğinde `{ action: "complete", revision, reason }` güncel kişisel sonuçları yayımlanmış etkinliği `completed` durumuna geçirir. Yanıt `{ status, revision }` biçimindedir. Tekrar, mevcut tamamlanmış durumla yanıtlanır. Sonuç sürümleri, kişisel arşiv, izinler ve lider tablosu mevcut yollarla kullanılmaya devam eder.

### Birlikte Yazıyoruz ve Kalem Ustaları

| Yol | Sözleşme |
| --- | --- |
| `GET /api/live-writing-events/pinned` | `{ item: MemberAnnouncement \| null }`. Giriş yapan üye `?announcements=1` ile `announcements` dizisini alır. Öncelikli duyuru `item` alanında da kalır. Üyenin katılımı ve atanmış oturumu eklenir. Genel alanlar `activeApplications`, `organizationKind`, `seriesNumber`, `beta`, süreler ve iki onay sürümünü içerir. `exercise` açıklanana kadar `null`. Kapasite, doluluk, genel yedek toplamı ve diğer hesaplar yönetim uçlarına aittir. |
| `GET /api/live-writing-events/:id` | Giriş yapan üye duyurulmuş etkinliğin `{ item: MemberAnnouncement }` ayrıntılarını başvuru yapmadan okuyabilir. `item.action` üyenin kullanabileceği başvuru veya katılım işlemini taşır. |
| `POST /api/live-writing-events/:id/session-request` | Ana etkinlikte `{ target }` ile başka uygun oturumu talep eder. Atamayı yönetici onaylar. Onay ve geri çekilme `assignedSession.id` ve ilgili `scheduleVersion` kullanır. |
| `GET /api/live-writing-events/:id/lobby` | Hesabın güncel `schedule`, eski saat varsa `previousSchedule`, `participation`, `room`, `serverTime` ve yetkili `exercise` alanlarını döndürür. Ana etkinlik kendi güncel oturumunu çözer. Doğrudan başka oturum `404`. Yoklama sonrası `?room=1` gerçek oda girişini ve aralıklı son görülmeyi kaydeder. |
| `POST /api/live-writing-events/:id/participation/decline-session` | `{ requestId, scheduleVersion }`. Güncel teklif veya değişen saate ayrılmış yer reddedilir. Katılım satırı ve onaylar korunur. Başka oturum talebi mevcut komuttan yapılır. |
| `GET /api/admin/live-writing-events?organization=meetup\|contest` | Var olan durum ve sayfa filtrelerine organizasyon türü eklenebilir. |
| `GET /api/admin/live-writing-events/meetup-beta` | `{ target, completed, planned, remaining, revision, history }`. Geçmiş en yeni 20 hedef artışını yönetici, zaman ve gerekçeyle döndürür. Aynı sayaçlar buluşma detayındaki `betaProgress` alanında yer alır. |
| `PATCH /api/admin/live-writing-events/meetup-beta` | `{ target, revision, reason }` ile seri hedefini artırır ve denetim kaydı yazar. Eski sürüm `409`, eksik gerekçe veya artmayan hedef `400`. |
| `GET /api/admin/live-writing-events/:id/sessions?page=1` | Ana etkinlikte oturum sayıları ve durumları, kimlikli yetki denetimli başvuru listesi, çakışmalar ve tahmini eşzamanlı kapasite. |
| `POST /api/admin/live-writing-events/:id/sessions` | `{ requestId, startsAt, writingMinutes?, reviewMinutes?, totalCapacity?, exerciseId?, customExercise?, exerciseReveal? }`. Başlangıç ana etkinliğin saat diliminde `YYYY-MM-DDTHH:mm` veya ofsetli ISO biçiminde alınır. Yanıt `{ id, created }`. |
| `POST /api/admin/live-writing-events/:id/sessions/transfer` | `{ user, from, target, reason }`. Tek başvuru taşınır ve yeniden onay gerekir. |
| `POST /api/admin/live-writing-events/:id/session-notices` | `{ requestId, audience, sessionId? }`. Alıcı grupları `applicants`, `assigned`, `confirmed`, `reconsider`, `waitlisted`. Tüm başvuru dışındaki gruplar oturum ister. Yanıt `{ count }`. Uygulama içi olay anahtarı tekrarları engeller. |
| `POST /api/admin/live-writing-events/:id/achievements` | Modern yarışmada `{ revision, reason }` ile hesaplanan ödülleri onaylar. `{ version }` döner. Aynı sürümde tekrar ödül üretmez. |
| `GET /api/live-writing-events/:id/personal-result` | Birlikte Yazıyoruz veya Kalem Ustaları katılımcısının yalnızca istekteki oturuma ait kişisel sonucu. Aynı seri içindeki diğer oturumlar da `404` döner. Açıklama beklenirken durum bilgisi döner. |
| `GET /api/live-writing-events/archive?organization=all&page=1` | Kendi açıklanmış modern çalışmalarının tür, tarih ve oturum bilgisi. `meetup` ve `contest` filtreleri de kullanılabilir. Yanıt `{ items, nextPage }` biçimindedir. |
| `POST /api/live-writing-events/:id/archive/share-preview` | Sahip, `{ selection?, excerpt?, version?, purpose? }` gönderir ve `{ version, selection, fields }` alır. PNG isteği `purpose: "png"` ve geçerli bir `version` taşır. Bu istekte ödül seçimi açıkça etkinleştirilirse katılımcının güncel onaylı ödülü profil yayımından bağımsız döner. Modern etkinliklerde onaylı katılım, yoklama, geçerli teslim ve yayımlanmış sonuç gerekir. Belirtilen sürüm değiştiğinde `409`, sonuç düzeltilirken veya erişim bulunmadığında `404` döner. `selection.beta` ibarenin görünürlüğünü seçer. Etkinlik adı kapalıyken yalnızca açıkça seçilen gerçek Beta durumu `fields.beta: true` olarak döner. `rank` ortak derece için `tied: true` içerir. Geçerli bir Kalem Ustaları ödülü tek başına seçilirse `awardContext` grup ve oturum kapsamını bildirir. |

Modern oluşturma isteği `organizationKind` alanını kullanır. Kontrol alanları `rankingEnabled`, `trophyEnabled`, `criterionAwardsEnabled` ve `exerciseReveal` alanlarıdır. Buluşma duyurusu beta hakkını atomik olarak ayırır. Kalan hak yokken hedef tamamlanmamışsa duyuru isteği `409` döndürür ve taslak korunur. Beta hedefi tamamlandığında yeni duyuru beta dışı sınıflandırılabilir. Önceden kaydedilmiş `betaExtended` alanı tarihsel olarak korunur. Hedefi artırmak için seri yolu kullanılır.

Açıklama seçeneği `{ mode: "start" | "manual" }`, `{ mode: "offset", minutes: 5 | 10 | 15 }` veya `{ mode: "scheduled", at }` biçimindedir. Planlı açıklama ofsetli ISO zamanıdır. Manuel açıklama mevcut yönetici `PATCH /:id/live` yolunda `{ action: "reveal", revision, reason }` kullanır.

Lobi `room.checkInOpen` ile mevcut yoklama penceresini, `admitted` ile uygun yoklamayı ve `writingReady` ile ortak yazma aşamasına geçişi bildirir. `writingEndsAt` ortak bitiştir. `scheduleNote` yalnızca erteleme isteğinde katılımcılar için girilen isteğe bağlı `publicReason` alanından gelir. `live_writing_session` bildirimi `liveWritingEventId` ile kişisel katılım ekranına açılır ve erişim tekrar doğrulanır. İptal edilen oturumlar Akış duyurularından çıkarılır. `/pinned` eski istemciler için `recentParticipationId: null` döndürür.

Değerlendirme örneği modern etkinlikte `feedbackFields`, `reminder`, `feedbackLimit`, `emptyFeedbackAllowed` ve `scoresRequired` alanlarını taşır. İstek tek alanlı `feedback` veya `feedbackParts: { liked?, improve? }` alır. İki biçim aynı istekte kullanılamaz. Başka yazarın metni yalnızca mevcut yetki ve süre içinde döner. Geç geri bildirim ayrı saklanır. Puanlamasız modern etkinlikte boş tamamlanan kayıt okuma ilerlemesine dahil edilir. Geri bildirim sayısı yalnızca dolu yorumları kapsar. Kişisel arşiv ve kimlikli yönetici arşivi kaydedilen bölümleri ayrı taşıyabilir.

Kişisel arşivdeki `development` alanları `words`, `readers`, `feedbackCount`, `scored`, `insufficient`, `radar: { min: 1, max: 5, axes }` ve `relativeStrengths` biçimindedir. İlk beş paylaşım tercihi olan `event`, `date`, `words`, `readers` ve `feedbackCount` varsayılan açıktır. `username`, `score`, `radar`, `award`, `rank` ve `excerpt` varsayılan kapalıdır. Ödül yalnızca geçerli ve profil görünürlüğü açık kupadır. Alıntı en fazla 180 karakterlik özgün metin parçasıdır. [Organizasyon ve sonuç politikası](CANLI_YAZI_ATOLYESI_ORGANIZASYON_VE_SONUC_POLITIKASI.md)

Kişisel sonuç yanıtı `event`, `state`, `participated`, `hasSubmission` ve `hasRecovery` alanlarını her durumda döndürür. `state` değerleri `reviewing`, `preparing`, `awaiting_approval`, `no_submission`, `cancelled` ve `ready` değerleridir. Yalnızca `ready` durumunda `version`, `publishedAt`, `updated`, `text`, `exercise`, `feedback`, `activity`, `development` ve `evaluation` gelir. `evaluation.averageScore` dört ölçüt toplamının ortalamasıdır (4–20). Radar ölçüt başına ortalamaları 1–5 ölçeğinde verir. Puanlamasız buluşmada ortalama `null` ve radar dizisi boştur. `evaluation.reviewCount` puan ve yeterlilik hesabındaki geçerli incelemelerin sayısıdır.

Birlikte Yazıyoruz için `development.readers`, kaydı tamamlanmış benzersiz okurları sayar. `activity.read` tamamlanmış inceleme veya geç yorumla kaydedilen benzersiz metinleri, `activity.feedbackGiven` dolu gönderimleri ve `activity.lateReceived` görünen geç yorumları sayar. `feedback` görünür yazılı yorumlardan oluşur. Yorum öğeleri `{ id, kind, reviewer, text, feedbackParts?, reported }` biçimindedir. `kind` normal yorum için `regular`, geç yorum için `late` döner. `reviewer`, izinli `{ username }` veya `null` değeridir. Bildirim işlemi mevcut `POST /:id/reviews/:assignment/report` yolunu kullanır. Yeni bir onay bekleyen sonuç kişisel sonuç yolunda `awaiting_approval`, arşiv ve önizleme yollarında `404` döner. Sonuç bildiriminde `type: live_writing_feedback`, `liveWritingOrganizationKind: meetup` ve `liveWritingEventId` istemciyi oturuma yönlendirir. Ekran bildirimden gelen içerik yerine güncel kişisel sonucu sunucudan ister. Kişisel sonuç yanıtları `Cache-Control: private, no-store` kullanır.

Kalem Ustaları aynı etkinlik, metin, geri bildirim ve radar yapısını kullanır. Bekleyen sonuçta `competition` alanı gönderilmez. Açıklanmış sonuçta `competition.placement` geçerli grup derecesi için `{ place, group, showGroup, sessionNumber? }` veya `null` döner. `awardState` değerleri `pending`, `approved` ve `unavailable` biçimindedir. `awards` yalnızca bu hesaba ait geçerli ve onaylanmış ödülleri taşır. `awardsChanged`, önceki bir başarının güncel onayda geçersiz olduğunu belirtir. `publicPublished` ve `publicationAllowed` resmî sürüm ile bireysel izin durumunu ayrı ayrı bildirir. Yarışmadan çekilen katılımcı için `withdrawn`; geçersiz veya zamanında doğrulanmamış teslimde `no_submission` ile isteğe bağlı `submissionIssue: invalid | unverified` döner. Düzeltme onayı beklerken modern yarışma sonuç, arşiv ve önizleme yolları önceki kişisel sürümü vermez.

Yarışmada `PATCH /api/live-writing-events/:id/achievements/:achievement` değişikliklere isteğe bağlı güncel `version` değeri ekler. Geçerli ödülü profilde görünür yaparken açık kimlik bağlantısı onayı alınır. Görünür başarı sabitlenebilir ve görünürlüğü kapatmak sabitlemeyi kaldırır. `PATCH /:id/leaderboard-consent` mevcut resmî yayım iznini yönetir. `GET /api/public/profile/:id/workshop-achievements?organization=contest&view=awards|texts` yalnızca izin verilen geçerli Kalem Ustaları kayıtlarını verir. Yarışma bildirimi `liveWritingOrganizationKind: contest` taşır.

Yarışma paylaşım önizlemesi isteğe bağlı `rank`, `award` ve `criterionAwards` seçimlerini destekler. Derece, kupa ve ölçüt başarısı başlangıçta kapalıdır. `fields.awards` ve `fields.criterionAwards` yalnızca güncel, onaylı ve profil görünürlüğü açık kayıtları taşır. Kullanıcı adı, radar, toplam puan ve alıntı diğer varsayılan kapalı alanlardır. Kupa veya ölçüt seçimi profil tercihini ya da resmî yayım iznini yazmaz.

`PUT /api/live-writing-events/:id/submission` için sunucu, tam istek gövdesi okunduktan sonraki alım zamanını kullanır. Etkinlik durumu ve yazma sürümü MongoDB işlemi içinde doğrulanır. Kesinleşmiş teslim havuzuna sonradan yazılmaz. Teknik toleransta ancak zamanında sunucuda doğrulanmış aynı metin teslim edilebilir.

Kişisel lobi, yoklaması tamamlanmış katılımcının yazma ekranını tekrar açabildiğini `room.writingAccess` alanıyla bildirir. İlk otomatik geçiş, lobi örneğinin güncel `schedule.id` değerini kullanır. `GET /api/live-writing-events/:id/room` bu oturumu doğrudan doğrular ve başlık için `organizationKind`, `seriesNumber`, `eventNumber`, `sessionNumber` ve `beta` bilgilerini döndürür. `writer` nesnesindeki `writerId` ve `revision` yalnızca çağıran katılımcıya aittir. Diğer cihazdaki değişiklik bu işaretle algılanır. İstemci, tam kişisel metni `GET /:id/text` üzerinden ilk açılışta, yeniden bağlantıda veya ilgili durum ve sürüm değişikliklerinde okur.

`PUT /api/live-writing-events/:id/writer` isteği, açık devralma kararında isteğe bağlı `preserveDraft: true` taşıyabilir. Güncel sunucu taslağı ve aktif cihaz değişikliği aynı işlemde kaydedilir. Kişisel kurtarma alanı doluysa `409` döner ve devralma uygulanmaz. Yerel kopya cihazda kalır. İstemci nihai teslimi `text.submission` kaydından doğrular. HTTP yanıtı kaybolduğunda kişisel metin kaydı yeniden okunabilir.

`GET /api/admin/live-writing-events/:id/live` yanıtında `stats.drafts` sunucuda taslağı bulunan katılımcı sayısını, `lastDraftAt` son başarılı taslak kaydını gösterir. Bu alanlar taslak içeriği taşımaz.

### Birlikte Yazıyoruz pilotu

Pilot oturumlarında `GET /:id/reviews` canlı bölümün sonunu `reviewLiveEndsAt`, geçerli değerlendirme penceresinin sınırını `reviewEndsAt` olarak verir. Beşe kadar temel atama üretir. İlk iki gönüllü atamayı önerir. Uygun yeni metin kaldığı sürece `/reviews/extra` kullanılabilir. Yönetici değerlendirme API’sinde `finish_publish` kişisel sonuçları hesaplatıp açar, `finish_async` yönetici seçiminden itibaren 24 saat açar ve `finish_private` mevcut metin ve geri bildirimleri sonuç yayımlamadan korur. Pencere kapanınca yönetici bildirimi oluşur. Sonuç yayımlama yönetici kararı gerektirir.

`GET /pinned` içindeki `reviews` dizisi yalnızca giriş yapan yetkili katılımcının açık değerlendirmesini, ilerlemeyi ve bitişi taşır. `POST /:id/reviews/return` canlı süre sonrasında Akış üzerinden devam etmeyi kaydeder. Yönetici değerlendirme sayfası `pilotStats`, `closing`, kapsam varsa `highlight` ve varsa `reviewHoldAt` döndürür. `publish_highlight` güncel `candidateKey` ister. `GET /:id/highlight` geçerli izin ve güncel anonimlik tercihini uygular. `withdraw_highlight` görünürlüğü kaldırır. `/api/notifications/preferences/workshop/000000000000000000000001` genel atölye duyurusu tercihini `GET` ve `PUT` ile yönetir.

`PATCH /api/admin/live-writing-events/:id/incident` güncel `revision` ile `save`, `publish` ve `end` alır. İlk ikisi açıklama ve `feed` seçimi, sonuncusu `reason` ister. Teknik sonlandırma teslim alımını güvenle tamamlar ve mevcut metin kopyalarını Not Defteri’ne kaydeder. `PUT /:id/recovery` teknik kapanışta cihaz taslağı için aynı notu yeniden kullanır ve sadece doğrulanan kopyada `text.technicalNoteId` döndürür. `GET /:id/archive/work` olay gerekçesini, mevcut görünür geri bildirimleri ve hesap kapsamındaki teknik not kimliklerini verebilir.

`GET /publication-preferences` hesaba ait resmî izin, profil ve vitrin sayısını verir. `PATCH /publication-preferences` gövdesi `{ allowed: false }` olduğunda bunları tek işlemde kapatır. Oturuma ait `PATCH /:id/leaderboard-consent` aynı gövdeyle sonuç çıkmadan da kullanılabilir. Bu iki geri çekme yolu atölye özelliği kapalıyken de oturum doğrulaması ister. `POST /api/feedback`, isteğe bağlı `workshopEvent` ve `workshopAnswers` verildiğinde doğrulanmış beta katılımcısının yanıtını ilgili oturuma bağlar. Serbest mesaj veya en az bir anket yanıtı gerekir. Mevcut genel geri bildirim sözleşmesi geçerlidir.

## Anonim değerlendirme ekranı

`GET /api/live-writing-events/:id/room` yanıtındaki `reviewAccess`, kesinleşmiş havuzda çağıranın güncel oturuma ait değerlendirme ataması olduğunu bildirir. Yazma ekranı, sunucu durumu `reviewing` olduğunda onaylı teslim sahibini aynı oturumun değerlendirmesine yönlendirir. Değerlendirme ekranı kendi yetki denetimini `GET /:id/reviews` ile yapar.

`GET /api/live-writing-events/:id/reviews` etkinlik başlığı ve seri bilgisi, güncel sunucu süresi, kişisel atamalar, ilerleme, `agreement`, `extraAvailable` ve `resultsPublished` alanlarını döndürür. `extraAvailable` yalnızca aynı grupta gönüllü atama koşullarının karşılandığını bildirir. `resultsPublished` yayımlama durumunu bildirir. Sonuç içeriğinin erişim denetimi mevcut `GET /:id/results` uç noktasında kalır. `items[].invalid`, `reported` ve `lateReceipt` istemciye yalnızca kendi atamasının durumunu bildirir. Aşama durduğunda veya kapanınca atanan yazara ait metin yanıttan çıkar. Hesap sahibinin kendi taslağı ve kayıt makbuzu okunabilir.

| İşlem | Kişisel yetki ve yanıt |
| --- | --- |
| `POST /api/live-writing-events/:id/reviews/agreement` | Güncel `{ noticeVersion }` ile eksik yapıcı değerlendirme onayını mevcut katılım kaydında tamamlar. Onay sürümü zaten geçerliyse işlem tekrarlanabilir. |
| `PUT /api/live-writing-events/:id/reviews/:assignment` | Normal kayıt için `revision` ve `requestId` ile mevcut protokol kullanılır. `feedbackParts.liked` ve `.improve` ortak karakter sınırına tabidir. `late` işleminde yalnızca geri bildirim gönderilir. |
| `POST /api/live-writing-events/:id/reviews/extra` | `{ requestId }`. Gönüllü, benzersiz ve aynı gruptaki uygun ek atama için `{ assignment }` veya `{ assignment: null }` döner. |
| `POST /api/live-writing-events/:id/reviews/:assignment/report` | `{ kind: "text", reason }` çağıranın o anda okuyabildiği anonim metni mevcut moderasyon kuyruğuna bildirir. `regular` ve `late` mevcut yayımlanmış geri bildirim akışlarına aittir. Metin bildirimi değerlendirme puanına işlem uygulamaz. |

Uygun nihai teslim, etkinlik yazma kuyruğundan önce dayanıklı bir alım kaydına alınır. Havuzu kesinleştiren süreç bu kayıtları otomatik teslimlerden önce aynı işlemde tamamlar. İstemci istek biçimi değişmedi. Aynı yazar oturumu, sürüm ve metinle tekrar gönderim, sunucuda kabul edilen ilk zamanla ilerler. İşlenen teslim beklerken başka cihaz devralma ve taslak kaydı `409` döndürebilir. Bu durumda mevcut metin durumu yeniden okunur.

## Canlı Yazı Atölyesi yönetici arşivi ve etkinlik moderasyonu

Arşiv ve etkinliğe özel moderasyon yolları `LIVE_WRITING_EVENTS_ENABLED` gerektirir. Web çerezli oturum, mobil `Authorization: Bearer …` kullanır. Yanıtlar `Cache-Control: private, no-store` taşır. Yetki her istekte veritabanından doğrulanır. Yönetici yolları yapılandırılmış yönetim ön ekiyle de çalışır.

| Yol | Erişim ve sözleşme |
| --- | --- |
| `GET /api/admin/live-writing-events/:id/archive` | Admin. `category` için `summary`, `participants`, `texts`, `reviews`, `feedback`, `results`, `awards`, `moderation`, `administration`, `technical`, `history`, `detail` ve `person` desteklenir. Liste `page`, `items`, `nextPage` biçiminde sayfalanır. Başlangıç `page=1`. Ayrıntıda `submission` veya `participant` kullanılır. Yanıtta `summary` ve ayrıntı için `text`, `feedback`, `moderation`, `result`, `awards` alanları bulunabilir. |
| `GET /api/admin/live-writing-events/:id/archive/download` | Admin. `type=full` veya `type=filtered`. Filtreli istekte isteğe bağlı virgülle ayrılmış `categories` dosya kategorilerini seçer. Yanıt `application/zip` ve `Content-Disposition: attachment`. Eş zamanlılık ve istek hızı `429`, arşiv boyut sınırı `413` döndürür. |
| `GET /api/admin/live-writing-events/:id/moderators` | Admin. `page` ve isteğe bağlı `search` kullanıcı adı öneki. `{ items, candidates, nextPage }` döner. |
| `PATCH /api/admin/live-writing-events/:id/moderators/:user` | Admin. `{ action: "assign" \| "revoke", pause?, resume?, extend?, reason }`. Gönderilmeyen özel izinler kapalı kabul edilir. |
| `GET /api/admin/live-writing-events/:id/moderation-cases` | Admin. `view=cases\|assignments\|participants\|suspicious`, `page` ve isteğe bağlı `assignment`. Vaka yanıtı `item`, liste yanıtı `items` ve `nextPage` taşır. |
| `POST /api/admin/live-writing-events/:id/moderation-cases/:assignment` | Admin. `{ action, reason }`. İnceleme eylemlerine ek olarak `accept`, `reject`, `restore`, `restore_late`. Puan iptali güncel sonuç sürümünü döndürebilir. |
| `GET /api/moderator/live-writing-events` | Moderatör. Atandığı duyurulmuş etkinlikler `{ items, nextPage }` biçimindedir. |
| `GET /api/moderator/live-writing-events/:id` | Atanmış moderatör. Admin vaka sorgusuyla aynı sayfalama. Anonim metin kodu, vaka, teslim durumları, özet ve kullanılabilir süre eylemleri. |
| `POST /api/moderator/live-writing-events/:id/cases/:assignment` | Atanmış moderatör. `{ action, reason }`. `open`, `claim`, `note`, `hide`, `hide_late`, `propose`. |
| `PATCH /api/moderator/live-writing-events/:id/timeline` | Atanmış moderatör. `{ action, reason, revision?, minutes? }`. `technical` standart yetki. `pause`, `resume`, `extend` için ayrı izin ve etkinliğe katılmamış hesap gerekli. Süre işlemleri mevcut etkinlik sürümünü ve aşamasını doğrular. |
| `POST /api/live-writing-events/:id/archive/note` | Üye. Kendi açıklanmış tesliminden düzenlenebilir Not Defteri kopyası oluşturur. İlk istek `201 { noteId, created: true }`, mevcut kopya `200 { noteId, created: false }`. |

Arşiv filtreleri `user` hesap kimliği, `group`, `delivery=submitted\|technical\|missing`, `reviewStatus`, `minScore`, `maxScore`, `feedback`, `late`, `invalid`, `moderation=reported\|hidden\|invalidated\|none`, `rank`, `consent` ve `technical` kullanır. Varlık ve izin filtreleri `yes` veya `no` alır. Ayrıntılar gruba göre yetki denetimini koruyarak tüm ilgili değerlendirmeleri sayfalar. Katılımcı yönetici, güncel sonuç açıklandıktan sonra yalnızca kendi grubu dışındaki açık bir grup filtresiyle kimlikli arşive erişebilir. Yetkisi olmayan hesap `403`, atanmadığı etkinliği sorgulayan moderatör `404` alır.
