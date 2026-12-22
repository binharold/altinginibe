> Bu dosya `docs/MORNING.md` dosyasının eski sürümüdür; geçmiş kayıt için saklanmıştır. Güncel rehber: [MORNING.md](../MORNING.md).

# Sabah notu · 22 Aralık 2026, sabah (22 Aralık akşamı arşivlendi)

## 20–22 Aralık: ikinci otonom çalışma

- **Kurallar:** Her iş ayrı bir PR olarak açıldı; 22 Aralık'ta sizin isteğinizle hepsi `main`'e birleştirildi (aşağıda). Mainnet, gerçek para veya özel anahtar kullanılmadı. Kontratlara (`contracts/`) **dokunulmadı**, yani bağımsız inceleme gerektiren bir değişiklik yok.
- **Kesintiler:** 20 Aralık 15:00–18:20 UTC arasında kullanım sınırı yüzünden ajanlar durdu. 20 Aralık akşamı sizin isteğinizle durduruldu; 22 Aralık'ta kalan iki düzeltme (#72, #73) bitirildi.
- **Önceki ajanların işi:** "bitti" denilen şeyler koddan tekrar kontrol edildi. Bulunan hatalar aşağıdaki tabloda. Kontrat, STRK20 sabitleri ve RFP kanıtlarında yanlış atıflar dışında hata çıkmadı.

### PR'lar (22 Aralık'ta hepsi `main`'e birleştirildi)

