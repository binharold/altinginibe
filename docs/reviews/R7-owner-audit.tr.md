# altinginibe: güvenlik ve RFP denetimi

**Kapsam:** `binharold/altinginibe` deposunun `main` dalı (commit `901ef0c`, 29 Kasım 2026). Cairo kontratları, Next.js uygulaması, sunucu API'leri, Netlify ülke engeli, CI, scriptler ve dokümanlar. **Yöntem:** salt okuma ile kod incelemesi. Hiçbir kod değiştirilmedi. Testleri kendim çalıştırmadım, ama GitHub CI'ın `main` üzerinde yeşil olduğunu GitHub'dan doğruladım. Paymaster açığını canlı denemedim: bu kodu okuyarak yapılmış bir tespit. Passkey akışı da gerçek bir cihazda denenmedi. **Karşılaştırma ölçütü:** StarkWare'in "Savings circle vaults the organizer holds, not you" isteği (strk20.starknet.io, Idea 13, 8 Temmuz 2026). **Gemini raporları:** İki rapor yalnızca fikir vermesi için okundu. Her iddiası koddan ayrıca doğrulandı (Bölüm 6).

## Kısa sonuç

Proje bir gecelik bir yapay zekâ işi için şaşırtıcı derecede olgun. **Para tutan kontratta bir hata bulamadım.** Kasa kontratının admin anahtarı, yükseltme, durdurma ya da süpürme yolu yok. Her token hareketi bakiye farkıyla doğrulanıyor ve reentrancy kilidiyle korunuyor. Testler USDC'nin durdurulması ve kara listeye alma gibi uç durumları bile kapsıyor. StarkWare'in yedi "yasal kalma" kuralının yedisine de uyuyor.

Asıl riskler kontratın **etrafında**:

- **Paymaster sunucusu:** İsteğin bir kısmını kontrol edip tamamını ödeme sağlayıcısına iletiyor. Anahtar girildiği gün sponsorluk bütçesi kötüye kullanılabilir.
- **Passkey oturumu:** Çember yetkileri olmadan açılıyor. Gerçek kullanıcıda "gassız" akış büyük ihtimalle bozulur.
- **İsim kayıt API'si:** Hız sınırı yok. Davet linkine sahip biri sahte kayıtlarla listeyi doldurabilir ya da başka bir üyenin adını kullanabilir.
- **Eksik özellikler:** Ürün tarafında StarkWare'in istediği birkaç şey yok. Tarih kilitli birikim modu, e-posta girişi, para giriş/çıkış yolu ve hedef dillerdeki arayüz bunların başında geliyor.

**Mainnet ve gerçek para için hazır değil.** Bunun nedeni kod kalitesi değil. Dış güvenlik denetimi, avukat görüşü ve aşağıdaki yüksek öncelikli düzeltmeler henüz yapılmadı. **Testnet hibe başvurusu için çok güçlü bir temel**, ama önce Bölüm 7'deki ilk beş madde yapılmalı.

| Alan | Değerlendirme |
|---|---|
| Kontrat güvenliği | Güçlü. Hata bulunmadı; 7 tasarım riski var, çoğu bilinen ve belgelenmiş |
| Sunucu güvenliği | Orta. 1 yüksek (şu an pasif), 3 orta bulgu |
| İstemci ve cüzdan | Orta. 1 yüksek işlevsel bulgu, cihazda test edilmemiş |
| Altyapı ve CI | İyi. Sırlar düzgün yönetilmiş; küçük temizlik gerekiyor |
| RFP uyumu | Kurallarda tam; özelliklerde kısmi (Bölüm 5) |
| Hibe hazırlığı | Canlı link, lisans, public repo ve dürüst inceleme ifadesi eksik |

## 1. Doğru yapılan şeyler

Bunlar korunmalı. Hibe başvurusunda da öne çıkarılmalı.

