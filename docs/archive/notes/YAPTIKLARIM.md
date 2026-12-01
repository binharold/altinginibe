# Yaptıklarım: STRK20 gizli mod (beta)

**Tarih:** 30 Kasım 2026
**Dal:** `claude/strk20-private-mode` (ana iş commit'i `1772a3c`)
**Taslak PR:** https://github.com/binharold/altinginibe/pull/1. `main`'e birleştirilmedi, kontrolü başka bir hesap yapacak.
**Ayrıntılı İngilizce tasarım belgesi:** [STRK20_PRIVATE_MODE.md](../../STRK20_PRIVATE_MODE.md)

## Kısaca

Uygulamaya isteğe bağlı bir **gizli mod (beta)** ekledim. Üye, ana cüzdanını çembere hiç bağlamadan Ready veya Xverse cüzdanıyla, **o çembere özel bir STRK20 shadow account** üzerinden katılabiliyor. Aynı hesapla sırayı onaylayabiliyor, ödeme yapabiliyor ve potunu alabiliyor. Kasa (vault) yalnızca shadow adresi görüyor.

- **Varsayılan olarak kapalı.** Yalnızca `NEXT_PUBLIC_PRIVATE_MODE=1` ile açılır. Bunun için ayrıca `NEXT_PUBLIC_WALLET_MODE=starkzap` ve `NEXT_PUBLIC_STARKNET_NETWORK=sepolia` gerekir.
- **Sadece Sepolia, sadece üyeler için.** Çember kurma ve organizatör işlemleri imza atabilen hesaplarla (passkey) yapılmaya devam ediyor.
- **Cartridge passkey girişi aynen duruyor** ve varsayılan yol olmaya devam ediyor.
- **Gerçek cüzdanla henüz denenmedi.** Testler sahte (mock) cüzdanla yapıldı.

## İnceleme düzeltmeleri (30 Kasım)

Paylaştığınız inceleme raporundaki tüm maddeleri (A1–A6, S1–S6, O1–O5) kodda düzelttim. Her maddenin ayrıntısı İngilizce olarak [reviews/PR1-strk20-review-response.md](../../reviews/PR1-strk20-review-response.md) dosyasında.

- **A1, isim kapma (en önemlisi):** Davet linkini bilen biri artık üyenin adına isim yazamıyor.
  - Üye katılırken tarayıcı rastgele bir gizli sayı üretiyor.
  - Katılma işlemine, bu sayıdan türetilen bir adrese **0 USDC'lik** bir transfer ekleniyor. Para hareket etmiyor.
  - Sunucu ismi yalnızca bu gizli sayıyı bilen kişiden kabul ediyor. Zinciri izleyen biri bu sayıyı göremez.
  - İsim kaydı bir sebeple başarısız olursa panelde **"Save my name"** düğmesi çıkıyor. Bu düğme yeni bir işlem ya da cüzdan onayı istemiyor.
- **A2, isim gizliliği:** Katılma adımında "takma ad kullanın" uyarısı ve **"Suggest a nickname"** düğmesi var. Uyarı ekranı da bunu söylüyor. Ekran değiştiği için herkese bir kez daha gösteriliyor.
- **A3, sahte cüzdan:** Aynı isimli iki cüzdan varsa ikisi de listeleniyor. Ayrıca bir uyarı çıkıyor ve her birinin kimliği ile sürümü gösteriliyor. Bağlantı isimle değil, her cüzdana verilen ayrı bir kimlikle yapılıyor.
- **A4, geniş izin listesi:** Shadow hesap artık yalnızca üye işlemlerini yapabiliyor: katılma, sıra onayı, ayrılma, ödeme, borç ödeme, potu serbest bırakma. Organizatör işlemleri cüzdana sorulmadan reddediliyor.
- **A5 ve S4, altyapı ve adres kontrolü:** Para hareket etmeden önce her seferinde iki şey kontrol ediliyor:
  - Altyapı değişmemiş olmalı. Bu kontrol en fazla 10 dakikada bir yenileniyor.
  - Shadow adres zincirde gerçekten bu üyenin çember kimliği olmalı.
  - Biri tutmazsa hiçbir şey gönderilmiyor.
- **A6:** Gizli isim kayıtlarının artık kendi hız sınırı var (çember başına dakikada 20).
- **S1, S2, S3, S5, S6:**
  - Yanlış hata mesajı düzeltildi.
  - Hızlı art arda tıklamalar artık sorun çıkarmıyor.
  - Okunamayan bakiye "0" değil, "could not read" olarak gösteriliyor.
  - Gereksiz kontrol kaldırıldı.
- **O1–O5:**
  - Pot alınırken artık yalnızca üyenin kendi turu okunuyor.
  - Bakiye her yenilemede değil, yalnızca gerekince okunuyor.
  - Bayrak kapalıyken gizli mod kodu hiç yüklenmiyor.
  - İsim kaydı katılmadan hemen sonra deneniyor.
  - Sunucu, tekrar eden zincir okumalarını kısa süre önbellekte tutuyor.
- **Raporun kaçırdığı nokta:** İlk sürüm, isimle shadow adresi tarayıcının localStorage'ına da yazıyordu. Artık yazmıyor. Cihazda yalnızca isim kaydı bitene kadar (genelde birkaç saniye) bekleyen bir kayıt tutuluyor. Ana cüzdan adresi hiçbir zaman saklanmıyor.

Kontratlara yine dokunulmadı, yeni paket eklenmedi. Gerçek cüzdanla deneme hâlâ yapılmadı. 0 USDC'lik kanıt transferini gerçek cüzdanın kabul edip etmediği de bu denemede görülecek.

## Dokunmadıklarım

- `contracts/` klasörüne dokunmadım; yeni kontrat yazmadım ve deploy etmedim.
- `main` dalına push veya merge yapmadım.
- GitHub ayarlarına, gizli anahtarlara ve `PAYMASTER_API_KEY`'e dokunmadım. Mainnet'e hiçbir şey yapmadım.
- Yeni npm paketi eklemedim. `@starknet-io/get-starknet-discovery` paketini denedim ama çok fazla bağımlılık getirdiği için geri aldım; yerine küçük bir cüzdan keşif kodu yazdım.

## Ne yaptım

1. **Araştırma (ezberden değil, kaynaktan):**
   - Belgeler: `strk20.starknet.io/llms.txt`, `llms-full.txt` ve shadow accounts sayfası.
   - Üç örnek repo: `starkience/strk20-shadow-account-starter`, `starkience/shadow-account-demo` ve `Akashneelesh/strk20-starter-kit`.
   - StarkWare'in `ShadowAccountAnonymizer` kaynak kodu.
   - starknet.js 10.8.0 ve Wallet API 0.10.4 tipleri.
   - Sepolia adreslerini hem belgedeki "contract addresses" sayfasından hem de zincirden canlı okuyarak doğruladım:
     - Havuz: `0x0254a6b2997ef52e9f830ce1f543f6b29768295e8d17e2267d672c552cfe0d91`
     - `ShadowAccountAnonymizer`: `0x010a2285310c107c731d997afc147afb7495daff6397c2d242133d9fe8d9b147`
2. **Cüzdan bağlantısı (yalnızca gizli mod için):**
   - Ready/Xverse, starknet.js `WalletAccountV6` ile bağlanıyor.
   - Cüzdanın Wallet API 0.10.4'ü desteklediği ve Sepolia'da olduğu kontrol ediliyor.
   - Cüzdan hesap veya ağ değiştirirse gizli mod kendini kapatıyor.
3. **Shadow adres:**
   - `dapp_name` sabit olarak `altinginibe`.
   - Nonce her çember için kasa adresinden türetiliyor. Böylece:
     - Aynı cüzdan her cihazda aynı shadow adresi buluyor; yerel kayıt kaybolsa bile pot kaybolmaz.
     - Üyenin farklı çemberleri birbirine bağlanmıyor.
   - Uygulama cüzdandan yalnızca **o çemberin** tam taahhüdünü (commitment) istiyor. Tüm çemberleri ele verecek "kısmi taahhüdü" (partial commitment) hiç istemiyor.
   - Adres hesabını canlı Sepolia kontratıyla karşılaştırdım; 3 örnekte de aynı sonuç çıktı. Kullanmadan önce zincirle tekrar kontrol ediliyor; tutmazsa hiçbir şey gönderilmeden duruluyor.
4. **Katılma:** `request_join` çağrısı `shadow_account_invoke` üzerinden yapılıyor, yani kasada üye shadow adres oluyor.
5. **Ödeme:**
   - Gizli bakiyeden **tam katkı tutarı** shadow adrese çekiliyor.
   - Aynı işlemde `approve(kasa, katkı)` + `contribute(r)` yapılıyor. Turun son ödeyeniyse `release_payout(r)` de ekleniyor.
   - Shadow hesap yalnızca kendi çemberinin kasasında üye işlemlerini yapabiliyor ve yalnızca tam tutarda onay verebiliyor (inceleme A4 ile daraltıldı).
6. **Pot alma:**
   - Pot shadow adrese geliyor.
   - **"Return to private balance"** düğmesi gerekiyorsa önce potu serbest bırakıyor, sonra tüm bakiyeyi açık not (open note) ile gizli bakiyeye geri alıyor.
7. **İsimler:**
   - Shadow hesap imza atamıyor. Ana cüzdanla da imzalatmadım, çünkü bu, bağlantıyı sunucuya sızdırırdı.
   - Bunun yerine yeni bir sunucu yolu ekledim: `/api/circles/[vault]/private-claims`. Gizli mod kapalıyken 404 döner.
   - Sunucu, adresin gerçekten resmi shadow account olduğunu ve kasada bekleyen ya da üye olduğunu zincirden kontrol ediyor.
   - İnceleme A1'den sonra sunucu ayrıca katılma işlemindeki gizli kanıtı da istiyor (yukarıda).
   - İsim **"Private member"** rozetiyle, doğrulanmamış olarak görünüyor. Bir kez yazılıyor; sonradan kimse değiştiremiyor.
8. **Uyarı ekranı:** Kutu işaretlenmeden devam edilemiyor. Şunları anlatıyor:
   - Viewing key yedeği ve Ready/Xverse'ten dışa aktarma yolu
   - Kasa tutarlarının herkese açık olması
   - Sabit tutar ve tarihin gizliliği zayıflatması
   - Takma ad kullanılması gerektiği (isim doğrulanamaz, sonradan değişmez, davetliler ve sunucu görür)
   - Kimlerin hâlâ görebildiği (cüzdan, prover, relayer, RPC sağlayıcısı, sunucumuz)
   - Uygulamanın testnet ve beta olması
9. **Testnet araçları (panelde):**
   - "Mint 1,000 test USDC to my wallet"
   - "Shield test USDC"
   - "Check my private balance" (cüzdan önce izin sorar)
10. **Belgeler:**
    - Yeni: `docs/STRK20_PRIVATE_MODE.md` (İngilizce)
    - Güncellenenler: `README.md`, `app/README.md`, `app/.env.example`, `docs/DECISIONS.md`, `docs/STATUS.md`, `docs/MORNING.md` ve bu dosya.

## Kritik kontrol: MockUSDC gizli havuzda shield edilebiliyor mu?

**Protokol tarafında evet görünüyor, cüzdan tarafında bilinmiyor.**

- Sepolia havuzunun (sürüm 2.1) bir token izin listesi yok.
- Havuza başka test tokenları zaten yatırılmış; örneğin 8 ondalıklı TZEC.
- Bizim mUSDC'miz standart bir ERC-20, ama havuza hiç yatırılmamış.
- Ready/Xverse'in mUSDC'yi kabul edip etmediği **bilinmiyor**. Bunu panelden "Shield test USDC" ile deneyebilirsiniz.
- **Ücret:** Her gizli işlemde cüzdan, gizli bakiyeden yaklaşık **2 STRK** ücret çekiyor. mUSDC'nin piyasa fiyatı olmadığı için ücret mUSDC'den alınamaz; gizli bakiyede STRK de olmalı.
- **Cüzdanlar mUSDC'yi reddederse seçenekler** (karar sizin; hiçbir şey deploy etmedim):
  - **A (önerilen, kod değişmez):** Cüzdan ekiplerinden Sepolia'da özel token desteği isteyin.
  - **B (yeni deploy gerektirir):** Sepolia USDC'ye (`0x0512feac6339ff7889822cb5aa2a86c848e9d392bb0e3e237c008674feed8343`) bağlı yeni bir `CircleFactory` kurulabilir. Test parası https://faucet.circle.com/ adresinden alınır.
  - **C:** Test için normal (Cartridge) akışla devam edilir.

## Doğrulama sonuçları

- `scripts/verify.sh` (inceleme düzeltmelerinden sonra): **RESULT: OK**
  - 76 kontrat testi geçti.
  - 64 dosyada 902 uygulama testi geçti. Bunların 200'ü gizli mod testi (ilk sürümde 140'tı).
  - Lint, tip kontrolü, build ve 22 CI betiği testi geçti.
