# Sabah okunacak not

Son güncelleme: 2026-11-29 (Faz 0 son). Bu dosya sade Türkçe.

## Gece ne oldu (kısa)

- 4. turun 5 dalı tek dalda birleşti: `ai-panel/eae63fec-5-1`. Hiçbir birleştirmede çakışma çıkmadı.
  - `-4-1`: önceki turların hepsi.
  - `-4-2`: uygulama düzeltmeleri A-01..A-07 (sahte cüzdan artık ekranda "Simulated" diye yazıyor, mainnet USDC adresi kaldırıldı, ülke engeli güçlendi vb.).
  - `-4-3`: kontratın bağımsız incelemesi (3. tur).
  - `-4-4`: test ağına deploy scripti (`scripts/deploy-testnet.sh`) ve `docs/DEPLOY.md`.
  - `-4-5`: kaynak kontrolleri (`docs/research/R4_CHECKS.md`).
- Testler geçti: kontrat 12 test (0 hata, 0 atlanan), uygulama 64 test (10 dosya), lint, tip kontrolü ve build tamam. Yerel devnet testi 8/8 geçti. Devnet'e deploy çalıştı.
- Sepolia'ya deploy yok: hesapta test parası yok (bakiye 0). Faucet CAPTCHA istiyor; onu biz çözmüyoruz.
- Kontrat incelemesinde 1 yüksek önemli bulgu var (C-01): hiç ödeme yapmamış bir üye, sırası gelince potun tamamını alabiliyor. Faz 1'de düzeltilecek; kural `docs/CONTRACT_INTERFACE.md` sonunda yazılı.
- Kasanın asıl işleyişi (para yatırma, pot ödemesi, çıkış) hâlâ yazılmadı; Faz 1'de yazılacak ve başka bir hesap inceleyecek.
- Mainnet'e hiçbir şey gönderilmedi, gerçek para kullanılmadı, hiçbir şey `main`'e birleştirilmedi.

## Sabah yapılacaklar

### 1. Bu dalı inceleyin ve PR'ı siz açın
- Dal: `ai-panel/eae63fec-5-1`. Değişiklikleri görmek için: `git log --oneline main..ai-panel/eae63fec-5-1` ve `git diff main...ai-panel/eae63fec-5-1 --stat`.
- Uygunsa PR'ı kendiniz açın (biz açmadık):
  ```
  gh pr create --repo binharold/altinginibe --base main --head ai-panel/eae63fec-5-1 --title "Phase 0: setup, docs, contract skeleton, app PWA skeleton, ramps" --body "Phase 0 integration. See docs/STATUS.md for test results and open findings."
  ```

### 2. Sepolia test parası, sonra deploy
- Hesap ADRESİ: `0x37b8b6d02c6f50c7209815c2fbe5afd8515971cb51cb73ffc053b040eac30` (anahtar sadece `~/.altinginibe-secrets/` altında; kimseyle paylaşmayın).
- Adımlar:
  1. https://starknet-faucet.vercel.app/ açın. CAPTCHA'yı çözün. GitHub ile giriş isteğe bağlı (girerseniz daha çok STRK veriyor).
  2. Sepolia STRK seçin, yukarıdaki adresi yapıştırın.
  3. Kontrol: https://sepolia.voyager.online/contract/0x00037b8b6d02c6f50c7209815c2fbe5afd8515971cb51cb73ffc053b040eac30
  4. Repo klasöründe: `./scripts/deploy-testnet.sh --sepolia`. Çıkan adresler `contracts/target/deployments/sepolia.json` içinde olur; bunları `docs/STATUS.md`'ye yazın (veya bana söyleyin).
- Not: Şu an kasa fonksiyonları çalışmıyor (Faz 1). Bu deploy sadece kurulumun Sepolia'da çalıştığını gösterir.

### 3. CI'yı açın (GitHub `workflow` izni)
- Neden: GitHub anahtarımızda `workflow` izni yok. CI dosyası geçici olarak `scripts/ci/github-ci.yml` içinde.
- Adımlar:
  1. `gh auth refresh -s workflow` (tarayıcı açılır, onaylayın). Doküman: https://cli.github.com/manual/gh_auth_refresh
  2. Dalda: `mkdir -p .github/workflows && git mv scripts/ci/github-ci.yml .github/workflows/ci.yml && git commit -m "ci: enable GitHub Actions workflow" && git push`
  3. Kontrol: https://github.com/binharold/altinginibe/actions