- **Gerçek sıfır saklama.** `CircleVault` ve `CircleFactory` içinde owner, admin, upgrade, pause, rescue veya sweep yok. Para sadece sabit alıcıya (`release_payout`) ya da borçludan doğrudan eski alıcıya (`pay_arrears`) gidebiliyor.
- **Sıralamaya grup onayı.** Organizatör sırayı ve tarihleri öneriyor (`set_payout_order`). Her üye kendi hesabıyla onaylıyor (`confirm_order`). Üye eklenip çıkınca ya da yeni bir öneri gelince sürüm numarası artıyor ve bütün onaylar sıfırlanıyor. `start()` herkesin güncel sürümü onaylamasını şart koşuyor. Bu, RFP'nin "sırayı platform değil grup belirler" kuralının çok sağlam bir uygulaması.
- **Muhasebe disiplini.**
  - Her transferden önce ve sonra iki tarafın da bakiyesi okunuyor; fark tam beklenen tutar değilse işlem geri alınıyor (`move_tokens`).
  - Bütün yazma fonksiyonları OpenZeppelin `ReentrancyGuard` ile korunuyor.
  - Önce durum yazılıyor, sonra token çağrılıyor.
  - Bölme ve yuvarlama yok.
- **Borç mahsubu (C-01).** Ödemesini yapmamış bir üyenin sırası geldiğinde, eski borçları kendi potundan kesilip eski alıcılara aktarılıyor (`close_round`). Bu işlem token çağrısı yapmıyor ve en fazla 29 adımla sınırlı.
- **Sınırlı döngüler.** Üye sayısı en fazla 30. Tek işlemde 29 borç mahsubu ve 29 turun ardışık kapanışı test edilmiş (`tests/gas.cairo`).
- **Test kapsamı.** 76 kontrat testi şunları kapsıyor: geç ödeme, hiç ödememe, potu alanın ödemeyi kesmesi, çıkış, çift ödeme, yanlış tutar, reentrancy, yuvarlama ve son tur. Ayrıca USDC'nin durdurulması (pause), alıcının veya kasanın kara listeye alınması gibi gerçek dünya senaryoları da var (`tests/tokens.cairo`).
- **Şartnameye bağlılık.** `docs/CONTRACT_INTERFACE.md` kodla birebir uyuşuyor. Kabul edilen ve açık kalan bulgular dürüstçe listelenmiş.
- **Sunucu tarafı iyi uygulamalar:**
  - İmza doğrulaması hesabın kendisine soruluyor (SRC-6 `is_valid_signature`), bu yüzden passkey, Argent ve Braavos aynı yoldan doğrulanıyor.
  - Davet kodu 128 bit kriptografik rastgelelikle üretiliyor. URL'nin `#t=` kısmında taşındığı için sunucuya gitmiyor. Sunucu yalnızca SHA-256 özetini tutuyor ve sabit zamanlı karşılaştırma yapıyor.
  - Her imzada tarih var (en fazla 10 dakika), aynı imza ikinci kez kullanılamıyor.
  - Bir kasa gösterilmeden önce dört zincir kontrolünden geçiyor: kontrat sınıfı, factory kaydı, factory adresi ve token.
  - Gerçek Starknet ağına (`SN_MAIN`) bağlanmak zincir kimliği kontrolüyle engelleniyor.
  - Ülke engeli üretimde, konum bilgisi gelmezse varsayılan olarak engelliyor (fail-closed).
- **Altyapı:**
  - CI sadece okuma yetkisiyle çalışıyor.
  - Scriptler gizli dosyaları `umask 077` ve `chmod 600` ile koruyor, sembolik bağlantılı gizli klasörü reddediyor.
  - Repoda özel anahtar, `.env` veya API anahtarı yok. `app/.env.example` yalnızca boş şablon.
  - Service worker API cevaplarını önbelleğe almıyor.
  - Kodda XSS'e açık bir kalıp (`dangerouslySetInnerHTML`) yok.

## 2. Güvenlik bulguları

Önem dereceleri: **Yüksek** = gerçek para ya da bütçe kaybı, **Orta** = kötüye kullanım veya ciddi aksama, **Düşük** = sertleştirme.

### Y-1. Paymaster vekilinde politika atlatma (Yüksek, şu an pasif)