- İlk sürümde (commit `1772a3c`): 63 dosyada 842 uygulama testi, yine RESULT: OK.
- **GitHub CI** (commit `1772a3c`): push ve pull request çalıştırmalarının ikisi de **başarılı** (Contracts, App, Shell scripts).
  - https://github.com/binharold/altinginibe/actions/runs/46423048401
- **Ek kontroller:**
  - Gizli mod açık ve Sepolia ayarlarıyla üretim build'i başarılı.
  - Paneli gerçek Chromium tarayıcıda sahte cüzdanla, canlı Sepolia'ya karşı tıkladım: uyarı → bağlan → çember kimliği. Konsolda hata yoktu.
  - Düzeltmelerden sonra aynı denemeyi aynı isimli iki sahte cüzdanla tekrarladım. Yeni uyarı ekranı ve "aynı isimli cüzdan" uyarısı göründü. Seçtiğim cüzdan bağlandı, diğerine hiç istek gitmedi. Konsolda hata yoktu.

## Test edemediklerim

- Gerçek Ready veya Xverse cüzdanı (burada tarayıcı eklentisi yok).
- Gerçek proof üretimi, gerçek ücretler ve cüzdanın mUSDC'yi kabul edip etmediği.
- Gerçek cüzdanın katılma işlemindeki 0 USDC'lik kanıt transferini kabul edip etmediği. Reddederse gizli katılma o cüzdanla çalışmaz; hata mesajı gösterilir, hiçbir şey gönderilmez.
- Katılma sayfasındaki paneli gerçek tarayıcıda göremedim, çünkü kayıtlı bir davet kodu gerekiyor. Bu kısım yalnızca birim testleriyle kontrol edildi.

