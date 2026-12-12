# HANEDAN ONLINE

Gerçek zamanlı, kalıcı, tek dünyalı çevrimiçi hanedan / ekonomi / siyaset simülasyonu (iOS + Android).
NPC yoktur; her sezon 30 gün sürer ve herkes eşit vatandaş olarak başlar.

> Durum: **Aşama 1–9 tamamlandı** (altyapı, kayıt/giriş, vatandaşlık, profil, ana sayfa, hanedan sistemi, kariyer ve maaş sistemi, banka/transfer/vergi/kredi, şirketler/hisse piyasası/ticari sözleşmeler, gerçek zamanlı sohbet/bildirim/çevrimiçi durumu, medya kuruluşları/haber/moderasyon, spor kulüpleri/transfer/lig, siyasi partiler/seçimler/meclis/kanunlar/hükümet/bütçe/Merkez Bankası).
> Sonraki aşamaların özellikleri uygulamada **"Aşama N ile açılacak"** diye açıkça işaretlidir; çalışıyormuş gibi gösterilmez.

## Depo yapısı

```
packages/shared   Ortak tipler, zod şemaları, oyun sabitleri (istemci + sunucu aynı doğrulamayı kullanır)
apps/api          NestJS REST API + Prisma (PostgreSQL) + Redis
apps/mobile       Expo (React Native) uygulaması, expo-router
docs/             Mimari notlar ve ekran görüntüleri
```

## Gereksinimler

- Node.js **≥ 22.13** (24 önerilir) ve **npm 11** (`npm i -g npm@11`)
- Docker (PostgreSQL 18 + Redis 8 için) — veya kendi PostgreSQL/Redis sunucunuz
- Telefonda denemek için: Expo Go veya bir geliştirme derlemesi (aşağıya bakın)

## Kurulum

```bash
npm install                       # tüm çalışma alanları
npm run infra:up                  # postgres :55432, redis :56379
cp apps/api/.env.example apps/api/.env
# apps/api/.env içindeki JWT_ACCESS_SECRET'i doldurun:
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
cp apps/mobile/.env.example apps/mobile/.env
npm run build:shared
(cd apps/api && npx prisma migrate deploy && npx prisma generate)
```

## Çalıştırma

```bash
npm run dev:api        # http://localhost:3000  (sağlık: GET /health)
npm run dev:mobile     # Expo geliştirme sunucusu; w = web, QR = telefon
```

### iPhone / Android'de denemek

Telefon `localhost`'a ulaşamaz. `apps/mobile/.env` içinde `EXPO_PUBLIC_API_URL` değerini
API'nin telefonun erişebildiği adresine ayarlayın (ör. aynı Wi-Fi'da `http://192.168.1.20:3000`,
ya da internette barındırılan HTTPS adresi). Sonra `npm run dev:mobile` ve QR kodu Expo Go ile okutun.
App Store / TestFlight için EAS derlemesi gerekir (`npx eas-cli@latest build -p ios`) — bunun için
bir Expo hesabı ve Apple Developer üyeliği gerekir; henüz yapılandırılmadı.

## Testler

```bash
npm run typecheck      # shared + api + mobile TypeScript
npm run lint           # oxlint
npm test               # shared birim testleri + API uçtan uca testleri (gerçek Postgres/Redis)
npm run test:ui        # mobil arayüz testi: Expo web derlemesi + Playwright (API çalışıyor olmalı)
```

API testleri kendi `hanedan_test` veritabanını sıfırdan kurar ve Redis'in 1 numaralı veritabanını kullanır;
geliştirme verinize dokunmaz.

## Güvenlik ilkeleri (özet)

- Para, prestij, makam ve yetkiler **yalnızca backend'de** değişir; istemciden gelen bu alanlar yok sayılır.
- Para **çift taraflı muhasebe** ile tutulur; bakiye yalnızca defter kaydıyla değişebilir (veritabanı tetikleyicileriyle zorunlu).
  Ayrıntı: [docs/MIMARI.md](docs/MIMARI.md)
- Gizli anahtarlar `.env` dosyalarındadır ve depoya girmez.
