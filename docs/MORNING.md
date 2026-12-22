# Sabah notu · 22 Aralık 2026

Bu dosya sizin tek rehberiniz. Komutlar **Terminal** uygulamasında çalışır (Mac: `Cmd + Boşluk` → "Terminal" → Enter); olduğu gibi kopyalayıp yapıştırın.
Önceki çalışmaların notu arşive taşındı: [archive/MORNING-history.md](archive/MORNING-history.md).

## 22 Aralık: RFP eksikleri ve Cloudflare (alt ajanlarla)

StarkWare'in RFP sayfası yeniden okundu; kodla yapılabilecek eksikler kapatıldı. İşi Opus ve Antigravity (Gemini) yazdı, Codex ve Antigravity ayrıca inceledi. `contracts/` değişmedi.

| Konu | Şimdi ne var | Sizden ne gerekiyor |
|---|---|---|
| **Site barındırma** | Cloudflare Workers hazır (ülke engeli, hız sınırı, güvenlik başlıkları dahil). Netlify yedek olarak duruyor. | Aşağıda 1. madde |
| **Otomatik ödeme** | Biri ödemezse, sıradaki üyenin ödemesi gecikmiş turu da kapatıp potu gönderiyor. "Turu kapat" tek dokunuş. `keeper.sh --loop` kendi başına çalışabiliyor. | Hiç kimse işlem yapmazsa tur açık kalır; sürekli çalışan bir `keeper` isterseniz: [DEPLOY.md](DEPLOY.md#round-keeper-scriptskeepersh) |
| **Lisanslı şirketle bağlantı** | Ramp Network bağlantısı yazıldı: kapalı, sadece para yatırma, test ağında çalışmayı reddediyor. | Şirketle hesap ve avukat görüşü. Para çekme için ayrı bir şirket gerekiyor ([RAMPS.md](RAMPS.md)) |
| **Yasal bilgi paylaşımı** | Üye kendi kaydını indirip lisanslı şirkete verebiliyor; şirket zincirden kontrol edebiliyor ([PARTNER_SDK.md](PARTNER_SDK.md)). Bizim sunucuya gitmiyor. | Yok |
| **StarkWare görüşmesi** | Sorular ve ortak şirketlere mesaj taslakları: [PARTNER_OUTREACH.md](PARTNER_OUTREACH.md). Kimseye gönderilmedi. | Okuyun, isterseniz gönderin |
| **Sade dil ve çeviri** | Adresler "Ayrıntılar"a alındı, onayda 16 haneli kontrol kodu var, düğmeler 44 px, Urduca ve Tagalogca düzeltildi. | Ana dili olan biri okumalı |
| **Birikim kasası (Sepolia)** | Son adım çalıştı: iki üyeye de 10'ar test USDC geri ödendi, kasa 0. | Yok |

**Bilinen sınırlar:** Cloudflare ücretsiz planında istek başına 10 ms işlemci sınırı var; gerçek yayında "Error 1102" görülürse ücretli plan ya da Netlify gerekir. Çember sayısı artınca `/stats` sayfası ücretsiz planda hata verebilir (yanlış sayı göstermez). Gerçek cüzdan, passkey, telefon ve gerçek Cloudflare yayını denenmedi.

**Silebileceğiniz artıklar:** `~/.altinginibe-secrets/record-check.*` (yalnız yerel test anahtarları).

## Önceki yapılacaklar listesi (4 Aralık; hâlâ geçerli)

1. **Kontrat V2:** uygulamaya bağlandı (varsayılan kapalı); davet listesi ve iptal ekranı #66 ile geldi. Sepolia'ya kurmadan önce gerçek bir Cartridge passkey ile denenmeli: imza 128 alana sığıyor mu, organizatör hesabı `'VALID'` döndürüyor mu? Sonra ajana: "V2'yi Sepolia'ya kur".
2. **Eski dalları silmek (isteğe bağlı, ~5 dakika):**
   - https://github.com/binharold/altinginibe/branches adresinde [archive/branches.md](archive/branches.md) tablosundaki 50 dalın yanındaki çöp kutusu simgesine basın. `main` ve açık PR'ın dalı `claude/friendly-heisenberg-ogufcr` kalsın.
   - Hiçbir şey kaybolmaz: liste ve geri getirme komutu [archive/branches.md](archive/branches.md)'de.
3. ~~Kilitli birikim kasası Sepolia'da~~ — bitti (22 Aralık, [STATUS.md](STATUS.md#sepolia-savings-deployment-complete-2026-12-22)).
4. **Cloudflare:** kurun (aşağıda 1. madde), sonra ajana "Site adresi şu: <adres>. Kontrol et" deyin.
5. **Telefonda passkey testi (Sepolia, site yayına girince):** aşağıda 2. madde. Ayrıca şunlara bakın:
   - Oturum listesinde her çember için "Approve one contribution" görünüyor mu?
   - Ödeme fazladan onay ve gas istemeden geçiyor mu?
   - "Çemberden ayrıl" passkey onayı istiyor mu?
   - Cartridge giriş penceresinde hangi seçenekler var (passkey, Google, SMS, şifre)?
   - Konsolda `Refused to ...` uyarısı var mı? CSP artık zorunlu. Giriş veya ödeme bozulursa `app/.env.production.local` içine `CSP_SCRIPT_POLICY=report` yazıp yeniden `npm run cf:deploy` çalıştırın ([DEPLOY.md](DEPLOY.md#page-script-policy-csp_script_policy)).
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

### 1. Cloudflare + ücretsiz Upstash Redis kurulumu · ~30 dakika
Ayrıntılı rehber: [DEPLOY.md → Cloudflare](DEPLOY.md#cloudflare-free-plan). **Sadece ücretsiz planlar**; kredi kartı isteyen ekran çıkarsa durun.
1. **Cloudflare:** https://dash.cloudflare.com/sign-up → **Workers & Pages** → `workers.dev` alt adınızı seçin. Site adresi `https://crewturn.<alt-ad>.workers.dev` olur.
2. **Upstash:** https://console.upstash.com → **Redis** → **+ Create Database** (Free) → **REST** bölümündeki adres ve anahtarı (Read Only olmayan) bir kenara alın.
3. **Açık ayarlar:** `app/.env.production.local` dosyasını oluşturun; içine [DEPLOY.md'deki](DEPLOY.md#3-environment-variables) `NEXT_PUBLIC_…` satırlarını, birikim modu için `app/.env.example` dosyasındaki üç `NEXT_PUBLIC_SAVINGS_…` Sepolia değerini ve `NEXT_PUBLIC_APP_URL=https://crewturn.<alt-ad>.workers.dev` satırını koyun. **Bu dosyaya gizli anahtar yazmayın**; yazarsanız derleme bilerek durur.
4. **Yayın (Terminal):**
   ```bash
   cd ~/Desktop/altinginibe-main/altinginibe/app
   npm ci
   npx wrangler login
   npm run cf:deploy
   npx wrangler secret put UPSTASH_REDIS_REST_URL
   npx wrangler secret put UPSTASH_REDIS_REST_TOKEN
   ```
   `PAYMASTER_API_KEY` girmeyin; Cartridge kendi sponsorluğunu kullanıyor.
5. **Kontrol:** ana sayfa açılıyor mu, yeni çemberin adı kaydediliyor mu? İsterseniz VPN ile `IN`/`GH`/`ZA` seçin: `/blocked` sayfası çıkmalı.
- **Sonra ajana:** "Site adresi şu: <adres>. Kontrol et ve STATUS'a yaz."
- Cloudflare yerine Netlify isterseniz: [DEPLOY.md → Netlify](DEPLOY.md#netlify-free-plan--free-upstash-redis).

### 2. Telefonda passkey testi · ~20 dakika · siteyi yayınladıktan (1. madde) sonra
- **iPhone (Safari)** ve **Android (Chrome)** ile deneyin. Kontrol listesi: [reviews/R7-xreview-passkey.md → Owner Checklist](reviews/R7-xreview-passkey.md#needs-a-real-phone-test-owner-checklist).
- Site adresiniz → **Sign in with passkey** → Cartridge kullanıcı adı seçin → çember kur, ikinci telefonla davet linkinden katıl, "Get test USDC", ödeme yap, 5. çember.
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
cd ~/Desktop/altinginibe-main/altinginibe && scripts/demo.sh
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
