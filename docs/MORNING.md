# Sabah notu · 29 Kasım 2026

Bu dosya sizin tek rehberiniz. Teknik bilgi gerekmez: komutları olduğu gibi kopyalayıp yapıştırın.
Komutlar **Terminal** uygulamasında çalışır (Mac'te: `Cmd + Boşluk` → "Terminal" yazın → Enter).

## Ne bitti

- **Netlify ile yayın artık `main` dalında.** Uygulama Netlify'da çalışmaya hazır, ülke engeli de dahil. Netlify'da ülke engelini tek başına uç işlev (`country-gate`) uyguluyor.
- **Bağımsız güvenlik incelemesi yapıldı:** [reviews/R4-netlify-gate-review.md](reviews/R4-netlify-gate-review.md). 6 kontrolün 5'i sorunsuz. 1 hata bulundu ve düzeltildi: uygulama hem Vercel hem Netlify işaretiyle çalışırsa ülke engeli devre dışı kalıyordu. Artık bu durumda da engel çalışıyor. Bunun için yeni bir test eklendi.
- **GitHub'daki "eski sürüm" (Node 20) uyarısı düzeltildi ve kontrol edildi:** CI (otomatik test) adımları Node 24'e geçti ve bu değişiklik `main`'de. Ajan GitHub'a kendisi baktı: eski çalışmada "Node.js 20 is deprecated" uyarısı vardı. `main` üzerindeki son çalışmada uyarı sayısı 0, üç işin hepsinde: https://github.com/binharold/altinginibe/actions/runs/46259493306. Uygulamanın kendisi Node 22 ile çalışmaya devam ediyor.
- **Netlify için son düzeltme (F1):** Netlify'da yanlış davet koduyla isim kaydı yapılınca ekranda anlamsız bir "Claim failed" hatası çıkabiliyordu. Sebebi şu: Netlify, sunucunun "bulunamadı" cevabını kendi HTML sayfasıyla değiştiriyor. Artık uygulama cevabın durum kodunu okuyor ve doğru mesajı ("Not found.") gösteriyor. Bunun için 9 yeni test eklendi.
- **Netlify bilgisayarda denendi:** Netlify'ın kendi aracıyla ülke taklit edilerek test yapıldı. ABD ve Türkiye'den site açılıyor. Hindistan, Gana ve Güney Afrika `/blocked` sayfasına yönleniyor, API `451` dönüyor. Sahte başlık göndermek engeli aşmıyor. Ayrıntılar: [notes/netlify-local-smoke.md](notes/netlify-local-smoke.md).
- **Test sırasındaki küçük uyarılar da giderildi:** test ayar dosyasının adı değişti (`vitest.config.mts`), artık test çıktısında uyarı yok. Kod kontrolünde (lint) de uyarı yok.
- **Testlerin hepsi geçiyor:** 76 kontrat testi, 282 uygulama testi (26 dosya), CI betiği için 21 test. Sonuç: `RESULT: OK`.
- **GitHub CI yeşil:** `main` üzerindeki çalışmalar başarılı. Kontrat, uygulama ve betik işlerinin üçü de geçti. GitHub'ın uyarı notu (annotation) sayısı 0.
- Kontratlar Starknet **test ağında (Sepolia)** kurulu. 1. tur baştan sona denendi ve para doğru kişiye gitti.
- Hesapta 197,75 test STRK var. Ek fona gerek yok.
- 2 dk 14 sn'lik demo videosu bilgisayarda hazır: `demo-output/demo-final.mp4` (GitHub'a gönderilmez).
- Hibe taslağına kontrol edilebilen bilgiler (repo linki, Sepolia adresleri, test sayıları) yazıldı. Sizin bilgilerinizi isteyen alanlar boş bırakıldı.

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

### 2. Otomatik testler (CI) GitHub'da · **tamamlandı**

İzni verdiniz, ajan CI'ı açtı. GitHub artık her gönderimde testleri kendisi çalıştırıyor. Kontratlar, uygulama ve betik kontrolleri her çalışmada geçti. Sizin yapmanız gereken bir şey yok.

- İlk çalışma: https://github.com/binharold/altinginibe/actions/runs/46253588143
- Uyarısız son çalışma (bu turun düzeltmesiyle): https://github.com/binharold/altinginibe/actions/runs/46261073666
- Bütün çalışmaları buradan görebilirsiniz: https://github.com/binharold/altinginibe/actions

### 3. Telefonda passkey ile girişi deneyin · ~15 dakika

Passkey, şifre yerine parmak izi veya yüz tanıma ile giriştir. Telefonda denemek için uygulamanın `https://` adresi gerekir (aşağıdaki 4. madde). Ondan önce Mac'te Touch ID ile deneyebilirsiniz.

