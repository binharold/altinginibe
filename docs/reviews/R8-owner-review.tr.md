# altinginibe: ikinci inceleme

**Kapsam:** `binharold/altinginibe`, `main` dalı, commit `0a381e0` (29 Kasım 2026). Önceki incelemem `901ef0c` üzerindeydi; aradaki 62 commit, 119 dosya ve +14.035 / −1.020 satır incelendi. **`contracts/` klasöründe tek satır değişmemiş.**

**Yöntem:**

- Salt okuma ile kod incelemesi yaptım, kodu değiştirmedim.
- Birleşik PDF'teki dört raporu okudum: Gemini v2, Antigravity R8, `0a381e0` kod denetimi ve çapraz doğrulama. Önemli iddiaları koddan tek tek doğruladım.
- `starkzap@4.0.1` paketinin kaynağını indirip ayrıca inceledim.
- Testleri kendim çalıştırmadım. GitHub CI'ın son iki çalışması yeşil (`46283328697`, `46283687419`).
- Telefonla passkey testi ve canlı Netlify testi yapılmadı.

## Kısa sonuç

**İyi haber:** R7 düzeltmelerinin büyük kısmı gerçekten yapılmış ve doğru yapılmış. Paymaster açığı kapanmış, hız sınırı Redis'e taşınmış, aynı isim engellenmiş, sıra ve tarih düzenleyici gelmiş. Hatırlatmalar, test USDC düğmesi, istatistik sayfası, lisans ve CI sabitlemesi de eklenmiş. Kontratlara dokunulmaması doğru bir karar oldu, Sepolia 2. tur testi bozulmadı.

**Kötü haber:** Yeni kodla birlikte yeni sorunlar da gelmiş.

- **En önemlisi bir doğruluk hatası.** Gruptan çıkma ekranı bazı durumlarda kullanıcıya borcunu **eksik** gösteriyor. Çıkış geri alınamayan ve iade olmayan bir işlem olduğu için bu en öncelikli düzeltme.
- **Mimari bir sürpriz.** Uygulamanın tek gerçek cüzdanı Cartridge, yazılan ~1.400 satırlık AVNU paymaster sunucusunu **hiç kullanmıyor**. "Gassız" çalışıp çalışmadığını tamamen Cartridge'in kendi sponsorluğu belirliyor. Bu ancak gerçek bir telefonda test edilerek bilinebilir.

**Bir düzeltme:** v2 raporu "repo artık public" diyor, ama GitHub API bugün **`private: true`** dönüyor. Hibe taslağındaki "private today" ifadesi şu an doğru. Public yapacağın gün o satır güncellenmeli.

**StarkWare'in istediği ama yapılmayanlar** neredeyse aynı kaldı: tarihe kadar kilitli birikim modu, e-posta girişi, lisanslı para giriş-çıkışı, koridor dilleri, STRK20 gizliliği, organizatör imzalı davet ve kısmi turları kapatacak bir keeper.

**Fazla olanlar:** kullanılmayan paymaster sunucusu, iki ayrı barındırma desteği (Vercel ve Netlify) ve 138.000 kelimelik doküman yığını.

| Alan | Durum |
|---|---|
| Kontrat | Değişmedi, güçlü. Yeni hata yok |
| R7 düzeltmeleri | Büyük çoğunluğu doğru yapılmış |
| Yeni hatalar | 1 orta-yüksek (doğruluk), 4 orta, birkaç düşük |
| Fazlalık | Ölü paymaster kodu, ikili barındırma, doküman yığını |
| RFP özellikleri | Kurallar tam; özelliklerin çoğu hâlâ eksik |
| Hibe hazırlığı | Canlı link, telefon testi, Sepolia 2. tur, demo videosu bekliyor |

## 1. Doğrulanan iyi değişiklikler

