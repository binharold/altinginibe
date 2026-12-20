# Sabah notu · 20 Aralık 2026

Bu dosya sizin tek rehberiniz. Komutlar **Terminal** uygulamasında çalışır (Mac: `Cmd + Boşluk` → "Terminal" → Enter); olduğu gibi kopyalayıp yapıştırın.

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

1. **STRK20 gizli mod, gerçek Ready veya Xverse ile (Sepolia):** [STRK20_PRIVATE_MODE.md](STRK20_PRIVATE_MODE.md) 7. bölüm ve 7.1 listesi. Özellikle şunlar:
   - cüzdan 10 dakikalık bakiye iznine uyuyor mu;
   - hangi hata kodunu döndürüyor;
   - test USDC'yi shield ediyor mu;
   - `pay_arrears`, `leave` ve potun özel bakiyeye dönüşü gerçek gizli hesapla çalışıyor mu;
   - yetersiz shield edilmiş STRK'de 119 hatası geliyor mu;
   - hesap değiştirme olayları nasıl işleniyor.
2. **Telefonda passkey ve gas'sız ödeme testi** (Netlify kurulduktan sonra; aşağıdaki eski listede 4. ve 5. madde).
3. **Ülke engeli:** Netlify önizlemesinde VPN ile IN/GH/ZA'dan deneyin.
   - Bilinmeyen konumlarda Netlify'ın hangi ülke kodunu gönderdiği (ör. `XX`) bilinmiyor; şu an izinli sayılıyor (#55, N-4).
4. **Karar sizde:** çember bilgileri (isimler, üye adresleri) Redis'te süresiz kalıyor, çember bittikten sonra bile. Ne kadar tutulacağına avukatla karar verin ([LEGAL_QUESTIONS.md](LEGAL_QUESTIONS.md) 8. soru; #55, N-3).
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

## Önceki yapılacaklar listesi (4 Aralık; bu gece yeniden kontrol edilmedi)

1. **Kontrat V2:** uygulamaya bağlandı (varsayılan kapalı). Sepolia'ya kurmadan önce gerçek bir Cartridge passkey ile denenmeli: imza 128 alana sığıyor mu, organizatör hesabı `'VALID'` döndürüyor mu? Sonra ajana: "V2'yi Sepolia'ya kur".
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
- **Davet iptali ve süresi (G4), reddedilenin tekrar başvurması (Bulgu 9):** V2 kontratta çözüldü ([PR #28](https://github.com/binharold/altinginibe/pull/28), `main`'de). Uygulamaya bağlanması Sepolia kurulumundan sonra.
- **Davet spamı (XR4-1):** Çok sahte katılma isteği ödeme geçmişinin bir kısmını "bilinmiyor" gösterebilir; para, "kim ödedi" ve borç tutarları etkilenmez. Tam engelleme V2 önerisinde (PR #28): imzalı bilet olmadan istek gönderilemiyor.
- **Canlı AVNU testi** yapılmadı (`PAYMASTER_API_KEY`, 1. madde); küçük test/kalite işleri sonraya kaldı (XCF-7, XCF-8, XST-3, XST-7..9, XR4-3..6).
- **E-posta ile giriş:** Cartridge 0.13.16'da e-posta seçeneği yok; Google, SMS ve şifre var (anahtar Cartridge tarafında, bizde değil). Privy gibi e-posta çözümleri imzayı sunucumuzdan attığı için kapalı kalıyor.
- CI'daki 4 `npm warn deprecated` uyarısı (Cartridge/ESLint) testleri etkilemez; Starkzap Cartridge 0.14'ü destekleyince ajana "Cartridge 0.14'e geç ve passkey girişini test et" deyin.