## Gerçek cüzdanla deneme (adım adım)

1. Bilgisayarda Chrome'a **Ready** veya **Xverse** eklentisini kurun ve ağı **Starknet Sepolia** yapın.
2. https://starknet-faucet.vercel.app/ adresinden cüzdanınıza test STRK alın (en az ~15 STRK).
3. Cüzdanda biraz STRK'yı **shield** edin. Bu, hesabınızı gizli havuza kaydeder. Ardından **viewing key'i dışa aktarıp** güvenli bir yere saklayın.
4. Dalı açın ve uygulamayı gizli mod açık olarak başlatın. Komutlar Terminal'de, sırayla çalıştırılır:
   ```bash
   cd ~/Desktop/altinginibe && git fetch origin && git checkout claude/strk20-private-mode
   ```
   ```bash
   cd ~/Desktop/altinginibe/app && npm ci
   ```
   ```bash
   cd ~/Desktop/altinginibe/app && NEXT_PUBLIC_PRIVATE_MODE=1 NEXT_PUBLIC_WALLET_MODE=starkzap NEXT_PUBLIC_STARKNET_NETWORK=sepolia NEXT_PUBLIC_STARKNET_RPC_URL=https://api.zan.top/public/starknet-sepolia/rpc/v0_10 NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS=0x0029f1471dfb46740de23814899b119bebb22a18a6442183b5b41d7effd9aa83 NEXT_PUBLIC_USDC_TOKEN_ADDRESS=0x0073e6ca104bd1cb3ab249e3dfed9df99dd2e6869735cb776fa7c386610671d0 NEXT_PUBLIC_VAULT_CLASS_HASH=0x0168e23a400cdb271fd4f48d61ac29d0e313cce851c9385bc1c5dd712f41a75f NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK=18866511 npm run dev
   ```