| R7 maddesi | Durum | Kendi kontrolüm |
|---|---|---|
| Y-1 paymaster politika atlatma | Kapandı | İstek her katmanda sıkı şemayla (`strictObject`) yeniden kuruluyor, ham gövde iletilmiyor. İmzalı `typed_data` içindeki çağrılar da ayrıştırılıp aynı izin listesinden geçiyor (`paymasterPolicy.ts:617-661`) |
| Ü-1 passkey oturumu | Kapandı | Cihazın bildiği kasalar oturuma ekleniyor; en fazla 4 kasa (`starkzapWallet.ts:38`). Fazlasında oturum yenileniyor |
| O-1 hız sınırı | Kapandı | Redis üzerinde atomik sayaç; Redis isteklerinde zaman aşımı ve `no-store` var (`rateLimit.ts:265-266`) |
| O-1 RPC hatasında açık kalma | Kısmen | Hesap okuma hatası artık 503 dönüyor. İmza çağrısındaki hata hâlâ "geçersiz" sayılıyor (A-4) |
| O-2 aynı isim | Kapandı | Bir çemberde aynı isim tek kişiye ait (`handlers.ts:125`). Ama yeni bir işgal yolu açtı (A-3) |
| O-3 güvenlik başlıkları | Kısmen | `X-Frame-Options`, `nosniff`, HSTS ve `Permissions-Policy` zorunlu. Asıl CSP hâlâ sadece raporlama modunda (A-5) |
| D-4 mainnet USDC | Kapandı | Native USDC de yasak listesinde |
| D-5 CI sabitleme | Kapandı | Action'lar SHA ile sabitlenmiş |
| D-6 olay sınırı uyarısı | Kapandı | Olaylar kesilirse işaretleniyor |
| D-7 kişisel yollar ve lisans | Kapandı | MIT lisansı eklenmiş, yollar temizlenmiş |
| Ü-2 sıra ve tarih düzenleme, iptal | Kapandı | Yeni sıra ve tarih düzenleyicisi ile iptal penceresi var. Tarih aralıkları kontratın kurallarıyla aynı (`schedule.ts:299-331`) |
| Hatırlatmalar | Eklendi | Takvim dosyası (`.ics`) kurala uygun: özel karakterler kaçırılıyor, satırlar katlanıyor, link doğrulanıyor (`reminders.ts:23-68`) |
| Test USDC düğmesi | Eklendi | Sadece sahte token üzerinde `mint` çağrısı; mainnet koruması altında |
| İstatistik sayfası | Eklendi | Sadece toplam sayılar dönüyor, kasa veya üye adresi yok (`stats.ts:51-69`). Kırmızı çizgi 4'e uyuyor |
| Hibe taslağı ifadesi | Düzeldi | "Cross-reviews by different AI agent accounts; no external human audit yet" (`GRANT_DRAFT.md:93`) |

## 2. Açık kalan ve yeni ortaya çıkan sorunlar

Raporlardaki tekrar eden bulguları birleştirdim. Hepsini kodda kendim gördüm, aksi belirtilmedikçe.

### A-1. Gruptan çıkma ekranı borcu eksik gösterebilir (Orta-Yüksek, doğruluk)

- **Kaynak:** R8-BUG-01. Doğruladım.
- **Yer:** `app/src/lib/circleRules.ts:229` ve `:298` ile `contracts/src/circle_vault.cairo:640-648`.
- **Sorun:** Kontrat "şu an hangi tur açık" sorusunu **saate** bakarak cevaplıyor. Bir turun son ödeme tarihi geçtiyse sonraki tur açık sayılıyor. Arayüz ise zincirdeki **tur sayacına** (`current_round`) bakıyor. Bu sayaç, eski tur kapatılmadan ilerlemiyor.
- **Ne zaman ayrışıyorlar?** 24 saatlik ek süre boyunca ya da bir turu kapatan olmadığında ikisi farklı sonuç verir. O sırada:
  - Ekran üyeye "2. turdan itibaren muafsın" der. Kontrat ise çıkışı 3. turdan geçerli yazar ve üye 2. turu da borçlanır.
  - 2. sıradaki üye için ekran "çıkabilirsin" der, kontrat işlemi `EXIT_LOCKED` ile reddeder.

- **Neden önemli:** Çıkış geri alınamıyor ve iade yok. Kullanıcıya para yükümlülüğünü yanlış göstermek, hibe jürisi ve avukat gözünde ciddi bir kusur.
- **Öneri:** Arayüz, kontratla birebir aynı formülle hesaplasın: zincir saati ve son tarihlerden `k` bulunsun, `slot <= k` kontrol edilsin, çıkış `k + 1`'den geçerli sayılsın. Ek süre içindeki durum için ayrı bir test yazılsın.

### A-2. Kuruluş ekranında sınırsız toplu sorgu (Orta, hizmet dışı bırakma)

