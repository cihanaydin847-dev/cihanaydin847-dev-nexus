# HANEDAN ONLINE — Mimari ve Kararlar

## Genel

| Katman | Teknoloji |
|---|---|
| Mobil | Expo SDK 58, React Native 0.88, expo-router (dosya tabanlı rota), expo-secure-store |
| API | NestJS 12 (ESM), REST; Socket.IO Aşama 7'de eklenecek |
| Veri | PostgreSQL 18 + Prisma 7 (`@prisma/adapter-pg`) |
| Önbellek / sayaç | Redis 8 — hız sınırı, giriş denemesi kilidi, "son görülme" yazma kısıtlaması |
| Ortak | `@hanedan/shared`: zod şemaları, DTO tipleri, oyun sabitleri |

İş mantığı tamamen API'dedir. Mobil uygulama yalnızca sunucunun döndürdüğü veriyi gösterir; istemcide
para/prestij/rol hesabı yapılmaz.

## Kimlik doğrulama

- Şifre: argon2id (19 MiB bellek, 2 tur). Şifre 8–72 karakter, en az bir harf ve bir rakam.
- Erişim token'ı: HS256 JWT, 15 dk, issuer/audience doğrulanır.
- Yenileme token'ı: 32 baytlık opak değer; veritabanında yalnızca SHA-256 özeti tutulur.
  Her yenilemede döndürülür; **eski bir token tekrar kullanılırsa tüm aile iptal edilir** (`TOKEN_REUSED`).
