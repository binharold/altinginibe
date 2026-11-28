# Sabah okunacak not

Son güncelleme: 2026-11-28. Bu dosya sade Türkçe.

## Gece ne oldu (kısa)

- Faz 0'ın beş iş kolu bitti (A araçlar/CI, B dokümanlar, C kontratlar, D uygulama, E ramp/hukuk).
- Hepsi tek bir birleştirme dalında toplandı: `ai-panel/eae63fec-2-1`. Bu dalda `scripts/verify.sh` iki kez üst üste çalıştırıldı ve geçti (kontrat + uygulama testleri). Ayrıntı: `docs/STATUS.md`.
- Hiçbir şey `main`'e birleştirilmedi; `main`'e birleştirme kararı sizde.
- Kontratın bağımsız incelemesi (yazandan farklı bir hesapla) şu an sürüyor (2. tur).
- Kontratta şu an sadece factory, okuma fonksiyonları ve test tokeni çalışıyor. Kasaya para yatırma/ödeme fonksiyonları bilerek kapalı (`NOT_IMPLEMENTED`); Faz 1'de yazılacak.
- Mainnet'e hiçbir şey gönderilmedi, gerçek para kullanılmadı. Sepolia'ya da deploy yapılmadı (hesapta test parası yok).
- Gece `~/.local/bin` altındaki araçlar güncellendi: Scarb 2.22.0, snforge/sncast 0.65.0, universal-sierra-compiler 2.11.0, starknet-devnet 0.12.0.

## Sabah yapılacaklar

### 1. GitHub CI dosyasını yerine koyun (önce bu)
- Neden: GitHub anahtarımızda `workflow` izni yok. Bu yüzden `.github/workflows/` altındaki dosyalar push edilemiyor. CI dosyasını geçici olarak `scripts/ci/github-ci.yml` içine koyduk.
- Adımlar:
  1. Terminalde: `gh auth refresh -h github.com -s workflow` (tarayıcıda GitHub girişi açılır, onaylayın). Doküman: https://cli.github.com/manual/gh_auth_refresh
  2. Birleştirme dalında: `mkdir -p .github/workflows && git mv scripts/ci/github-ci.yml .github/workflows/ci.yml`, sonra commit ve `git push`.
  3. İsteğe bağlı (bundan sonra): `git push -u origin ai-panel/f0-a-tooling` (araçlar dalının orijinali; içeriği zaten birleştirme dalında).
  4. İlk CI çalışmasını kontrol edin: https://github.com/binharold/altinginibe/actions