- **Kaynak:** R8-SEC-01. Doğruladım.
- **Yer:** `starknetCircleService.ts:584-586`, `chain/rpc.ts:100`.
- **Sorun:** Ekran, katılma isteği gönderen **bütün** adresler için `is_pending` sorgusunu aynı anda yapıyor ve hepsi tek bir RPC paketinde gidiyor (`batch: 0`). Katılma isteği herkese açık. Bu yüzden birkaç yüz sahte istek, RPC sağlayıcısının paketi reddetmesine yol açabilir ve organizatör çember sayfasını hiç açamaz.
- **Öneri:** Önce davet kaydı olan adresleri sorgula. Yabancı adresleri sınırla ve 20'şerli parçalar hâlinde oku.

### A-3. İsim kayıtlarında üç sorun (Orta)

- **Kaynak:** V2-MED-01, R8-SEC-02b, kod denetimi N-3. Doğruladım.
- **Yer:** `handlers.ts:125-130`, `:188-192`, `:475-496`.
- **Sorun 1, kalıcı doldurma:** Zincirde kurulmuş, yani imzası doğrulanabilen hesaplarla yapılan kayıtlar çemberdeki üyelikle bağlantılı değil ve süreleri hiç dolmuyor. Sızan bir davet linkiyle 64 yabancı hesap kayıt yaparsa çemberin kayıt sınırı kalıcı olarak dolar.
- **Sorun 2, gelecek tarihli kilit:** İmza zamanı ±10 dakika kabul ediliyor. Biri kurulmamış bir adres için 10 dakika ileri tarihli, doğrulanmamış bir kayıt bırakırsa aynı adresin sahibinin doğrulanmış kaydı "eski imza" sayılıp reddedilir. Uygulama bu 409 hatasını tekrar denemiyor.
- **Sorun 3, isim işgali:** Doğrulanmamış bir kayıt, gerçek bir ismi bir saatliğine tutabiliyor ve süre dolunca yenilenebiliyor. Doğrulanmış gerçek üye bu ismi alamıyor.
- **Öneri:**
  - Gelecek tarih sapmasını 30 saniyeyle sınırla.
  - Doğrulanmış imza, aynı adresin doğrulanmamış kaydını her zaman geçsin.
  - Doğrulanmış kayıtları zincirde üyelik ya da katılma isteği olan adreslerle sınırla.
  - Zincirde karşılığı olmayan işgalci kaydını sil.

### A-4. İmza kontrolünde geçici RPC hatası "geçersiz imza" sayılıyor (Orta, erişilebilirlik)

- **Kaynak:** R8-SEC-02d. Doğruladım.
- **Yer:** `metadata/verify.ts:66-68`.
- **Sorun:** `is_valid_signature` çağrısı ağ hatası verirse sonuç "geçersiz" (401) oluyor ve uygulamanın arka plandaki yeniden doğrulaması duruyor. Güvenlik açığı değil, ama gerçek kullanıcıyı yanlışlıkla reddediyor.
- **Öneri:** Ağ hatasında 503 dön ve tekrar dene. Gerçek ret ile geçici hatayı ayır.

### A-5. Asıl XSS koruması hâlâ sadece raporlama modunda (Orta-Düşük)

- **Kaynak:** V2-MED-04. Doğruladım.
- **Yer:** `app/src/lib/securityHeaders.ts:12-35`, `netlify.toml`.
- **Sorun:** Zorunlu CSP sadece `frame-ancestors`, `base-uri` ve `object-src` içeriyor. Script ve bağlantı kuralları yalnızca raporlama modunda çalışıyor ve raporların gideceği bir adres de tanımlı değil. Üretim politikasında `http://127.0.0.1:5050` (yerel devnet) izni de var. Script kuralı `'unsafe-inline'` içerdiği için zorunlu yapıldığında bile koruması sınırlı kalır.
- **Öneri:** Telefonda passkey testi geçtikten sonra CSP'yi nonce ile zorunlu yap. Yerel adresi üretim politikasından çıkar.

### A-6. İstatistik sayfası her yenilemede çok sayıda RPC çağrısı yapıyor (Orta-Düşük)