| PR | Ne düzeltiyor / temizliyor | Kendi dalında yerel test |
|---|---|---|
| [#64](https://github.com/binharold/altinginibe/pull/64) | **Bağımlılık uyarıları.** Büyük sürüm atlamadan güncellendi: `cdp-sdk` 1.65, `semver`, `cross-spawn`, `minimatch`. `npm audit --omit=dev` 12 → 11 uyarı; kalan uyarıların hepsi tek bir sorun: Reown cüzdan kütüphanesinin sabitlediği eski `zod`. O da ancak büyük sürüm atlamayla düzelir. **Kontrol edildi:** derlenen uygulamada `zod` veya `@reown` kodu hiç yok, yani bu paket kullanıcıya ulaşmıyor. Kullanılmayan bağımlılık bulunmadı. | `verify.sh` OK (1515 test), `browser` OK |
| [#65](https://github.com/binharold/altinginibe/pull/65) | **STRK20 ve RFP tekrar kontrolü.** STRK20 ağ/sınıf sabitleri ve gizli adres türetmesi artık tam değerleriyle test ediliyor; RFP'nin 7 kırmızı çizgisi için yeni koruma testi (`rfpRedLineGuards.test.ts`). `RFP_EVIDENCE.md`'de yanlış dosya/satır atıfları düzeltildi. STRK20 kodunda hata bulunmadı; gizli mod varsayılan kapalı, otomatik normal cüzdana geçiş yok. | `verify.sh` OK (1518), `browser` OK |
| [#66](https://github.com/binharold/altinginibe/pull/66) | **V2 davet sistemi eksikleri.** Organizatör imzaladığı davetleri ve durumlarını görüyor (liste sadece kendi cihazında); "tüm davetleri iptal et"; süresi dolan için "yeni davet imzala". Katılma sayfası bileti isim sormadan önce kontrol ediyor (süresi dolmuş, iptal, başka hesaba ait, reddedilmiş) ve davetliye kendi adresini kopyalama düğmesi gösteriyor. Reddedilen hesap imzadan önce durduruluyor; "reddetmek kalıcıdır" notu eklendi. Yeni tarayıcı testi (V2 fabrikasıyla). | `verify.sh` OK (1527), `browser` OK (11 + 5 + 1) |
| [#67](https://github.com/binharold/altinginibe/pull/67) | **Kararsız iki test.** `keeper` testi yük altında 5 saniye sınırına takılıyordu (`main`'de 6 çalıştırmanın 3'ünde kaldı; düzeltmeden sonra 4/4 geçti). STRK20 servis testinde bir testin bekleme kayıtları diğerine sızıyordu (CI'da görüldü, yerelde tekrarlanamadı; her test artık kendi listesini tutuyor). Hiçbir test gevşetilmedi. | `verify.sh` OK, CI yeşil |
| [#68](https://github.com/binharold/altinginibe/pull/68) | **Yayın hazırlığı.** Hata: `ALLOW_MOCK_IN_PRODUCTION=1` ile kurulan deneme sitesi tarayıcıda çöküyordu; düzeltildi. `DEPLOY.md` artık bütün ortam değişkenlerini listeliyor ve bunu bir test kontrol ediyor (kodda okunan her değişken belgede var; hiçbir gizli değer `NEXT_PUBLIC_` değil). README, PLAN ve WHITE_LABEL'daki eski bilgiler düzeltildi; iki eski Netlify notu arşive taşındı (silinmedi). | `verify.sh` OK (1521), `browser` OK |
| [#69](https://github.com/binharold/altinginibe/pull/69) | **Mobil kullanım.** Katıl düğmesine iki kez basılınca ikinci istek gidiyordu; birikim modunda "Çemberden ayrıl"a hızlı çift dokunuş çemberden çıkarıyordu; onay pencerelerinde odak kayboluyor, Escape çalışmıyordu; Haftalık/Aylık seçimi sadece renkle belli oluyordu; dil seçici 30 px'ti (artık 44 px). Davet ve çember sayfaları arama motorlarına "indeksleme" diyor (`noindex`). 375/390/1280 px ve sağdan sola (Urduca) kontrol edildi. | `verify.sh` OK (1514), `browser` OK (14 + 5) |
| [#70](https://github.com/binharold/altinginibe/pull/70) | **Temizlik.** Hiçbir yerde kullanılmayan 9 dışa aktarım silindi; iki kopya yardımcı (`KeyedSerialQueue`, sınırlı önbellek) tek dosyaya alındı. Net −43 satır. Hiçbir test silinmedi veya değiştirilmedi. | `verify.sh` OK (1513), `browser` OK |
| [#72](https://github.com/binharold/altinginibe/pull/72) | **Performans.** Cüzdan kütüphaneleri (starknet.js, Cartridge) her sayfanın başında yükleniyordu, engellenen ülkeden gelen ziyaretçinin gördüğü `/blocked` sayfası dahil. Artık ayrı parça olarak yükleniyor. Chromium'da, Sepolia ayarlı üretim derlemesinde ölçüldü: `/blocked` 971 → 521 KiB JavaScript (−%46). Bedeli: diğer sayfalar 10–20 KiB (%1–2) büyüdü. Bunu geri getirecek bir değişikliği yakalayan yeni test eklendi. | `verify.sh` OK (1514), `browser` OK (11 + 5) |
| [#73](https://github.com/binharold/altinginibe/pull/73) | **Çevrimdışı sayfa.** Sadece İngilizce ve stilsiz düğmeliydi. Artık uygulamanın dilini (Tagalogca, Urduca sağdan sola) izliyor, "Try again" düğmesi 44 px. Güvenlik politikası yine sadece kendi betiğine ve stiline izin veriyor (`unsafe-inline` yok). Chromium'da elle denendi. | `verify.sh` OK (1516), `browser` OK (11 + 5) |

### Hepsi birlikte test edildi (yerel, devnet)

- Önce yerelde, deneme amaçlı: #64–#69 `main` üzerine sırayla birleştirildi. Tek çakışma `DECISIONS.md` sonundaki satırlardı (iki taraf da korundu), birleştirme sırası önemli değil.
  - `verify.sh`: **RESULT OK**. 114 kontrat testi; 115 dosyada 1543 uygulama testi; lint, tip kontrolü, build.
  - `verify.sh browser`: **RESULT OK**. 14 genel + 5 gizli mod + 1 V2 davet tarayıcı testi.
- #70 de eklenince (yedi PR birlikte): `verify.sh` **RESULT OK** (114 kontrat, 1543 uygulama testi), `verify.sh browser` **RESULT OK** (14 + 5 + 1).
- **Son kontrol, 22 Aralık (dokuz PR birlikte: #64–#70, #72, #73):** `verify.sh` **RESULT OK** (114 kontrat testi; 117 dosyada 1547 uygulama testi; lint, tip kontrolü, build), `verify.sh browser` **RESULT OK** (14 genel + 5 gizli mod + 1 V2 davet). Tek çakışma yine `DECISIONS.md` sonundaki satırlardı.
- **Yapılmadı:** gerçek cüzdan, gerçek passkey, telefon, Sepolia veya Netlify üzerinde test. Bunlar aşağıda sizin listenizde.

### Kalan işler (bilerek yapılmadı)

- **`zod` uyarısı** (#64): kökten çözüm Reown/AppKit büyük sürüm güncellemesi ve gerçek cüzdan testi ister. Derlenen uygulamaya girmediği kontrol edildi.
- **Ana sayfalardaki JavaScript** (~1 MB, sıkıştırılmadan): çoğu starknet.js ve Cartridge. Giriş yapılan sayfalarda bunlar gerçekten gerekiyor; daha fazla küçültmek büyük bir yeniden yapılanma ister.
- **Bazı 34 px düğmeler** (yenile, kaldır) duruyor; erişilebilirlik alt sınırı olan 24 px'in üstünde.
- **`scripts/ci/github-ci.yml`** artık `.github/workflows/ci.yml` ile birebir aynı. `enable-ci.sh` ve AGENTS.md ona bağlı; silmek sizin kararınız.
- **Sadece testlerde çağrılan bazı yardımcı fonksiyonlar** kuralları belgeledikleri için silinmedi (#70 gövdesinde liste).
- **#70'in `DECISIONS.md` satırı:** bütün açık PR'lar o dosyaya dokunduğu için eklenmedi; hazır satır PR gövdesinde.

### Son değerlendirme (22 Aralık)

- **RFP kırmızı çizgileri:** emanet yok, admin anahtarı yok, sabit ücret, grubun onayladığı sabit ödeme sırası, sadece davetle katılım, açık artırma yok, faiz/getiri yok, IN/GH/ZA engeli. Hepsi kodda var ve her birini koruyan test var (#65 ile her biri tek tek yeniden doğrulandı). Kontratlarda değişiklik yapılmadı.
- **Kodla yapılabilecek bildiğim bir hata kalmadı.** Bu dokuz PR birleşince kodla çözülebilen eksikler kapanmış oluyor.
- **Yayına çıkmadan önce kodla çözülemeyecek olanlar:** gerçek cüzdan, passkey ve telefon testleri, V2'nin Sepolia kurulumu, Netlify kurulumu, avukat ve dış güvenlik denetimi. Bunları sizin yapmanız gerekiyor (aşağıda). Admin anahtarı olmadığı için kontrat hataları geri alınamaz; dış denetim olmadan mainnet'e çıkılmamalı.

### Sizin yapmanız gerekenler (bu çalışmadan)

1. **PR'lar birleştirildi (22 Aralık, sizin isteğinizle):** #67, #64, #65, #68, #70, #66, #69, #72, #73 ve rapor #71 bu sırayla `main`'e birleştirildi. Tek çakışma `DECISIONS.md` sonundaki satırlardı (iki taraf da korundu). `main`'deki kod, birlikte test edilen sürümle birebir aynı; `main`'de GitHub CI yeşil (kontrat, uygulama, betikler). Sizin bir şey yapmanız gerekmiyor.
2. **V2 davetleri gerçek passkey ile:** Cartridge passkey imzası 128 alana sığıyor mu, organizatör hesabı `'VALID'` döndürüyor mu? Sonra V2'yi Sepolia'ya kurmak için ajana: "V2'yi Sepolia'ya kur".
3. **STRK20 gizli mod, gerçek Ready veya Xverse ile** (aşağıda 6. madde). Kod tarafında hata bulunmadı ama gerçek cüzdanla hiç denenmedi.
4. **Netlify + Upstash kurulumu** (aşağıda "Sizin yapmanız gerekenler" 1. madde; ayrıntılar #68 ile güncellenen [DEPLOY.md](../DEPLOY.md)). Değişken eklemeden yapılan ilk yayında her sayfa 500 hatası verir; bu normal, değişkenleri girip tekrar yayınlayın.
5. **VPN ile ülke engeli** (IN/GH/ZA), **telefonda passkey testi**, **birikim kasası `--resume`** (kilit 3 Aralık'ta açıldı, hâlâ çalıştırılmadı), **avukat**, **dış güvenlik denetimi** ve **hibe alanları**: aşağıdaki listeler hâlâ geçerli.

# Sabah notu · 20 Aralık 2026 (gece çalışması, arşivlendi 20 Aralık akşamı)

## 19–20 Aralık gecesi: otonom çalışma (00:19 → ~10:19 UTC)

- **Ne yapıldı:** STRK20 gizli mod, RFP kanıtları, sunucu güvenliği ve test altyapısı üzerinde ayrı dallarda paralel çalışıldı. Mainnet yok, gerçek para veya özel anahtar kullanılmadı.
- **Birleştirildi (20 Aralık, sizin isteğinizle):** #54, #57, #53, #58, #55, #56, #59, #51, #61 ve #60 bu sırayla `main`'e birleştirildi. Tek çakışma `DECISIONS.md` sonundaki satırlardı; iki taraf da korundu.
  - `main` (`3d0eb85`) üzerinde `verify.sh`: RESULT OK (114 kontrat testi, 110 dosyada 1495 uygulama testi).
  - `verify.sh browser`: RESULT OK (10 genel + 5 gizli mod testi). GitHub CI'daki üç kontrol de yeşil.
  - #52 (başka ajanın istatistik ve RPC önbelleği işi) incelendi; iki sorun düzeltilip birleştirildi (`main` `19dbe84`, CI yeşil).
  - İki küçük sorun [#63](https://github.com/binharold/altinginibe/pull/63) ile düzeltildi (aşağıda 5. madde).
- **Kesinti:** gece kullanım sınırına takıldık. Ajanlar 07:40 UTC civarında kaldıkları yerden devam etti; o arada iş yapılmadı.
- **Önemli bulgu:** `main`'de özel mod (STRK20) tarayıcı testi zaten bozuktu.
  - Sebep uygulama değil, yerel test sunucusu (ödeme sırası hash'i). Düzeltme #54'te.
  - Ayrıca testlerin bazen ilk sayfada takılması, eski geliştirme önbelleğinden kaynaklanıyordu. Düzeltme #58'de.

### Bu gecenin PR'ları (hepsi birleştirildi)

| PR | Ne yapıyor | Yerel test sonucu |
|---|---|---|
| [#51](https://github.com/binharold/altinginibe/pull/51) | Telefonda davet, katılma ve passkey girişindeki çıkmazlar. `main` ile çakışma çözüldü. `/create` sayfasındaki saat dilimi "hydration" hatası da düzeltildi (yeni tarayıcı testiyle). | `verify.sh` OK (114 kontrat, 1435 uygulama testi) |
| [#53](https://github.com/binharold/altinginibe/pull/53) | Gizli cüzdan onayından sonra ağın tekrar kontrolü, kasa tutarının doğrulanması | `verify.sh` OK |
| [#54](https://github.com/binharold/altinginibe/pull/54) | Ready/Xverse hata kodları, 10 dakikalık bakiye izni, viewing key yedek rehberi, shield tutarı uyarısı. `main`'deki bozuk özel mod testini düzeltir. | `verify.sh` OK (1452 test), `browser` OK (5 + 2) |
| [#55](https://github.com/binharold/altinginibe/pull/55) | "Create"a tekrar basınca ikinci kasa açılmaması, gecikmiş ödemenin zincirden okunması, ülke listesinde yazım hatasında IN/GH/ZA'nın engelli kalması | `verify.sh` OK (1437 test) |
| [#56](https://github.com/binharold/altinginibe/pull/56) | Yeni tarayıcı testleri: kilitli birikim modu, gecikme, borç, çıkış kuralları, ödeme ayı, admin/upgrade/sweep olmadığı. RFP kanıt tablosu (`docs/RFP_EVIDENCE.md`). | `verify.sh` OK; `browser`: 8/8 genel test geçti |
| [#57](https://github.com/binharold/altinginibe/pull/57) | Gizli üyenin gecikmiş ödemesi, çıkışı, başkasının kapattığı turun potu. Hata düzeltmesi: gizli üyeye yapılan borç ödemesi "Refresh"te görünmüyordu. **#54'ün üzerine kurulu.** | `verify.sh` OK (1453 test), `browser` OK (5 + 4) |
| [#58](https://github.com/binharold/altinginibe/pull/58) | Özel mod tarayıcı testleri temiz geliştirme önbelleğiyle başlıyor (ilk sayfada sonsuz yenileme sorunu) | #54 + #56 ile birlikte `browser` OK (8 + 2) |
| [#61](https://github.com/binharold/altinginibe/pull/61) | Yüklü uygulamanın çevrimdışı sayfasına "Try again" düğmesi; internet gelince sayfa kendini yeniliyor (davet linkindeki `#t=` bilet kısmı korunuyor) | `verify.sh` OK; Chromium'da elle denendi |
| [#52](https://github.com/binharold/altinginibe/pull/52) | (başka ajanın işi) İstatistik sayfası yalnız yeni blokları tarıyor; değişmeyen zincir bilgileri sınırlı önbellekte. İncelemede düzeltildi: gizli ödeme, kasa okunamazsa yine reddediliyor; istatistikte bir olay iki kez sayılamıyor. | `verify.sh` OK (1511 test), `browser` OK (10 + 5) |
| [#59](https://github.com/binharold/altinginibe/pull/59) | Ana ekran hataları: çember olmayan bir link artık "çember bulunamadı" diyor (önceden "henüz çemberiniz yok" çıkıyordu); sıra okuma sırasında değişirse bir kez daha okunuyor; internet geri gelince ekran kendini yeniliyor. Sayfa boyutları ölçüldü (değişiklik yok). | 1431 uygulama testi geçti; bir betik testi (`interrupt-INT`) yük altında bir kez kaldı, tek başına 22/22 geçti; `browser`: 5/5 genel test |

### Gerçek cüzdan veya sizin müdahaleniz gerektirenler

1. **STRK20 gizli mod, gerçek Ready veya Xverse ile (Sepolia):** [STRK20_PRIVATE_MODE.md](../STRK20_PRIVATE_MODE.md) 7. bölüm ve 7.1 listesi. Özellikle şunlar:
   - cüzdan 10 dakikalık bakiye iznine uyuyor mu;
   - hangi hata kodunu döndürüyor;
   - test USDC'yi shield ediyor mu;
   - `pay_arrears`, `leave` ve potun özel bakiyeye dönüşü gerçek gizli hesapla çalışıyor mu;
   - yetersiz shield edilmiş STRK'de 119 hatası geliyor mu;
   - hesap değiştirme olayları nasıl işleniyor.
2. **Telefonda passkey ve gas'sız ödeme testi** (Netlify kurulduktan sonra; aşağıdaki eski listede 4. ve 5. madde).
3. **Ülke engeli:** Netlify önizlemesinde VPN ile IN/GH/ZA'dan deneyin.
   - Bilinmeyen konumlarda Netlify'ın hangi ülke kodunu gönderdiği (ör. `XX`) bilinmiyor; şu an izinli sayılıyor (#55, N-4).
4. **Karar sizde:** çember bilgileri (isimler, üye adresleri) Redis'te süresiz kalıyor, çember bittikten sonra bile. Ne kadar tutulacağına avukatla karar verin ([LEGAL_QUESTIONS.md](../LEGAL_QUESTIONS.md) 8. soru; #55, N-3).
5. **Bilinen küçük sorunlar, [#63](https://github.com/binharold/altinginibe/pull/63) ile düzeltildi:**
   - ana ekranda giriş yapınca çember artık yeniden okunmuyor (devnet'te hesap değişince kasaya 50 okuma gidiyordu, şimdi 0);
   - gizli üye çıkıp hemen sayfadan ayrılsa bile tekrar katılınca yeni ismi kaydediliyor.
   - `verify.sh` OK (1513 test), `browser` OK (11 genel + 5 gizli mod testi). Yeni testler eski kodda kalıyor, yenisinde geçiyor.

### Test sonuçları (bu gece, yerel; Sepolia'da işlem yapılmadı)

- **Her PR'da:** `scripts/verify.sh` RESULT OK. 114 kontrat testi geçti. Uygulama testleri PR'a göre 1423–1453.
- **Tarayıcı:** #54 + #56 + #58 birlikte 8 genel + 2 gizli mod testi geçti. #57 kendi dalında 5 genel + 4 gizli mod testi geçti.
- **Hepsi birlikte:** bu sırayla yerelde birleştirildi (#52 sonradan, ayrıca); tek çakışma `DECISIONS.md` sonundaki satırlardı.
  - `verify.sh`: RESULT OK (114 kontrat testi, 110 dosyada 1495 uygulama testi).
  - `verify.sh browser`: RESULT OK (10 genel + 5 gizli mod tarayıcı testi, hepsi geçti).
- **Bağımlılıklar:** `npm audit` cüzdan kütüphanelerinin (Cartridge, Reown, Coinbase) alt paketlerinde 10 yüksek, 2 orta uyarı gösteriyor (zod, semver). Bunlar doğrudan bağımlılığımız değil. Güncellemek gerçek cüzdan testi gerektirdiği için dokunulmadı (daha önce de biliniyordu).

# Sabah notu · 30 Kasım 2026 (R8 bitti)

Bu dosya sizin tek rehberiniz. Teknik bilgi gerekmez: komutları olduğu gibi kopyalayıp yapıştırın.
Komutlar **Terminal** uygulamasında çalışır (Mac'te: `Cmd + Boşluk` → "Terminal" yazın → Enter).

## R8 bitti (ikinci inceleme raporunuz)

Raporunuzdaki ([reviews/R8-owner-review.tr.md](../reviews/R8-owner-review.tr.md)) istediğiniz maddeler önce koddan kontrol edildi, sonra düzeltildi. Her maddenin durumu İngilizce olarak [reviews/R8-owner-review-response.md](../reviews/R8-owner-review-response.md) dosyasında. Kontratlara (`contracts/`) **dokunulmadı**. Bütün R8 işi (1.-5. tur) `main`'e birleştirildi (aşağıda "Son adım").

**Son adım (bu gece):**

- R8'in bütün dalları `main`'e **çakışmasız** birleştirildi. Son tur dalı (`5-1`) öncekilerin hepsini zaten içeriyordu; `5-2` sadece bir rapor dosyası ekledi ([reviews/R8-round5-clock-scan.md](../reviews/R8-round5-clock-scan.md)).
- Birleştirmeden sonra istediğiniz 5 madde koddan tek tek yeniden kontrol edildi (A-1, A-2, A-3, A-4, A-7). Hepsi kodda var. Paymaster vekili silinmedi; README notu duruyor.
- `main` üzerinde testler yeniden çalıştırıldı: **RESULT: OK** (76 kontrat testi, 53 dosyada 702 uygulama testi, lint, tip kontrolü, build, 22 CI betiği testi). Kontratlara (`contracts/`) dokunulmadı.
- Eskiden bazen başarısız olan test 20 kez çalıştırıldı: **20'si de geçti**. Bütün testler ileri tarihlerde (2 Şubat ve 1 Temmuz 2027) de çalıştırıldı: hepsi geçti.
- **GitHub durumu:** aşağıdaki "GitHub'a gönderim" satırına bakın.

**R8'de toplam ne düzeldi:**

- **Çıkış kuralları kontratla aynı:** Çıkış ekranı artık kontratın kullandığı saate (zincir saati) ve son tarihlere göre hesap yapıyor. Ek süre içinde bile borcu eksik göstermiyor; kontratın reddedeceği bir çıkışı "olur" diye göstermiyor. Onaydan hemen önce çember yeniden okunuyor.
- **Bekleyen istek okumaları sınırlı:** Katılma isteği sorguları 20'şerli parçalar hâlinde gidiyor ve toplam sayı sınırlı. Yüzlerce sahte istek sayfayı kilitleyemez; okunamayan istek olursa organizatör "liste eksik olabilir" uyarısı görüyor.
- **İmza saati en çok 30 saniye ileri:** Sunucu, en çok 30 saniye ileri tarihli imzayı kabul ediyor. Telefonun saati ileri olsa bile uygulama sunucunun saatini öğrenip imzayı ona göre atıyor.
- **Doğrulanmış isim, doğrulanmamışı geçer:** Doğrulanmış imza, aynı adresin doğrulanmamış kaydını her zaman geçiyor. Başka bir adresin doğrulanmamış kaydı da gerçek bir üyenin ismini tutamıyor. "Doğrulanmış" sadece organizatör, üye veya katılma isteği gönderen adreslere veriliyor.
- **Ağ hatası "geçersiz" sayılmıyor:** İmza kontrolünde ağ hatası olursa sunucu 503 ("sonra tekrar dene") diyor, kullanıcıyı "imza geçersiz" diye reddetmiyor; uygulama tekrar deniyor.
- **"Refresh session" (Oturumu yenile) düğmesi:** Oturumun yenilenmesi gerekirse bu düğme çıkıyor. Başarısız işlem kendiliğinden tekrar gönderilmiyor.
- **Başlat düğmesi 24 saat kuralı:** İlk ödeme tarihine 24 saatten az kaldıysa "Başlat" düğmesi kapalı ve nedeni yazıyor.
- **README paymaster notu:** "Şu an Cartridge kendi sponsorluğunu kullanıyor, `/api/paymaster` pasif" notu eklendi. Paymaster kodu silinmedi (mainnet ve STRK20 için duruyor).

**Son turda (5. tur) yapılanlar:**

- Bir test, telefonun gerçek saatine göre bazen (yaklaşık 3 denemede 1) başarısız oluyordu. Bekleme süresi artık uygulamanın kendi saatinden hesaplanıyor. Test arka arkaya 20 kez çalıştırıldı, 20'si de geçti.
- Çıkış testi gerçek tarihe bağlıydı ve 2027 Şubat'ta bozulacaktı. Tarih test içinde sabitlendi. Kilitli sıradaki üyenin çıkamadığını gösteren yeni bir test eklendi.
- Bütün testler ileri tarihlerde de çalıştırıldı (2 Ocak, 2 Şubat, 2 Mart ve 1 Temmuz 2027). Sadece bir test tarihe bağlıydı, o da düzeltildi. Şimdi dört tarihte de testlerin hepsi geçiyor. Ürün kodunda tarih hatası bulunmadı.
- Başka bir adres, katılmadan önce sizin ismini doğrulanmamış olarak kaptıysa, katılma artık durmuyor. Uygulama isim listesine bakıyor; ismi tutan herkes doğrulanmamışsa katılma isteğini gönderiyor, sonra doğrulanmış kayıt o sahte kaydı siliyor. İsim doğrulanmış biri tarafından tutuluyorsa veya liste okunamıyorsa, eskisi gibi "isim alınmış" hatası çıkıyor.
- Başka hesapların yaptığı 5 çapraz inceleme dosyası bu dala eklendi (`docs/reviews/R8-xreview-*.md`, `docs/reviews/R8-round3-xreview-*.md`).
- **Testler:** `scripts/verify.sh` sonucu `RESULT: OK`: 76 kontrat testi geçti (0 hata), 702 uygulama testi (53 dosya) geçti, lint, tip kontrolü, build ve CI betiği testleri (22) geçti. Her yeni test, düzeltme geri alınınca başarısız oluyor (kontrol edildi).
- **Not:** Demo modundaki örnek çemberin tarihleri sabit (1 Ocak, 1 Şubat, 1 Mart 2027). 1 Mart 2027'den sonra demoda bütün tarihler geçmiş görünür. Gerçek zincir modunu etkilemez; değiştirilmedi.
- **Dikkat:** "Doğrulanmış" rozeti gerçek kimlik değildir; sadece adresin bu çembere zincirde bağlı olduğunu gösterir. Sırayı onaylamadan önce üyeler birbirini tanımalı.

**Hâlâ açık (bu turda istenmedi):** "İsmimi doğrula" düğmesi; A-5 (tam CSP hâlâ "rapor" modunda); A-6 (istatistik önbelleği Redis'e taşınmadı); A-8 (paymaster kota/zaman aşımı; vekil pasif); F-2, F-3, F-4. Ayrıntı: yanıt dosyasının 2. bölümü.

**Küçük tarih notları (sadece test ve demo, para riski yok):** 5-2 raporu üç yerde ileride sorun çıkarabilecek sabit tarih buldu: demo modundaki bir başlatma testi (2027-04-05), Sepolia okuma testi (`e2e/sepolia-read.sepolia.ts`, sabit son tarihler) ve demo çemberinde 2 Şubat 2027'den sonra ödemelerin "geç" görünmesi. Gerçek zincir modunu etkilemiyor; bu turda istenmediği için değiştirilmedi.

**GitHub'a gönderim:** `main` GitHub'a gönderildi (zorla gönderim yok). GitHub'daki otomatik testler (CI) üç bölümde de **yeşil**, hiç uyarı yok: https://github.com/binharold/altinginibe/actions/runs/46310458662

## Sabah yapılacaklar

1. **Telefonda passkey testi (Sepolia):** Telefonda siteyi açın → **Sign in with passkey** → bir çember kurun → ikinci telefonla davet linkinden katılın → **Get test USDC** ile test USDC alın → ödeme yapın. Her adımda işlem ücreti (gas) istenmediğini kontrol edin. Ayrıca: oturum yenileme gerekirse **Refresh session** düğmesi çıkıyor mu ve ilk tarihe 24 saatten az kalan bir çemberde **Start** düğmesi kapalı mı, bakın. Ayrıntı: aşağıda "2. Telefonda passkey testi". Sonra ajana: "Passkey testini yaptım, sonuç şu: <ne gördünüz>."
2. **Netlify kurulumu ve başlık taklidi testi:** Netlify'ı kurun (aşağıda 3. madde). Sonra ajana "Netlify adresi şu: <adres>. N-2 için ülke ve IP başlığı taklidini iki kez dene" deyin. Ajan, sahte başlıklarla ülke engelinin atlatılamadığını kontrol eder.
3. **Avukat soruları:** [LEGAL_QUESTIONS.md](../LEGAL_QUESTIONS.md) dosyasındaki sorular (özellikle 5. bölüm: "kurallarla yönetilen kasa" ve ülke engeli). Aşağıda 4. madde.
4. **Dış insan güvenlik denetimi:** Bugüne kadar sadece yapay zeka hesapları birbirini çapraz inceledi. Mainnet'ten önce insan bir güvenlik firması kontratları denetlemeli (aşağıda 5. madde).
5. **Sepolia 2. tur:** 30 Kasım 08:42 ile 8 Aralık 08:42 (İstanbul saati) arasında `cd ~/Desktop/altinginibe && scripts/sepolia-e2e.sh --resume` çalıştırın veya ajana "Sepolia 2. turu bitir" deyin (aşağıda 1. madde).

Ayrıca (eskiden kalan): bir sohbete GitHub erişim anahtarı (PAT) yapıştırdıysanız https://github.com/settings/tokens adresinden iptal edin. Telefonun saati otomatik (ağdan) ayarlı kalsın.

## Önceki tur (R7: ilk denetim raporunuzun düzeltmeleri)

**Son adım (bu gece):** R7'nin bütün dalları `main`'e çakışmasız birleştirildi ve testler `main` üzerinde yeniden çalıştırıldı: **RESULT: OK**. Kontratlara (`contracts/`) yine dokunulmadı. GitHub'a gönderim ve CI sonucu aşağıda, "GitHub durumu" satırında.

Raporunuzdaki ([reviews/R7-owner-audit.tr.md](../reviews/R7-owner-audit.tr.md)) her bulgu önce koddan kontrol edildi. Her bulgunun durumu İngilizce olarak [reviews/R7-owner-audit-response.md](../reviews/R7-owner-audit-response.md) dosyasında. Kontratlara (`contracts/`) **hiç dokunulmadı**; Sepolia'daki kontratlar aynen duruyor.

- **Paymaster kapısı:** İşlem ücretini ödeyen servise (paymaster) artık kullanıcının gönderdiği ham istek gitmiyor. Sunucu isteği kontrol ediyor, sadece izin verilen çember işlemlerinden yeni bir istek kuruyor. Bilinmeyen alan veya izinsiz işlem (ör. başka yere token gönderme) reddediliyor.
- **Passkey oturumu:** Parmak izi/yüz ile giriş yaptığınızda oturum, cihazın bildiği bütün çemberleri (en çok 4) kapsıyor. Yeni çember kurunca veya katılınca oturum kendiliğinden yenileniyor.
- **Hız sınırları:** Çember bilgisi kaydeden ve paymaster adresleri, kişi (IP) ve çember başına sınırlı. Sınırlar Redis'te ortak tutuluyor; Redis yoksa sunucunun kendi belleğine düşüyor. İmza kontrolü ağ hatasında artık "kabul" değil "red" diyor. Doğrulanmamış isimlerin ayrı ve düşük bir sınırı var.
- **Güvenlik başlıkları:** Sitenin başka sitelerin içine gömülmesi engellendi; tarayıcı güvenlik ayarları (HSTS, nosniff, Referrer-Policy, Permissions-Policy) eklendi. Tam içerik politikası (CSP) passkey'i bozmasın diye şimdilik sadece "rapor" modunda. Ülke engeli muafiyeti sadece sitenin resim/dosya parçalarıyla sınırlandı.
- **Benzersiz isimler, rozetler, uyarılar:** Aynı çemberde aynı isim iki kez kullanılamıyor. Onay ekranlarında her ismin yanında kısa adres ve "Verified/Unverified" rozeti var. Onaydan önce "Bu kişiyi tanıyor musun?" uyarısı çıkıyor. Doğrulanmamış biri sıranın başındaysa ayrıca uyarı çıkıyor.
- **İsim doğrulama daha güvenli (son tur):** Bir çemberi sadece açmak artık asla imza istemiyor. Katıldıktan sonraki isim doğrulama arka planda çalışıyor; takılsa bile katılma işlemi tamamlanıyor. Bu sırada hesap değişirse yanlış hesapla imza atılmıyor.
- **Sıra düzenleme ve iptal:** Organizatör çember kurulma aşamasındayken ödeme sırasını yukarı/aşağı taşıyabiliyor, tarih seçebiliyor, yeniden önerebiliyor ve çemberi iptal edebiliyor.
- **Hatırlatmalar:** Ödeme için takvime ekleme dosyası (.ics) ve WhatsApp hatırlatma linki var.
- **"Get test USDC" düğmesi:** Sepolia test ağında sahte USDC almak için. Gerçek ağda (mainnet) asla görünmüyor.
- **İstatistik sayfası (`/stats`):** Zincirden okunan sadece toplam sayılar (çember, ödeme, ödenen pot, kasalardan çıkan USDC). Çember veya üye listesi yok. Aynı tura ait ikinci ödeme artık iki pot sayılmıyor. Veri gelmeden "Sepolia" yazmıyor. Sayfada bu sayıların ekibin ve herkesin test çemberlerini de içerdiği, yani kullanıcı sayısı değil "hareket sayısı" olduğu yazıyor.
- **Geçmiş taraması uyarısı:** Bir çemberde çok fazla olay birikirse uygulama bunu sessizce saklamıyor, "geçmiş eksik olabilir" uyarısı gösteriyor. Hatalı bir sunucu aynı sayfayı tekrar tekrar gönderirse istatistikler şişmiyor.
- **Dokümanlar:** Kişisel Mac yolları temizlendi, kök dizine MIT LICENSE eklendi. Hibe taslağındaki sayılar son testlerden yeniden alındı. "Independent review" ifadesi "farklı yapay zeka hesaplarının çapraz incelemesi; henüz dış insan denetimi yok" olarak düzeltildi. Kasanın kurallarla yönetilmesi tercihi ve riskler (T-1, T-3, T-4, T-6) anlatıldı. Avukat soruları eklendi.
- **Testlerin hepsi geçiyor:** 76 kontrat testi, 598 uygulama testi (45 dosya), CI betiği için 22 test. Sonuç: `RESULT: OK`. Her düzeltme kendi testiyle geldi; her düzeltme bir kez geri alınıp testin gerçekten hata yakaladığı kontrol edildi.
- **Birleştirmede ayrıca kontrol edildi:** Yasak listedeki gerçek (native) USDC adresi Circle'ın resmi adres tablosundakiyle birebir aynı. GitHub Actions'ın sabitlendiği dört commit kodu, resmi sürüm etiketleriyle birebir aynı.
- **Telefonda denenmedi.** Bu düzeltmeler kodda ve testlerde doğrulandı; gerçek telefonda ve canlı AVNU ile henüz denenmedi (aşağıda 2. madde).
- **GitHub durumu:** R7 işi `main`'e birleştirildi ve GitHub'a gönderildi (zorla gönderim yok). GitHub'daki otomatik testler (CI) üç bölümde de **yeşil**: https://github.com/binharold/altinginibe/actions/runs/46283328697. Orada görünen 2 küçük "kullanılmayan satır" uyarısı da temizlendi.
- Önceden bitenler hâlâ geçerli: kontratlar Sepolia test ağında kurulu ve 1. tur baştan sona denendi (para doğru kişiye gitti); GitHub CI açık ve yeşil (https://github.com/binharold/altinginibe/actions); Netlify desteği `main`'de; 2 dk 14 sn'lik demo videosu bilgisayarda: `demo-output/demo-final.mp4` (GitHub'a gönderilmez).

## Sizin yapmanız gerekenler

Her maddede tam komut veya link var.

### 1. Sepolia 2. turu bitirin · **hibe için gerekli** · ~2 dakika

Bu adım sadece belli bir aralıkta yapılabilir:

- **Açılış:** 30 Kasım 2026, 08:42 (İstanbul)
- **Son an:** 8 Aralık 2026, 08:42'den önce (İstanbul). Kaçarsa test baştan yapılmalı.

Bu saatten sonra bir ajana **"Sepolia 2. turu bitir"** demeniz yeterli. İsterseniz kendiniz de çalıştırabilirsiniz:

```bash
cd ~/Desktop/altinginibe && scripts/sepolia-e2e.sh --resume
```

- **Başarı:** son satırda `PASS sepolia-e2e --resume: phase Completed, vault balance 0` yazar.
- Erken çalıştırırsanız "Round 2 is not open yet" yazar ve hiçbir şey göndermez. Zararı yok, sonra tekrar deneyin.
- **Sonra ajana:** "Sepolia 2. tur bitti, sonucu STATUS'a ve hibe taslağına yaz."

### 2. Telefonda passkey testi · ~20 dakika · Netlify'dan (3. madde) sonra

Passkey, şifre yerine parmak izi veya yüz tanıma ile giriştir. Hem **iPhone (Safari)** hem **Android (Chrome)** ile deneyin. Kontrol listesi (İngilizce): [reviews/R7-xreview-passkey.md → Owner Checklist](../reviews/R7-xreview-passkey.md#needs-a-real-phone-test-owner-checklist).

- Netlify adresinizi (`https://<ad>.netlify.app`) telefonda açın → **Sign in with passkey** → bir Cartridge kullanıcı adı seçin.
- Sırayla deneyin: çember kur, ikinci telefonla davet linkinden katıl, "Get test USDC", ödeme yap, 5. çember.
- **Başarı:** her adım ek ücret (gas) istemeden tamamlanır; katılan kişinin isminin yanında **Verified** rozeti çıkar.
- **Sonra ajana:** "Passkey testini yaptım, sonuç şu: <ne gördünüz>. Notlara ve STATUS'a yaz. Konsolda CSP uyarısı var mı bak."

### 3. Netlify + ücretsiz Upstash Redis kurulumu · ~30 dakika

Uygulamayı internette yayınlar. Ayrıntılı İngilizce rehber: [DEPLOY.md → Netlify](../DEPLOY.md#netlify-free-plan--free-upstash-redis). **Sadece ücretsiz planları kullanın.** Kredi kartı isteyen bir ekran çıkarsa durun ve o adımı atlayın.

**`PAYMASTER_API_KEY` girmeyin.** Şu an Cartridge kendi sponsorluğunu kullanıyor ve `/api/paymaster` pasif (R8). Anahtar ancak hesap başına kota, zaman aşımı ve `no-store` eklendikten sonra (R8 A-8), ve önce `PAYMASTER_FORWARDER_ADDRESS` (AVNU'dan) girilerek açılır.

1. **Ücretsiz Netlify hesabı açın:** https://app.netlify.com/signup adresine gidin. GitHub hesabınızla kaydolun ve **Free** (ücretsiz) planı seçin.
2. **GitHub deposunu bağlayın:** Netlify panelinde **Add new site** (veya **Add new project**) → **Import from Git** (Git'ten aktar) → **GitHub** yolunu izleyin. İzin ekranını onaylayın, `binharold/altinginibe` deposunu ve **`main`** dalını (branch) seçin.
   - Depo listede yoksa **Configure Netlify on GitHub**'a tıklayın → **Only select repositories** → `binharold/altinginibe` → **Save**. (Bu izni sonra https://github.com/settings/installations adresinden değiştirebilirsiniz.)
3. **Derleme (build) ayarlarına dokunmayın:** Depodaki `netlify.toml` dosyası klasörü (`app`), derleme komutunu (`npm run build`), yayın klasörünü (`.next`), Node 22 sürümünü ve ülke engelini (`country-gate`) otomatik ayarlar. Ekranda gelen ayarları değiştirmeyin.
4. **Ücretsiz Upstash Redis veritabanı açın** (çember adlarını, saat dilimlerini ve davet kodu özetlerini saklar; Netlify sunucularında kalıcı disk yoktur):
   - https://console.upstash.com adresine gidin ve GitHub (veya Google / e-posta) ile kaydolun.
   - **Redis** sekmesinde **+ Create Database**'e basın. Ad olarak örneğin `altinginibe` yazın, size yakın bir bölge seçin, **Free** (ücretsiz) planı seçip oluşturun.
   - Veritabanı sayfasında **Connect** → **REST** sekmesini açın. `UPSTASH_REDIS_REST_URL` ve `UPSTASH_REDIS_REST_TOKEN` değerlerini kopyalayın ("Read Only" yani salt okunur olanı değil, normal token'ı alın).
5. **Ortam değişkenlerini (environment variables) Netlify'a girin:** Site ayarlarında **Environment variables** → **Add a variable** bölümünü açın. Ücretsiz planda kapsam (scope) seçimi yoktur; eklediğiniz her değişken tüm kapsamlar için geçerli olur. Bu değerleri **asla** `netlify.toml` dosyasına yazmayın.

   **Genel ayarlar (gizli değil, tarayıcıya gider):**
   - `NEXT_PUBLIC_WALLET_MODE` = `starkzap` — Cüzdan giriş modu (passkey ile giriş). Sabit değer.
   - `NEXT_PUBLIC_STARKNET_NETWORK` = `sepolia` — Starknet test ağı. Sabit değer.
   - `NEXT_PUBLIC_STARKNET_RPC_URL` = `https://api.zan.top/public/starknet-sepolia/rpc/v0_10` — Uygulamanın Starknet test ağına bağlandığı genel sunucu adresi. Değer [DEPLOY.md](../DEPLOY.md#3-environment-variables)'den gelir.
   - `NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS` = `0x0029f1471dfb46740de23814899b119bebb22a18a6442183b5b41d7effd9aa83` — Çemberleri kuran fabrika kontratının Sepolia adresi. Değer [STATUS.md](../STATUS.md) / [DEPLOY.md](../DEPLOY.md#3-environment-variables)'den gelir.
   - `NEXT_PUBLIC_USDC_TOKEN_ADDRESS` = `0x0073e6ca104bd1cb3ab249e3dfed9df99dd2e6869735cb776fa7c386610671d0` — Test ağı sahte USDC (MockUSDC) kontrat adresi. Değer [STATUS.md](../STATUS.md) / [DEPLOY.md](../DEPLOY.md#3-environment-variables)'den gelir.
   - `NEXT_PUBLIC_VAULT_CLASS_HASH` = `0x0168e23a400cdb271fd4f48d61ac29d0e313cce851c9385bc1c5dd712f41a75f` — Kasa kontratının doğrulanan kod özeti (sahte kontratlı davetleri engeller). Değer [STATUS.md](../STATUS.md) / [DEPLOY.md](../DEPLOY.md#3-environment-variables)'den gelir.
   - `NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK` = `18866511` — Fabrika kontratının kurulduğu blok numarası (yoksa bekleyen katılma istekleri ve geç ödeme geçmişi görünmez). Değer [DEPLOY.md](../DEPLOY.md#3-environment-variables)'den gelir.
   - `NEXT_PUBLIC_APP_URL` = `https://<ad>.netlify.app` — Davet linklerinin başına yazılan kendi site adresiniz (`https://` ile başlar, sonunda `/` olmaz). Değer Netlify'ın sitenize verdiği adrestir (ilk yayından sonra netleşir; sonradan eklerseniz veya değiştirirseniz 6. adımdaki önbellekli yeniden yayını yapın).

   **Yalnızca sunucu ayarları (gizli; başına ASLA `NEXT_PUBLIC_` koymayın):**
   - `UPSTASH_REDIS_REST_URL` — Upstash Redis adresi (`https://...`). Değer 4. adımda Upstash'tan kopyaladığınız REST URL.
   - `UPSTASH_REDIS_REST_TOKEN` — Upstash Redis erişim anahtarı (normal token). Değer 4. adımda Upstash'tan kopyaladığınız REST Token.
   - `PAYMASTER_FORWARDER_ADDRESS` *(paymaster kullanacaksanız önce bu)* — AVNU'nun Sepolia "forwarder" kontrat adresi. **Sadece AVNU'nun resmi kaynağından** alın. Bu ayar yokken imzalı sponsorlu işlemler bilerek reddedilir (güvenli taraf).
   - `PAYMASTER_API_KEY` *(isteğe bağlı, en son)* — Gassız işlem (paymaster: işlem ücretini kullanıcı yerine ödeyen servis) anahtarı. **Şimdilik girmeyin** (R8 A-8: önce hesap başına kota gelmeli; sonra da `PAYMASTER_FORWARDER_ADDRESS` olmadan girmeyin). Boş bırakın, uygulama onsuz çalışır.
   - `PAYMASTER_URL` *(isteğe bağlı)* — Paymaster sunucu adresi. Paymaster sağlayıcınızdan gelir; yoksa boş bırakın.

   *Not:* `BLOCKED_COUNTRIES` boş bırakılırsa Hindistan (`IN`), Gana (`GH`) ve Güney Afrika (`ZA`) varsayılan olarak engellenir. `PAYMASTER_ALLOW_SELF_HOSTED`, `TRUST_GEO_HEADER_IN_DEV`, `ALLOW_MOCK_IN_PRODUCTION` ve `GEO_MISSING_POLICY` ayarlarını Netlify'a eklemeyin.

6. **Yayınlayın (Deploy):** **Deploy** düğmesine basın. İlk yayından sonra `NEXT_PUBLIC_APP_URL` gibi `NEXT_PUBLIC_` ile başlayan bir değişken eklediyseniz veya değiştirdiyseniz **Deploys** → **Trigger deploy** → **Clear cache and deploy** (önbelleği temizle ve yayınla) seçeneğini kullanın.
7. **İlk yayından sonra kontrol listesi:**
   - **(a) İzinli ülkeden normal açılış:** Engelli olmayan bir ülkeden ana sayfa (`/`) ve bir davet `/join` linki normal açılır (`/blocked` sayfasına yönlenmez). Test çemberi kontrolü: `https://<ad>.netlify.app/?circle=0x602ee971db2ecf42ad9926d527bcc1a3391ab63796ab9e0dc0ec432bc9c8c8a` adresinde **25 USDC/week** görünür. Davet linkleri `https://<ad>.netlify.app` ile başlar ve çember oluştururken `metadata store not configured` hatası çıkmaz.
   - **(b) Engel sayfası:** `/blocked` adresi doğrudan açıldığında sorunsuz yüklenir.
   - **(c) İsteğe bağlı VPN (farklı ülkeden bağlanma aracı) kontrolü:** VPN ile Hindistan (`IN`), Gana (`GH`) veya Güney Afrika (`ZA`) seçtiğinizde sayfalar `/blocked` adresine yönlenir ve `/api/paymaster` adresi `451` (bölgesel engel) kodu döner.
   - **(d) Herkes `/blocked` sayfasına yönleniyorsa:** Yayının en güncel `main` dalından yapıldığını ve yayının **Edge Functions** (uç işlevler) listesinde `country-gate` işlevinin göründüğünü kontrol edin. (`GEO_MISSING_POLICY` ayarını değiştirmeyin; ayrıntı: [DEPLOY.md → Troubleshooting](../DEPLOY.md#troubleshooting).)
   - **(e) Gassız (sponsorlu) işlemler herkes için `429` (çok fazla istek) hatası veriyorsa:** Netlify panelinde **Logs → Functions** (Günlükler → İşlevler) ekranını açın ve `[paymaster] Netlify edge meta header is not bound to this request` yazısını arayın. Bu yazı görünüyorsa uç işlev (edge) ile sunucunun istek kimlikleri birbirinden farklı demektir; bunu düzeltilecek bir hata olarak not alıp ajana bildirin. (Bilgisayardaki testte bu yazı çıktı, ama sebebi Netlify'ın yerel aracı. Gerçek sitede çıkıp çıkmadığı ancak yayından sonra görülür.)
   - **(g) Güvenlik başlıkları (her biri tam bir kez görünmeli):** Terminal'de şunu çalıştırın:

     ```bash
     curl -sI https://<ad>.netlify.app/ | grep -iE '^(x-frame-options|x-content-type-options|referrer-policy|strict-transport-security|permissions-policy|content-security-policy(-report-only)?):'
     ```

     Her satır **bir kez** çıkmalı. Aynı satır iki kez çıkarsa ajana söyleyin.
   - **(f) İsteğe bağlı:** Terminal'de `curl -s -i -X POST -H 'content-type: application/json' --data '{}' https://<ad>.netlify.app/api/circles/0x0123abc/view | head -5` çalıştırın. İlk satırda `404` görünmeli. Altta JSON da çıksa HTML de çıksa sorun yok. Hangisini gördüğünüzü ajana söyleyin.

- **Sonra ajana:** "Netlify adresi şu: <adres>. Kontrol et ve STATUS'a yaz."

### 4. Avukat · hibeden önce önerilir

[LEGAL_QUESTIONS.md](../LEGAL_QUESTIONS.md) dosyasının **5. bölümünü** bir avukata gösterin. Üç ana soru:

- **T-1:** Çemberden çıkan veya ödemeyi kesen kişinin yol açtığı kayıp kimde kalır?
- **Ülke engeli yeterli mi?** Hindistan, Gana ve Güney Afrika engelli; bu liste yasal açıdan yeterli mi?
- **Kurallarla yönetilen kasa:** RFP "organizatörün tuttuğu kasa" diyor; bizde kasayı kontrattaki kurallar yönetiyor, organizatör sadece izin verilen adımları atıyor. Bu fark hukuken bir şey değiştirir mi?

### 5. Dış güvenlik denetimi · **mainnet'ten önce şart**

Şimdiye kadarki incelemeler farklı yapay zeka hesaplarının çapraz incelemeleri; **henüz insan bir dış denetim yok.** Kontratta admin anahtarı olmadığı için hatalar sonradan düzeltilemez. Gerçek parayla (mainnet) çalışmadan önce bağımsız bir güvenlik firmasına kontratları denetletin. Teklif almadan hibe bütçesine rakam yazmayın.

### 6. Hibe alanları, repo görünürlüğü, eski commit bilgileri · ~1 saat

- **Hibe `[OWNER]` alanları:** [GRANT_DRAFT.md](../GRANT_DRAFT.md) içinde `[OWNER: ...]` yazan yerleri doldurun (açıklama aşağıdaki tabloda). Başvuruyu **siz** gönderirsiniz.
- **Repo görünürlüğü:** repo şu an gizli. **MIT LICENSE artık kök dizinde**, kişisel yollar temizlendi. Açıp açmamak sizin kararınız; ayarı siz değiştirirsiniz. Açmadan önce bir ajana "gizli bilgi taraması yap" deyin.
- **Eski commit bilgileri (D-7):** eski commit'lerde yazar adı/e-posta bilgisi duruyor. Silmek için geçmişin yeniden yazılması ve zorla gönderim (force-push) gerekir; ajanlar bunu yapamaz. Repoyu açmadan önce bunu bırakıp bırakmayacağınıza karar verin.
- **Sonra ajana:** "Hibe taslağındaki OWNER alanlarını doldurdum, tutarlılığı kontrol et."

## Hibe formunda sizin dolduracağınız alanlar

Resmî sayfa: https://www.starknet.io/grants/seed-grants/ (29 Kasım 2026'da okundu). Sayfada yazanlar:

- En fazla **25.000 $**, **STRK** olarak ödenir. En düşük tutar yazmıyor.
- MVP veya prototip olmalı. Önümüzdeki **3 ay** için net bir plan istenir.
- **Kimlik doğrulama (KYC/KYB) zorunlu.**
- Starknet topluluğunda yer almak (hackathon, builder programı vb.) değerlendirmede artı.
- Sonuç yaklaşık **4 hafta** içinde. Son başvuru tarihi yok.
- Başvuru formu linki: https://tinyurl.com/starknet-seed-grants. Bu kısa link açılmadı; formun soruları **doğrulanmadı**. Ödemenin taksitli olup olmadığı sayfada yazmıyor.

Aşağıdaki "öneri"ler sadece fikirdir, gerçek bilgi değildir. Kendi durumunuza göre değiştirin.

| Alan (GRANT_DRAFT.md) | Ne demek | Ne yapılabilir |
|---|---|---|
| §2 pazar kaynağı | Kullanıcı sayısı veya pazar büyüklüğü için kaynak | **Boş bırakılabilir.** Elinizde linkli güvenilir kaynak yoksa satırı silin. |
| §4 demo video linki | Videonun internetteki adresi | **Öneri:** videoyu YouTube'a "Liste dışı" (unlisted) yükleyip linki koyun. Yüklemezseniz satırı silin. |
| §7 dış denetim (audit) | Kontratların dışarıdan bir güvenlik firmasına incelettirilip incelettirilmeyeceği | **Öneri:** "Not decided yet; we will request quotes during month 1." |
| §7 repo erişimi | Değerlendiriciler kodu nasıl görecek | **Öneri:** repoyu herkese açın (aşağıya bakın). Sonra bu alanı repo linkiyle değiştirin. |
| §7 hukuk hedefi | Kaç ülke çifti için avukat görüşü alınacak | **Öneri:** 1 (ör. UK ↔ Pakistan). Bütçe ayırmayacaksanız "documented status" kısmı yeter. |
| §7 pilot çember ve üye sayısı | Test ağında kaç gerçek grubun deneyeceği | **Öneri:** sadece gerçekten tanıdığınız grupları sayın (ör. 2 çember). Bu bir hedeftir, sonuç gibi yazılmaz. |
| §7 web sitesi | Dokümanlar için site | **Boş bırakılabilir** (dokümanlar repoda). |
| §8 toplam tutar | İstenen para | En fazla 25.000 $ (STRK). **Öneri:** alt kalemlerin toplamı kadar isteyin; tahmin değil, gerçek fiyat teklifine dayanın. |
| §8 mühendislik | Geliştirme emeği | Kendi saat ücretinize ve 3 aylık plana göre siz belirleyin. |
| §8 güvenlik | Denetim hazırlığı | Bir firmadan teklif almadan rakam yazmayın. Yoksa 0 yazılabilir. |
| §8 hukuk | Avukat ücreti | Teklif yoksa 0 yazılabilir veya satır silinir. |
| §8 altyapı | Sunucu, veritabanı, test telefonu | Şu an her şey ücretsiz planda. **Öneri:** sadece gerçekten alacağınız bir test telefonu varsa yazın. |
| §8 pilot, tasarım, çeviri | Kullanıcılarla çalışma ve çeviri | Gerçek bir planınız yoksa 0 yazılabilir. |
| §11 ekip | Kim yapıyor, deneyimi, profil linki (LinkedIn/GitHub) | **Doldurulmalı.** Sayfa ekip deneyimini soruyor. |
| §11 Starknet topluluğu | Hackathon veya builder programına katılım | Yoksa dürüstçe "none yet" yazın; bu satır **boş bırakılabilir**. |
| §11 iletişim | Vakfın size ulaşacağı e-posta veya Telegram | **Doldurulmalı.** |

## Marka

Aday adlar [PLAN.md §9](../PLAN.md)'da: Rondo, Orbita, Kinloop, Turnwise, Sava (hiçbiri henüz marka/alan adı kontrolünden geçmedi). **Öneri:** başvuruyu çalışma adıyla (`altinginibe`) yapın, markayı sonra seçin.

## Uygulamayı tek komutla deneyin

```bash
cd ~/Desktop/altinginibe && scripts/demo.sh
```

Yerel test ağını açar, örnek çemberleri kurar ve uygulamayı http://127.0.0.1:3000 adresinde başlatır. Kapatmak için `Ctrl + C`.

## Açık kalan işler

Hiçbiri acil değil; para kaybı riski yok. Ayrıntılar ve gerekçeler İngilizce olarak [reviews/R7-owner-audit-response.md](../reviews/R7-owner-audit-response.md) dosyasında.

- **"Verify my name" (ismimi doğrula) düğmesi** sonraya kaldı. Şimdilik ismi doğrulanmamış kalan kişide **Unverified** rozeti ve "tanıyor musun?" uyarısı görünür; bu güvenli taraf.
- **Davet spamı (XR4-1):** biri çembere çok sayıda sahte katılma isteği gönderirse ödeme geçmişinin bir kısmı (geç ödeme, potun gönderilip gönderilmediği) "bilinmiyor" görünebilir. Para, "kim ödedi" bilgisi ve borç tutarları etkilenmez; uygulama yanlış bir "ödendi/ödenmedi" göstermez. Uygulama tarafında bir iyileştirme (taramayı ikiye bölmek) mümkün, ama Sepolia 2. turunun hemen öncesinde incelenmemiş yeni kod eklememek için sonraya bırakıldı. Spamı tamamen engellemek kontrat değişikliği istiyor.
- **Canlı AVNU testi** yapılmadı; `PAYMASTER_API_KEY` gerekiyor (3. madde).
- Birkaç küçük test/kalite iyileştirmesi sonraya kaldı (XCF-7, XCF-8, XST-3, XST-7..9, XR4-3..6).
- E-posta ile giriş kapalı kalıyor. Bugünkü e-posta seçenekleri imzayı bizim sunucumuz üzerinden atıyor; bu "para bizde durmaz" kuralına aykırı. Passkey girişi kuralı karşılıyor.
- CI kaydında 4 "eski sürüm" satırı (`npm warn deprecated`) kalıyor; kaynağı Cartridge ve ESLint kütüphaneleri. Testleri etkilemez. Starkzap Cartridge 0.14'ü destekleyince ajana "Cartridge 0.14'e geç ve passkey girişini test et" deyin.

---

# Sabah notu · 30 Kasım 2026 öğlen (arşiv)

## Şu anki durum

- Her şey `main` dalında ve GitHub'da. Sepolia 2. tur belgeleri (`ai-panel/6991b122-1-1`) 30 Kasım'da `main`'e birleştirildi; çakışma yok. Otomatik testlerin (CI) son durumu: https://github.com/binharold/altinginibe/actions
- Testler (`scripts/verify.sh`, birleştirilmiş `main`): **RESULT: OK** — 76 kontrat testi, 53 dosyada 702 uygulama testi, lint, tip kontrolü, build ve 22 CI betiği testi geçti.
- R7 ve R8 inceleme bulguları düzeltildi: [reviews/R7-owner-audit-response.md](../reviews/R7-owner-audit-response.md) · [reviews/R8-owner-review-response.md](../reviews/R8-owner-review-response.md).
- **Sepolia'da tam bir çember uçtan uca tamamlandı** (30 Kasım): 2 tur ödendi, kasa bakiyesi 0. 2. tur işlemi: https://sepolia.voyager.online/tx/0x015a47febcc4c4b59327b079f3031616d0bf2f374cb94ac1b7f9d6feff404e65 · Kontratlara (`contracts/`) dokunulmadı (2 dk 14 sn demo videosu: `demo-output/demo-final.mp4`).
- Eski tur notları: [archive/MORNING-history.md](../archive/MORNING-history.md)
- **STRK20 gizli mod (beta) taslak PR'da (30 Kasım):** `claude/strk20-private-mode` dalı, `main`'e birleştirilmedi. Üye, ana cüzdanını çembere bağlamadan Ready/Xverse ile her çembere özel bir "shadow account" üzerinden katılıp ödeyip potunu alabiliyor. Varsayılan kapalı (`NEXT_PUBLIC_PRIVATE_MODE=1` ile açılır), sadece Sepolia, kontratlara dokunulmadı. Gerçek cüzdanla henüz denenmedi. Türkçe özet ve adım adım deneme: [YAPTIKLARIM.md](notes/YAPTIKLARIM.md) · İngilizce ayrıntı: [STRK20_PRIVATE_MODE.md](../STRK20_PRIVATE_MODE.md).
- **Gizli mod inceleme raporu düzeltildi (30 Kasım):** Paylaştığınız rapordaki tüm maddeler (A1–A6, S1–S6, O1–O5) aynı dalda düzeltildi. En önemlisi A1: artık davet linkini bilen biri üyenin adına isim yazamıyor. `scripts/verify.sh` **RESULT: OK** (76 kontrat, 902 uygulama testi). Madde madde durum: [reviews/PR1-strk20-review-response.md](../reviews/PR1-strk20-review-response.md) · Türkçe özet: [YAPTIKLARIM.md](notes/YAPTIKLARIM.md).
- **Belge temizliği bitti (30 Kasım):** STATUS ~780 satırdan 117 satıra indi, bu dosya da kısaldı. Biten 29 tur notu ve 1 araştırma dosyası `docs/archive/` klasörüne taşındı, hiçbir şey silinmedi. Kalıcı 7 rehber `docs/notes/` içinde kaldı. Güvenlik inceleme raporları kanıt olarak `docs/reviews/` altında duruyor, dizini [reviews/README.md](../reviews/README.md). Kırık bağlantı yok. Takılan bir şey yok.

## Sabah yapılacaklar

1. **Netlify + başlık taklidi testi:** Netlify'ı kurun (1. madde), sonra ajana "Netlify adresi şu: <adres>. N-2 için ülke ve IP başlığı taklidini iki kez dene" deyin.
2. **Telefonda passkey testi (Sepolia, Netlify'dan sonra):** Siteyi açın → **Sign in with passkey** → çember kurun → ikinci telefonla davet linkinden katılın → **Get test USDC** → ödeme yapın; gas istenmediğini, gerekirse **Refresh session** düğmesini ve ilk tarihe 24 saatten az kalınca **Start** düğmesinin kapalı olduğunu kontrol edin (aşağıda 2. madde). Sonra ajana: "Passkey testini yaptım, sonuç şu: <ne gördünüz>."
3. **Avukat soruları:** [LEGAL_QUESTIONS.md](../LEGAL_QUESTIONS.md) 5. bölümü gösterin (3. madde).
4. **Dış insan güvenlik denetimi:** Mainnet'ten önce insan bir güvenlik firması kontratları denetlemeli (4. madde).
5. **Hibe başvurusu:** Sepolia çemberi bitti; [GRANT_DRAFT.md](../GRANT_DRAFT.md) içindeki `[OWNER: ...]` alanlarını doldurun, repo görünürlüğüne karar verin (5. madde). Başvuruyu siz gönderirsiniz.
6. **STRK20 gizli mod elle testi (bilgisayar tarayıcısı):** Ready veya Xverse kurun (Sepolia), https://starknet-faucet.vercel.app/ adresinden test STRK alın, cüzdanda biraz STRK'yı **shield** edin ve **viewing key'i dışa aktarıp saklayın**. Sonra [STRK20_PRIVATE_MODE.md → 7. bölüm](../STRK20_PRIVATE_MODE.md#7-manual-test-steps-sepolia-real-wallet) adımlarını izleyin (organizatör passkey ile ayrı tarayıcı profilinde). Özellikle bakın: cüzdan test USDC'yi (mUSDC) shield edebiliyor mu? Sonra ajana: "Gizli mod testini <cüzdan adı, sürümü> ile yaptım, sonuç şu: <her adım geçti/kaldı, işlem hash'leri>." Cüzdan mUSDC'yi reddederse token seçeneğine siz karar verirsiniz (aynı dosyada 5. bölüm).

> **Hatırlatma:** Bir sohbete GitHub erişim anahtarı (PAT) yapıştırdıysanız https://github.com/settings/tokens adresinden iptal edin. Telefonun saati otomatik (ağdan) ayarlı kalsın.

# Sabah notu · 1 Aralık 2026, gün içi durum bölümü (arşiv)

R13 sonrası `docs/MORNING.md` sadeleştirilirken buraya kelimesi kelimesine taşındı ([PR #18](https://github.com/binharold/altinginibe/pull/18)); sadece göreli bağlantılar bu klasöre göre düzeltildi.

## Şu anki durum (1 Aralık)

- **Yeni PR'lar incelendi:**
  - #13 (cüzdan ve API sınırları) ve #15 (Red Team sertleştirmesi) doğru bulundu, tam testten geçti ve `main`'e birleştirildi.
  - #17 (yeni mobil arayüz) incelendi: önceki güvenlik düzeltmeleri korunuyor, tarayıcı testi de geçiyor (bir test seçicisi düzeltildi); `main`'e birleştirildi (`c99b109`).
  - #11 ve #14 aynı işleri ikinci kez yapıyordu ve `main` ile çakışıyordu; olduğu gibi birleştirilmedi.
  - Bu iki PR GitHub'da hâlâ açık. Ajan kapatma izni almadı; içlerindeki düzeltmeler zaten `main`'de olduğu için GitHub'da "Close pull request" ile kapatabilirsiniz.
  - #14'te başka yerde olmayan düzeltmeler (RPC kesintisinde 500 yerine 503, adres ve tarih sınırları, cüzdan listesi sınırı, istek zaman aşımı vb.) PR #16 ile `main`'e alındı (`9177443`).
  - Ayrıntı: [reviews/R12-deep-audit-response.md](../reviews/R12-deep-audit-response.md).
- **1 Aralık denetim raporları (aq1, aq2, aq3) işlendi; düzeltmeler [PR #12](https://github.com/binharold/altinginibe/pull/12) ile `main`'e birleştirildi (`3500a83`).**
  - Düzeltilenler:
    - reddedilen kişi aynı hesapla yeniden başvurabiliyor;
    - reddedilenin eski ismi siliniyor;
    - özel cüzdan seçimi geç gelen passkey sonucunu artık engelliyor;
    - sponsorlu işlemler için site genelinde günlük üst sınır var (varsayılan 500, Redis'te sayılır);
    - pasif paymaster boşuna zincir okumuyor;
    - tek imza uzunluk sınırı (128);
    - isimde yazı yönünü bozan gizli karakterler yasak, Urduca ekranda isim/adres yönü düzgün;
    - tarihler seçilen dilde;
    - kurucunun "oturumu onayla ve katıl" düğmesi ikinci basışta hata vermiyor;
    - CSP tek kaynakta;
    - cihazdaki davet kodu listesi sınırlı;
    - yeni **"Verify my name"** düğmesi;
    - kökte `SECURITY.md`.
  - Yapılmayanlar ve nedenleri:
    - davet iptali/süresi: ürün kararı gerekiyor;
    - kontratta "reddedilen tekrar başvuramasın": V2 kontrat + başka hesabın incelemesi;
    - passkey oturumuna mesaj izni eklemek: telefonda test edilmeden riskli.
  - Testler bu haliyle geçti: `scripts/verify.sh` **RESULT: OK** (106 kontrat testi, 80 dosyada 1017 uygulama testi, lint, tip kontrolü, build) ve tarayıcılı uçtan uca test (`scripts/verify.sh e2e`) **RESULT: OK**. Kontratlara dokunulmadı.
  - Tablo: [reviews/audit-2026-12-01-response.md](../reviews/audit-2026-12-01-response.md).
- **1 Aralık bitiş adımı (birikim kasası Sepolia'da):** R10-1 ve R10-2 belge düzeltmeleri, Sepolia'daki birikim kasası (1. aşama) ve betiğin bağımsız incelemesi (R11, Codex) `main`'e birleşti ve GitHub'a gönderildi. Kontrat ve uygulama kodu değişmedi. Ajan birleştirmeden önce Sepolia'yı yeniden okudu (işlem göndermeden): 13 işlemin 13'ü başarılı, kasada 20 test USDC kilitli, kilit tarihi doğru. Testler: **RESULT: OK** (106 kontrat testi, 971 uygulama testi, lint, tip kontrolü, build). STATUS'tan çıkarılan satırların hepsi arşivde birebir duruyor.
- **1 Aralık senkron:** Bilgisayardaki `main`, GitHub'daki son halinize (`0db8ebf`, PR #1–#10) getirildi; ajan kod değiştirmedi. Testler yeniden çalıştı: **RESULT: OK** (106 kontrat testi, 971 uygulama testi, lint, tip kontrolü, build).
- **`main`'de olanlar:** Sepolia'da baştan sona biten çember (2 tur, kasa bakiyesi 0), STRK20 gizli mod (beta, varsayılan kapalı, gerçek cüzdanla henüz denenmedi), Codex düzeltmeleri (PR #2), **Urduca + Tagalogca + dil seçme kutusu** (PR #3), **şirketler için marka adı/renk ayarı** (PR #5, rehber: [WHITE_LABEL.md](../WHITE_LABEL.md)), **sponsor kotası** (PR #6: hesap başına günde 100 ücretsiz işlem, sayaç ancak hesabın kendi imzası zincirde doğrulanınca artar) ve **uçtan uca test düzeltmeleri** (PR #7), **tarihe kilitli birikim kontratı** (PR #4: senin GitHub'dan birleştirdiğin; 1 Aralık'ta Sepolia'ya kuruldu, kilit açılışını bekliyor) ve **güvenlik incelemesi + düzeltmeleri** (PR #9: passkey oturumu artık sınırsız harcama izni veremiyor; çemberden ayrılmak her zaman passkey onayı istiyor; rapor: [reviews/R9-security-review.md](../reviews/R9-security-review.md)).
- **Testler (`main`, PR #12 sonrası):** `scripts/verify.sh` **RESULT: OK**: 106 kontrat testi, 80 dosyada 1017 uygulama testi, lint, tip kontrolü, build, CI betiği testleri. Tarayıcı testi dahil tam uçtan uca kontrol (`scripts/verify.sh e2e`) de geçti. GitHub CI yeşil: https://github.com/binharold/altinginibe/actions
- **Codex'in 3 bulgusu düzeltildi** (PR #10): reddedilen başvurular artık isim tutmuyor; geç biten cüzdan bağlantısı aktif kimliği değiştiremiyor; sponsor kotası sadece ortak Redis sayacıyla çalışıyor (Redis yoksa sponsorluk durur). Ayrıntı: [reviews/codex-2026-12-01-response.md](../reviews/codex-2026-12-01-response.md).
- **Kilitli birikim kontratı bağımsız incelemeden geçti (1 Aralık, R10):** Kontratı Claude yazdı, Codex (farklı hesap) inceledi. Sonuç: **test ağı (devnet/Sepolia, test USDC ile) için onaylandı.** Kritik, yüksek veya orta düzey bulgu yok; 1 düşük, 2 bilgi notu var (ikisi belge metni, biri uygulama ekranı; para güvenliğini etkilemiyor). Yerel testte her üye kilit tarihinde kendi birikimini eksiksiz geri aldı. Rapor `main`'e eklendi, testler yeniden geçti (**RESULT: OK**: 106 kontrat, 971 uygulama testi). Kod değişmedi. Rapor: [reviews/R10-savings-vault-review.md](../reviews/R10-savings-vault-review.md)
- **Açık PR yok.** Kilitli birikim kontratı Sepolia'ya kuruldu (1. aşama bitti, kilit 3 Aralık'ta açılıyor); uygulamada ekranı henüz yok.
- Eski durum notları: [archive/MORNING-history.md](MORNING-history.md)

# Sabah notu · 1 Aralık 2026, eski Marka satırı (arşiv)

Ad Crewturn olarak seçilince `docs/MORNING.md` içindeki **Marka** bölümünde yerini yeni metne bıraktı; kelimesi kelimesine, bağlantı bu klasöre göre düzeltildi.

Aday adlar [PLAN.md §9](../PLAN.md)'da: Rondo, Orbita, Kinloop, Turnwise, Sava (marka/alan adı kontrolü yapılmadı). **Öneri:** başvuruyu `altinginibe` ile yapın, markayı sonra seçin.

# Sabah notu · 1 Aralık 2026 akşam, durum bölümü (arşiv)

Genel temizlikte `docs/MORNING.md` sadeleştirilirken buraya kelimesi kelimesine taşındı; sadece göreli bağlantılar bu klasöre göre düzeltildi.

## Şu anki durum (1 Aralık akşam)

- **[PR #20](https://github.com/binharold/altinginibe/pull/20) birleşti (tüm kod taraması, 14 düzeltme):**
  - Her düzeltmeyi tek tek kontrol ettim. Yeni testlerin hepsi düzeltmeden önceki kodda kırılıyor, yani hatalar gerçekti.
  - Para kaybettiren bir açık yoktu; kontratlara dokunulmadı.
  - Düzeltilenler:
    - bazı cüzdanların ücretsiz işlem isteği yanlışlıkla reddediliyordu;
    - gizli modda, sıra önerilmiş ama başlamamış çemberde para geri alma adımı takılıyordu;
    - kötü niyetli bir zincir sunucusunun sahte kayıtları "geç ödedi" işaretini değiştirebiliyordu;
    - çemberden ayrılan ama o turu hâlâ borçlu olan üye erkenden "Ayrıldı" görünüyordu;
    - bozuk ayar veya bozuk kayıtlı veri uygulamayı çökertebiliyordu.
- **Yeni ad: Crewturn** ([PR #19](https://github.com/binharold/altinginibe/pull/19)).
  - Kullanıcının gördüğü her yerde ad artık Crewturn: uygulamanın üç dili, ana ekran simgesi, takvim hatırlatmaları, README'ler, `SECURITY.md`, lisans, hibe taslağı ve demo metinleri.
  - Depo adı (`altinginibe`), bilgisayarınızdaki klasör ve gizli anahtar klasörü aynı kaldı.
  - Kayıtlı veri anahtarları ve gizli mod sabitleri de bilerek değişmedi; değişseydi eski veriler ve gizli mod kimlikleri bozulurdu.
  - Alan adı ve marka kontrolü için aşağıda **Marka** bölümüne bakın.
- **`main` güncel.** 1 Aralık'ta birleşenler: [PR #12](https://github.com/binharold/altinginibe/pull/12) (denetim düzeltmeleri), [#13](https://github.com/binharold/altinginibe/pull/13) (cüzdan ve API sınırları), [#15](https://github.com/binharold/altinginibe/pull/15) (Red Team sertleştirmesi), [#16](https://github.com/binharold/altinginibe/pull/16) (#14'ten alınan düzeltmeler), [#17](https://github.com/binharold/altinginibe/pull/17) (yeni mobil arayüz), [#18](https://github.com/binharold/altinginibe/pull/18) (yeni güvenlik incelemesi R13 ve belge temizliği), [#19](https://github.com/binharold/altinginibe/pull/19) (yeni ad: Crewturn) ve [#20](https://github.com/binharold/altinginibe/pull/20) (başka bir ajanın tüm kod taraması).
- **#11 ve #14 kapatıldı.** İkisi de aynı işleri ikinci kez yapıyordu; içlerindeki düzeltmelerin hepsi zaten `main`'de. Her birine nedenini anlatan bir yorum yazıldı; dallar silinmedi.
- **Yeni güvenlik incelemesi (R13) bir açık buldu ve kapattı:**
  - Açık: zincirde herkesin görebildiği eski bir imzalı işlem sunucumuza tekrar tekrar gönderilebiliyordu.
  - Etkisi: bu tekrarlarla günün ücretsiz işlem hakkı (hesap başı 100, site geneli 500) herkes için bitirilebiliyordu.
  - Para riski yoktu; sadece ücretsiz işlem hakkı tükenebiliyordu.
  - Düzeltme: artık her imzalı işlem bir kez sayılıyor, tekrarı reddediliyor.
  - Rapor: [reviews/R13-main-review.md](../reviews/R13-main-review.md).
- **Bilinen, bizim kodumuzda olmayan uyarı:** `npm audit` 13 yüksek uyarı gösteriyor. Hepsi Cartridge'in kullandığı tek bir kütüphaneden (`zod`) geliyor ve sadece tarayıcıda çalışıyor. Düzeltmesi henüz yayınlanmadı (bugün yeniden bakıldı); çıkınca güncellenecek.
- **Testler:** 106 kontrat testi ve 85 dosyada 1082 uygulama testi (`scripts/verify.sh`) **RESULT: OK**; lint, tip kontrolü ve build de bu adımın içinde. Tarayıcılı uçtan uca test (`scripts/verify.sh e2e`) de **RESULT: OK**. Kontratlara dokunulmadı.
- **Belgeler sadeleşti:**
  - `STATUS.md` ve bu dosya artık sadece güncel durumu ve yapılacakları içeriyor.
  - Çıkan bölümler kelimesi kelimesine arşivde: [archive/STATUS-history.md](STATUS-history.md) ve [archive/MORNING-history.md](MORNING-history.md).
  - Biten iki not dosyası (`YAPTIKLARIM.md`, `notes/r7-passkey-session.md`) [archive/notes/](notes/) klasörüne taşındı.
  - Hiçbir şey silinmedi.
- **`main`'de olanlar:** Sepolia'da baştan sona biten çember (2 tur, kasa bakiyesi 0), STRK20 gizli mod (beta, varsayılan kapalı, gerçek cüzdanla henüz denenmedi), Codex düzeltmeleri (PR #2), **Urduca + Tagalogca + dil seçme kutusu** (PR #3), **şirketler için marka adı/renk ayarı** (PR #5, rehber: [WHITE_LABEL.md](../WHITE_LABEL.md)), **sponsor kotası** (PR #6: hesap başına günde 100 ücretsiz işlem, sayaç ancak hesabın kendi imzası zincirde doğrulanınca artar) ve **uçtan uca test düzeltmeleri** (PR #7), **tarihe kilitli birikim kontratı** (PR #4: senin GitHub'dan birleştirdiğin; 1 Aralık'ta Sepolia'ya kuruldu, kilit açılışını bekliyor) ve **güvenlik incelemesi + düzeltmeleri** (PR #9: passkey oturumu artık sınırsız harcama izni veremiyor; çemberden ayrılmak her zaman passkey onayı istiyor; rapor: [reviews/R9-security-review.md](../reviews/R9-security-review.md)).
- **Açık PR yok.** Kilitli birikim kontratı Sepolia'ya kuruldu (1. aşama bitti, kilit 3 Aralık'ta açılıyor); uygulamada ekranı henüz yok.
- Eski durum notları: [archive/MORNING-history.md](MORNING-history.md)

# Sabah notu · 1 Aralık 2026 gece, durum ve yapılacaklar bölümleri (arşiv)

2 Aralık'ta kısaltıldı; aşağıdaki metin kelimesi kelimesine taşındı.

## Şu anki durum (1 Aralık gece)

- **Ad: Crewturn.** Alan adlarını almak ve marka araştırması sizde (aşağıda **Marka**). Depo adı ve klasörler `altinginibe` olarak kaldı.
- **`main` güncel, açık PR yok.** 1 Aralık'ta 9 PR birleşti (#12, #13, #15–#21); #11 ve #14 kapatıldı.
- **Temizlik:**
  - Belgeler sadeleşti, biten iki not dosyası arşive taşındı.
  - GitHub'daki 39 eski dalı silme adımı, oturumun güvenlik kontrolüne takıldı; karar sizde.
  - Hepsinin kodu `main`'de ya da kapatılan PR'larda saklı; liste ve geri getirme komutu: [archive/branches.md](archive/branches.md).
- **Güvenlik:**
  - Bugün üç kaynaktan gelen bulguların hepsi kapandı: denetim PDF'leri, R13 incelemesi ve PR #20'deki tüm kod taraması.
  - Para kaybettiren bir açık yoktu; kontratlara dokunulmadı.
  - Açık kalanlar aşağıda **Açık kalan işler**'de; inceleme raporları [reviews/README.md](reviews/README.md)'de.
- **Testler:** 106 kontrat testi, 87 dosyada 1100 uygulama testi ve tarayıcılı uçtan uca test: **RESULT: OK**.
- **`main`'de olanlar:**
  - Sepolia'da baştan sona biten çember (2 tur, kasa bakiyesi 0);
  - Urduca ve Tagalogca arayüz, şirketler için marka ayarı;
  - sponsorlu işlem kotası;
  - **kilitli birikim modu artık uygulamada** ([PR #22](https://github.com/binharold/altinginibe/pull/22)): "Çember kur" sayfasında "Save together" seçilir; plan, katılım, onay, ödeme, ayrılma ve kilit açılınca geri alma ekranları hazır;
  - **tur kapatıcı (keeper):** son kişi hiç ödemese de süre dolunca tur kapanır ve toplanan para sırası gelene gider. Uygulamadaki **Close round** düğmesine artık kimsenin basması gerekmez; `scripts/keeper.sh` bunu kendi test hesabıyla yapar, yalnızca kurallardaki alıcıya ödeme yapabilir. Nasıl çalıştırılacağı: [DEPLOY.md → Round keeper](DEPLOY.md#round-keeper-scriptskeepersh);
  - **sayfa güvenlik kuralı (CSP):** her sayfa artık her açılışta değişen bir anahtar (nonce) ile geliyor; şimdilik yalnızca "rapor" modunda. Telefon testinde konsolda CSP uyarısı çıkmazsa Netlify'da `CSP_SCRIPT_POLICY` = `enforce` girip **Clear cache and deploy** yapın; sorun olursa değişkeni silip yeniden yayınlayın ([DEPLOY.md](DEPLOY.md#page-script-policy-csp_script_policy));
  - **sponsorlu işlem koruması:** aynı imzalı işlem, süresi bitene kadar tam bir kez sayılıyor (R13-1'in kalan küçük açığı kapandı);
  - **tutarlar artık dolar olarak görünüyor:** "25 USDC" yerine "$25". Çember kurma ve katılma sayfalarında tek bir not var: tutarlar USDC ile ödenen dolar (1 USDC = $1) ve bu test sürümünde yalnızca test doları kullanılıyor. Üyelerin listesinde önce isim görünüyor; kısa adres, isim taklidine karşı ismin altında küçük olarak kalıyor;
  - **para yatırma/çekme altyapısı:** lisanslı bir aracı kuruma (ramp) bağlanacak yer hazır; varsayılan kapalı. `NEXT_PUBLIC_RAMP_PROVIDER` = `mock` girilirse test ağında **Add money** test doları yatırır. Gerçek bir aracı için sizin o şirketle hesap açmanız ve avukat görüşü gerekiyor ([RAMPS.md 5. bölüm](RAMPS.md#5-app-integration-applibramps-2026-12-02));
  - **ortak (white-label) istemcisi:** başka bir şirket kendi uygulamasından çemberleri okuyabilir ve üyelerin imzalayacağı işlemleri hazırlayabilir; anahtar tutmaz, imza atmaz ([PARTNER_SDK.md](PARTNER_SDK.md));
  - **e-postayla giriş:** kullandığımız Cartridge sürümünde e-posta yok, ama Google, SMS (telefon) ve şifreyle giriş var; anahtarı biz tutmuyoruz. Telefon testinde Cartridge penceresinde hangi seçeneklerin çıktığını not edin;
  - STRK20 gizli mod (beta, varsayılan kapalı).
- **Birikim kasası:** Sepolia'da 1. aşama bitti; kilit 3 Aralık 15:53'te (Türkiye saati) açılıyor (aşağıda 1. madde).
- Önceki durum notları kelimesi kelimesine arşivde: [archive/MORNING-history.md](archive/MORNING-history.md).

## Sabah yapılacaklar

1. **Kilitli birikim kasası Sepolia'da (1. aşama bitti, 1 Aralık):** Test USDC ile yeni bir birikim kasası kuruldu; iki hesap da 10'ar test USDC yatırdı ve kasada 20 test USDC kilitli. Kilit açılmadan çekme denemesinin reddedildiği de görüldü (işlem gönderilmeden denendi). Adresler ve 13 işlem: [STATUS.md](STATUS.md#sepolia-savings-deployment-phase-1-done-2026-12-01---resume-pending). **Kilit açılışı: 3 Aralık 2026 12:53:36 UTC = Türkiye saatiyle 15:53:36.** Bu saatten sonra (önce `main`'i çekin) Terminal'de şunu çalıştırın: `cd ~/Desktop/altinginibe && scripts/sepolia-savings-e2e.sh --resume`. Ekranda `PASS sepolia-savings-e2e --resume: phase Completed, vault balance 0` görmelisiniz. Erken çalıştırırsanız hiçbir işlem göndermeden "Too early" der. İsterseniz ajana sadece "Birikim --resume adımını çalıştır" deyin. Birikim ekranları (R10-3: katılma isteği sadece Forming aşamasında onaylanabilir görünsün) ayrı, sonraki bir iş.
   Bağımsız inceleme tamamlandı. Önceden ödeme yapılmış üyeleri de doğru işleyen [R11 düzeltmesi](reviews/R11-sepolia-savings-script-review.md) artık `main`'de; çalıştırmadan önce `git pull` yapmanız yeterli: `cd ~/Desktop/altinginibe && git pull && scripts/sepolia-savings-e2e.sh --resume`.
2. **Netlify:** kurun (aşağıda 1. madde), sonra ajana "Netlify adresi şu: <adres>. N-2 için ülke ve IP başlığı taklidini iki kez dene" deyin.
3. **Telefonda passkey testi (Sepolia, Netlify'dan sonra):** aşağıda 2. madde. Güvenlik düzeltmesi (R9) yüzünden ayrıca bakın: giriş ekranındaki oturum listesinde her çember için "Approve one contribution" (sınırlı izin) görünüyor mu, ödeme yaparken fazladan onay istenmeden ve gas ödemeden geçiyor mu, "Çemberden ayrıl" artık passkey onayı istiyor mu (ücret istiyorsa not edin). Sonra ajana: "Passkey testini yaptım, sonuç şu: <ne gördünüz>."
4. **STRK20 gizli mod elle testi (bilgisayar tarayıcısı):** Ready veya Xverse kurun (Sepolia), https://starknet-faucet.vercel.app/ adresinden test STRK alın, cüzdanda biraz STRK'yı **shield** edin ve **viewing key'i dışa aktarıp saklayın**. Sonra [STRK20_PRIVATE_MODE.md → 7. bölüm](STRK20_PRIVATE_MODE.md#7-manual-test-steps-sepolia-real-wallet) adımlarını izleyin. Sonra ajana: "Gizli mod testini <cüzdan adı, sürümü> ile yaptım, sonuç şu: <her adım geçti/kaldı, işlem hash'leri>."
5. **Çeviriler:** siteyi herkese açmadan önce Urduca ve Tagalogca bilen birine okutun (çeviriler yapay zekâ taslağı).
6. **Avukat ve dış denetim:** aşağıda 3. ve 4. madde.
7. **Hibe başvurusu:** [GRANT_DRAFT.md](GRANT_DRAFT.md) içindeki `[OWNER: ...]` alanlarını doldurun (aşağıda 5. madde). Başvuruyu siz gönderirsiniz.
8. **Alan adları:** `crewturn.com`, `crewturn.app` ve `crewturn.net` alın, sonra marka araştırmasını yapın (aşağıda **Marka**).

## Moved from MORNING.md on 2026-12-04 (follow-up PR)

## Yeni: 4 Aralık güvenlik düzeltmeleri (PR #33 açık, birleştirilmedi)

- 14 bulguluk incelemenin kalan düzeltmeleri PR #33'te. Bir kısmını (otomatik kapatıcı, istatistik, organizatör kotası, davet yenileme) zaten birleşmiş olan PR #32 çözmüştü; PR #33 onunla uyumlu hale getirildi. Para kaybı riski olan bulgu yoktu; kontratlara dokunulmadı.
- PR #33'ün düzelttikleri:
  - çöp isteklerin herkesin gazsız işlemini durdurması;
  - kayıt hatasında çemberin isimsiz kalması (artık "Kurulumu tamamla" düğmesi var);
  - sahte isimlerin yeni katılımları kilitlemesi;
  - hesap başına günde en fazla 5 sponsorlu çember;
  - sağlayıcı işlemi açıkça reddederse sponsor kotasının geri verilmesi.
- Değiştirilmeyen 2 madde ve nedenleri: [reviews/audit-2026-12-04-response.md](reviews/audit-2026-12-04-response.md).
- İsterseniz PR'ı GitHub'da inceleyip birleştirin.

---

# Sabah notu · 4 Aralık 2026 (20 Aralık'ta buraya taşındı)

## Yeni: 4 Aralık takip PR'ı (açık, birleştirilmedi)

- **PR #33 birleşti** (14 bulguluk incelemenin düzeltmeleri).
- **Bu PR'da:**
  - Davet linki olan biri, bir çemberdeki isim kaydı ve görüntüleme sınırını doldurup diğer üyeleri engelleyemiyor (bulgu 4).
  - Sayfa güvenlik kuralı (CSP) artık varsayılan olarak **zorunlu** (bulgu 14). Telefonda giriş/ödeme bozulursa Netlify'da `CSP_SCRIPT_POLICY` = `report` girip **Clear cache and deploy** yapın ve ajana söyleyin.
  - Cüzdan, gizli mod (STRK20) ve ortak (partner) kodu baştan sona okundu:
    - gizli mod artık her çemberi bağlamadan önce kasayı tam doğruluyor;
    - ortak istemciye tutarı zincirden okuyan güvenli ödeme fonksiyonu eklendi.
  - **V2 davet biletleri uygulamaya bağlandı**, ama varsayılan kapalı (`NEXT_PUBLIC_INVITE_TICKETS`). Yerel zincirde uçtan uca çalışıyor.
- **Yapamadıklarım:**
  - V2'yi Sepolia'ya kurmak: deployer anahtarınız burada yok.
  - Cartridge passkey imzasının 128 alan sınırına sığdığını gerçek cüzdan olmadan doğrulamak. Tarayıcıya göre imza uzayabiliyor; sığmazsa uygulama bileti kaydetmiyor.
  - 50 eski dalı silmek: oturumun GitHub erişimi silmeyi reddetti (403). Dalları https://github.com/binharold/altinginibe/branches adresinden siz silin; liste [archive/branches.md](archive/branches.md)'de.
- Ayrıntılar: [reviews/audit-2026-12-04-response.md](reviews/audit-2026-12-04-response.md).

## Şu anki durum (2 Aralık akşam)

- **Ad: Crewturn.** Alan adlarını almak ve marka araştırması sizde (aşağıda **Marka**). Depo adı ve klasörler `altinginibe` olarak kaldı.
- **Bugün eksik listesinin tamamı ele alındı.** 5 PR birleşti: #22, #23, #25, #26, #27 (#24 README sizin hesabınızdan). Hepsinde GitHub testleri yeşildi.
- **Yeni gelenler (`main`'de):**
  - kilitli birikim modunun uygulama ekranları ([PR #22](https://github.com/binharold/altinginibe/pull/22));
  - son kişi ödemese de turu kapatıp parayı sırası gelene gönderen otomatik kapatıcı ([PR #23](https://github.com/binharold/altinginibe/pull/23); [DEPLOY.md → Round keeper](DEPLOY.md#round-keeper-scriptskeepersh));
  - her açılışta değişen anahtarlı sayfa güvenlik kuralı (CSP) ve sponsorlu işlemlerin tam bir kez sayılması ([PR #25](https://github.com/binharold/altinginibe/pull/25));
  - tutarlar "$25" olarak ([PR #26](https://github.com/binharold/altinginibe/pull/26));
  - lisanslı para yatırma/çekme altyapısı, ortak (white-label) istemcisi ve e-posta girişi kontrolü ([PR #27](https://github.com/binharold/altinginibe/pull/27)).
- **Kontrat V2 `main`'de (4 Aralık, sizin isteğinizle birleşti):** [PR #28](https://github.com/binharold/altinginibe/pull/28).
  - Ne yapıyor: davetler organizatörün imzaladığı, süresi dolan ve iptal edilebilen biletlerle; reddedilen kişi tekrar başvuramıyor.
  - Eski kontrat hiç değişmedi. V2 hiçbir yere kurulmadı, uygulama henüz kullanmıyor.
- **Testler:**
  - 106 kontrat testi (V2 PR'ında 114);
  - 95 dosyada 1154 uygulama testi;
  - 5 tarayıcı testi;
  - yerel zincirde uçtan uca test: **RESULT: OK**.
- **Yapamadıklarım:**
  - Eski dalları silmek oturumun güvenlik kontrolüne ikinci kez takıldı; adımlar aşağıda 2. maddede.
  - Gerçek cüzdanla STRK20 testi ve telefon testi sizde. Gizli mod için 213 sahte cüzdan testi geçiyor.
- **Birikim kasası:** Sepolia'da kilit 3 Aralık 15:53'te (Türkiye saati) açılıyor (aşağıda 3. madde).
- **Vercel kaldırıldı (2 Aralık):** Vercel'i iptal ettiğiniz için Vercel desteği koddan ve rehberlerden silindi; site yalnızca Netlify'da çalışır. Vercel hesabında bir şey yapmanız gerekmiyor.
- Önceki durum notları kelimesi kelimesine arşivde: [archive/MORNING-history.md](archive/MORNING-history.md).
