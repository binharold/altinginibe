# Sabah notu · 29 Kasım 2026

Bu dosya sizin tek rehberiniz. Teknik bilgi gerekmez: komutları olduğu gibi kopyalayıp yapıştırın.
Komutlar **Terminal** uygulamasında çalışır (Mac'te: `Cmd + Boşluk` → "Terminal" yazın → Enter).

## Ne bitti

- Uygulama ve kontratlar çalışıyor. Bütün testler geçiyor: 76 kontrat testi ve 183 uygulama testi.
- Kontratlar Starknet **test ağında (Sepolia)** kurulu. 1. tur baştan sona denendi ve para doğru kişiye gitti.
- Hesapta 197,75 test STRK var. Ek fona gerek yok.
- 2 dk 14 sn'lik demo videosu bilgisayarda hazır: `demo-output/demo-final.mp4` (GitHub'a gönderilmez).
- Hibe taslağına kontrol edilebilen bilgiler (repo linki, Sepolia adresleri, test sayıları) yazıldı. Sizin bilgilerinizi isteyen alanlar boş bırakıldı.

## Sizin yapmanız gerekenler

Önem sırasına göre dizildi. Her maddede ne yapacağınız, başarının nasıl göründüğü ve sonra bir ajana ne diyeceğiniz yazıyor.

### 1. Sepolia 2. turu bitirin · **hibe için gerekli** · ~2 dakika

Hibe taslağı, test ağında bir çemberin baştan sona çalıştığını söylüyor. Bunun son adımı kaldı. Bu adım sadece belli bir aralıkta yapılabilir:

- **Açılış:** 30 Kasım 2026, 08:42 (İstanbul)
- **Son an:** 8 Aralık 2026, 08:42'den önce (İstanbul). Kaçarsa test baştan yapılmalı.

Ya bir ajana **"Sepolia 2. turu bitir"** deyin, ya da kendiniz şunu yapıştırın:

```bash
cd ~/Desktop/altinginibe && scripts/sepolia-e2e.sh --resume
```

- **Başarı:** son satırda `PASS sepolia-e2e --resume: phase Completed, vault balance 0` yazar.
- Erken çalıştırırsanız "Round 2 is not open yet" yazar ve hiçbir şey göndermez. Zararı yok, sonra tekrar deneyin.
- **Sonra ajana:** "Sepolia 2. tur bitti, sonucu STATUS'a ve hibe taslağına yaz."

### 2. Hibe formundaki kişisel alanları doldurun · **hibe için gerekli** · ~1 saat

[Hibe taslağı](GRANT_DRAFT.md) içinde `[OWNER: ...]` yazan yerler sizin bilgilerinizi istiyor. Her alanın ne olduğu aşağıdaki tabloda var. Başvuruyu **siz** gönderirsiniz; ajanlar başvuru göndermez.

- **Başarı:** taslakta `[OWNER` kalmaz (ya doldurulur ya da satır silinir).
- **Sonra ajana:** "Hibe taslağındaki OWNER alanlarını doldurdum, tutarlılığı kontrol et."

### 3. Repoyu kimin göreceğine karar verin · **hibe için gerekli** · ~5 dakika karar

Repo şu an **gizli** (private). Hibe değerlendiricileri kodu görebilmeli. Seçenekler aşağıda, "Kararlar" bölümünde. Ayarı **siz** değiştirirsiniz; ajanlar GitHub ayarlarına dokunmaz.

- **Sonra ajana:** "Repoyu herkese açmadan önce gizli bilgi taraması yap." (Açmadan önce bunu yaptırın.)

### 4. Otomatik testleri (CI) GitHub'da açın · **isteğe bağlı** (hibe planının 1. ayında var) · ~10 dakika

GitHub, her değişiklikte testleri kendisi çalıştırır. Bunun için GitHub girişinize bir izin (`workflow`) eklemek gerekiyor. Bu izni sadece siz verebilirsiniz.

Bu dalın `main`'e alınmasından sonra şunu yapıştırın:

```bash
cd ~/Desktop/altinginibe && git switch main && git pull --ff-only && scripts/enable-ci.sh
```

- Tarayıcı açılır veya ekranda tek kullanımlık bir kod çıkar. GitHub sayfasında **Authorize** / **Onayla** düğmesine basın.
- Komut kendi testlerini çalıştırır (birkaç dakika). Sonra değişikliği GitHub'a gönderir. Zorla gönderme yapmaz.
- **Başarı:** sonda `Actions page: https://github.com/binharold/altinginibe/actions` yazar. O sayfada en üstteki satır 5-10 dakika içinde yeşil tik olur.
- Komut "STOP:" ile durursa, ne yapacağınızı aynı satırda söyler.
- `scripts/enable-ci.sh` henüz yoksa, sadece şunu çalıştırın: `gh auth refresh -h github.com -s workflow` ve tarayıcıda onaylayın.
- **Sonra ajana:** "CI izni verildi, CI'ı aç ve ilk çalışmayı kontrol et."