- **Kaynak:** V2-MED-02 ve R8-SEC-02c. Doğruladım.
- **Yer:** `stats.ts`.
- **Sorun:** Her yenilemede 200 kasaya kadar ayrı olay taraması yapılıyor, önbellek sadece o sunucu kopyasının belleğinde tutuluyor. Kasa sayısı artınca yavaşlar ve RPC sınırına takılabilir. Kesin eşik ölçülmedi; raporlar 10 ve 60 saniyelik farklı Netlify sınırlarından söz ediyor.
- **Ayrıca:** "Ödeme" sayısına borç mahsubunun ürettiği `ArrearsPaid` olayları da ekleniyor. Bunlar ayrı bir para transferi değil. Hibe dosyasında sayının tanımını net yaz.
- **Öneri:** Önbelleği Redis'e taşı ve tarama aralığını sabitle.

### A-7. Oturum ve başlatma düğmesi hataları (Orta, kullanım)

- **Kaynak:** V2-UX-01 ve R8-BUG-02c/d. Oturum sınırını (4 kasa) ben doğruladım, ekran davranışını çapraz doğrulama raporu doğrulamış.
- **Sorun 1:** Beşinci çemberde oturum yenilemesi gerekirse ana ekran ve kuruluş paneli bunu yakalamıyor. Kullanıcı yönlendirici bir düğme yerine anlamsız "UNKNOWN" hatası görüyor.
- **Sorun 2:** İlk ödeme tarihine 24 saatten az kaldığında uyarı çıkıyor, ama "Başlat" düğmesi hâlâ tıklanabilir. Basılınca işlem zincirde reddediliyor.
- **Öneri:** Oturum hatasında "Oturumu yenile" düğmesi göster. Başlat düğmesini zaman aralığına bağla.

### A-8. Paymaster'da hesap başına kota ve zaman aşımı yok (pasif)

- **Kaynak:** N-1 ve V2-MED-03. Doğruladım.
- **Sorun:**
  - Politika `user_address` alanını ayrıştırıyor ama hiçbir sayaçta kullanmıyor; tek sınır IP bazlı.
  - Yukarı akışa giden `fetch` çağrısında zaman aşımı yok.
  - Cevaplarda `no-store` başlığı yok.

- **Durum:** Bu vekil bugün hiçbir cüzdan tarafından kullanılmıyor (F-1). Anahtar girilmeden önce düzeltilmeli.

### A-9. Doğrulanması gerekenler (canlı test)

- **N-2:** Netlify edge fonksiyonu atlanırsa ülke ve IP başlıkları taklit edilebilir mi? Canlı sitede iki deneme yapılmalı. Kalıcı çözüm: edge'in yazdığı başlığı HMAC ile imzalamak.
- **R8-BUG-02a:** Oluşturma sayfasında "tekrar dene" düğmesi zaten gönderilmiş katılma isteğini yeniden gönderip takılabiliyor. Ben doğrulamadım, raporlar tutarlı.
- **Gassız akış:** Cartridge'in Sepolia'da bu kontratların işlemlerini gerçekten ücretsiz karşılayıp karşılamadığı. Çember kurma, katılma, ödeme ve test USDC alma telefonla denenmeli.

### Düşük ve operasyonel

- **npm audit:** 13 yüksek uyarı, hepsi tek bir kökten (`zod`) Cartridge üzerinden geliyor. Sadece tarayıcı tarafında; upstream düzeltmesi bekleniyor.
- **GitHub PAT:** Raporlardan biri sohbete GitHub erişim anahtarı (PAT) yapıştırıldığını söylüyor. Bunu koddan doğrulayamam. Yapıştırdıysan **GitHub → Settings → Developer settings → Personal access tokens** bölümünden hemen iptal et.
- **Commit e-postası:** Git geçmişinde yerel bilgisayar adını içeren bir commit e-postası görünüyor. Düşük risk.

## 3. Fazla olanlar

Bunlar hata değil, ama gereksiz karmaşıklık, bakım yükü ve saldırı yüzeyi demek.

### F-1. Kullanılmayan AVNU paymaster sunucusu (~1.400 satır ve testleri)

`starkzap@4.0.1` paketinin kaynağını indirip okudum. `connectCartridge()`, kurulumda verilen `paymaster.nodeUrl` ayarını Cartridge cüzdanına **hiç aktarmıyor** (`dist/src/sdk.js:317-337`). Cartridge işlemleri kendi `executePaymasterTransaction` yolundan gönderiyor. Uygulamanın tek gerçek cüzdanı Cartridge olduğuna göre `/api/paymaster` bugün hiçbir kullanıcı tarafından çağrılmıyor.

