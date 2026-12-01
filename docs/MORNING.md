# Sabah notu · 1 Aralık 2026

Bu dosya sizin tek rehberiniz. Komutlar **Terminal** uygulamasında çalışır (Mac: `Cmd + Boşluk` → "Terminal" → Enter); olduğu gibi kopyalayıp yapıştırın.

## Şu anki durum (1 Aralık)

- **Yeni PR'lar incelendi:**
  - #13 (cüzdan ve API sınırları) ve #15 (Red Team sertleştirmesi) doğru bulundu, tam testten geçti ve `main`'e birleştirildi.
  - #17 (yeni mobil arayüz) incelendi: önceki güvenlik düzeltmeleri korunuyor, tarayıcı testi de geçiyor (bir test seçicisi düzeltildi); `main`'e birleştirildi (`c99b109`).
  - #11 ve #14 aynı işleri ikinci kez yapıyordu ve `main` ile çakışıyordu; olduğu gibi birleştirilmedi.
  - Bu iki PR GitHub'da hâlâ açık. Ajan kapatma izni almadı; içlerindeki düzeltmeler zaten `main`'de olduğu için GitHub'da "Close pull request" ile kapatabilirsiniz.
  - #14'te başka yerde olmayan düzeltmeler (RPC kesintisinde 500 yerine 503, adres ve tarih sınırları, cüzdan listesi sınırı, istek zaman aşımı vb.) PR #16 ile `main`'e alındı (`9177443`).
  - Ayrıntı: [reviews/R12-deep-audit-response.md](reviews/R12-deep-audit-response.md).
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
  - Tablo: [reviews/audit-2026-12-01-response.md](reviews/audit-2026-12-01-response.md).