- **Yer:** `app/src/lib/paymasterPolicy.ts` (satır 306-339) ve `app/src/lib/paymasterHandler.ts` (satır 297).
- **Sorun:** Politika, gelen istekteki çağrıları şu sırayla arıyor: `params.calls ?? params.transaction.calls ?? params.transaction.invoke.calls`. İzin verilirse sunucu, kontrol ettiği kısmı değil, **kullanıcının gönderdiği gövdenin tamamını** (`JSON.stringify(parsedBody)`) gizli API anahtarıyla birlikte AVNU'ya iletiyor.
- **Saldırı:** Saldırgan `params.calls` alanına izinli, masum bir çağrı koyar. Gerçek SNIP-29 alanına (`params.transaction.invoke`) ise kendi hesabından keyfi bir işlem yerleştirir. Politika masum çağrıyı onaylar, AVNU ise standart alandaki işlemi senin bütçenle öder.
- **Etki:** Kullanıcıların parası çalınamaz, saldırgan sadece kendi hesabından işlem yapabilir. Ama **sponsorluk bütçesi** keyfi işlemlerle tüketilir. Mainnet'te bu gerçek para demek.
- **Ek işlevsel sorun:** Gerçek SNIP-29 akışında `paymaster_executeTransaction` çağrıları düz bir liste olarak değil, imzalı `typed_data` içinde taşır. Bu yüzden meşru kullanıcının ikinci adımı politikadan geçemez. Testler (`paymaster.test.ts`) standart dışı `params.calls` biçimini kullandığı için bu sorunu görmüyor.
- **Neden pasif:** `PAYMASTER_API_KEY` henüz tanımlı değil (anahtar yoksa 501 dönüyor). Bugünkü passkey akışı Cartridge'in kendi politika sponsorluğunu kullanıyor.
- **Öneri:**
  1. Yukarı akışa asla ham gövde iletilmemeli. Doğrulanan alanlardan yeni bir gövde kurulmalı, bilinmeyen alan içeren istek reddedilmeli.
  2. `executeTransaction` için imzalı `typed_data` içindeki çağrılar (OutsideExecution) ayrıştırılıp aynı izin listesinden geçirilmeli.
  3. Testler gerçek SNIP-29 biçimiyle yeniden yazılmalı.
  4. Bu düzeltilmeden anahtar girilmemeli.

### O-1. İsim kayıt API'sinde hız sınırı yok, sahte kayıtla liste doldurulabiliyor (Orta)

- **Yer:** `app/src/app/api/circles/**`, `app/src/lib/metadata/handlers.ts` (satır 345-369), `app/src/lib/metadata/verify.ts` (satır 34-38).
- **Sorun 1, hız sınırı:** `/api/circles` rotalarında hiç hız sınırı yok, sadece 4 KB gövde sınırı var. Her istek birkaç zincir RPC çağrısı ve Redis komutu tetikliyor. Bir bot hem ücretsiz Upstash kotasını hem de herkese açık RPC'nin sınırını tüketip uygulamayı kullanılamaz hâle getirebilir.
- **Sorun 2, sahte kayıt:** Henüz zincire kurulmamış bir adres için imza doğrulanamıyor ve kayıt "doğrulanmamış" olarak kabul ediliyor. Ama `getClassHashAt` hangi sebeple hata verirse versin (RPC kesintisi dahil) sonuç "doğrulanamaz" sayılıyor, yani sistem hata durumunda açık kalıyor. Davet kodunu bilen herhangi biri rastgele 64 adres için kayıt göndererek çemberin 64 kayıtlık sınırını doldurabilir. Ondan sonra gerçek üyeler adlarını kaydedemez (429).
- **Öneri:**
  - Bütün metadata rotalarına IP ve kasa bazlı, Redis üzerinde paylaşılan bir hız sınırı ekle.
  - "Doğrulanamaz" kaydı sadece hesap gerçekten kurulmamışsa kabul et; RPC hatasında reddet.
  - Doğrulanmamış kayıtlar için ayrı ve düşük bir sınır koy, liste dolunca en eskisini sil.
  - Organizatöre davet kodunu yenileme (iptal) imkânı ver.

### O-2. Başka bir üyenin adını kullanma (Orta, Gemini'de yok)