5. **Organizatör:** Ayrı bir tarayıcı profilinde http://localhost:3000 adresini açın, passkey ile girin, 2 kişilik haftalık bir çember kurun ve davet linkini kopyalayın.
6. **Üye:** Davet linkini cüzdanlı profilde açın.
   - **Private mode** panelinde uyarıyı okuyun, kutuyu işaretleyip **Continue** deyin.
   - Cüzdanı bağlayın.
   - **Use my private identity for this circle** deyin.
7. Panelde **Testnet tools** bölümünü açın:
   - Önce **Mint 1,000 test USDC to my wallet**, sonra **Shield test USDC** deyin (ör. 100).
   - Cüzdanın mUSDC'yi kabul edip etmediğini not edin.
   - Yaklaşık 10 blok bekleyip **Check my private balance** ile bakiyeyi kontrol edin.
8. Bir takma ad yazın (ya da **Suggest a nickname** deyin) ve **Join privately** deyin, cüzdanda onaylayın. Proof üretimi onlarca saniye sürebilir.
   - Cüzdan iki çağrı göstermeli: `request_join` ve 0 mUSDC'lik bir transfer (isim kanıtı). Cüzdanın bunu kabul edip etmediğini not edin.
   - Birkaç saniye içinde isminiz "Private member" rozetiyle görünmeli. Görünmezse panelde **Save my name** deyin.
9. Organizatör "Private member" rozetli isteği onaylasın ve sırayla tarihleri önersin. Siz sırayı onaylayın, sonra organizatör çemberi başlatsın.
10. Ödemeyi yapın. Voyager'da şunları görmelisiniz:
    - Havuzdan shadow adrese tam katkı tutarı gidiyor.
    - `contribute` shadow adresten yapılıyor.
    - Ana cüzdanınız hiçbir yerde görünmüyor.
11. Pot size geldiğinde **Return to private balance** deyin ve gizli bakiyenizi kontrol edin.
12. Sonuçları ajana yazın: cüzdan adı ve sürümü, her adımın geçip geçmediği, işlem hash'leri.

## Sizin yapmanız gerekenler (Owner action)

- Yukarıdaki elle testi Ready ile ve Xverse ile ayrı ayrı yapın.
- Cüzdanlar mUSDC'yi reddederse token seçeneğine karar verin (A, B veya C).
- Elle test geçene ve PR'ı başka bir hesap inceleyene kadar, herkese açık sitelerde `NEXT_PUBLIC_PRIVATE_MODE` ayarını boş bırakın.
