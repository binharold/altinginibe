# Sabah notu · 30 Kasım 2026

Bu dosya sizin tek rehberiniz. Komutlar **Terminal** uygulamasında çalışır (Mac: `Cmd + Boşluk` → "Terminal" → Enter); olduğu gibi kopyalayıp yapıştırın.

## Şu anki durum

- Her şey `main` dalında ve GitHub'da. Sepolia 2. tur belgeleri (`ai-panel/6991b122-1-1`) 30 Kasım'da `main`'e birleştirildi; çakışma yok. Otomatik testlerin (CI) son durumu: https://github.com/binharold/altinginibe/actions
- Testler (`scripts/verify.sh`, birleştirilmiş `main`): **RESULT: OK** — 76 kontrat testi, 53 dosyada 702 uygulama testi, lint, tip kontrolü, build ve 22 CI betiği testi geçti.
- R7 ve R8 inceleme bulguları düzeltildi: [reviews/R7-owner-audit-response.md](reviews/R7-owner-audit-response.md) · [reviews/R8-owner-review-response.md](reviews/R8-owner-review-response.md).
- **Sepolia'da tam bir çember uçtan uca tamamlandı** (30 Kasım): 2 tur ödendi, kasa bakiyesi 0. 2. tur işlemi: https://sepolia.voyager.online/tx/0x015a47febcc4c4b59327b079f3031616d0bf2f374cb94ac1b7f9d6feff404e65 · Kontratlara (`contracts/`) dokunulmadı (2 dk 14 sn demo videosu: `demo-output/demo-final.mp4`).
- Eski tur notları: [archive/MORNING-history.md](archive/MORNING-history.md)
- **STRK20 gizli mod (beta) taslak PR'da (30 Kasım):** `claude/strk20-private-mode` dalı, `main`'e birleştirilmedi. Üye, ana cüzdanını çembere bağlamadan Ready/Xverse ile her çembere özel bir "shadow account" üzerinden katılıp ödeyip potunu alabiliyor. Varsayılan kapalı (`NEXT_PUBLIC_PRIVATE_MODE=1` ile açılır), sadece Sepolia, kontratlara dokunulmadı. Gerçek cüzdanla henüz denenmedi. Türkçe özet ve adım adım deneme: [YAPTIKLARIM.md](YAPTIKLARIM.md) · İngilizce ayrıntı: [STRK20_PRIVATE_MODE.md](STRK20_PRIVATE_MODE.md).
- **Gizli mod inceleme raporu düzeltildi (30 Kasım):** Paylaştığınız rapordaki tüm maddeler (A1–A6, S1–S6, O1–O5) aynı dalda düzeltildi. En önemlisi A1: artık davet linkini bilen biri üyenin adına isim yazamıyor. `scripts/verify.sh` **RESULT: OK** (76 kontrat, 902 uygulama testi). Madde madde durum: [reviews/PR1-strk20-review-response.md](reviews/PR1-strk20-review-response.md) · Türkçe özet: [YAPTIKLARIM.md](YAPTIKLARIM.md).
- **Belge temizliği bitti (30 Kasım):** STATUS ~780 satırdan 117 satıra indi, bu dosya da kısaldı. Biten 29 tur notu ve 1 araştırma dosyası `docs/archive/` klasörüne taşındı, hiçbir şey silinmedi. Kalıcı 7 rehber `docs/notes/` içinde kaldı. Güvenlik inceleme raporları kanıt olarak `docs/reviews/` altında duruyor, dizini [reviews/README.md](reviews/README.md). Kırık bağlantı yok. Takılan bir şey yok.

## Sabah yapılacaklar

