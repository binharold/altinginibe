# Sabah notu · 29 Kasım 2026

Bu dosya sizin tek rehberiniz. Teknik bilgi gerekmez: komutları olduğu gibi kopyalayıp yapıştırın.
Komutlar **Terminal** uygulamasında çalışır (Mac'te: `Cmd + Boşluk` → "Terminal" yazın → Enter).

## Ne bitti

- **Her şey `main` dalında ve GitHub'da.** Son tur (6. tur incelemeleri ve düzeltmeleri) birleştirildi.
- Bu gecenin 19 dalının hepsi artık `main`'de. Sonda kalan 3 dal sadece inceleme notu içeriyordu, onlar da eklendi. Bir not dosyası başka bir notla aynı adı taşıyordu; ikisi de korundu, biri yeni adla kaydedildi. Kodda ve kontratlarda değişiklik yok.
- **CI açıldı:** GitHub her gönderimde testleri otomatik çalıştırıyor. Şimdiye kadarki 3 çalışmanın 3'ü de yeşil (en sonuncusu `2aff567`).
- **GitHub'daki "eski sürüm" (Node 20) uyarısı düzeltildi:** CI adımları yeni sürüme (Node 24) geçti. Bu daldaki deneme çalışması yeşil ve uyarısız: https://github.com/binharold/altinginibe/actions/runs/46255124086. Lint'teki 2 küçük uyarı da düzeltildi. İkisi de bir sonraki turda `main`'e eklenecek.
- **Netlify ile yayın hazır (dalda):** Uygulama artık Netlify'da çalışacak şekilde ayarlandı (ülke engeli dahil). Bağımsız güvenlik incelemesi sürüyor; bitince `main`'e eklenecek.
- **CI işi kapandı:** CI dalı zaten `main`'deydi, birleştirilecek ek bir şey yoktu. `main` üzerinde tüm testler yeniden çalıştırıldı ve geçti.
- Uygulama ve kontratlar çalışıyor. Testlerin hepsi geçiyor: 76 kontrat testi, 245 uygulama testi, CI betiği için 21 test. Yerel test ağında baştan sona deneme de geçti.
- Ara sıra kendiliğinden düşen bir test vardı. Sebebi bulundu (testin beklentisi yanlıştı, uygulamada hata yok) ve düzeltildi: 20 denemede 20'si geçti.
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
- Son çalışma: https://github.com/binharold/altinginibe/actions/runs/46254032823
- Bütün çalışmaları buradan görebilirsiniz: https://github.com/binharold/altinginibe/actions

### 3. Telefonda passkey ile girişi deneyin · ~15 dakika

Passkey, şifre yerine parmak izi veya yüz tanıma ile giriştir. Telefonda denemek için uygulamanın `https://` adresi gerekir (aşağıdaki 4. madde). Ondan önce Mac'te Touch ID ile deneyebilirsiniz.

- **Telefonda (4. maddeden sonra):** Netlify adresinizi (`https://<ad>.netlify.app`) telefonda açın → **Sign in with passkey** → bir Cartridge kullanıcı adı seçin → telefonunuz passkey oluşturur.
- **Mac'te:** [tam adımlar ve ayar satırları](notes/sepolia-passkey-and-ui.md#3-owners-passkey-test-on-sepolia--exact-env-lines).
- **Başarı:** Cartridge penceresi kapanır ve uygulama sizi giriş yapmış olarak gösterir.
- **Sonra ajana:** "Passkey girişini denedim, sonuç şu: <ne gördünüz>. Notlara ve STATUS'a yaz."

### 4. Netlify + ücretsiz Upstash Redis kurulumu (ana yayın yolu) · ~30 dakika

Uygulamayı internette yayınlar. **Netlify artık ana yayın yolu**; Vercel seçenek olarak duruyor.

**Önce:** Netlify desteği `main`'e eklenene kadar bekleyin (yukarıda "Ne bitti"). Netlify `main` dalını yayınlar; destek gelmeden yayınlarsanız sayfa "blocked"a düşebilir. Emin değilseniz ajana "Netlify dalı main'de mi?" diye sorun.

 Ayrıntılı İngilizce adımlar: [DEPLOY.md → Netlify](DEPLOY.md#netlify-free-plan--free-upstash-redis). **Sadece ücretsiz planlar.** Kredi kartı isteyen her adımda durun ve o adımı yapmayın.

**A) Netlify hesabı ve proje**

1. https://app.netlify.com/signup adresini açın → GitHub hesabınızla kaydolun → **Free** (ücretsiz) planı seçin.
2. Netlify panelinde **Add new project** → **Import a Git repository** → **GitHub** → izin pencerelerini onaylayın → `binharold/altinginibe` deposunu seçin.
   - Depo listede yoksa: **Configure Netlify on GitHub**'a tıklayın → **Only select repositories** → `binharold/altinginibe` seçin → **Save**. (Bu izni sonra https://github.com/settings/installations adresinden değiştirebilirsiniz.)
3. Ayarlara dokunmayın (depodaki `netlify.toml` dosyası her şeyi kendisi ayarlar: klasör `app`, komut `npm run build`, yayın klasörü `.next`, Node 22 ve ülke engeli `country-gate`) → **Deploy**'a basın. İlk yayın ayarsız olduğu için eksik görünebilir; bu normal.
4. Sayfanın üstünde adresiniz yazar: `https://<ad>.netlify.app`. Bu adresi bir yere not edin.

**B) Ücretsiz Upstash Redis (çember adlarını saklar)**