### 5. Uygulamayı internette yayınlayın (Vercel + ücretsiz Upstash Redis) · **isteğe bağlı** (hibe planının 2. ayında var) · ~30 dakika

Ayrıntılı adımlar: [DEPLOY.md → Vercel + free Redis](DEPLOY.md#vercel--free-redis-store-off-chain-metadata). **Sadece ücretsiz planlar.** Kredi kartı isteyen her adımda durun.

1. https://vercel.com/signup → **Continue with GitHub** → **Hobby** (ücretsiz) planı seçin.
2. **Add New… → Project** → `binharold/altinginibe` → **Import**.
3. **Root Directory** alanına `app` yazın.
4. **Environment Variables** bölümüne şu satırları ekleyin (gizli bilgi değildir):

   ```dotenv
   NEXT_PUBLIC_WALLET_MODE=starkzap
   NEXT_PUBLIC_STARKNET_NETWORK=sepolia
   NEXT_PUBLIC_STARKNET_RPC_URL=https://api.zan.top/public/starknet-sepolia/rpc/v0_10
   NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS=0x0029f1471dfb46740de23814899b119bebb22a18a6442183b5b41d7effd9aa83
   NEXT_PUBLIC_USDC_TOKEN_ADDRESS=0x0073e6ca104bd1cb3ab249e3dfed9df99dd2e6869735cb776fa7c386610671d0
   NEXT_PUBLIC_VAULT_CLASS_HASH=0x0168e23a400cdb271fd4f48d61ac29d0e313cce851c9385bc1c5dd712f41a75f
   NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK=18866511
   ```

5. **Deploy**'a basın.
6. Proje sayfasında **Storage** → **Upstash for Redis** → **Free** → projeye bağlayın. Sonra **Deployments** → en üstteki → **Redeploy**.

- **Başarı:** `https://<proje-adınız>.vercel.app/?circle=0x602ee971db2ecf42ad9926d527bcc1a3391ab63796ab9e0dc0ec432bc9c8c8a` adresi "25 USDC/week" çemberini gösterir.
- **Sonra ajana:** "Vercel adresi şu: <adres>. Kontrol et ve STATUS'a yaz."

### 6. Passkey ile girişi deneyin · **isteğe bağlı** (hibe planının 2. ayında var) · ~15 dakika

Passkey, şifre yerine parmak izi veya yüz tanıma ile giriştir. Telefonda denemek için uygulamanın `https://` adresi olmalı. Yani önce 5. madde gerekir. Ondan önce Mac'te Touch ID ile deneyebilirsiniz.

- **Telefonda (5. maddeden sonra):** yukarıdaki Vercel adresini telefonda açın → **Sign in with passkey** → bir Cartridge kullanıcı adı seçin → telefonunuz passkey oluşturur.
- **Mac'te:** [tam adımlar ve ayar satırları](notes/sepolia-passkey-and-ui.md#3-owners-passkey-test-on-sepolia--exact-env-lines). Ayar satırlarını `app/.env.local` dosyasına koyup `cd app && npm run build && npm start` çalıştırın, sonra http://localhost:3000 adresini açın.
- **Başarı:** Cartridge penceresi kapanır ve uygulama sizi giriş yapmış olarak gösterir. Ekranda ne gördüğünüzü not edin veya ekran görüntüsü alın.
- Yeni çember kurmak test ağında bir işlem gönderir. İsterseniz yapın, zorunlu değil.
- **Sonra ajana:** "Passkey girişini denedim, sonuç şu: <ne gördünüz>. Notlara ve STATUS'a yaz."

### 7. Lisans ve marka adı · **isteğe bağlı** · ~10 dakika karar

Seçenekler aşağıda, "Kararlar" bölümünde.

- **Sonra ajana:** "Lisans olarak X'i seçtim, ekle." / "Marka adı olarak X'i seçtim, marka ve alan adı kontrolünü yap."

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

- ~~Alttaki menüdeki "Invite" sekmesi herkese görünüyor (R4-09).~~ **Düzeltildi:** artık sadece çemberi kuran kişi, çember henüz başlamamışken görüyor. (Bu düzeltme ve diğer küçük uygulama düzeltmeleri başka bir ajan tarafından inceleniyor; sonra `main`'e alınacak.)
- E-posta ile giriş kapalı kalıyor. Bugünkü e-posta seçenekleri imzayı bizim sunucumuz üzerinden atıyor; bu "para bizde durmaz" kuralına aykırı. Kuralda "e-posta **veya** passkey" yazıyor, passkey girişi bunu karşılıyor ve çalışıyor.
- Güvenlik incelemesinde 2 bilgi notu açık: istemci tarafı kontroller ve gerçek USDC davranışının test ağında doğrulanması. İkisi de ciddi değil.
- CI dosyası hazır ama GitHub'da kapalı (4. madde).