### 2. Vercel'de yayın
- Neden: Uygulamanın internetten açılması için. Hesap ve giriş gerektiği için gece yapılmadı.
- Adımlar:
  1. https://vercel.com/new adresine GitHub hesabınızla girin.
  2. `binharold/altinginibe` reposunu seçin.
  3. Root Directory olarak `app` klasörünü seçin.
  4. Ortam değişkenleri: `BLOCKED_COUNTRIES=IN,GH,ZA` ve `NEXT_PUBLIC_APP_URL` (Vercel'in verdiği adres).
  5. Deploy'a basın, çıkan adresi `docs/STATUS.md`'ye yazın. Bir önizleme adresinde ülke engellemesinin (`x-vercel-ip-country`) çalıştığını kontrol edin.
- Ek not: Kontratlar Sepolia'ya gidince şunlar da eklenecek: `NEXT_PUBLIC_STARKNET_NETWORK` (sepolia), `NEXT_PUBLIC_STARKNET_RPC_URL`, `NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS`, `NEXT_PUBLIC_USDC_TOKEN_ADDRESS`. Tam liste: `app/.env.example`.

### 3. Starkzap ve paymaster API anahtarları
- Neden: E-posta/passkey ile giriş ve gas ücretsiz işlem için. Anahtar yokken uygulama yerel test cüzdanıyla çalışır.
- Adımlar:
  1. Starkzap dokümanı: https://docs.starknet.io/build/starkzap/overview
  2. Paymaster olarak birini seçin: AVNU (https://avnu.fi) veya Cartridge (https://cartridge.gg). Ücretsiz/test planı varsa onu kullanın; kredi kartı istiyorsa durun.
  3. Aldığınız anahtarları **repoya değil**, yerelde `app/.env.local` dosyasına ve Vercel ortam değişkenlerine yazın.
- Değişken adları (şimdilik, `app/.env.example`): `NEXT_PUBLIC_STARKZAP_APP_ID`, `NEXT_PUBLIC_PAYMASTER_API_KEY`, `NEXT_PUBLIC_PAYMASTER_URL`.
- Dikkat: Paymaster anahtarı tarayıcıya gitmesin diye başka bir işçi onu sunucu tarafına taşıyor. Kesin değişken adları 3. turda belli olacak; anahtarı girmeden önce `app/.env.example`'a tekrar bakın.

### 4. Sepolia faucet (test parası)
- Neden: Kontratları Sepolia test ağına göndermek için deployer hesabının test STRK'ye ihtiyacı var.
- Durum: Faucet GitHub ile giriş istiyor; gece sizin adınıza giriş yapılmadı. Hesap oluşturuldu ama fonlanmadı, hiçbir deploy yapılmadı.
- Deployer hesap adresi: `0x00037b8b6d02c6f50c7209815c2fbe5afd8515971cb51cb73ffc053b040eac30` — anahtar sadece `~/.altinginibe-secrets/` altında durur (klasör 700, dosyalar 600).
- Adımlar:
  1. https://starknet-faucet.vercel.app/ adresini açın, kendi GitHub hesabınızla bağlanın.
  2. Sepolia STRK seçin, yukarıdaki adresi yapıştırın, test parası isteyin.
  3. Adresi kontrol edin: https://sepolia.voyager.online/contract/0x00037b8b6d02c6f50c7209815c2fbe5afd8515971cb51cb73ffc053b040eac30
  4. Bana "fon geldi" deyin; kasa fonksiyonları yazıldıktan sonra (Faz 1) Sepolia'ya deploy ve test yapılır.

### 5. Avukata sorulacak sorular
- Neden: İlk koridor ülkelerinde (İngiltere, Pakistan, Körfez ülkeleri, Filipinler) lisans gerekip gerekmediğini netleştirmek.
- Soru listesi: [docs/LEGAL_QUESTIONS.md](LEGAL_QUESTIONS.md)
- Yapılacak: listeyi avukata gönderin (bunu sadece siz yapabilirsiniz; biz sizin adınıza e-posta göndermiyoruz). Ayrıca sorun: Katar (QA) ve Kuveyt (KW) da engelli listesine (IN, GH, ZA) eklenmeli mi?

### 6. Ramp ve borsa kontrolleri (giriş/KYC gerekiyor)
- Neden: Hangi borsanın/on-ramp'in Starknet'te gerçek (native) USDC verdiğini ancak giriş yapılmış hesapla görmek mümkün.
- Ayrıntılı liste: `docs/RAMPS.md` içindeki `UNVERIFIED` işaretli satırlar. Özellikle Due, Ramp Network, Alchemy Pay, Transak, MoonPay, Onramp.money; borsalarda Starknet USDC yatırma/çekme ağı seçeneği; StarkGate, Layerswap, Orbiter ve Rhino.fi'nin native USDC mi yoksa `USDC.e` mi verdiği.

### 7. Marka adı kontrolü
- `docs/PLAN.md` içinde 5 marka adı önerisi var: Rondo, Orbita, Kinloop, Turnwise, Sava.
- Hiçbirinin marka tescili ve alan adı (domain) kontrolü yapılmadı. Birini seçmeden önce kontrol edin.

### 8. Dallar
- Birleştirme dalı (inceleyin, uygunsa `main`'e PR açın): `ai-panel/eae63fec-2-1`
- İş kolu dalları: `ai-panel/f0-a-tooling` (sadece yerelde, 1. maddeden sonra push edilebilir), `ai-panel/f0-b-docs`, `ai-panel/f0-c-contracts`, `ai-panel/f0-d-app`, `ai-panel/f0-e-research` (sadece yerelde).
- Kontrat kodunu, yazan dışında başka bir hesap inceliyor (2. tur sürüyor). İnceleme bitmeden kasaya gerçek akış eklenmemeli.

## Diğer engeller
- GitHub `workflow` izni eksik (1. madde).
- Faucet GitHub girişi istiyor (4. madde).
- Starkzap/paymaster anahtarları yok; uygulama şimdilik sahte (mock) cüzdan ve sahte verilerle çalışıyor (3. madde).
- Next.js 16, `src/middleware.ts` için "proxy.ts'e geçin" uyarısı veriyor. Şimdilik sorun değil; Faz 1'de taşınabilir.