- **Yer:** `handleClaim` (`handlers.ts`) ve `FormingConfirmationPanel.tsx`.
- **Sorun:** Davet kodu bütün gruba verilen ortak bir sır. Kodu bilen herkes, kendi geçerli imzasıyla, kendi adresine istediği adı ("Ayşe") kaydedebilir. Aynı isme ikinci kez izin verilmesini engelleyen bir kontrol bulamadım. Gerçek Ayşe ve sahtesi aynı anda katılma isteği gönderirse organizatör yanlış kişiyi onaylayabilir. Sahte kişi de ödeme sırasında yer alır.
- **Etki:** Para doğrudan çalınmaz, ama çembere yabancı biri girer. Sırası erken gelirse potu alıp kaçabilir (T-3 ile birleşir).
- **Öneri:**
  - Bir çemberde aynı görünen ad iki kez kullanılamasın.
  - Onay ekranında her ismin yanında adresin kısa hâli ve "doğrulandı" rozeti görünsün.
  - Organizatörden onaydan önce kişiyi telefonla doğrulaması istensin.
  - İleride kişiye özel, tek kullanımlık davet kodları kullanılsın (şartnamede "SRC-6 organizatör imzalı davet" olarak geçiyor).

### O-3. Tarayıcı güvenlik başlıkları yok, davet kodları düz metin (Orta-Düşük)

- **Yer:** `app/next.config.ts`, `netlify.toml`, `app/src/lib/chain/keyring.ts`.
- **Sorun:** `Content-Security-Policy`, `X-Frame-Options` / `frame-ancestors`, `Referrer-Policy`, `X-Content-Type-Options` ve `Strict-Transport-Security` başlıklarının hiçbiri tanımlı değil. Davet kodları tarayıcıda `localStorage` içinde düz metin duruyor. Kodda XSS'e açık bir kalıp bulamadım, ama bağımlılıklardan biri ele geçirilirse kodlar sızabilir. Uygulamanın başka bir siteye iframe ile gömülüp kullanıcının kandırılması (clickjacking) da engellenmiyor.
- **Öneri:** Netlify `[[headers]]` bölümüyle bu başlıkları ekle. CSP'yi Cartridge pop-up'ına izin verecek şekilde dikkatle yaz.

### Düşük önemli güvenlik bulguları

| Kod | Bulgu | Yer | Öneri |
|---|---|---|---|
| D-1 | Paymaster hız sınırı bellekte tutuluyor; her sunucusuz kopyanın kendi sayacı var ve eski kayıtlar silinmiyor | `paymasterPolicy.ts:360` | Redis `INCR` + `EXPIRE` ile paylaşılan sınır |
| D-2 | Ülke engeli muafiyeti `/_next` ile başlayan her yolu kapsıyor, Netlify kuralı ise sadece `static` ve `image` için | `countryBlock.ts:120` | Muafiyeti `/_next/static` ve `/_next/image` ile sınırla |
| D-3 | `npm audit`: 13 yüksek uyarı, hepsi tek kökten geliyor: `@cartridge/controller` → WalletConnect/Reown → `zod` (bellek tüketen DoS). Yalnızca tarayıcı tarafında, şu an düzeltme yok | `app/package.json` | Cartridge güncellemelerini takip et, düzeltme çıkınca yükselt |
| D-4 | Mainnet USDC yasağı sadece eski köprülü USDC adresini içeriyor; yerel (native) USDC listede yok | `contract/network.ts:9` | Native USDC'yi de ekle. Zincir kimliği koruması zaten `SN_MAIN`'i engelliyor, bu yüzden düşük |
| D-5 | GitHub Actions, sabit commit SHA yerine etiketle (`@v7`, `@v1`, `@v4`) çağrılıyor | `.github/workflows/ci.yml` | Üçüncü parti action'ları SHA ile sabitle |
| D-6 | `request_join` herkese açık; bir bot binlerce sahte istek gönderebilir. İstemci en fazla 25.000 olay okuyup gerisini sessizce atlıyor | `circle_vault.cairo:500`, `chain/rpc.ts:116` | Atlanan olaylar için uyarı göster; ileride organizatör imzalı davet |
| D-7 | Dokümanlarda Mac kullanıcı adı görünüyor (`/Users/<kullanıcı-adı>/...`, 8 satır) | `docs/archive/notes/r6-docs-sync.md`, `docs/archive/notes/f2-scripts.md` | Repo public olmadan önce temizle |
| D-8 | Üretim kodu, test için yazılmış `mock.ts` modülünden içe aktarma yapıyor: `generateInviteCode`, `validateCircleName` ve paymaster içinde `circleService` | `starknetCircleService.ts:25`, `paymasterHandler.ts:17` | Gerçek yardımcıları ayrı bir modüle taşı |