1. **Netlify + başlık taklidi testi:** Netlify'ı kurun (1. madde), sonra ajana "Netlify adresi şu: <adres>. N-2 için ülke ve IP başlığı taklidini iki kez dene" deyin.
2. **Telefonda passkey testi (Sepolia, Netlify'dan sonra):** Siteyi açın → **Sign in with passkey** → çember kurun → ikinci telefonla davet linkinden katılın → **Get test USDC** → ödeme yapın; gas istenmediğini, gerekirse **Refresh session** düğmesini ve ilk tarihe 24 saatten az kalınca **Start** düğmesinin kapalı olduğunu kontrol edin (aşağıda 2. madde). Sonra ajana: "Passkey testini yaptım, sonuç şu: <ne gördünüz>."
3. **Avukat soruları:** [LEGAL_QUESTIONS.md](LEGAL_QUESTIONS.md) 5. bölümü gösterin (3. madde).
4. **Dış insan güvenlik denetimi:** Mainnet'ten önce insan bir güvenlik firması kontratları denetlemeli (4. madde).
5. **Hibe başvurusu:** Sepolia çemberi bitti; [GRANT_DRAFT.md](GRANT_DRAFT.md) içindeki `[OWNER: ...]` alanlarını doldurun, repo görünürlüğüne karar verin (5. madde). Başvuruyu siz gönderirsiniz.
6. **STRK20 gizli mod elle testi (bilgisayar tarayıcısı):** Ready veya Xverse kurun (Sepolia), https://starknet-faucet.vercel.app/ adresinden test STRK alın, cüzdanda biraz STRK'yı **shield** edin ve **viewing key'i dışa aktarıp saklayın**. Sonra [STRK20_PRIVATE_MODE.md → 7. bölüm](STRK20_PRIVATE_MODE.md#7-manual-test-steps-sepolia-real-wallet) adımlarını izleyin (organizatör passkey ile ayrı tarayıcı profilinde). Özellikle bakın: cüzdan test USDC'yi (mUSDC) shield edebiliyor mu? Sonra ajana: "Gizli mod testini <cüzdan adı, sürümü> ile yaptım, sonuç şu: <her adım geçti/kaldı, işlem hash'leri>." Cüzdan mUSDC'yi reddederse token seçeneğine siz karar verirsiniz (aynı dosyada 5. bölüm).

> **Hatırlatma:** Bir sohbete GitHub erişim anahtarı (PAT) yapıştırdıysanız https://github.com/settings/tokens adresinden iptal edin. Telefonun saati otomatik (ağdan) ayarlı kalsın.

## Sizin yapmanız gerekenler

### 1. Netlify + ücretsiz Upstash Redis kurulumu · ~30 dakika
Ayrıntılı rehber: [DEPLOY.md → Netlify](DEPLOY.md#netlify-free-plan--free-upstash-redis). **Sadece ücretsiz planları kullanın**; kredi kartı isteyen ekran çıkarsa durun. **`PAYMASTER_API_KEY` girmeyin** (Cartridge kendi sponsorluğunu kullanıyor, `/api/paymaster` pasif; anahtar ancak R8 A-8 kota/zaman aşımı/`no-store` sonrası ve önce `PAYMASTER_FORWARDER_ADDRESS` girilerek açılır).
1. **Netlify:** https://app.netlify.com/signup → GitHub ile **Free** plan. **Add new site** → **Import from Git** → **GitHub** → `binharold/altinginibe` ve **`main`**. (Listede yoksa **Configure Netlify on GitHub** → **Only select repositories** → `binharold/altinginibe` → **Save**; izin yönetimi: https://github.com/settings/installations.)
2. **Build ayarlarına dokunmayın:** `netlify.toml` klasörü (`app`), komutu (`npm run build`), yayını (`.next`), Node 22'yi ve ülke engelini (`country-gate`) otomatik ayarlar.
3. **Upstash Redis (Free):** https://console.upstash.com → **Redis** → **+ Create Database** (örn. `altinginibe`, **Free**) → **Connect** → **REST** → `UPSTASH_REDIS_REST_URL` ve normal (Read Only olmayan) `UPSTASH_REDIS_REST_TOKEN` değerlerini kopyalayın.
4. **Ortam değişkenleri (Environment variables → Add a variable; asla `netlify.toml`'a yazmayın):**
   - `NEXT_PUBLIC_WALLET_MODE` = `starkzap`
   - `NEXT_PUBLIC_STARKNET_NETWORK` = `sepolia`
   - `NEXT_PUBLIC_STARKNET_RPC_URL` = `https://api.zan.top/public/starknet-sepolia/rpc/v0_10` ([DEPLOY.md](DEPLOY.md#3-environment-variables))
   - `NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS` = `0x0029f1471dfb46740de23814899b119bebb22a18a6442183b5b41d7effd9aa83` ([STATUS.md](STATUS.md) / [DEPLOY.md](DEPLOY.md#3-environment-variables))
   - `NEXT_PUBLIC_USDC_TOKEN_ADDRESS` = `0x0073e6ca104bd1cb3ab249e3dfed9df99dd2e6869735cb776fa7c386610671d0` ([STATUS.md](STATUS.md) / [DEPLOY.md](DEPLOY.md#3-environment-variables))
   - `NEXT_PUBLIC_VAULT_CLASS_HASH` = `0x0168e23a400cdb271fd4f48d61ac29d0e313cce851c9385bc1c5dd712f41a75f` ([STATUS.md](STATUS.md) / [DEPLOY.md](DEPLOY.md#3-environment-variables))
   - `NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK` = `18866511` ([DEPLOY.md](DEPLOY.md#3-environment-variables))
   - `NEXT_PUBLIC_APP_URL` = `https://<ad>.netlify.app` (sonunda `/` yok; sonradan eklerseniz 5. adımdaki önbellekli yayını yapın)
   - *Yalnızca sunucu (gizli, asla `NEXT_PUBLIC_` eklemeyin):* `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`; isteğe bağlı: `PAYMASTER_FORWARDER_ADDRESS` (sadece AVNU'nun resmi kaynağından; yokken imzalı sponsorlu işlemler bilerek reddedilir), `PAYMASTER_API_KEY` (**şimdilik boş bırakın** — R8 A-8), `PAYMASTER_URL` (boş bırakın).
   - *Not:* `BLOCKED_COUNTRIES` boşken Hindistan (`IN`), Gana (`GH`), Güney Afrika (`ZA`) engellenir. `PAYMASTER_ALLOW_SELF_HOSTED`, `TRUST_GEO_HEADER_IN_DEV`, `ALLOW_MOCK_IN_PRODUCTION` ve `GEO_MISSING_POLICY` eklemeyin.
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
- **Başarı:** gas istenmez; katılanın isminin yanında **Verified** rozeti çıkar. **Sonra ajana:** "Passkey testini yaptım, sonuç şu: <ne gördünüz>. Notlara ve STATUS'a yaz. Konsolda CSP uyarısı var mı bak."

### 3. Avukat · hibeden önce önerilir
[LEGAL_QUESTIONS.md](LEGAL_QUESTIONS.md) **5. bölümünü** gösterin: **T-1** (çıkan/ödemeyi kesen kişinin kaybı kimde kalır?), **ülke engeli** (IN/GH/ZA yeterli mi?) ve **kurallarla yönetilen kasa** (RFP "organizatörün tuttuğu kasa" diyor; bizde kasa kurallarla yönetiliyor, fark doğurur mu?).

### 4. Dış güvenlik denetimi · **mainnet'ten önce şart**
Bugüne kadar sadece farklı yapay zeka hesapları çapraz inceleme yaptı; **insan dış denetim yok**. Admin anahtarı olmadığı için kontrat hataları geri alınamaz. Mainnet'ten önce bağımsız bir güvenlik firmasına denetletin; teklif almadan hibe bütçesine rakam yazmayın.

### 5. Hibe alanları, repo görünürlüğü, eski commit bilgileri · ~1 saat
- **[GRANT_DRAFT.md](GRANT_DRAFT.md):** `[OWNER: ...]` alanlarını doldurun (aşağıdaki tablo); başvuruyu **siz** gönderirsiniz.
- **Repo görünürlüğü:** Şu an gizli; **MIT LICENSE** kök dizinde, kişisel yollar temizlendi. Açmadan önce ajana "gizli bilgi taraması yap" deyin.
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
Aday adlar [PLAN.md §9](PLAN.md)'da: Rondo, Orbita, Kinloop, Turnwise, Sava (marka/alan adı kontrolü yapılmadı). **Öneri:** başvuruyu `altinginibe` ile yapın, markayı sonra seçin.

## Uygulamayı tek komutla deneyin
```bash
cd ~/Desktop/altinginibe && scripts/demo.sh
```
Yerel test ağını açar, örnek çemberleri kurar ve http://127.0.0.1:3000 adresinde başlatır (`Ctrl + C` ile kapanır).

## Açık kalan işler
Hiçbiri acil değil, para kaybı riski yok. Ayrıntılar: [reviews/R7-owner-audit-response.md](reviews/R7-owner-audit-response.md) · [reviews/R8-owner-review-response.md](reviews/R8-owner-review-response.md).
- **"Verify my name" düğmesi** ve R8'de istenmeyenler (A-5 tam CSP "rapor" modunda, A-6 istatistik önbelleği, A-8 paymaster kota/zaman aşımı, F-2..F-4) sonraya kaldı; doğrulanmamış kişide **Unverified** rozeti ve uyarı çıkar.
- **Davet spamı (XR4-1):** Çok sahte katılma isteği ödeme geçmişinin bir kısmını "bilinmiyor" gösterebilir; para, "kim ödedi" ve borç tutarları etkilenmez. Tam engelleme kontrat değişikliği ister.
- **Canlı AVNU testi** yapılmadı (`PAYMASTER_API_KEY`, 1. madde); küçük test/kalite işleri sonraya kaldı (XCF-7, XCF-8, XST-3, XST-7..9, XR4-3..6).
- **E-posta ile giriş** kapalı kalıyor (mevcut seçenekler imzayı sunucumuzdan atar, "para bizde durmaz" kuralına aykırı; passkey kuralı karşılar).
- CI'daki 4 `npm warn deprecated` uyarısı (Cartridge/ESLint) testleri etkilemez; Starkzap Cartridge 0.14'ü destekleyince ajana "Cartridge 0.14'e geç ve passkey girişini test et" deyin.