- **1 Aralık bitiş adımı (birikim kasası Sepolia'da):** R10-1 ve R10-2 belge düzeltmeleri, Sepolia'daki birikim kasası (1. aşama) ve betiğin bağımsız incelemesi (R11, Codex) `main`'e birleşti ve GitHub'a gönderildi. Kontrat ve uygulama kodu değişmedi. Ajan birleştirmeden önce Sepolia'yı yeniden okudu (işlem göndermeden): 13 işlemin 13'ü başarılı, kasada 20 test USDC kilitli, kilit tarihi doğru. Testler: **RESULT: OK** (106 kontrat testi, 971 uygulama testi, lint, tip kontrolü, build). STATUS'tan çıkarılan satırların hepsi arşivde birebir duruyor.
- **1 Aralık senkron:** Bilgisayardaki `main`, GitHub'daki son halinize (`0db8ebf`, PR #1–#10) getirildi; ajan kod değiştirmedi. Testler yeniden çalıştı: **RESULT: OK** (106 kontrat testi, 971 uygulama testi, lint, tip kontrolü, build).
- **`main`'de olanlar:** Sepolia'da baştan sona biten çember (2 tur, kasa bakiyesi 0), STRK20 gizli mod (beta, varsayılan kapalı, gerçek cüzdanla henüz denenmedi), Codex düzeltmeleri (PR #2), **Urduca + Tagalogca + dil seçme kutusu** (PR #3), **şirketler için marka adı/renk ayarı** (PR #5, rehber: [WHITE_LABEL.md](WHITE_LABEL.md)), **sponsor kotası** (PR #6: hesap başına günde 100 ücretsiz işlem, sayaç ancak hesabın kendi imzası zincirde doğrulanınca artar) ve **uçtan uca test düzeltmeleri** (PR #7), **tarihe kilitli birikim kontratı** (PR #4: senin GitHub'dan birleştirdiğin; 1 Aralık'ta Sepolia'ya kuruldu, kilit açılışını bekliyor) ve **güvenlik incelemesi + düzeltmeleri** (PR #9: passkey oturumu artık sınırsız harcama izni veremiyor; çemberden ayrılmak her zaman passkey onayı istiyor; rapor: [reviews/R9-security-review.md](reviews/R9-security-review.md)).
- **Testler (`main`, PR #12 sonrası):** `scripts/verify.sh` **RESULT: OK**: 106 kontrat testi, 80 dosyada 1017 uygulama testi, lint, tip kontrolü, build, CI betiği testleri. Tarayıcı testi dahil tam uçtan uca kontrol (`scripts/verify.sh e2e`) de geçti. GitHub CI yeşil: https://github.com/binharold/altinginibe/actions
- **Codex'in 3 bulgusu düzeltildi** (PR #10): reddedilen başvurular artık isim tutmuyor; geç biten cüzdan bağlantısı aktif kimliği değiştiremiyor; sponsor kotası sadece ortak Redis sayacıyla çalışıyor (Redis yoksa sponsorluk durur). Ayrıntı: [reviews/codex-2026-12-01-response.md](reviews/codex-2026-12-01-response.md).
- **Kilitli birikim kontratı bağımsız incelemeden geçti (1 Aralık, R10):** Kontratı Claude yazdı, Codex (farklı hesap) inceledi. Sonuç: **test ağı (devnet/Sepolia, test USDC ile) için onaylandı.** Kritik, yüksek veya orta düzey bulgu yok; 1 düşük, 2 bilgi notu var (ikisi belge metni, biri uygulama ekranı; para güvenliğini etkilemiyor). Yerel testte her üye kilit tarihinde kendi birikimini eksiksiz geri aldı. Rapor `main`'e eklendi, testler yeniden geçti (**RESULT: OK**: 106 kontrat, 971 uygulama testi). Kod değişmedi. Rapor: [reviews/R10-savings-vault-review.md](reviews/R10-savings-vault-review.md)
- **Açık PR yok.** Kilitli birikim kontratı Sepolia'ya kuruldu (1. aşama bitti, kilit 3 Aralık'ta açılıyor); uygulamada ekranı henüz yok.
- Eski durum notları: [archive/MORNING-history.md](archive/MORNING-history.md)

## Sabah yapılacaklar

1. **Kilitli birikim kasası Sepolia'da (1. aşama bitti, 1 Aralık):** Test USDC ile yeni bir birikim kasası kuruldu; iki hesap da 10'ar test USDC yatırdı ve kasada 20 test USDC kilitli. Kilit açılmadan çekme denemesinin reddedildiği de görüldü (işlem gönderilmeden denendi). Adresler ve 13 işlem: [STATUS.md](STATUS.md#sepolia-savings-deployment-phase-1-done-2026-12-01---resume-pending). **Kilit açılışı: 3 Aralık 2026 12:53:36 UTC = Türkiye saatiyle 15:53:36.** Bu saatten sonra (önce `main`'i çekin) Terminal'de şunu çalıştırın: `cd ~/Desktop/altinginibe && scripts/sepolia-savings-e2e.sh --resume`. Ekranda `PASS sepolia-savings-e2e --resume: phase Completed, vault balance 0` görmelisiniz. Erken çalıştırırsanız hiçbir işlem göndermeden "Too early" der. İsterseniz ajana sadece "Birikim --resume adımını çalıştır" deyin. Birikim ekranları (R10-3: katılma isteği sadece Forming aşamasında onaylanabilir görünsün) ayrı, sonraki bir iş.
   Bağımsız inceleme tamamlandı. Önceden ödeme yapılmış üyeleri de doğru işleyen [R11 düzeltmesi](reviews/R11-sepolia-savings-script-review.md) artık `main`'de; çalıştırmadan önce `git pull` yapmanız yeterli: `cd ~/Desktop/altinginibe && git pull && scripts/sepolia-savings-e2e.sh --resume`.
2. **Netlify:** kurun (aşağıda 1. madde), sonra ajana "Netlify adresi şu: <adres>. N-2 için ülke ve IP başlığı taklidini iki kez dene" deyin.
3. **Telefonda passkey testi (Sepolia, Netlify'dan sonra):** aşağıda 2. madde. Güvenlik düzeltmesi (R9) yüzünden ayrıca bakın: giriş ekranındaki oturum listesinde her çember için "Approve one contribution" (sınırlı izin) görünüyor mu, ödeme yaparken fazladan onay istenmeden ve gas ödemeden geçiyor mu, "Çemberden ayrıl" artık passkey onayı istiyor mu (ücret istiyorsa not edin). Sonra ajana: "Passkey testini yaptım, sonuç şu: <ne gördünüz>."
4. **STRK20 gizli mod elle testi (bilgisayar tarayıcısı):** Ready veya Xverse kurun (Sepolia), https://starknet-faucet.vercel.app/ adresinden test STRK alın, cüzdanda biraz STRK'yı **shield** edin ve **viewing key'i dışa aktarıp saklayın**. Sonra [STRK20_PRIVATE_MODE.md → 7. bölüm](STRK20_PRIVATE_MODE.md#7-manual-test-steps-sepolia-real-wallet) adımlarını izleyin. Sonra ajana: "Gizli mod testini <cüzdan adı, sürümü> ile yaptım, sonuç şu: <her adım geçti/kaldı, işlem hash'leri>."
5. **Çeviriler:** siteyi herkese açmadan önce Urduca ve Tagalogca bilen birine okutun (çeviriler yapay zekâ taslağı).
6. **Avukat ve dış denetim:** aşağıda 3. ve 4. madde.
7. **Hibe başvurusu:** [GRANT_DRAFT.md](GRANT_DRAFT.md) içindeki `[OWNER: ...]` alanlarını doldurun (aşağıda 5. madde). Başvuruyu siz gönderirsiniz.

> **Hatırlatma:** Bir sohbete GitHub erişim anahtarı (PAT) yapıştırdıysanız https://github.com/settings/tokens adresinden iptal edin. Telefonun saati otomatik (ağdan) ayarlı kalsın.

## Sizin yapmanız gerekenler

### 1. Netlify + ücretsiz Upstash Redis kurulumu · ~30 dakika
Ayrıntılı rehber: [DEPLOY.md → Netlify](DEPLOY.md#netlify-free-plan--free-upstash-redis). **Sadece ücretsiz planları kullanın**; kredi kartı isteyen ekran çıkarsa durun. **`PAYMASTER_API_KEY` girmeyin** (Cartridge kendi sponsorluğunu kullanıyor, `/api/paymaster` pasif; ileride açılacaksa önce `PAYMASTER_FORWARDER_ADDRESS` girilmeli ve sağlayıcının kendi panelinde harcama tavanı konmalı; hesap başı kota ve site geneli günlük sınır hazır).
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
   - *Yalnızca sunucu (gizli, asla `NEXT_PUBLIC_` eklemeyin):* `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`; isteğe bağlı: `PAYMASTER_FORWARDER_ADDRESS` (sadece AVNU'nun resmi kaynağından; yokken imzalı sponsorlu işlemler bilerek reddedilir), `PAYMASTER_API_KEY` (**şimdilik boş bırakın**), `PAYMASTER_URL` (boş bırakın).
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
Aday adlar [PLAN.md §9](PLAN.md)'da: Rondo, Orbita, Kinloop, Turnwise, Sava (marka/alan adı kontrolü yapılmadı). **Öneri:** başvuruyu `altinginibe` ile yapın, markayı sonra seçin.

## Uygulamayı tek komutla deneyin
```bash
cd ~/Desktop/altinginibe && scripts/demo.sh
```
Yerel test ağını açar, örnek çemberleri kurar ve http://127.0.0.1:3000 adresinde başlatır (`Ctrl + C` ile kapanır).

## Açık kalan işler
Hiçbiri acil değil, para kaybı riski yok. Ayrıntılar: [reviews/R7-owner-audit-response.md](reviews/R7-owner-audit-response.md) · [reviews/R8-owner-review-response.md](reviews/R8-owner-review-response.md).
- R8'de istenmeyenler (A-5 tam CSP "rapor" modunda, A-6 artımlı istatistik taraması, F-2, F-4) sonraya kaldı. "Verify my name" düğmesi ve `SECURITY.md` 1 Aralık düzeltmeleriyle geldi (PR #12, `main`'de). A-8 paymaster kotası PR #6 ile `main`'de; site geneli günlük sınır 1 Aralık düzeltmesinde.
- **Davet iptali ve süresi (G4):** ürün kararı gerekiyor; davet kodu mevcut üyelere isimleri de gösterdiği için iptal onları da keser. Kontrat tarafında "reddedilen tekrar başvurmasın" (Bulgu 9) V2 kontrat ister.
- **Davet spamı (XR4-1):** Çok sahte katılma isteği ödeme geçmişinin bir kısmını "bilinmiyor" gösterebilir; para, "kim ödedi" ve borç tutarları etkilenmez. Tam engelleme kontrat değişikliği ister.
- **Canlı AVNU testi** yapılmadı (`PAYMASTER_API_KEY`, 1. madde); küçük test/kalite işleri sonraya kaldı (XCF-7, XCF-8, XST-3, XST-7..9, XR4-3..6).
- **E-posta ile giriş** kapalı kalıyor (mevcut seçenekler imzayı sunucumuzdan atar, "para bizde durmaz" kuralına aykırı; passkey kuralı karşılar).
- CI'daki 4 `npm warn deprecated` uyarısı (Cartridge/ESLint) testleri etkilemez; Starkzap Cartridge 0.14'ü destekleyince ajana "Cartridge 0.14'e geç ve passkey girişini test et" deyin.