## 3. Kontrat ve tasarım riskleri

Bunlar kodlama hatası değil, kural tercihleri ve ürün riskleri. Çoğu ekibin kendi dokümanlarında zaten kabul edilmiş.

- **T-1. Çıkan üye ödediği her şeyi kaybediyor (Orta, tasarım).** Çember başladıktan sonra çıkan üyenin kendi sırası iptal oluyor ve o ana kadar ödedikleri geri verilmiyor (`leave`, karar D8). Kontrat güvenliği açısından en basit yol bu, ama kullanıcı için ağır ve bazı ülkelerde tüketici koruma sorunu olabilir. Uygulama çıkmadan önce kaybedilecek tutarı gösteriyor, bu iyi. **Öneri:** Avukata sorulacaklar listesine ekle. Sonraki sürüm için "sona taşınarak çıkış" ya da "organizatör onaylı yedek üye" gibi alternatifleri değerlendir.
- **T-2. Organizatörün sahte üyelerle erken sıra alması (Orta, Gemini'de yok).** Organizatör kendi ikinci hesaplarını üye olarak onaylayıp ilk sıralara koyabilir. Gerçek üyeler sırayı onaylarken adresleri görüyor ama kimin kim olduğunu bilmiyor. İlk potları alıp ödemeyi kesen bir organizatör klasik bir dolandırıcılık senaryosu. **Öneri:** Onay ekranında "bu kişiyi tanıyor musun" uyarısı, doğrulanmamış isimlerin vurgulanması, organizatöre son sırayı almasının önerilmesi ve grup içi şeffaflık.
- **T-3. Potu alıp kaçmak (bilinen risk).** İlk turlarda potu alan kişi ödemeyi keserse kontratın yapabileceği bir şey yok. Borç mahsubu sadece sırası henüz gelmemiş borçluları yakalıyor. RFP de MVP'de sosyal güveni kabul ediyor. Sonraki sürüm için faiz ve kredi gibi çalışmayan çözümler (örneğin herkesin son turda geri aldığı güvence depozitosu) avukat onayıyla düşünülebilir.
- **T-4. Kalıcı olarak kilitlenebilecek para (bilgilendirme).** USDC'yi çıkaran şirket bir alıcıyı ya da kasanın kendisini kara listeye alırsa o para kasada sonsuza kadar kalır, çünkü kurtarma yolu yok. Bu kırmızı çizgi 1'in bilinçli bir sonucu ve şartnamede belgelenmiş. Bir benzeri de şu: kullanıcı cihazını ve passkey'ini kaybederse ödemesi erişemediği bir hesaba gider. Hesap kurtarma tamamen Cartridge'e bağlı. **Öneri:** Katılmadan önce kullanıcıya açıkça söyle ve Cartridge'in kurtarma adımlarını belgele.
- **T-5. Başlatmanın 24 saat kuralı (düşük, kullanım).** `start()` ilk ödeme tarihinin en az 24 saat sonra olmasını şart koşuyor. Son üye geç onaylarsa organizatör yeni tarih önermek zorunda kalır ve herkes yeniden onaylar. `set_payout_order` da ilk tarihin gelecekte olup olmadığını kontrol etmiyor; bunu sadece `start` yakalıyor. **Öneri:** Arayüzde geri sayım uyarısı göster.
- **T-6. Zincirde gizlilik yok (bilgilendirme).** Üyelik, tutarlar, kimin ödediği ve bütün çemberler (factory'nin `CircleCreated` olayı) zincirde herkese açık. "Herkese açık liste yok" kuralı sadece uygulama düzeyinde geçerli. RFP gizliliği isteğe bağlı sayıyor, STRK20 sonraki sürümde gelecek. Kullanıcıya bu açıkça söylenmeli.
- **T-7. Turu kapatacak birinin gerekmesi (düşük).** Tam ödenmeyen bir turu süre dolduktan sonra kapatmak (`settle_round`) ve kısmi potu göndermek (`release_payout`) için birinin işlem göndermesi gerekiyor. Herkes gönderebilir, ama kimse göndermezse tur bekler. **Öneri:** Basit, herkesin çalıştırabileceği bir zamanlanmış "keeper" görevi yaz.

## 4. İşlev ve ürün bulguları

### Ü-1. Passkey oturumu çember yetkileri olmadan açılıyor (Yüksek, işlevsel)

- **Yer:** `WalletBar.tsx:86` ve `HomeDashboard.tsx:284` (`connectCartridge()`, kasa listesi boş), `join/[id]/page.tsx:142`.
- **Sorun:** Cartridge oturumu, onaylanmış bir yetki listesiyle açılıyor: factory'de çember kurma, token onayı ve cihazın bildiği her kasanın yazma fonksiyonları. Giriş düğmesi ve ana sayfa bu listeyi **boş kasa listesiyle** açıyor. Katılma sayfası kasayı ekliyor, ama sadece kullanıcı henüz giriş yapmamışsa. Çember kurulduktan sonra yeni kasayla yeniden bağlanma da kodda yok.
- **Muhtemel sonuç:** Organizatörün üye onayı, sıra önerme ve başlatma işlemleri ile üyelerin ödemeleri oturum yetkisinin dışında kalır. Cartridge'in kendi sponsorluğu yalnızca bu yetkilere uyan işlemleri karşıladığı için kullanıcı ya ek bir onay pencereyle karşılaşır ya da işlem ücretini kendisi ödemek zorunda kalır. Yeni kullanıcının hiç STRK'si olmadığından işlem başarısız olur.
- **Durum:** Cihazda doğrulanmadı. Ekibin kendi sabah notu da canlı passkey testinin yapılmadığını söylüyor.
- **Öneri:** Giriş sırasında cihazın bildiği bütün kasaları yetki listesine ekle. Çember kurulunca ve katılınca oturumu yeni kasayla yenile. Canlı testi Sepolia'da telefonla yap.

### Ü-2. Gerçek modda sıra ve tarih düzenlenemiyor, iptal düğmesi yok (Orta)

- **Yer:** `FormingConfirmationPanel.tsx:90-91`.
- **Sorun:** Zincir modunda önerilen sıra, üyelerin **onaylanma sırası**. Tarihler zincir saatinden otomatik üretiliyor. Yukarı ve aşağı oklarla sıra değiştirme sadece demo modundaki oluşturma sayfasında var. Kontratın `cancel` fonksiyonunun arayüzde bir karşılığı yok.
- **RFP açısından:** Kontrat "sırayı grup belirler" kuralını tam destekliyor, ama arayüz grubun sırayı tartışıp değiştirmesine izin vermiyor. Hibe demosunda dikkat çekebilir.
- **Öneri:** Sıra sürükleme, tarih seçici, yeniden önerme ve iptal düğmesi ekle.

### Ürün eksikleri

| Eksik | Neden önemli |
|---|---|
| Ödeme hatırlatması (e-posta, takvim `.ics`, WhatsApp hatırlatma düğmesi) | Günün kalbi zamanında ödeme. Hatırlatma yoksa üye unutur, borç oluşur, çember bozulur |
| E-posta ile giriş (şu an "yakında" diye pasif) | RFP "e-posta veya passkey" diyor. Passkey yeterli ama e-posta yeni kullanıcı için daha tanıdık |
| Para giriş ve çıkışı (testnet'te "test USDC al" düğmesi; gerçekte lisanslı para şirketleri) | `RAMPS.md` araştırması var, uygulamada bir yol yok. Kullanıcı "param yok, ne yapacağım" diye takılır |
| Hedef dillerde arayüz (Urduca, Tagalogca, İspanyolca, Arapça) | Altyapı hazır, sadece `en.json` var. RFP'nin ilk koridorları İngiltere-Pakistan ve Körfez-Filipinler |
| Tarih kilitli birikim modu | RFP'de açıkça isteniyor (düğün, tatil, bayram için) |
| STRK20 gizliliği | RFP'de isteğe bağlı. Ama istek STRK20 sayfasından geldiği için StarkWare ekibi soracaktır |
| Herkese açık istatistik sayfası (kurulan çember ve yapılan ödeme sayısı, zincirden okunan) | Hibe jürisine uydurma olmayan, doğrulanabilir kullanım kanıtı |

## 5. StarkWare isteğiyle karşılaştırma

| RFP maddesi | Durum | Not |
|---|---|---|
| Parayı organizatörün kontrol ettiği bir kasa | **Farklı yorum** | Kasayı kimse kontrol etmiyor, sadece kurallar işliyor; organizatörün de paraya erişimi yok. Üyeler organizatöre karşı daha iyi korunuyor, ama RFP'nin hukuki çerçevesi "parayı organizatör tutar" fikrine dayanıyor. Başvuruda bu tercih açıklanmalı ve avukata sorulmalı |
| Kurallar zincirde: katkı takvimi, ödeme sırası, geç ödeme ve çıkış kuralları | Tam | 24 saatlik ek süre, borç takibi, borç mahsubu, çıkış kuralları |
| Döngü kapanınca otomatik ödeme | Büyük ölçüde | Son ödeyenin işlemi potu da gönderiyor. Kısmi turlar için birinin işlem göndermesi gerekiyor (T-7) |
| Tarihe kadar kilitli birikim modu | Yok | Sonraki sürüme bırakılmış |
| E-posta veya passkey, seed phrase yok, işlem ücreti yok | Kısmi | Passkey var, e-posta yok. Gassız akış Ü-1 yüzünden risk altında |
| Lisanslı para şirketleriyle dönüşüm ve kimlik kontrolü | Yok | Sadece araştırma dokümanı var |
| İlk koridorlar (İngiltere-Pakistan, Körfez-Filipinler) | Yok | Dil ve para giriş-çıkış yolu yok |
| İsteğe bağlı gizlilik (STRK20) | Yok | İsteğe bağlı, ama StarkWare ekibi için önemli |
| Mevcut çember şirketlerine beyaz etiketli altyapı | Yok | Uzun vadeli vizyon; SDK veya API yok |
| Kural: parayı asla tutma, taşıma yeteneği bile olmasın | Tam | |
| Kural: yüzde değil, sabit yazılım ücreti | Tam | MVP ücretsiz |
| Kural: ödeme sırasını platform seçmez | Tam (kontrat) / Kısmi (arayüz) | Ü-2 |
| Kural: sadece davetle | Tam (uygulama) / Kısmi (zincir) | Zincirde katılma isteği herkese açık; davet kodu zincir dışında; isim taklidi O-2 |
| Kural: teklif verme (açık artırma) yok | Tam | |
| Kural: faiz, getiri ve paraya dönüşen puan yok | Tam | |
| Kural: lisans gerektiren ülkeleri engelle | Tam (uygulama) | Hindistan, Gana ve Güney Afrika IP ile engelleniyor. VPN ile ya da doğrudan kontrata erişilerek aşılabilir. Bunun yasal olarak yeterli olup olmadığı avukata sorulmalı |

## 6. Gemini raporları ne kadar doğru?

İki raporun teknik iddialarının **büyük çoğunluğunu koddan doğruladım.** Raporlar iyi bir kontrol listesi, ama puanları ve bazı ifadeleri abartılı.

| Gemini iddiası | Benim sonucum |
|---|---|
| SEC-01 paymaster politika atlatma (Kritik/Yüksek) | **Doğru.** Ama şu an pasif; bence "Yüksek, pasif" |
| SNIP-29 `executeTransaction` uyumsuzluğu | **Doğru**, testler standart dışı biçim kullanıyor |
| BUG-01 passkey oturumu boş kasa listesiyle açılıyor | **Kod buna işaret ediyor**, cihazda doğrulanmalı |
| UX-01 gerçek modda sıra ve tarih düzenleme yok | **Doğru** |
| Metadata API'de hız sınırı yok, 64 kayıt doldurma, RPC hatasında açık kalma | **Doğru** (Orta) |
| Bellekte tutulan hız sınırı | **Doğru** (Düşük) |
| Güvenlik başlıkları yok, `/_next` muafiyeti geniş | **Doğru** (Orta-Düşük / Düşük) |
| 13 yüksek npm uyarısı | **Sayı doğru**, etkisi düşük: tek kök (`zod`), sadece tarayıcı |
| Mainnet USDC koruması eski adres | **Doğru ama abartılmış.** Zincir kimliği koruması mainnet'i zaten engelliyor |
| Mac kullanıcı adı içeren yollar, LICENSE yok | **Doğru** |
| Hibe taslağındaki sayılar eski (245 / 282 test) | **Doğru** (`GRANT_DRAFT.md:66`) |
| `set_payout_order` ilk tarihi kontrol etmiyor; reddedilen tekrar başvurabiliyor | **Doğru** (Düşük) |
| `start()` 24 saat kilidi | **Doğru**, kullanım sorunu |
| "9,2/10", "200+ projeyle kıyaslandığında", "%93 / %98" gibi puanlar | **Doğrulanamaz.** Süsleme olarak gör |
| "Sızıntı taraması temiz, repo güvenle public yapılabilir" | **Kısmen.** Sır yok, ama kişisel yollar ve lisans eksikliği önce düzeltilmeli |

**Gemini'nin kaçırdıkları:**
- **İsim taklidi (O-2).**
- **Organizatörün sahte üyelerle erken sıra alması (T-2).**
- **RFP'deki "organizatör kontrolü" ile kodun "kimse kontrol etmez" tercihi arasındaki fark.**
- **Turu kapatacak biri gerekmesi (T-7).**
- **Hibe metnindeki "bağımsız inceleme" ifadesinin yanıltıcı olması (H-1).**

## 7. Ne yapılmalı: öncelik sırası

**Canlıya almadan ve repoyu public yapmadan önce**
1. Y-1: Paymaster vekili temiz gövde kuracak ve `typed_data` içindeki çağrıları doğrulayacak şekilde düzeltilsin. Düzeltilmeden `PAYMASTER_API_KEY` girilmesin.
2. Ü-1: Passkey oturumu cihazdaki bütün kasalarla açılsın, çember kurulunca ve katılınca yenilensin. Telefonla Sepolia'da test edilsin.
3. O-1: Metadata rotalarına Redis tabanlı hız sınırı eklensin. RPC hatasında kayıt reddedilsin, doğrulanmamış kayıtlara ayrı bir sınır konsun.
4. O-3: Güvenlik başlıkları eklensin.
5. D-7 ve lisans: Dokümanlardaki Mac kullanıcı adı içeren yollar temizlensin, bir `LICENSE` dosyası (örneğin MIT veya Apache-2.0) eklensin.

**Hibe başvurusundan önce**
6. O-2 ve T-2: Aynı isme izin verilmesin, adres ve "doğrulandı" rozeti gösterilsin, onay ekranına uyarılar eklensin.
7. Ü-2: Sıra ve tarih düzenleme ile iptal düğmesi eklensin.
8. Ödeme hatırlatması, "test USDC al" düğmesi ve herkese açık istatistik sayfası eklensin.
9. H-1 ve H-2: Hibe taslağı güncellensin. Test sayıları düzeltilsin. "Bağımsız inceleme" yerine "farklı yapay zekâ hesaplarının çapraz incelemesi; dış insan denetimi henüz yok" yazılsın. Kasanın organizatör yerine kurallarla yönetilmesi tercihi gerekçesiyle anlatılsın.
10. Netlify'da canlıya al, Sepolia 2. turu tamamla, 2-3 gerçek grupla testnet pilotu yap.

**Mainnet'ten önce (hibe sonrası)**
11. Dış, insan tarafından yapılan bir güvenlik denetimi.
12. İlk koridor ülkeleri için avukat görüşü: çıkışta iade olmaması, ülke engelinin yeterliliği, kasanın kimin kontrolünde olduğu.
13. Bir keeper görevi, gerçek USDC davranışının doğrulanması, kalan düşük bulgular.

## H. Hibe dosyası notları

- **H-1. "Bağımsız inceleme" ifadesi.** `GRANT_DRAFT.md` içindeki incelemeler başka yapay zekâ hesaplarının yaptığı çapraz incelemeler. Bunlar değerli, ama jüri "independent review" ifadesini insan veya dış denetim olarak anlayabilir. Açıkça yazılmalı, yoksa güven kaybı yaşanır.
- **H-2. Eski sayılar.** Taslakta "245 app unit tests across 24 files" yazıyor, sabah notunda 282 test ve 26 dosya. Başvurudan önce bütün sayılar `main` üzerinden yeniden alınmalı.
- **H-3. Başvuru engelleyiciler.** Canlı demo linki, public repo, lisans ve video linki eksik.

---

*Bu rapor salt okuma ile yapılmış bir kod incelemesidir ve resmî bir güvenlik denetimi yerine geçmez. Satır numaraları `901ef0c` commit'ine göredir.*