- Her istekte oturumun hâlâ geçerli olduğu, kullanıcının yasaklı olmadığı ve rolü **veritabanından** okunur
  (token'daki rol iddiasına güvenilmez).
- Giriş kilidi: e-posta+IP başına 15 dakikada 5, e-posta başına saatte 20 hatalı deneme.
- Hız sınırı (Redis): genel 120/dk/IP, kimlik uçları 10/dk, yenileme 30/dk.
- Helmet başlıkları, CORS izin listesi, 64 KB gövde sınırı, `X-Request-Id`, tek tip hata gövdesi
  `{ error: { code, message, fields? } }`. 5xx hatalar `system_events` tablosuna yazılır.
- Mobilde yenileme token'ı SecureStore'da (Keychain/Keystore), erişim token'ı yalnızca bellekte.

## Çift taraflı muhasebe (veritabanı düzeyinde zorunlu)

- `ledger_transactions` (işlem) + `ledger_entries` (satırlar). Her işlemin satırları toplamı **0** olmak
  zorundadır ve en az 2 satır içerir — ertelenmiş kısıt tetikleyicisi, işlem sonunda denetler.
- Hesap bakiyesi **yalnızca** satır eklenirken tetikleyiciyle güncellenir; satıra `balance_after` yazılır.
  `accounts.balance` üzerinde doğrudan `UPDATE` reddedilir.
- Defter ve denetim kayıtları değiştirilemez/silinemez (UPDATE/DELETE/TRUNCATE engelli). Düzeltme ancak
  ters kayıtla (`REVERSAL`) yapılır.
- Oyuncu hesapları eksiye düşemez (CHECK kısıtı); yalnızca SİSTEM hesapları (ör. `MINT` — Hazine/Para Arzı) eksiye inebilir.
  Para arzının toplamı = −(MINT bakiyesi).
- Aynı işlem iki kez yazılamaz: her defter işleminin benzersiz `idempotency_key`'i vardır.
- Eşzamanlı işlemlerde kilitlenmeyi önlemek için hesaplar sıralı kilitlenir.
- `ledger_health` görünümü ve `GET /health` tüm defterin dengede olduğunu raporlar.

## Vatandaşlık

- Kayıt sonrası oyuncu adı + amblem seçerek vatandaş olunur. Tek veritabanı işleminde: profil, banka hesabı,
  10.000 ak başlangıç hibesi (MINT → oyuncu), hoş geldin bildirimi, dünya gündemi kaydı, denetim kaydı.
- Vatandaş numaraları boşluksuzdur (danışma kilidi + max+1); başarısız denemeler numara tüketmez.
- Oyuncu adı benzersizliği Türkçe küçük harf anahtarıyla denetlenir (`İ/I/ı → i`), ayrılmış adlar (admin, hazine, sistem…) reddedilir.

## Hanedan sistemi (Aşama 3)

**Kurma:** Hanedanı olmayan her vatandaş 5.000 ak kuruluş harcı ödeyerek hanedan kurabilir (harç Hazine'ye/MINT'e gider,
para arzından çıkar). Kurucu Reis olur; hanedan kasası (`owner_type = DYNASTY`) 0 ile açılır. Ad benzersizdir (Türkçe
küçük harf anahtarı), dağılan hanedanların adları tarih karışmasın diye korunur.

**Hiyerarşi ve yetki tablosu** (`packages/shared/src/dynasty.ts`, sunucuda uygulanır):

| Görev | Rütbe | Kontenjan | Yetkiler |
|---|---|---|---|
| Hanedan Reisi | 0 | 1 | Hepsi + reislik devri, sınırsız kasa ödemesi |
| Konsül | 1 | 1 | Davet, başvuru, çıkarma, görev atama, tanıtım, yönetmelik, kasa ödemesi, davet primi |
| Ekonomi Bakanı | 2 | 1 | Kasa ödemesi, davet primi |
| Medya Bakanı | 2 | 1 | Tanıtım/slogan/arma/katılım biçimi |
| Operasyon Sorumlusu | 2 | 1 | Davet, başvuru değerlendirme |
| Diplomasi Sorumlusu | 2 | 1 | Davet (ittifak yetkileri Aşama 10) |
| Sancak Beyi | 3 | 5 | Davet, başvuru değerlendirme |
| Hanedan Üyesi | 4 | — | Kasaya bağış, bilgileri görme |

- Bir yetkili yalnızca **kesin olarak daha düşük rütbedeki** üyeye işlem yapabilir ve yalnızca kendi rütbesinin altındaki görevleri verebilir.
- Reis dışındaki kasa yetkilileri 24 saatte en fazla **20.000 ak** çıkarabilir (ödemeler + davet primleri) ve kendilerine ödeme yapamaz.
- Hanedan en fazla 50 üye alır.

**Üyelik:** Katılım biçimi Açık (doğrudan katılım), Başvuru ile (yetkili onayı) veya Yalnızca davetle. Davetler 7 gün geçerli.
Kendi isteğiyle ayrılan oyuncunun sadakati 5 puan düşer ve 24 saat başvuru yapamaz; çıkarılan oyuncu cezalandırılmaz.
Reis, başka üye varken ayrılamaz (önce devreder); tek üye reis ayrılırsa hanedan dağılır, kasa reise aktarılır.

**Transfer teklifi:** Başka bir hanedanın üyesine gönderilen davet transfer teklifidir; görev ve kasadan ödenecek katılım primi
içerebilir. Kabulde eski üyelik `TRANSFERRED` olarak kapanır, sadakat 10 puan düşer, olay dünya gündemine yazılır. Prim kabul
anında ödenir; kasa yetmezse kabul gerçekleşmez ve oyuncu eski hanedanında kalır. Maaş sözleşmesi ve şirket hissesi teklifi
ilgili sistemlerle (Aşama 4–6) gelecek.

**Kayıt ve bütünlük:**
- Üyelik kayıtları silinmez (`left_at`, `leave_reason`); oyuncu profilinde hanedan geçmişi gösterilir.
- Kısmi benzersiz indeksler: oyuncu başına tek etkin üyelik, hanedan başına tek reis, tek bekleyen davet/başvuru.
- Üyelik değiştiren her işlem oyuncu danışma kilidi + hanedan satır kilidi (`FOR UPDATE`, kimlik sırasıyla) altında çalışır;
  kontenjan ve görev sınırları yarış koşuluyla aşılamaz (testlerle doğrulandı).
- Para hareketleri (`DYNASTY_FOUNDING_FEE`, `DYNASTY_DEPOSIT`, `DYNASTY_PAYOUT`, `DYNASTY_BONUS`, `DYNASTY_DISSOLUTION`)
  çift taraflı defterden geçer; istemci her para işleminde tekil işlem anahtarı gönderir, çift dokunuş iki kez işlem yapmaz.
- Hanedan tarihi `history_events.dynasty_id` ile tutulur; `is_public = false` olaylar (bağış, ödeme, görev değişimi) yalnızca üyelere görünür.

## Kariyer sistemi (Aşama 4)

- **İşverenler:** yalnızca gerçek oyuncular (kendi adına) ve oyuncuların yönettiği hanedanlar. Hanedan adına ilan/işe alım
  için `HIRE` yetkisi gerekir (Reis, Konsül, Ekonomi Bakanı). Aşama 6'dan beri şirketler de işverendir (genel müdür ve yöneticiler işe alır; maaş şirket kasasından ödenir).
- **Akış:** ilan → başvuru → işveren teklifi (3 gün geçerli) → aday kabul eder → sözleşme başlar.
  Kabul anında adayın eski sözleşmesi orantılı son maaşla `REPLACED` olarak kapanır; veritabanında
  oyuncu başına tek etkin sözleşme kısmi benzersiz indeksle zorunludur.
- **Maaş bordrosu (`PayrollService`):** dakikada bir çalışır (Redis kilidiyle tek sunucu işler). Her sözleşmenin maaşı
  24 saatlik dönem sonunda işverenin hesabından (oyuncu ana hesabı ya da hanedan kasası) çalışana `SALARY` işlemiyle
  ödenir. Defter anahtarı `salary:<sözleşme>:<dönem>` tekildir: aynı dönem iki kez ödenemez. Kesinti sonrası biriken
  dönemler sırayla işlenir.
- **Ödenemeyen maaş:** işveren bakiyesi yetmezse para yaratılmaz; tutar sözleşmede `owed` olarak birikir, sonraki
  başarılı ödemede birlikte ödenir. Art arda 3 dönem ödenemezse sözleşme `UNPAID` ile biter; kalan alacak kayıtlı
  kalır. Aşama 5'ten beri biten sözleşmelerin alacağı her bordro turunda işverenin bakiyesinden kısmen de olsa tahsil edilir
  (`salary-arrears:<sözleşme>:<kalan>`); icra/mahkeme Aşama 10 adalet ile.
- **Gelir vergisi:** her maaş ödemesinden %5 Devlet Hazinesi'ne kesilir (brüt işverenden çıkar, net çalışana geçer).
- **Sonlandırma:** istifa, işten çıkarma (gerekçe zorunlu), süre dolumu, hanedanın dağılması. Dönem ortasında biterse
  geçen sürenin maaşı orantılı ödenir (`salary-final:<sözleşme>`).
- **Terfi:** pozisyon adı ve/veya maaş artışı; maaş tek taraflı düşürülemez. İşveren kendi sözleşmesini yönetemez.
- **Değerlendirme:** çalışan, sözleşme en az 24 saat sürdükten sonra işvereni 1–5 puanlar (sözleşme başına bir kez).
- **Kariyer geçmişi** herkese açıktır (maaşlar gizli); meslek başına deneyim günü profilde görünür.
- Sınırlar: işveren başına 10 açık ilan, 30 çalışan; oyuncu başına 5 açık başvuru; maaş 1–10.000 ak/gün; süre en fazla 90 gün ya da süresiz.

## Bankacılık ve ekonomi (Aşama 5)

- **Hesaplar:** her oyuncunun ana hesabı (vatandaşlıkla açılır) ve isteğe bağlı tek birikim hesabı (`SAVINGS`, yalnız
  oyuncuya ait olabilir; faiz yok). Sistem hesapları: `MINT` (Hazine — para yaratılan tek yer, yalnız başlangıç sermayesi
  ve yönetici düzeltmesi) ve `STATE_TREASURY` (Devlet Hazinesi — vergiler; eksiye düşemez).
- **Transfer:** oyuncu adı veya `HN…` hesap numarasıyla. Satırlar: gönderen −(tutar+vergi), alıcı +tutar, Devlet Hazinesi
  +vergi (toplam 0). Defter anahtarı `transfer:<gönderen>:<istemci anahtarı>`: aynı istek tekrar gelirse yeni işlem
  yapılmaz, ilk sonuç döner. Oyuncu danışma kilidiyle eşzamanlı transferler sıralanır; bakiye kısıtı veritabanında.
  Tek transfer en fazla 1.000.000 ak; 24 saatte vergi dahil 100.000 ak gönderilebilir.
- **İade:** yalnız alıcı, 7 gün içinde, bir kez (`reverses_id` benzersiz). `REVERSAL` işlemi alıcıdan gönderene tutarı
  geri taşır; vergi iade edilmez. Orijinal kayıt değişmez, iade ayrı kayıttır.
- **Vergi politikası:** tek satırlık `tax_policies` (transfer %1, gelir %5; veritabanı aralık kısıtlı). Oranları değiştirme
  ve hazine harcaması Aşama 9 ile seçilmiş makamlara açıldı (vergi kanunu, bütçe kanunu, hibeler).
- **Krediler (oyuncudan oyuncuya; para yaratmaz):** talep (borçlu başına tek açık) → teklif (alacaklı bakiyesi anaparayı
  karşılamalı; 3 gün geçerli) → borçlu kabul eder → `LOAN_DISBURSEMENT` (`loan-disbursement:<kredi>`). Toplam borç =
  anapara × (1 + faiz); günlük taksit = toplam / vade (yukarı yuvarlanır). `LoansService` dakikada bir (Redis kilidi) vadesi
  gelen taksiti önce ana hesaptan, yetmezse birikimden kısmen de olsa tahsil eder (`loan:<kredi>:<ödenen>`). Art arda 3
  eksik taksit → temerrüt: itibar −10, dünya gündemine kayıt; kalan borç her dönem tahsil edilmeye devam eder. Zamanında
  kapanan kredi itibar +2. Erken ödeme (faiz indirimi yok), alacaklının borcu silmesi. Borçlu başına en fazla 3 açık kredi;
  anapara 100–100.000 ak, vade 1–30 gün, faiz en fazla %30.
- **Borçlar ekranı:** kredi borç/alacakları ve ödenmemiş maaşlar (çalışan alacağı, işveren borcu).
- **Ekonomi göstergeleri:** para arzı (= −MINT bakiyesi), oyuncu/hanedan/devlet paraları, son 24 saat vergi/transfer/maaş
  hacmi, kredi istatistikleri, defter denetimi (`ledger_health`). Merkez Bankası Başkanı Aşama 9 ile seçimle gelir (faiz tavanı).

## Şirketler (Aşama 6)

- **Kuruluş:** 10 sektör. Kuruluş harcı 2.000 ak (Devlet Hazinesi'ne) + en az 1.000 ak sermaye (şirket kasasına). Kurucu genel
  müdür olur ve 1.000 hissenin tamamını alır. Bir oyuncu en fazla 3 şirketin genel müdürü olabilir; etkin şirket adları benzersizdir.
- **Hisseler:** yalnızca oyuncular tutar; yeni hisse çıkarılmaz. Veritabanında ertelenmiş kısıt tetikleyicisi
  (`check_company_shares`) her işlem sonunda hisse toplamının `total_shares`'e eşit olduğunu zorlar. Ortak alma = hisse
  satışı ya da ücretsiz devir; şirket satın alma = hisselerin çoğunluğunu almak. Satışa çıkarılan hisse devredilemez.
- **Hisse piyasası:** satış emri (adet, fiyat) → alıcı kısmen ya da tamamen alır; alıcı %1 işlem vergisi öder. Alım
  idempotency anahtarlıdır; eşzamanlı alımlar emir satırı kilidiyle sıraya girer. Kontrol (çoğunluk) değişirse dünya olayı yazılır.
- **Ortaklar kurulu:** genel müdür ataması, kâr payı, tasfiye. Oy = hisse sayısı; evet > yarı → hemen uygulanır, hayır ≥ yarı →
  reddedilir, 3 günde süre dolar. Kâr payında gelir vergisi kesilir. Tasfiye: iş sözleşmeleri kapanır → maaş borçları kasadan
  ödenir → ticari sözleşmeler sonlanır → satış emirleri iptal → kalan kasa ortaklara (vergisiz) dağıtılır.
- **Kasa:** genel müdür/yöneticiler kasayı kendilerine aktaramaz. Para yalnızca maaş, sözleşme ödemesi, başka şirketten alım,
  kâr payı ve tasfiye ile çıkar. Ortaklar sermaye koyabilir. Gelir-gider raporu defter işlem türlerine göre gruplanır.
- **Çalışan kapasitesi (NPC yok):** günlük satış kapasitesi `3 + 10 × çalışan`; alacaklı olarak eş zamanlı ticari sözleşme
  sayısı `min(20, 1 + çalışan)`. Çalışanlar iş ilanıyla alınan gerçek oyunculardır.
- **Ürün/hizmet satışı:** fiyatı şirket belirler; alıcı oyuncu ya da başka bir şirket (yönetici adına). Kendi şirketinden alım
  yasaktır. Satın alma defter kaydı ve fiştir; oyun içi başka etkisi yoktur (teslimat rol yapma ile).
- **Ticari sözleşmeler:** oyuncu/şirket ↔ oyuncu/şirket, taksitli (en fazla 30 günlük taksit). Kabulde ilk taksit hemen,
  kalanlar zamanlayıcıyla (Redis kilidi) ödenir. Ödenemezse bir sonraki gün yeniden denenir; 2 kaçırmada sözleşme ihlal
  edilir ve ödeyenin itibarı 10 düşer. Tamamlanınca iki tarafa +2 itibar. Ödeyen tek taraflı çıkamaz; alacaklı sonlandırabilir.

## Gerçek zamanlı sistem (Aşama 7)

- **Socket.IO** API ile aynı sunucuda (`/socket.io`, yalnızca WebSocket). Bağlantı ara katmanı erişim token'ını, açık
  oturumu, hesap durumunu ve vatandaşlığı denetler; IP başına dakikada 30 bağlantı denemesi sınırı (Redis).
  İstemciden gelen tek olay `sync`'tir; bütün durum değişiklikleri REST ile yapılır.
- **Yalnızca COMMIT sonrası yayın:** tetikleyiciler (`notifications`, `chat_messages`, `history_events`, oyuncu
  hesaplarına düşen `ledger_entries`, `dynasty_members`, `share_trades`, `sessions`, `users`) `pg_notify('hanedan_rt')`
  çağırır. Postgres bildirimi yalnızca işlem başarıyla bitince iletir; geri alınan işlem olay yaymaz (testle doğrulandı).
  Yük yalnızca kimlik taşır; her API sunucusu kendi `LISTEN` bağlantısıyla dinler, ayrıntıyı veritabanından okur ve
  yalnızca kendine bağlı soketlere gönderir (çok sunucuda tekrar ya da kayıp olmaz).
- **Odalar:** `u:<kullanıcı>`, `s:<oturum>`, `world`. Hanedan/şirket/özel mesajlar her yayında güncel üyelik
  sorgulanarak kişisel odalara gönderilir; üyelikten çıkan biri mesaj almaz, oda bayatlaması olmaz.
- **Olaylar:** `notification:new`, `chat:new_message`, `chat:message_hidden`, `world:event`, `economy:transaction`,
  `dynasty:member_joined/left`, `company:share_changed`, `player:online/offline`, `season:phase_changed`, `session:revoked`.
  `media:article_published` (Aşama 8). `election:turnout`, `election:result`, `law:updated` (Aşama 9). Diplomasi olayları Aşama 10 ile.
- **Kaçırılanlar:** bildirimler kalıcıdır; yeniden bağlanan istemci `sync` ile son bildirim kimliğinden sonrasını,
  okunmamış sayılarını ve çevrimiçi sayısını alır. Açık sohbet ekranı `?after=<son mesaj>` ile eksik mesajları çeker.
- **Oturum güvenliği:** çıkış/oturum iptali ya da hesap askıya alma anında ilgili soketler `session:revoked` alıp kesilir.
- **Çevrimiçi durumu (Redis):** oyuncu başına soket kümesi + son geçerlilik zamanı (60 sn, 20 sn'de bir yenilenir);
  çöken sunucunun kayıtları süpürücüyle temizlenir. Profil `online` alanı ve dünya istatistiği gerçek bağlantıdan gelir.
- **Sohbet:** genel, hanedan (üyeler), şirket (yöneticiler, ortaklar, çalışanlar), özel mesaj. Mesajlar kalıcı
  (`chat_messages`), en fazla 500 karakter, oyuncu başına 10 sn'de 5 mesaj, istemci kimliğiyle (clientId) tekrar
  gönderimde tek kayıt. Okunmamış sayacı (`chat_read_states`). Kendi mesajını silme (herkese "silindi" görünür).
- **Engelleme ve şikâyet:** engelleme iki yönlü özel mesajı yasaklar; engellenenin mesajları geçmişte sunucuda süzülür,
  genel sohbette canlı gelenler istemcide gizlenir. Şikâyetler (`content_reports`) kaydedilir; 3 farklı oyuncu şikâyet
  edince mesaj otomatik gizlenir. Moderatör inceleme kuyruğu Aşama 8 ile geldi (`/moderasyon`); tam yönetici paneli Aşama 12. Parti sohbeti (`party:<id>`) Aşama 9'da geldi: yalnızca etkin üyeler okur ve yazar.

## Medya (Aşama 8)

- **Kuruluşlar:** gazete, televizyon, radyo, dijital. Kuruluş harcı 1.500 ak (hazineye) + en az 500 ak sermaye
  (kuruluşun kendi `MEDIA` hesabına), oyuncu başına en fazla 2 kuruluş, etkin adlar benzersiz. Para hareketleri
  yalnızca defterden: sahibi sermaye ekler, kasadan sahibe ya da çalışana ödeme yapar (gelir vergisi kesilir).
- **Kadro:** sahibi editör/yazar davet eder (en fazla 10); davet kabul edilmeden üye olunmaz.
- **Haber akışı:** taslak → (yazar) onaya gönder → (editör/sahibi) yayımla ya da notla reddet; editör doğrudan
  yayımlayabilir. Yayından kaldırma, manşet (kuruluş başına tek manşet, kısmi benzersiz indeks). Yayımlama
  aboneleri bildirir ve `media:article_published` canlı olayını yayar (tetikleyici, COMMIT sonrası).
- **Okur etkileşimi:** okunma oyuncu başına bir kez sayılır (`article_reads`), tepkiler (beğen/beğenme/şaşır/kız),
  yorumlar (500 karakter, 30 sn'de 5, clientId ile tek kayıt). Aboneye özel haberlerin metni abone olmayana
  sunucudan hiç gönderilmez.
- **Abonelik ve reklam:** ücretsiz takip ya da 7 günlük ücretli abonelik (ödeme kuruluş kasasına, transfer vergisi
  ödeyende); oyuncu ya da yönettiği şirket adına günlük ücretli reklam (en fazla 7 gün). İade yoktur.
- **Etki puanı:** itibar×2 + abone×5 + son 30 gün okunma/10. Liste bu puana göre sıralanır.
- **İçerik güvenliği:** başlık/özet/metin/yorum ve reklamda e-posta, IBAN, T.C. kimlik no ve cep telefonu
  sunucuda reddedilir (`PERSONAL_DATA`); istemci yalnızca önceden uyarır. Haber ve yorumlar şikâyet edilebilir
  (`content_reports` artık mesaj/haber/yorumdan tam birini hedefler); 3 açık şikâyette içerik gizlenir, haber
  gizlenince kuruluş itibarı −5 düşer ve `media.crisis` gündem olayı yazılır. Yazar bir kez itiraz eder;
  moderatör `/moderation/queue` üzerinden geri açar (itibar iade edilir) ya da gizli tutar.

## Spor (Aşama 8)

- **Kulüpler:** futbol (11), basketbol (5), voleybol (6), motor sporları (2). Kuruluş harcı 1.500 ak + en az 500 ak
  bütçe (`CLUB` hesabı); oyuncu en fazla 1 kulübün başkanı, en fazla 4 kurul üyesi. Sporcular yalnızca gerçek
  oyunculardır; **boş pozisyonlar NPC ile doldurulmaz**, kulüp ve kadro ekranında "boş" olarak gösterilir.
- **Transfer:** kulüp gerçek bir oyuncuya imza ücreti, (başka kulüpteyse) bonservis ve 7–60 günlük sözleşme
  teklif eder. Serbest oyuncuda oyuncunun, kulüplü oyuncuda oyuncu + satıcı kulüp başkanının onayı gerekir.
  Tamamlanınca tek defter işleminde imza ücreti (gelir vergili) oyuncuya, bonservis (transfer vergili) satıcı
  kulübe geçer; anahtar `club-transfer:<id>` (iki kez tamamlanamaz). Teklif 3 günde, sözleşme süresinde biter.
- **Antrenman ve form:** sporcu 20 saatte bir antrenman yapar (+2 form, en fazla 100); ligdeki kulüplerin
  sporcuları her maç gününde 1 form kaybeder.
- **Taraftar ve sponsor:** oyuncu her spor dalında bir kulübün taraftarı olabilir; şirketler kulübe sponsor olur
  (para kulüp kasasına, transfer vergisi ödeyende).
- **Lig:** her sezon her spor dalı için bir lig. Maç günleri 24 saatte bir zamanlayıcıyla (Redis kilidi) oynanır;
  çember yöntemiyle eşleşme, tek sayıda kulüpte bay. Sonuç sunucuda kulüp gücünden (en iyi N sporcunun form
  ortalaması + taraftar ve prestij katkısı + ev sahibi avantajı) ve kriptografik rastgelelikle hesaplanır.
  Sporcusu olmayan kulüp hükmen yenilir. Sezon bitince lider şampiyon olur: +20 prestij ve gündem olayı;
  para ödülü yoktur (turnuvalar ve ödüller Aşama 11).

## Siyaset ve seçimler (Aşama 9)

Bütün kararlar sunucuda; istemci yalnızca istek gönderir. Siyasi işlemler `hanedan:politics` danışma kilidiyle sıraya
girer (seçim sayımı, kanun sonucu, atama ve istifa aynı anda çakışmaz).

- **Partiler:** kuruluş 2.000 ak (hazineye, tekrar korumalı). Ad ve kısaltma (2–6 harf) etkin partiler arasında
  benzersiz. Oyuncu aynı anda tek partide (üye ya da başvuru). Genel başkan + en fazla 6 yönetim kurulu üyesi.
  Serbest ya da onaylı üyelik. Parti kasası (`PARTY` hesabı): herkes bağış yapar (transfer vergisi), genel başkan
  yalnızca etkin üyelere ödeme yapar (gelir vergisi). Genel başkan devretmeden ayrılamaz. Merkez Bankası Başkanı ve
  Merkez Bankası adayı partiye üye olamaz.
- **Seçim takvimi (her sezon):** adaylık 15. gün, oy verme 21–24. gün. Üç seçim: Meclis (15 sandalye, parti listeleri,
  sınırlı D'Hondt — parti listesindeki adaydan fazla sandalye alamaz; yeterli aday yoksa sandalye boş kalır), Vali ve
  Merkez Bankası Başkanı (doğrudan, en çok oy; eşitlikte önce başvuran; aday yoksa makam boş kalır). Adaylık 100 ak,
  oyuncu bir sezonda tek seçimde aday. Meclis adayı partili, Merkez Bankası adayı partisiz olmalı.
- **Oy gizliliği ve tek oy:** `election_ballots` (seçim+seçmen birincil anahtarı) yalnızca "oy kullandı" bilgisini,
  `votes` yalnızca seçimi tutar — seçmen kimliği ve zaman damgası yoktur, kimlik `gen_random_uuid`. İkisi aynı
  işlemde yazılır; ertelenmiş tetikleyici oy pusulası sayısı = oy sayısı = katılım eşitliğini her işlem sonunda denetler.
  İki tablo da değiştirilemez/silinemez (tetikleyici). Seçmen en az 24 saat önce vatandaş olmuş olmalı.
- **Sayım:** zamanlayıcı (60 sn, Redis kilidi) kapanan seçimleri sayar. Yeni Meclis: eski milletvekili, Meclis Başkanı,
  Hükümet Başkanı ve bakanların görevi `ELECTION` ile biter, açık teklifler düşer. Sonuç ve katılım `pg_notify` ile
  işlem tamamlandıktan sonra yayınlanır. Ara seçim yoktur.
- **Meclis:** milletvekili teklif verir (aynı anda en fazla 2 açık); türler: genel kanun, vergi kanunu, bütçe (yalnızca
  Hükümet Başkanı, hazineyi aşamaz), güven oylaması (Hükümet Başkanı seçimi), Meclis Başkanı seçimi, gensoru. Vergi,
  bütçe, güven ve Meclis Başkanı türlerinden aynı anda tek açık teklif (kısmi benzersiz indeks). Oylar açık ve kesin;
  kabul için dolu sandalyelerin salt çoğunluğu; sonuç belli olunca erken, 48 saatte kesin karar. Kabulde etki aynı
  işlemde uygulanır (vergi oranı, `budget-law:<id>` anahtarlı bütçe aktarımı, makam ataması, görevden düşürme);
  uygulanamazsa teklif "düştü" olur. Meclis Başkanı yalnızca oy almamış genel teklifleri gerekçeyle gündemden kaldırır.
- **Hükümet:** Hükümet Başkanı bakanları atar/görevden alır (Ekonomi, Medya, Spor, Bayındırlık). Bir oyuncu tek yürütme
  makamında (kısmi benzersiz indeks). Hükümet Başkanı düşerse ya da istifa ederse bakanlar da düşer.
- **Bütçeler:** her bakanlık ve valilik için sistem hesabı (`BUDGET_*`); para yalnızca bütçe kanunuyla gelir. Hibe en
  fazla 50.000 ak; Ekonomi → oyuncu/şirket, Medya → yayın kuruluşu, Spor → kulüp, Vali → oyuncu/şirket. Makam sahibi
  kendine, yönettiği/ortak olduğu şirkete, sahibi/çalışanı olduğu kuruluşa, yönetiminde olduğu kulübe hibe veremez.
  Bayındırlık ihaleleri: azami bedel bütçede ayrılır, en düşük teklif kazanır, bakanın şirketleri teklif veremez.
- **Merkez Bankası:** yalnızca oyuncular arası kredi faiz tavanını belirler (`tax_policies.max_loan_rate_bps`) ve rapor
  yayımlar. Para basma, hesaplara müdahale yetkisi yoktur. Para arzı göstergesi devlet bütçelerini de sayar.
- **Basın desteği:** yayın kuruluşu sahibi/editörü seçimde bir parti ya da adayı gerekçeyle destekler.

## Sezon

- Açılışta etkin sezon yoksa 1. sezon oluşturulur (danışma kilidi; kısmi benzersiz indeks ile tek etkin sezon).
- 30 gün; evreler: Kuruluş (1–7), Yükseliş (8–14), Güç (15–20), Büyük Mücadele (21–29), Sezon Finali (30).
- Sezon geçişi ve ödüller Aşama 11'de.

## Veritabanı göçleri

| Göç | İçerik |
|---|---|
| `20261212032606_init` | Tablolar + bütünlük SQL'i (tetikleyiciler, kısıtlar, `ledger_health`, MINT hesabı) |
| `20261212033306_citizen_no_without_gaps` | Vatandaş no dizisini kaldırır (boşluksuz numaralandırma) |
| `20261212033500_fix_ledger_balance_check` | Denge denetim fonksiyonundaki hatalı CASE ifadesini düzeltir |
| `20261212100000_dynasties` | Hanedan, üyelik, davet, başvuru tabloları; hanedan kasası; yeni defter işlem türleri; kısmi benzersiz indeksler ve kısıtlar |
| `20261212140000_careers` | İş ilanı, başvuru, sözleşme, sözleşme olayı, işveren değerlendirmesi tabloları; `SALARY` işlem türü; işveren biçimi, maaş aralığı, kendini işe alamama kısıtları; tek etkin sözleşme ve tek açık başvuru indeksleri |
| `20261212180000_banking` | `SAVINGS` hesap türü; birikim/kredi defter işlem türleri; `tax_policies` (tek satır, oran kısıtları); Devlet Hazinesi sistem hesabı; kredi talebi/teklifi/kredi/kredi olayı tabloları; tek açık talep, tek bekleyen teklif, kendine kredi verememe, tutar ve kapanış biçimi kısıtları |
| `20261212220000_companies` | Şirket, yetkili, hisse, ortaklar kurulu önerisi/oy, hisse emri/işlemi, ürün, satış, ticari sözleşme/olay tabloları; şirket hesabı; yeni defter işlem türleri; işveren türü `COMPANY`; hisse toplamı ertelenmiş tetikleyicisi, tek genel müdür, tek açık öneri, ad benzersizliği, tutar/biçim kısıtları |
| `20261213090000_realtime` | Özel mesaj dizisi, sohbet mesajı, okuma durumu, engelleme, içerik şikâyeti tabloları; kanal anahtarı/gizleme/kendini engelleme kısıtları; `pg_notify` yayın tetikleyicileri (bildirim, sohbet, gündem, defter, hanedan üyeliği, hisse işlemi, oturum iptali, hesap durumu) |
| `20261214090000_media_sports` | Medya kuruluşu, kadro, haber, okunma, tepki, yorum, abonelik, reklam; kulüp, üye, transfer, lig, lig kaydı, maç, sponsorluk, taraftar tabloları; `MEDIA`/`CLUB` hesap türleri ve yeni defter işlem türleri; şikâyetin haber/yorum hedefi (tam bir hedef kısıtı); tek manşet, tek başkan, tek sporcu kulübü, tek açık transfer indeksleri; itibar, haber durumu, sözleşme biçimi kısıtları; haber yayın tetikleyicisi |
| `20261215090000_politics` | Parti, üyelik, makam dönemi, seçim, aday, oy pusulası, gizli oy, parti sonucu, basın desteği, kanun, kanun oyu, hibe, ihale, ihale teklifi, resmî rapor tabloları; `PARTY` hesap türü ve 5 devlet bütçesi hesabı; yeni defter işlem türleri; parti sohbet anahtarı; faiz tavanı; tek makam sahibi/tek yürütme makamı/tek sandalye, tek açık kanun türü indeksleri; oy pusulası = oy = katılım ertelenmiş tetikleyicisi; oyların değiştirilemezliği; seçim ve kanun yayın tetikleyicileri |

Uygulanmış göç dosyaları değiştirilmez; düzeltmeler yeni göçle yapılır.

## Mobil gezinme

`Stack.Protected` ile üç durum: oturum yok → (auth) karşılama/kayıt/giriş; oturum var, profil yok → vatandaşlık;
profil var → 5 sekme (Ana Sayfa, Hanedan, Dünya, Ekonomi, Profil) + bildirimler, oturumlar, hesap dökümü,
profil düzenleme, oyuncu profili, hanedan kurma, hanedanlar, hanedan sayfası, üyeler, kasa, davet/başvurular,
yönetmelik/ayarlar, hanedan tarihi, kariyer, iş ilanları, ilan ayrıntısı, işveren paneli, ilan açma, ilan yönetimi, para gönder, birikim, işlem ayrıntısı/iade, krediler, kredi talepleri, kredi teklifi,
kredi ayrıntısı, borçlar, ekonomi göstergeleri, şirketler, şirket kurma, şirket sayfası, şirket yönetimi, ortaklar kurulu,
kasa ve rapor, hisse piyasası, hisse ayrıntısı, ticari sözleşmeler, sözleşme teklifi, sözleşme ayrıntısı, sohbetler,
sohbet (genel/hanedan/şirket/parti/özel), engellenen oyuncular, medya, yayın kuruluşu kurma, kuruluş sayfası, kuruluş yönetimi,
haber yazma, haber, moderasyon kuyruğu (moderatör), spor, kulüp kurma, kulüp sayfası, kulüp yönetimi, transferler, lig, siyaset, parti kurma, parti sayfası, parti yönetimi, seçim, meclis, kanun teklifi, kanun, devlet ve hükümet, bütçe. Kök düzeyde canlı bağlantı sağlayıcısı: bildirim kartı ve bağlantı koptu uyarısı.

## Bilinçli olarak sonraki aşamalara bırakılanlar

Adalet ve Yargı Konseyi Başkanı, diplomasi, hanedan kararları (10), sezon geçişi (11), yönetici paneli (12).
Siyasette henüz olmayanlar: meclis komisyonları, parti kapatma/birleşme, ara seçim (boş sandalye bir sonraki seçime kadar boş kalır), partilerin medyaya ücretli reklam vermesi.
Medya kuruluşu/kulüp satışı ve kapatılması, sporcu maaşları henüz yoktur. Hanedanların doğrudan şirket sahibi olması henüz yoktur (hisseleri yalnızca oyuncular tutar); hangi aşamada ekleneceği belirlenmedi.
Uygulamada bu bölümler gerçek veri gösterir ya da hangi aşamada açılacaklarını yazar; işlevsiz buton yoktur.