- **Telefonda (4. maddeden sonra):** Netlify adresinizi (`https://<ad>.netlify.app`) telefonda açın → **Sign in with passkey** → bir Cartridge kullanıcı adı seçin → telefonunuz passkey oluşturur.
- **Mac'te:** [tam adımlar ve ayar satırları](notes/sepolia-passkey-and-ui.md#3-owners-passkey-test-on-sepolia--exact-env-lines).
- **Başarı:** Cartridge penceresi kapanır ve uygulama sizi giriş yapmış olarak gösterir.
- **Sonra ajana:** "Passkey girişini denedim, sonuç şu: <ne gördünüz>. Notlara ve STATUS'a yaz."

### 4. Netlify + ücretsiz Upstash Redis kurulumu (ana yayın yolu) · ~30 dakika

Uygulamayı internette yayınlar. **Netlify ana yayın yoludur**; Vercel seçenek olarak duruyor ([DEPLOY.md → Vercel](DEPLOY.md#vercel--free-redis-store-off-chain-metadata)). Ayrıntılı İngilizce rehber: [DEPLOY.md → Netlify](DEPLOY.md#netlify-free-plan--free-upstash-redis).

**Netlify değişiklikleri `main` dalında; hemen başlayabilirsiniz.** **Sadece ücretsiz planları kullanın.** Kredi kartı isteyen bir ekran çıkarsa durun ve o adımı atlayın.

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
   - `NEXT_PUBLIC_STARKNET_RPC_URL` = `https://api.zan.top/public/starknet-sepolia/rpc/v0_10` — Uygulamanın Starknet test ağına bağlandığı genel sunucu adresi. Değer [DEPLOY.md](DEPLOY.md#3-environment-variables)'den gelir.
   - `NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS` = `0x0029f1471dfb46740de23814899b119bebb22a18a6442183b5b41d7effd9aa83` — Çemberleri kuran fabrika kontratının Sepolia adresi. Değer [STATUS.md](STATUS.md) / [DEPLOY.md](DEPLOY.md#3-environment-variables)'den gelir.
   - `NEXT_PUBLIC_USDC_TOKEN_ADDRESS` = `0x0073e6ca104bd1cb3ab249e3dfed9df99dd2e6869735cb776fa7c386610671d0` — Test ağı sahte USDC (MockUSDC) kontrat adresi. Değer [STATUS.md](STATUS.md) / [DEPLOY.md](DEPLOY.md#3-environment-variables)'den gelir.
   - `NEXT_PUBLIC_VAULT_CLASS_HASH` = `0x0168e23a400cdb271fd4f48d61ac29d0e313cce851c9385bc1c5dd712f41a75f` — Kasa kontratının doğrulanan kod özeti (sahte kontratlı davetleri engeller). Değer [STATUS.md](STATUS.md) / [DEPLOY.md](DEPLOY.md#3-environment-variables)'den gelir.
   - `NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK` = `18866511` — Fabrika kontratının kurulduğu blok numarası (yoksa bekleyen katılma istekleri ve geç ödeme geçmişi görünmez). Değer [DEPLOY.md](DEPLOY.md#3-environment-variables)'den gelir.
   - `NEXT_PUBLIC_APP_URL` = `https://<ad>.netlify.app` — Davet linklerinin başına yazılan kendi site adresiniz (`https://` ile başlar, sonunda `/` olmaz). Değer Netlify'ın sitenize verdiği adrestir (ilk yayından sonra netleşir; sonradan eklerseniz veya değiştirirseniz 6. adımdaki önbellekli yeniden yayını yapın).

   **Yalnızca sunucu ayarları (gizli; başına ASLA `NEXT_PUBLIC_` koymayın):**
   - `UPSTASH_REDIS_REST_URL` — Upstash Redis adresi (`https://...`). Değer 4. adımda Upstash'tan kopyaladığınız REST URL.
   - `UPSTASH_REDIS_REST_TOKEN` — Upstash Redis erişim anahtarı (normal token). Değer 4. adımda Upstash'tan kopyaladığınız REST Token.
   - `PAYMASTER_API_KEY` *(isteğe bağlı)* — Gassız işlem (paymaster: işlem ücretini kullanıcı yerine ödeyen servis) anahtarı. AVNU veya Cartridge paymaster hesabınız varsa oradan gelir; yoksa boş bırakın, uygulama onsuz da çalışır.
   - `PAYMASTER_URL` *(isteğe bağlı)* — Paymaster sunucu adresi. Paymaster sağlayıcınızdan gelir; yoksa boş bırakın.

   *Not:* `BLOCKED_COUNTRIES` boş bırakılırsa Hindistan (`IN`), Gana (`GH`) ve Güney Afrika (`ZA`) varsayılan olarak engellenir. `PAYMASTER_ALLOW_SELF_HOSTED`, `TRUST_GEO_HEADER_IN_DEV`, `ALLOW_MOCK_IN_PRODUCTION` ve `GEO_MISSING_POLICY` ayarlarını Netlify'a eklemeyin.

6. **Yayınlayın (Deploy):** **Deploy** düğmesine basın. İlk yayından sonra `NEXT_PUBLIC_APP_URL` gibi `NEXT_PUBLIC_` ile başlayan bir değişken eklediyseniz veya değiştirdiyseniz **Deploys** → **Trigger deploy** → **Clear cache and deploy** (önbelleği temizle ve yayınla) seçeneğini kullanın.
7. **İlk yayından sonra kontrol listesi:**
   - **(a) İzinli ülkeden normal açılış:** Engelli olmayan bir ülkeden ana sayfa (`/`) ve bir davet `/join` linki normal açılır (`/blocked` sayfasına yönlenmez). Test çemberi kontrolü: `https://<ad>.netlify.app/?circle=0x602ee971db2ecf42ad9926d527bcc1a3391ab63796ab9e0dc0ec432bc9c8c8a` adresinde **25 USDC/week** görünür. Davet linkleri `https://<ad>.netlify.app` ile başlar ve çember oluştururken `metadata store not configured` hatası çıkmaz.
   - **(b) Engel sayfası:** `/blocked` adresi doğrudan açıldığında sorunsuz yüklenir.
   - **(c) İsteğe bağlı VPN (farklı ülkeden bağlanma aracı) kontrolü:** VPN ile Hindistan (`IN`), Gana (`GH`) veya Güney Afrika (`ZA`) seçtiğinizde sayfalar `/blocked` adresine yönlenir ve `/api/paymaster` adresi `451` (bölgesel engel) kodu döner.
   - **(d) Herkes `/blocked` sayfasına yönleniyorsa:** Yayının en güncel `main` dalından yapıldığını ve yayının **Edge Functions** (uç işlevler) listesinde `country-gate` işlevinin göründüğünü kontrol edin. (`GEO_MISSING_POLICY` ayarını değiştirmeyin; ayrıntı: [DEPLOY.md → Troubleshooting](DEPLOY.md#troubleshooting).)
   - **(e) Gassız (sponsorlu) işlemler herkes için `429` (çok fazla istek) hatası veriyorsa:** Netlify panelinde **Logs → Functions** (Günlükler → İşlevler) ekranını açın ve `[paymaster] Netlify edge meta header is not bound to this request` yazısını arayın. Bu yazı görünüyorsa uç işlev (edge) ile sunucunun istek kimlikleri birbirinden farklı demektir; bunu düzeltilecek bir hata olarak not alıp ajana bildirin. (Bilgisayardaki testte bu yazı çıktı, ama sebebi Netlify'ın yerel aracı. Gerçek sitede çıkıp çıkmadığı ancak yayından sonra görülür.)
   - **(f) İsteğe bağlı:** Terminal'de `curl -s -i -X POST -H 'content-type: application/json' --data '{}' https://<ad>.netlify.app/api/circles/0x0123abc/view | head -5` çalıştırın. İlk satırda `404` görünmeli. Altta JSON da çıksa HTML de çıksa sorun yok. Hangisini gördüğünüzü ajana söyleyin.

- **Sonra ajana:** "Netlify adresi şu: <adres>. Kontrol et ve STATUS'a yaz."

### 5. Hibe taslağındaki `[OWNER]` alanlarını doldurun · **hibe için gerekli** · ~1 saat

[Hibe taslağı](GRANT_DRAFT.md) içinde `[OWNER: ...]` yazan yerler sizin bilgilerinizi istiyor. Her alanın açıklaması aşağıdaki tabloda var. Başvuruyu **siz kendiniz** gönderirsiniz; ajanlar başvuru göndermez.

- **Başarı:** taslakta `[OWNER` kalmaz (ya doldurulur ya da satır silinir).
- **Sonra ajana:** "Hibe taslağındaki OWNER alanlarını doldurdum, tutarlılığı kontrol et."

### 6. Repo görünürlüğü, lisans ve marka adına karar verin · ~15 dakika

Seçenekler aşağıda, "Kararlar" bölümünde. Repo şu an **gizli** (private); ayarı **siz** değiştirirsiniz, ajanlar GitHub ayarlarına dokunmaz.

- **Sonra ajana:**
  - "Repoyu herkese açmadan önce gizli bilgi taraması yap." (Açmadan önce bunu yaptırın.)
  - "Lisans olarak X'i seçtim, ekle."
  - "Marka adı olarak X'i seçtim, marka ve alan adı kontrolünü yap."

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

## Kararlar: repo görünürlüğü, lisans, marka

**Repo görünürlüğü** (şu an gizli):
- **Herkese açık:** değerlendiriciler ve topluluk kodu görür; "para bizde durmaz" iddiası doğrulanabilir. **Öneri bu.** Önce bir ajana gizli bilgi taraması yaptırın.
- **Gizli kalır, değerlendiriciye erişim verilir:** daha kapalı. Ama değerlendiricinin GitHub kullanıcı adını bilmeniz gerekir.

**Lisans** (şu an yok; yani kimse kodu yasal olarak kullanamaz):
- **Apache-2.0:** herkes kullanabilir, patent koruması içerir. **Öneri bu** (başka uygulamalar kontratları altyapı olarak kullanabilir).
- **MIT:** en kısa ve serbest lisans. Patent maddesi yok.
- **Lisans yok:** kod görünür ama kullanılamaz. Hibenin "ekosisteme katkı" yönünü zayıflatır.

**Marka** (aday adlar [PLAN.md §9](PLAN.md)'da: Rondo, Orbita, Kinloop, Turnwise, Sava; hiçbiri henüz marka/alan adı kontrolünden geçmedi):
- **Başvuruyu çalışma adıyla (`altinginibe`) yapın, markayı sonra seçin.** **Öneri bu.** Taslak zaten "final brand pending" diyor.
- Ya da şimdi bir ad seçip ajana kontrol ettirin. Kontrol bitmeden adı herkese açık kullanmayın.

## Uygulamayı tek komutla deneyin

```bash
cd ~/Desktop/altinginibe && scripts/demo.sh
```

Yerel test ağını açar, örnek çemberleri kurar ve uygulamayı http://127.0.0.1:3000 adresinde başlatır. Kapatmak için `Ctrl + C`.

## Açık kalan küçük işler

Hiçbiri acil değil; para kaybı riski yok.

- E-posta ile giriş kapalı kalıyor. Bugünkü e-posta seçenekleri imzayı bizim sunucumuz üzerinden atıyor; bu "para bizde durmaz" kuralına aykırı. Kuralda "e-posta **veya** passkey" yazıyor, passkey girişi bunu karşılıyor ve çalışıyor.
- Üç küçük iyileştirme sonraya bırakıldı (R6-07, R6-08, N-01): çok nadir bir zamanlama durumunda isim kaydının bir kez reddedilmesi, bozuk bir sunucunun geçmiş taramasını yavaşlatabilmesi ve alttaki "Invite" sekmesinin görünürlük kontrolünün daha sağlam yazılması.
- Güvenlik incelemesinde 2 bilgi notu açık: istemci tarafı kontroller ve gerçek USDC davranışının test ağında doğrulanması. İkisi de ciddi değil.
- CI açık ve bütün çalışmalar yeşil (2. madde, tamamlandı).
- CI kaydının içinde, "Install dependencies" adımında 4 "eski sürüm" (`npm warn deprecated`) satırı kalıyor: `starknet@8`, `eslint@9`, `axios-retry`, `@safe-global/...`. Bunlar GitHub'ın uyarı kutusunda görünmez, sadece kaydı açınca görünür. Testleri ve Netlify yayınını etkilemez. Şu an düzeltilemiyor, çünkü engel bizim dışımızda:
  - `starknet@8` ve diğer ikisi passkey girişi için kullanılan Cartridge kütüphanesinden geliyor. Cartridge'in yeni sürümü (0.14) bunları kaldırıyor, ama giriş kütüphanesi Starkzap henüz bu sürümü desteklemiyor. `npm audit`'in gösterdiği 13 "yüksek" güvenlik notu da aynı yerden geliyor. Starkzap güncellenince ajana "Cartridge 0.14'e geç ve passkey girişini test et" deyin.
  - `eslint@9`: Next.js'in kod kontrol eklentileri henüz ESLint 10'u desteklemiyor. Zorla yükseltmek kontrolü bozabilir. Destek gelince yükseltilecek.
- Netlify'da gerçek yayın henüz yapılmadı (sizin hesabınız gerekiyor, 4. madde). Ayarlar hazır, ekrandaki derleme ayarlarına dokunmayın. İlk yayından sonra kontrol listesini (4. madde, 7. adım) uygulayın.