5. https://console.upstash.com adresini açın → GitHub (veya Google / e-posta) ile kaydolun.
6. **Redis** sekmesi → sağ üstte **+ Create Database** → ad: `altinginibe` → size yakın bir bölge seçin → **Next** → **Free** planı seçin → oluşturun.
7. Veritabanını açın → **Connect** bölümü → **REST** sekmesi. Oradaki iki değeri kopyalayın: `UPSTASH_REDIS_REST_URL` ve `UPSTASH_REDIS_REST_TOKEN` (salt okunur "Read Only" token'ı değil, normal olanı).

**C) Ayarları Netlify'a girin**

8. Netlify'da projenizi açın → **Project configuration** → **Environment variables** → **Add a variable**. Aşağıdaki her satırı ayrı bir değişken olarak ekleyin (eşittir işaretinin solu ad, sağı değer). "Scopes" sorulursa **All scopes** bırakın. Ücretsiz planda kapsam seçilemez, zaten hepsi seçilidir. Bu ayarları `netlify.toml` dosyasına **asla** yazmayın.

   Genel ayarlar (gizli bilgi değildir). Son satırdaki `<ad>` yerine 4. adımda not ettiğiniz adı yazın:

   ```dotenv
   NEXT_PUBLIC_WALLET_MODE=starkzap
   NEXT_PUBLIC_STARKNET_NETWORK=sepolia
   NEXT_PUBLIC_STARKNET_RPC_URL=https://api.zan.top/public/starknet-sepolia/rpc/v0_10
   NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS=0x0029f1471dfb46740de23814899b119bebb22a18a6442183b5b41d7effd9aa83
   NEXT_PUBLIC_USDC_TOKEN_ADDRESS=0x0073e6ca104bd1cb3ab249e3dfed9df99dd2e6869735cb776fa7c386610671d0
   NEXT_PUBLIC_VAULT_CLASS_HASH=0x0168e23a400cdb271fd4f48d61ac29d0e313cce851c9385bc1c5dd712f41a75f
   NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK=18866511
   NEXT_PUBLIC_APP_URL=https://<ad>.netlify.app
   ```

   Gizli ayarlar (7. adımda kopyaladığınız iki değer; **asla** başına `NEXT_PUBLIC_` koymayın):
   - `UPSTASH_REDIS_REST_URL`
   - `UPSTASH_REDIS_REST_TOKEN`

9. İsteğe bağlı: gas sponsorluğu (`/api/paymaster`) için yalnızca sunucuya özel şu iki değişkeni ekleyin (**asla** `NEXT_PUBLIC_` öneki koymayın):
   - `PAYMASTER_API_KEY`
   - `PAYMASTER_URL`
   (`PAYMASTER_ALLOW_SELF_HOSTED=1` sadece yerel test içindir; Netlify'a eklemeyin.)

**D) Yeniden yayınlayın**

10. **Deploys** → **Trigger deploy** → önbelleği temizleyerek yayınlama seçeneği (**Clear cache and deploy**). `NEXT_PUBLIC_` ile başlayan bir ayarı her değiştirdiğinizde bunu tekrar yapın.

- **Başarı:** `https://<ad>.netlify.app/?circle=0x602ee971db2ecf42ad9926d527bcc1a3391ab63796ab9e0dc0ec432bc9c8c8a` adresi "25 USDC/week" çemberini gösterir.
- **İlk yayından sonra kontrol edin:**
  - Site, engelli olmayan bir ülkeden açılıyor ve `/blocked` sayfasına yönlenmiyor.
  - Netlify'daki yayın kaydında (**Deploys** → son yayın → log) `country-gate` ve Next.js'in ara katman/sunucu işleyicisi (`Next.js Middleware Handler`, server handler) görünüyor.
  - Davet linkleri `https://<ad>.netlify.app` adresiyle başlıyor.
  - Çember oluştururken `metadata store not configured` hatası çıkmıyor.
- **Sorun olursa:**
  - Herkes "blocked" sayfasına düşüyor → [DEPLOY.md → Troubleshooting](DEPLOY.md#troubleshooting). `GEO_MISSING_POLICY` ayarına dokunmayın.
  - Çember kaydederken `metadata store not configured` hatası → 7. ve 8. adımdaki iki Upstash değerini kontrol edin, sonra 10. adımı tekrarlayın.
  - Paymaster `503` hatası → 9. adımdaki iki değer eksik; isteğe bağlıdır, uygulama onlarsız da çalışır.
- Vercel isterseniz hâlâ seçenek olarak duruyor: [DEPLOY.md → Vercel](DEPLOY.md#vercel--free-redis-store-off-chain-metadata).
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
- "Node 20 eskidi" uyarısı ve 2 lint uyarısı dalda düzeltildi; bir sonraki turda `main`'e eklenecek.
- Netlify kodu için bağımsız güvenlik incelemesi sürüyor; bitmeden `main`'e eklenmez.