R7'de bu vekile çok emek harcandı ve doğru yapıldı. Ama bugün işe yaramıyor, sadece bakım yükü ve saldırı yüzeyi oluşturuyor.

**Öneri:** Anahtarı girme ve vekilin geliştirmesini dondur. E-posta cüzdanı gibi Cartridge dışı bir cüzdan eklendiğinde hesap başına kotayla birlikte aç, ya da o güne kadar kaldır.

### F-2. İki ayrı barındırma desteği (Vercel ve Netlify)

Netlify ana yayın yolu olarak seçildi, ama ülke engeli ve IP mantığının Vercel dalı 8 dosyada duruyor. İki platformu desteklemek iki kat test, iki kat saldırı yüzeyi ve kafa karıştıran dokümanlar demek. **Öneri:** Vercel dalını kaldır.

### F-3. Doküman yığını

`docs/` altında 80 Markdown dosyası ve yaklaşık **138.000 kelime** var: 30 inceleme raporu, 36 not. Bir hibe jürisi bunu okuyamaz. Önemli bilgi gürültünün içinde kaybolur ve iç süreç ayrıntıları dışarı açılır.

**Öneri:** Kök dizinde sadece README, `CONTRACT_INTERFACE`, `DEPLOY`, `GRANT_DRAFT`, `SECURITY` ve `LEGAL_QUESTIONS` kalsın. Yapay zekâ inceleme kayıtları `docs/archive/` altına taşınsın. Kısa bir `SECURITY.md` hazırlansın: güven modeli, bilinen riskler ve "dış denetim yok" bilgisi.

### F-4. Büyük demo ve taklit (mock) katmanı

`mock.ts` 1.241 satır, buna demo ve video scriptleri ekleniyor. Demo için faydalı, ama üretim derlemesinde tamamen kapalı olduğundan emin ol: `ALLOW_MOCK_IN_PRODUCTION` ayarlanmamalı ve üretim kodu bu modüle bağımlı olmamalı.

**Fazla olmayanlar:** 13.000 satırlık test kodu (kaynak kod 16.000 satır) sağlıklı bir oran. İstatistik sayfası da hibe kanıtı için faydalı; sadece ucuzlatılmalı (A-6).

## 4. StarkWare'in isteyip yapılmayanlar

| RFP isteği | Durum | Not |
|---|---|---|
| Parayı organizatörün kontrol ettiği kasa | Farklı yorum | Kasayı kimse kontrol etmiyor, sadece kurallar işliyor. Hibe taslağında açıklanmış; avukata sorulmalı |
| Tarihe kadar kilitli birikim modu (düğün, tatil, bayram) | **Yok** | Sadece `PLAN.md`'de geçiyor. Yeni bir kasa kontratı gerektirir |
| E-posta ile giriş | **Yok** | Arayüzde "yakında" yazıyor |
| Lisanslı para şirketleriyle dönüşüm ve kimlik kontrolü | **Yok** | Sadece araştırma dokümanı var |
| İlk koridorlar (İngiltere-Pakistan, Körfez-Filipinler) | **Yok** | Uygulamada sadece `en.json` var; dil ve para giriş-çıkışı yok |
| İsteğe bağlı gizlilik (STRK20) | **Yok** | Starkzap'te gizlilik modülü var ama kullanılmıyor |
| Mevcut çember şirketleri için beyaz etiketli altyapı | **Yok** | SDK veya API yok |
| Kripto gibi görünmeyen bir uygulama | Kısmen | Kısa adresler, mUSDC ve test faucet'i görünüyor. Adres göstermek isim taklidine karşı gerekli bir ödünleşim |
| Döngü kapanınca otomatik ödeme | Kısmen | Son ödeyenin işlemi potu da gönderiyor, ama kısmi turları kapatacak bir keeper yok |
| Sadece davetle | Kısmen | Uygulama düzeyinde tam. Zincirde katılma isteği herkese açık; organizatör imzalı (SRC-6) davet yok |
| Lisans gerektiren ülkeleri engelle | Kısmen | IP ile engelleniyor; kontratlara doğrudan erişim açık |
| Yedi "yasal kalma" kuralı | **Tam** | Para tutulmuyor, ücret sabit, sırayı grup belirliyor, sadece davet, teklif yok, faiz yok, ülke engeli var |
| Kurallar zincirde (takvim, sıra, geç ödeme, çıkış) | **Tam** | Çıkış ekranında A-1 düzeltilmeli |
| Passkey ile giriş, seed phrase yok, işlem ücreti yok | **Büyük ölçüde** | Gassız akış telefonla doğrulanmalı |

