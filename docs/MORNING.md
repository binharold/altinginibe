# Sabah okunacak not

Son güncelleme: 2026-11-28. Bu dosya sade Türkçe. Diğer işçiler kendi bölümlerindeki `_(doldurulacak)_` yerlerini doldurur.

## Gece ne oldu (kısa)

- Faz 0 başladı. Beş iş kolu ayrı dallarda çalışıyor (A araçlar/CI, B dokümanlar, C kontratlar, D uygulama, E ramp/hukuk).
- Plan, kararlar ve durum dosyaları yazıldı: `docs/PLAN.md`, `docs/DECISIONS.md`, `docs/STATUS.md`.
- Hiçbir dal main'e birleştirilmedi. İnceleyip sizin birleştirmeniz gerekiyor.
- Mainnet'e hiçbir şey gönderilmedi, gerçek para kullanılmadı.

## Sabah yapılacaklar

### 1. Vercel'de yayın
- Neden: Uygulamanın internetten açılması için. Hesap ve giriş gerektiği için gece yapılmadı.
- Adımlar:
  1. https://vercel.com adresine GitHub hesabınızla girin.
  2. "Add New → Project" ile `binharold/altinginibe` reposunu seçin.
  3. Root Directory olarak `app` klasörünü seçin.
  4. Ortam değişkeni ekleyin: `BLOCKED_COUNTRIES=IN,GH,ZA`.
  5. Deploy'a basın, çıkan adresi `docs/STATUS.md`'ye yazın.
- Ek not: _(doldurulacak: uygulama işçisi gerekli diğer ortam değişkenlerini buraya yazar)_

### 2. Starkzap ve paymaster API anahtarları
- Neden: E-posta/passkey ile giriş ve gas ücretsiz işlem için. Anahtar yokken uygulama yerel test cüzdanıyla çalışır.
- Adımlar:
  1. Starkzap dokümanı: https://docs.starknet.io/build/starkzap/overview
  2. Paymaster olarak birini seçin: AVNU (https://avnu.fi) veya Cartridge (https://cartridge.gg). Ücretsiz/test planı varsa onu kullanın; kredi kartı istiyorsa durun.
  3. Aldığınız anahtarları **repoya değil**, yerelde `app/.env.local` dosyasına ve Vercel ortam değişkenlerine yazın.
- Değişken adları: _(doldurulacak: uygulama işçisi tam adları buraya yazar)_

### 3. Sepolia faucet (test parası)
- Neden: Kontratları Sepolia test ağına göndermek için deployer hesabının test STRK'ye ihtiyacı var.
- Durum: _(doldurulacak: kontrat işçisi faucet captcha/giriş istedi mi yazar)_
- Deployer hesap adresi: _(doldurulacak)_  — anahtar sadece `~/.altinginibe-secrets/` altında durur.
- Adımlar (faucet captcha istiyorsa):
  1. https://starknet-faucet.vercel.app adresini açın (veya https://blastapi.io/faucets/starknet-sepolia-strk).
  2. Yukarıdaki hesap adresini yapıştırın, STRK isteyin.
  3. Bana "fon geldi" deyin; Sepolia'ya deploy ve test yapılır.
- Not: faucet linki, kontrat işçisi tarafından güncel dokümandan doğrulanacak: _(doldurulacak)_

### 4. Avukata sorulacak sorular
- Neden: İlk koridor ülkelerinde (İngiltere, Pakistan, Körfez ülkeleri, Filipinler) lisans gerekip gerekmediğini netleştirmek.
- Soru listesi: `docs/LEGAL_QUESTIONS.md` _(doldurulacak: hukuk işçisi dosyayı yazınca)_
- Yapılacak: listeyi avukata gönderin (bunu sadece siz yapabilirsiniz; biz sizin adınıza e-posta göndermiyoruz).

### 5. Marka adı kontrolü
- `docs/PLAN.md` içinde 5 marka adı önerisi var: Rondo, Orbita, Kinloop, Turnwise, Sava.
- Hiçbirinin marka tescili ve alan adı (domain) kontrolü yapılmadı. Birini seçmeden önce kontrol edin.

### 6. Dalları inceleyip birleştirin
- Açık dallar: `ai-panel/f0-*` _(doldurulacak: her işçi kendi dal adını yazar)_
- Kontrat dalını, yazan dışında başka biri incelemeli.

## Diğer engeller
_(doldurulacak: işçiler gece karşılaştıkları başka engelleri buraya ekler)_