### 4. Vercel'de yayın
- Adımlar:
  1. https://vercel.com/new adresine GitHub hesabınızla girin, `binharold/altinginibe` reposunu seçin.
  2. Root Directory: `app`.
  3. Ortam değişkenleri (adlar `app/.env.example` içinde): `NEXT_PUBLIC_WALLET_MODE=mock`, `ALLOW_MOCK_IN_PRODUCTION=1` (sadece test önizlemesi için; yoksa uygulama sahte cüzdanla açılmayı reddeder), `NEXT_PUBLIC_STARKNET_NETWORK=sepolia`, `BLOCKED_COUNTRIES=IN,GH,ZA`, `NEXT_PUBLIC_APP_URL` (Vercel'in verdiği adres). Sepolia deploy'dan sonra: `NEXT_PUBLIC_STARKNET_RPC_URL`, `NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS`, `NEXT_PUBLIC_USDC_TOKEN_ADDRESS` (MockUSDC adresi; asla mainnet USDC değil).
  4. Deploy'a basın, adresi `docs/STATUS.md`'ye yazın.
- Dikkat: Uygulama sahte cüzdanla çalışıyor (ekranda "Simulated" yazıyor). İnceleme bitmeden yayın adresini kimseyle paylaşmayın.

### 5. Starkzap / AVNU / Cartridge anahtarları
- Değişken adları (`app/.env.example`):
  - `NEXT_PUBLIC_WALLET_MODE`: `mock` veya `starkzap`.
  - `NEXT_PUBLIC_STARKZAP_APP_ID`: herkese açık kimlik (`starkzap` modunda gerekli).
  - `PAYMASTER_API_KEY` ve `PAYMASTER_URL`: **sadece sunucu**. Başına asla `NEXT_PUBLIC_` koymayın. Anahtar yoksa `/api/paymaster` 501 döner.
- Adımlar:
  1. Starkzap dokümanı: https://docs.starknet.io/build/starkzap/overview
  2. Cartridge (passkey girişi + kendi paymaster'ı): https://docs.cartridge.gg/controller/overview
  3. AVNU paymaster anahtarı: https://portal.avnu.fi (cüzdanla giriş). Sepolia adresi `https://sepolia.paymaster.avnu.fi` → `PAYMASTER_URL`; anahtar → `PAYMASTER_API_KEY`. Kredi kartı isterse durun.
  4. Anahtarları **repoya değil**, `app/.env.local` dosyasına ve Vercel ortam değişkenlerine yazın.

### 6. Avukata sorular
- Dosya: [docs/LEGAL_QUESTIONS.md](LEGAL_QUESTIONS.md). İngiltere, Pakistan, Körfez ve Filipinler için.
- Bunu sadece siz gönderebilirsiniz (biz sizin adınıza e-posta göndermiyoruz).

### 7. Marka adı
- `docs/PLAN.md` içindeki 5 öneri: Rondo, Orbita, Kinloop, Turnwise, Sava.
- `docs/research/R4_CHECKS.md` ön taramasına göre en temiz aday **Turnwise** (aynı adla görev/oyun uygulamaları var ama kripto/finans tarafında çakışma bulunmadı). **Sava** ve **Orbita** kripto/finans tarafında çok çakışıyor. Rondo ve Kinloop orta risk.
- Resmi marka taraması yapılmadı (hukuki tavsiye değil). Örnek: https://branddb.wipo.int , https://www.gov.uk/search-for-trademark , https://tmsearch.uspto.gov ; alan adı için herhangi bir kayıt sitesi.

### 8. E-posta ile giriş: karar sizde
- Şimdilik giriş passkey ile (Cartridge Controller; anahtar kullanıcının cihazında kalır).
- E-posta girişi hâlâ açık bir karar: incelenen e-posta çözümlerinde anahtara sağlayıcı erişebiliyor. Bu soru avukat listesinde de var.

### 9. Git kimliği
- Commit'ler otomatik bir kimlikle atıldı: `akay <akay@akay-MacBook-Pro.local>`.
- Düzeltmek için (eski commit'ler değişmez, force-push gerekmez):
  - `git config --global user.name "Adınız"`
  - `git config --global user.email "github-e-postanız"`

### 10. Ramp kontrolleri (giriş/KYC gerekiyor)
- `docs/RAMPS.md` içindeki `UNVERIFIED` satırlar: Due, Ramp Network, Alchemy Pay, Transak, MoonPay, borsalarda Starknet USDC ağı.

## Dallar
- İnceleme ve PR için: `ai-panel/eae63fec-5-1` (Faz 0'ın tamamı bunda).
- `ai-panel/eae63fec-4-2` sadece bu bilgisayarda vardı; içeriği bu dalda.

## Bilgi: kapanan konu
- Mainnet `USDC.e` adresi (A-02) artık uygulamada sahte token olarak kullanılmıyor; sadece "yasak adres" listesinde duruyor.