**StarkWare için en değerli üç ekleme:**

1. **Tarih kilitli birikim modu.** RFP'de açıkça isteniyor ve "potu alıp kaçma" riski yok. Yeni bir kontrat olduğu için Sepolia 2. tur bittikten sonra (8 Aralık) ve ayrı bir incelemeyle yapılmalı.
2. **Bir koridor dili ve "nasıl para yüklerim" rehberi.** Örneğin Urduca ya da Tagalogca.
3. **STRK20 gizliliği için küçük bir deneme.** Örneğin gizli bakiyeyle katkı. StarkWare'in STRK20 ekibiyle görüşmede en çok işe yarayacak şey bu.

## 5. Dört rapor hakkında görüşüm

| Rapor | Doğru olanlar | Abartılı veya eksik olanlar |
|---|---|---|
| Gemini v2 | R7 düzeltmelerinin tespiti, V2-MED-01..04 ve UX-01 | "Repo artık public" (GitHub API'ye göre şu an gizli). 9,0 / 8,3 gibi puanlar süs. Çıkış hatasını (A-1) kaçırmış |
| Antigravity R8 | **En değerlisi.** R8-BUG-01 (çıkış) ve R8-BUG-02b (Cartridge paymaster'ı kullanmıyor) doğrulandı; R8-SEC-01 ve 02 de doğru | Netlify zaman aşımı eşikleri ölçülmemiş. "Tam kapandı" gibi hükümler kodun kanıtladığından geniş |
| `0a381e0` kod denetimi (N-1..N-4) | Ölçülü ve doğru. N-1 (hesap kotası) ve N-2 (edge başlık taklidi) önemli | N-1, vekil kullanılmadığı için şimdilik pasif (F-1) |
| Çapraz doğrulama | Ölçülü. "7/7 tam uyum" ve "otomatik ödeme" ifadelerini daraltma önerisi yerinde | — |

## 6. Öncelik sırası

**Canlıya almadan önce**

1. A-1: Çıkış hesabı kontratla aynı formüle getirilsin, ek süre senaryosu test edilsin.
2. A-2: `is_pending` sorguları sınırlansın ve parçalara bölünsün.
3. A-3: İsim kayıtları zincir üyeliğine bağlansın, gelecek tarih sapması 30 saniye olsun, doğrulanmış imza her zaman öncelikli olsun.
4. A-4: İmza kontrolündeki RPC hatası 503 dönsün.
5. Telefonla Cartridge testi: çember kurma, katılma, ödeme ve test USDC. Gassız gerçekten çalışıyor mu?
6. Sepolia 2. turu bitir (30 Kasım 08:42 ile 8 Aralık 08:42 arası, İstanbul saati).
7. GitHub PAT yapıştırdıysan iptal et. Repoyu public yapacağın gün hibe taslağındaki "private today" satırını güncelle.

**Hibe başvurusundan önce**

8. A-7 oturum ve başlat düğmesi düzeltmeleri.
9. A-5 zorunlu CSP; yerel adres üretimden çıkarılsın.
10. A-6 istatistik önbelleği Redis'e taşınsın, sayı tanımları netleşsin.
11. Sadeleştirme: paymaster vekili dondurulsun (F-1), Vercel dalı kaldırılsın (F-2), dokümanlar arşivlensin ve `SECURITY.md` yazılsın (F-3).
12. Canlı Netlify linki ve demo videosu hazırlansın, `[OWNER]` alanları doldurulsun.

**StarkWare için (hibe sonrası veya hibe planında)**

13. Tarih kilitli birikim modu (yeni kontrat, ayrı inceleme).
14. Bir koridor dili ve para yükleme rehberi.
15. Organizatör imzalı tek kullanımlık davet (SRC-6) ve basit bir keeper.
16. STRK20 gizlilik denemesi.
17. Mainnet öncesi dış, insan tarafından yapılan güvenlik denetimi ve avukat görüşü.

---

*Bu salt okuma ile yapılmış bir kod incelemesidir ve resmî bir güvenlik denetimi yerine geçmez. Satır numaraları `0a381e0` commit'ine göredir.*
