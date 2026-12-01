# Sabah notu · 1 Aralık 2026

Bu dosya sizin tek rehberiniz. Komutlar **Terminal** uygulamasında çalışır (Mac: `Cmd + Boşluk` → "Terminal" → Enter); olduğu gibi kopyalayıp yapıştırın.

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
  - Rapor: [reviews/R13-main-review.md](reviews/R13-main-review.md).
- **Bilinen, bizim kodumuzda olmayan uyarı:** `npm audit` 13 yüksek uyarı gösteriyor. Hepsi Cartridge'in kullandığı tek bir kütüphaneden (`zod`) geliyor ve sadece tarayıcıda çalışıyor. Düzeltmesi henüz yayınlanmadı (bugün yeniden bakıldı); çıkınca güncellenecek.
- **Testler:** 106 kontrat testi ve 85 dosyada 1082 uygulama testi (`scripts/verify.sh`) **RESULT: OK**; lint, tip kontrolü ve build de bu adımın içinde. Tarayıcılı uçtan uca test (`scripts/verify.sh e2e`) de **RESULT: OK**. Kontratlara dokunulmadı.
- **Belgeler sadeleşti:**
  - `STATUS.md` ve bu dosya artık sadece güncel durumu ve yapılacakları içeriyor.
  - Çıkan bölümler kelimesi kelimesine arşivde: [archive/STATUS-history.md](archive/STATUS-history.md) ve [archive/MORNING-history.md](archive/MORNING-history.md).
  - Biten iki not dosyası (`YAPTIKLARIM.md`, `notes/r7-passkey-session.md`) [archive/notes/](archive/notes/) klasörüne taşındı.
  - Hiçbir şey silinmedi.
- **`main`'de olanlar:** Sepolia'da baştan sona biten çember (2 tur, kasa bakiyesi 0), STRK20 gizli mod (beta, varsayılan kapalı, gerçek cüzdanla henüz denenmedi), Codex düzeltmeleri (PR #2), **Urduca + Tagalogca + dil seçme kutusu** (PR #3), **şirketler için marka adı/renk ayarı** (PR #5, rehber: [WHITE_LABEL.md](WHITE_LABEL.md)), **sponsor kotası** (PR #6: hesap başına günde 100 ücretsiz işlem, sayaç ancak hesabın kendi imzası zincirde doğrulanınca artar) ve **uçtan uca test düzeltmeleri** (PR #7), **tarihe kilitli birikim kontratı** (PR #4: senin GitHub'dan birleştirdiğin; 1 Aralık'ta Sepolia'ya kuruldu, kilit açılışını bekliyor) ve **güvenlik incelemesi + düzeltmeleri** (PR #9: passkey oturumu artık sınırsız harcama izni veremiyor; çemberden ayrılmak her zaman passkey onayı istiyor; rapor: [reviews/R9-security-review.md](reviews/R9-security-review.md)).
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
8. **Alan adları:** `crewturn.com`, `crewturn.app` ve `crewturn.net` alın, sonra marka araştırmasını yapın (aşağıda **Marka**).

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
- R8'de istenmeyenler (A-5 tam CSP "rapor" modunda, A-6 artımlı istatistik taraması, F-2, F-4) sonraya kaldı. "Verify my name" düğmesi ve `SECURITY.md` 1 Aralık düzeltmeleriyle geldi (PR #12, `main`'de). A-8 paymaster kotası PR #6 ile `main`'de; site geneli günlük sınır 1 Aralık düzeltmesinde.
- **Davet iptali ve süresi (G4):** ürün kararı gerekiyor; davet kodu mevcut üyelere isimleri de gösterdiği için iptal onları da keser. Kontrat tarafında "reddedilen tekrar başvurmasın" (Bulgu 9) V2 kontrat ister.
- **Davet spamı (XR4-1):** Çok sahte katılma isteği ödeme geçmişinin bir kısmını "bilinmiyor" gösterebilir; para, "kim ödedi" ve borç tutarları etkilenmez. Tam engelleme kontrat değişikliği ister.
- **Canlı AVNU testi** yapılmadı (`PAYMASTER_API_KEY`, 1. madde); küçük test/kalite işleri sonraya kaldı (XCF-7, XCF-8, XST-3, XST-7..9, XR4-3..6).
- **E-posta ile giriş** kapalı kalıyor (mevcut seçenekler imzayı sunucumuzdan atar, "para bizde durmaz" kuralına aykırı; passkey kuralı karşılar).
- CI'daki 4 `npm warn deprecated` uyarısı (Cartridge/ESLint) testleri etkilemez; Starkzap Cartridge 0.14'ü destekleyince ajana "Cartridge 0.14'e geç ve passkey girişini test et" deyin.
