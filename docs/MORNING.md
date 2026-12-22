# Sabah notu · 22 Aralık 2026

Bu dosya sizin tek rehberiniz. Komutlar **Terminal** uygulamasında çalışır (Mac: `Cmd + Boşluk` → "Terminal" → Enter); olduğu gibi kopyalayıp yapıştırın.
Dün geceki çalışmanın notu arşive taşındı: [archive/MORNING-history.md](archive/MORNING-history.md).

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
4. **Netlify + Upstash kurulumu** (aşağıda "Sizin yapmanız gerekenler" 1. madde; ayrıntılar #68 ile güncellenen [DEPLOY.md](DEPLOY.md)). Değişken eklemeden yapılan ilk yayında her sayfa 500 hatası verir; bu normal, değişkenleri girip tekrar yayınlayın.
5. **VPN ile ülke engeli** (IN/GH/ZA), **telefonda passkey testi**, **birikim kasası `--resume`** (kilit 3 Aralık'ta açıldı, hâlâ çalıştırılmadı), **avukat**, **dış güvenlik denetimi** ve **hibe alanları**: aşağıdaki listeler hâlâ geçerli.

## Önceki yapılacaklar listesi (4 Aralık; hâlâ geçerli)

1. **Kontrat V2:** uygulamaya bağlandı (varsayılan kapalı); davet listesi ve iptal ekranı #66 ile geldi. Sepolia'ya kurmadan önce gerçek bir Cartridge passkey ile denenmeli: imza 128 alana sığıyor mu, organizatör hesabı `'VALID'` döndürüyor mu? Sonra ajana: "V2'yi Sepolia'ya kur".
2. **Eski dalları silmek (isteğe bağlı, ~5 dakika):**
   - https://github.com/binharold/altinginibe/branches adresinde [archive/branches.md](archive/branches.md) tablosundaki 50 dalın yanındaki çöp kutusu simgesine basın. `main` ve açık PR'ın dalı `claude/friendly-heisenberg-ogufcr` kalsın.
   - Hiçbir şey kaybolmaz: liste ve geri getirme komutu [archive/branches.md](archive/branches.md)'de.
3. **Kilitli birikim kasası Sepolia'da (1. aşama bitti, 1 Aralık):**
   - **Kilit açılışı: 3 Aralık 2026 12:53:36 UTC = Türkiye saatiyle 15:53:36.**
   - Bu saatten sonra Terminal'de şunu çalıştırın: `cd ~/Desktop/altinginibe && git pull && scripts/sepolia-savings-e2e.sh --resume`.
   - Ekranda `PASS sepolia-savings-e2e --resume: phase Completed, vault balance 0` görmelisiniz. Erken çalıştırırsanız hiçbir işlem göndermeden "Too early" der.
   - Adresler ve işlemler: [STATUS.md](STATUS.md#sepolia-savings-deployment-phase-1-done-2026-12-01---resume-pending). İsterseniz ajana sadece "Birikim --resume adımını çalıştır" deyin.
4. **Netlify:** kurun (aşağıda 1. madde), sonra ajana "Netlify adresi şu: <adres>. N-2 için ülke ve IP başlığı taklidini iki kez dene" deyin.
5. **Telefonda passkey testi (Sepolia, Netlify'dan sonra):** aşağıda 2. madde. Ayrıca şunlara bakın:
   - Oturum listesinde her çember için "Approve one contribution" görünüyor mu?
   - Ödeme fazladan onay ve gas istemeden geçiyor mu?
   - "Çemberden ayrıl" passkey onayı istiyor mu?
   - Cartridge giriş penceresinde hangi seçenekler var (passkey, Google, SMS, şifre)?
   - Konsolda `Refused to ...` uyarısı var mı? CSP artık zorunlu. Giriş veya ödeme bozulursa Netlify'da `CSP_SCRIPT_POLICY` = `report` girip **Clear cache and deploy** yapın ([DEPLOY.md](DEPLOY.md#page-script-policy-csp_script_policy)).
   - Sonra ajana: "Passkey testini yaptım, sonuç şu: <ne gördünüz>."
6. **STRK20 gizli mod elle testi (bilgisayar tarayıcısı):**
   - Ready veya Xverse kurun (Sepolia).
   - https://starknet-faucet.vercel.app/ adresinden test STRK alın.
   - Cüzdanda biraz STRK'yı **shield** edin; **viewing key'i dışa aktarıp saklayın**.
   - [STRK20_PRIVATE_MODE.md → 7. bölüm](STRK20_PRIVATE_MODE.md#7-manual-test-steps-sepolia-real-wallet) adımlarını izleyin.
   - Sonra ajana: "Gizli mod testini <cüzdan adı, sürümü> ile yaptım, sonuç şu: <her adım geçti/kaldı, işlem hash'leri>."
7. **Lisanslı para yatırma/çekme (ramp):**
   - Gerçek bir aracı kurum için o şirketle sizin hesap açmanız ve avukat görüşü gerekiyor ([RAMPS.md 5. bölüm](RAMPS.md#5-app-integration-applibramps-2026-12-02)).
   - Kod hazır, varsayılan kapalı.
8. **Çeviriler:** siteyi herkese açmadan önce Urduca ve Tagalogca bilen birine okutun (çeviriler yapay zekâ taslağı).
9. **Avukat ve dış denetim:** aşağıda 3. ve 4. madde.
10. **Hibe başvurusu:** [GRANT_DRAFT.md](GRANT_DRAFT.md) bugünkü durumla güncellendi (4. bölüm, "Added on 2026-12-02").
    - `[OWNER: ...]` alanlarını doldurun (aşağıda 5. madde).
    - Başvuruyu siz gönderirsiniz.
11. **Alan adları:** `crewturn.com`, `crewturn.app` ve `crewturn.net` alın, sonra marka araştırmasını yapın (aşağıda **Marka**).

> **Hatırlatma:** Bir sohbete GitHub erişim anahtarı (PAT) yapıştırdıysanız https://github.com/settings/tokens adresinden iptal edin. Telefonun saati otomatik (ağdan) ayarlı kalsın.

## Sizin yapmanız gerekenler

### 1. Netlify + ücretsiz Upstash Redis kurulumu · ~30 dakika
Ayrıntılı rehber: [DEPLOY.md → Netlify](DEPLOY.md#netlify-free-plan--free-upstash-redis). **Sadece ücretsiz planları kullanın**; kredi kartı isteyen ekran çıkarsa durun. **`PAYMASTER_API_KEY` girmeyin** (Cartridge kendi sponsorluğunu kullanıyor, `/api/paymaster` pasif; ileride açılacaksa önce `PAYMASTER_FORWARDER_ADDRESS` girilmeli ve sağlayıcının kendi panelinde harcama tavanı konmalı; hesap başı kota ve site geneli günlük sınır hazır).
1. **Netlify:** https://app.netlify.com/signup → GitHub ile **Free** plan. **Add new site** → **Import from Git** → **GitHub** → `binharold/altinginibe` ve **`main`**. (Listede yoksa **Configure Netlify on GitHub** → **Only select repositories** → `binharold/altinginibe` → **Save**; izin yönetimi: https://github.com/settings/installations.)
2. **Build ayarlarına dokunmayın:** `netlify.toml` klasörü (`app`), komutu (`npm run build`), yayını (`.next`), Node 22'yi ve ülke engelini (`country-gate`) otomatik ayarlar.
3. **Upstash Redis (Free):** https://console.upstash.com → **Redis** → **+ Create Database** (örn. `crewturn`, **Free**) → **Connect** → **REST** → `UPSTASH_REDIS_REST_URL` ve normal (Read Only olmayan) `UPSTASH_REDIS_REST_TOKEN` değerlerini kopyalayın.
4. **Ortam değişkenleri (Environment variables → Add a variable; asla `netlify.toml`'a yazmayın):**
   - `NEXT_PUBLIC_WALLET_MODE` = `starkzap`
   - `NEXT_PUBLIC_STARKNET_NETWORK` = `sepolia`
   - `NEXT_PUBLIC_STARKNET_RPC_URL` = `https://api.zan.top/public/starknet-sepolia/rpc/v0_10` ([DEPLOY.md](DEPLOY.md#3-environment-variables))
   - `NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS` = `0x0029f1471dfb46740de23814899b119bebb22a18a6442183b5b41d7effd9aa83` ([STATUS.md](STATUS.md) / [DEPLOY.md](DEPLOY.md#3-environment-variables))
   - `NEXT_PUBLIC_USDC_TOKEN_ADDRESS` = `0x0073e6ca104bd1cb3ab249e3dfed9df99dd2e6869735cb776fa7c386610671d0` ([STATUS.md](STATUS.md) / [DEPLOY.md](DEPLOY.md#3-environment-variables))
   - `NEXT_PUBLIC_VAULT_CLASS_HASH` = `0x0168e23a400cdb271fd4f48d61ac29d0e313cce851c9385bc1c5dd712f41a75f` ([STATUS.md](STATUS.md) / [DEPLOY.md](DEPLOY.md#3-environment-variables))
   - `NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK` = `18866511` ([DEPLOY.md](DEPLOY.md#3-environment-variables))
   - `NEXT_PUBLIC_APP_URL` = `https://<ad>.netlify.app` (sonunda `/` yok; sonradan eklerseniz 5. adımdaki önbellekli yayını yapın)
   - *Yalnızca sunucu (gizli, asla `NEXT_PUBLIC_` eklemeyin):* `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`; isteğe bağlı: `PAYMASTER_FORWARDER_ADDRESS` (sadece AVNU'nun resmi kaynağından; yokken imzalı sponsorlu işlemler bilerek reddedilir), `PAYMASTER_API_KEY` (**şimdilik boş bırakın**), `PAYMASTER_URL` (boş bırakın).
   - *Not:* `BLOCKED_COUNTRIES` boşken Hindistan (`IN`), Gana (`GH`), Güney Afrika (`ZA`) engellenir. `PAYMASTER_ALLOW_SELF_HOSTED`, `ALLOW_MOCK_IN_PRODUCTION` ve `GEO_MISSING_POLICY` eklemeyin.
5. **Deploy:** **Deploy**'a basın. `NEXT_PUBLIC_*` değiştirirseniz **Deploys** → **Trigger deploy** → **Clear cache and deploy**.
6. **Yayın sonrası kontrol:**
   - **(a)** İzinli ülkeden `/` ve `/join` normal açılır; `https://<ad>.netlify.app/?circle=0x602ee971db2ecf42ad9926d527bcc1a3391ab63796ab9e0dc0ec432bc9c8c8a` adresinde **25 USDC/week** görünür; davet linkleri `https://<ad>.netlify.app` ile başlar ve `metadata store not configured` hatası çıkmaz.
   - **(b)** `/blocked` doğrudan açılır. **(c)** *(İsteğe bağlı VPN)* `IN`/`GH`/`ZA` seçilince `/blocked`'a yönlenir, `/api/paymaster` `451` döner.
   - **(d)** Herkes `/blocked` görüyorsa `main` dalından yayınlandığını ve **Edge Functions** altında `country-gate` olduğunu kontrol edin (`GEO_MISSING_POLICY` değiştirmeyin; [DEPLOY.md → Troubleshooting](DEPLOY.md#troubleshooting)).
   - **(e)** Sponsorlu işlemler herkeste `429` verirse **Logs → Functions** içinde `[paymaster] Netlify edge meta header is not bound to this request` arayıp çıkarsa ajana bildirin.
   - **(f)** *(İsteğe bağlı)* `curl -s -i -X POST -H 'content-type: application/json' --data '{}' https://<ad>.netlify.app/api/circles/0x0123abc/view | head -5` → ilk satır `404` olmalı (JSON veya HTML çıkabilir, hangisi olduğunu ajana söyleyin).
   - **(g)** Güvenlik başlıkları (her satır tam **bir kez** çıkmalı; iki kez çıkarsa ajana söyleyin):
     ```bash
     curl -sI https://<ad>.netlify.app/ | grep -iE '^(x-frame-options|x-content-type-options|referrer-policy|strict-transport-security|permissions-policy|content-security-policy(-report-only)?):'
     ```
- **Sonra ajana:** "Netlify adresi şu: <adres>. Kontrol et ve STATUS'a yaz."

### 2. Telefonda passkey testi · ~20 dakika · Netlify'dan (1. madde) sonra
- **iPhone (Safari)** ve **Android (Chrome)** ile deneyin. Kontrol listesi: [reviews/R7-xreview-passkey.md → Owner Checklist](reviews/R7-xreview-passkey.md#needs-a-real-phone-test-owner-checklist).
- `https://<ad>.netlify.app` → **Sign in with passkey** → Cartridge kullanıcı adı seçin → çember kur, ikinci telefonla davet linkinden katıl, "Get test USDC", ödeme yap, 5. çember.
- **Başarı:** gas istenmez; katılanın isminin yanında **Verified** rozeti çıkar. Rozet **Unverified** kalırsa çember ekranındaki sarı kutuda **Verify my name** düğmesine basın (passkey onayı ister); rozet **Verified** olmalı. Sonucu not edin. **Sonra ajana:** "Passkey testini yaptım, sonuç şu: <ne gördünüz>. Notlara ve STATUS'a yaz. Konsolda CSP uyarısı var mı bak."

### 3. Avukat · hibeden önce önerilir
[LEGAL_QUESTIONS.md](LEGAL_QUESTIONS.md) **5. bölümünü** gösterin: **T-1** (çıkan/ödemeyi kesen kişinin kaybı kimde kalır?), **ülke engeli** (IN/GH/ZA yeterli mi?) ve **kurallarla yönetilen kasa** (RFP "organizatörün tuttuğu kasa" diyor; bizde kasa kurallarla yönetiliyor, fark doğurur mu?).

### 4. Dış güvenlik denetimi · **mainnet'ten önce şart**
Bugüne kadar sadece farklı yapay zeka hesapları çapraz inceleme yaptı; **insan dış denetim yok**. Admin anahtarı olmadığı için kontrat hataları geri alınamaz. Mainnet'ten önce bağımsız bir güvenlik firmasına denetletin; teklif almadan hibe bütçesine rakam yazmayın.

### 5. Hibe alanları, repo görünürlüğü, eski commit bilgileri · ~1 saat
- **[GRANT_DRAFT.md](GRANT_DRAFT.md):** `[OWNER: ...]` alanlarını doldurun (aşağıdaki tablo); başvuruyu **siz** gönderirsiniz.
- **Repo görünürlüğü:** Şu an gizli; **MIT LICENSE** kök dizinde, kişisel yollar temizlendi. Açmadan önce ajana "gizli bilgi taraması yap" deyin. Açtıktan sonra GitHub'da **Settings → Code security → Private vulnerability reporting → Enable** yapın (`SECURITY.md` güvenlik bildirimlerini oraya yönlendiriyor; bu ayarı ajanlar değiştiremez).
- **Eski commit bilgileri (D-7):** Eski commit'lerde yazar adı/e-posta duruyor; silmek geçmişi yeniden yazma ve force-push gerektirir (ajanlar yapamaz). Açmadan önce karar verin.
- **Sonra ajana:** "Hibe taslağındaki OWNER alanlarını doldurdum, tutarlılığı kontrol et."

## Hibe formunda sizin dolduracağınız alanlar
Resmî sayfa: https://www.starknet.io/grants/seed-grants/ (29 Kasım 2026) — en fazla **25.000 $** (**STRK**), MVP/prototip + **3 aylık** net plan, **KYC/KYB zorunlu**, sonuç ~**4 hafta**, son tarih yok. Form linki https://tinyurl.com/starknet-seed-grants açılmadı (sorular doğrulanmadı). Aşağıdaki öneriler sadece fikirdir:

| Alan (GRANT_DRAFT.md) | Ne demek | Ne yapılabilir |
|---|---|---|
| §2 pazar kaynağı | Kullanıcı/pazar büyüklüğü kaynağı | **Boş bırakılabilir**; güvenilir linkli kaynak yoksa satırı silin. |
| §4 demo video linki | Videonun internetteki adresi | **Öneri:** YouTube'a "Liste dışı" (unlisted) yükleyin; yoksa satırı silin. |
| §7 dış denetim (audit) | Dış güvenlik firması incelemesi | **Öneri:** "Not decided yet; we will request quotes during month 1." |
| §7 repo erişimi | Değerlendiriciler kodu nasıl görür | **Öneri:** Repoyu açıp repo linkini yazın. |
| §7 hukuk hedefi | Kaç ülke çifti için avukat görüşü | **Öneri:** 1 (ör. UK ↔ Pakistan); bütçe yoksa "documented status" yeter. |
| §7 pilot çember ve üye sayısı | Test ağında deneyecek gerçek grup | **Öneri:** Sadece tanıdığınız grupları yazın (ör. 2 çember — hedef olarak). |
| §7 web sitesi | Dokümanlar için site | **Boş bırakılabilir** (dokümanlar repoda). |
| §8 toplam tutar | İstenen para (≤ 25.000 $ STRK) | **Öneri:** Gerçek tekliflere dayanan alt kalemlerin toplamı. |
| §8 mühendislik | Geliştirme emeği | Saat ücretinize ve 3 aylık plana göre siz belirleyin. |
| §8 güvenlik | Denetim hazırlığı | Teklif almadan rakam yazmayın (yoksa 0). |
| §8 hukuk | Avukat ücreti | Teklif yoksa 0 veya satırı silin. |
| §8 altyapı | Sunucu, veritabanı, test telefonu | Her şey ücretsiz planda; sadece alacağınız test telefonu varsa yazın. |
| §8 pilot, tasarım, çeviri | Kullanıcı çalışması ve çeviri | Gerçek plan yoksa 0 yazılabilir. |
| §11 ekip | Kim yapıyor, deneyim, profil linki | **Doldurulmalı** (LinkedIn/GitHub). |
| §11 Starknet topluluğu | Hackathon / builder programı | Yoksa "none yet" yazın (**boş bırakılabilir**). |
| §11 iletişim | E-posta veya Telegram | **Doldurulmalı.** |

## Marka
**Ad: Crewturn** ("Your crew, your turn": ekip sırayla parayı alır). 1 Aralık'ta seçildi; elenen adaylar ve nedenleri [PLAN.md §9](PLAN.md#9-brand-name-proposals)'da. 1 Aralık'ta `crewturn.com`, `crewturn.app` ve `crewturn.net` kayıt sunucularında boştu.

- **Alan adlarını siz alın:** ödeme gerektiği için ajan alamaz. Herhangi bir alan adı firmasından üçünü de alın; ne kadar erken o kadar iyi.
- **Marka araştırması:** genel internet aramasında aynı adla bir şirket, uygulama veya marka çıkmadı, ama bu kesin kontrol değil. Herkese açmadan önce WIPO Global Brand Database (https://branddb.wipo.int), USPTO ve EUIPO'da "Crewturn" aratın; mümkünse avukata da sorun (aşağıda 3. madde).
- **GitHub deposunun adı (isteğe bağlı):** depo hâlâ `altinginibe`. İsterseniz GitHub'da Settings → General → Repository name ile değiştirin; GitHub eski adresi yeni adrese yönlendirir. Bu bir GitHub ayarı olduğu için ajan değiştiremez.

## Uygulamayı tek komutla deneyin
```bash
cd ~/Desktop/altinginibe && scripts/demo.sh
```
Yerel test ağını açar, örnek çemberleri kurar ve http://127.0.0.1:3000 adresinde başlatır (`Ctrl + C` ile kapanır).

## Açık kalan işler
Hiçbiri acil değil, para kaybı riski yok. Ayrıntılar: [reviews/R7-owner-audit-response.md](reviews/R7-owner-audit-response.md) · [reviews/R8-owner-review-response.md](reviews/R8-owner-review-response.md).
- R8'de istenmeyenler (A-6 artımlı istatistik taraması, F-2, F-4) sonraya kaldı. A-5 (tam CSP) 2 Aralık'ta anahtarlı (nonce) olarak geldi; telefon testinden sonra tek ayarla zorunlu yapılır (PR #25). "Verify my name" düğmesi ve `SECURITY.md` 1 Aralık düzeltmeleriyle geldi (PR #12, `main`'de). A-8 paymaster kotası PR #6 ile `main`'de; site geneli günlük sınır 1 Aralık düzeltmesinde.
- **Davet iptali ve süresi (G4), reddedilenin tekrar başvurması (Bulgu 9):** V2 kontratta çözüldü ([PR #28](https://github.com/binharold/altinginibe/pull/28), `main`'de); uygulama ekranları [#66](https://github.com/binharold/altinginibe/pull/66)'da. Kullanıma açılması gerçek passkey testi ve V2'nin Sepolia kurulumundan sonra.
- **Davet spamı (XR4-1):** Çok sahte katılma isteği ödeme geçmişinin bir kısmını "bilinmiyor" gösterebilir; para, "kim ödedi" ve borç tutarları etkilenmez. Tam engelleme V2 önerisinde (PR #28): imzalı bilet olmadan istek gönderilemiyor.
- **Canlı AVNU testi** yapılmadı (`PAYMASTER_API_KEY`, 1. madde); küçük test/kalite işleri sonraya kaldı (XCF-7, XCF-8, XST-3, XST-7..9, XR4-3..6).
- **E-posta ile giriş:** Cartridge 0.13.16'da e-posta seçeneği yok; Google, SMS ve şifre var (anahtar Cartridge tarafında, bizde değil). Privy gibi e-posta çözümleri imzayı sunucumuzdan attığı için kapalı kalıyor.
- CI'daki 4 `npm warn deprecated` uyarısı (Cartridge/ESLint) testleri etkilemez; Starkzap Cartridge 0.14'ü destekleyince ajana "Cartridge 0.14'e geç ve passkey girişini test et" deyin.
