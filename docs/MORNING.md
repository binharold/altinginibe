# Sabah okunacak not

Son güncelleme: 2026-11-29 (Faz 1 kasa kontratı bitti, `ai-panel/5dc90be5-1-2` dalında; inceleme bekliyor). Bu dosya sade Türkçe.

## Ne bitti (Faz 1: kasa kontratı, dal `ai-panel/5dc90be5-1-2`)

- Önce `main`'i kontrol ettim: Faz 0'ın bütün çıktıları yerinde.
- Önce `docs/CONTRACT_INTERFACE.md` güncellendi, sonra kod yazıldı. İncelemede kabul edilen bulgular uygulandı:
  - **C-01 (yüksek):** Önceki turlarda ödeme yapmamış bir üyenin sırası gelince, borcu kendi potundan kesilip o turların sahiplerine aktarılıyor. Faiz yok, ceza yok.
  - **C-03:** Önerilen sıra ve tarihler artık zincirde okunabiliyor (`proposed_schedule`, `order_hash`).
  - **C-04:** USDC duraklatma ve kara liste davranışı yazıldı ve test edildi.
- Kasada 13 işlemin hepsi çalışıyor: katılma, onay, sıra, onaylama, başlatma, ödeme, tur kapama, pot ödemesi, borç ödeme, çıkış ve iptal. Admin anahtarı, yükseltme veya parayı çekme yolu yok.
- Testler:
  - **68 kontrat testi geçti** (0 hata, 0 atlanan).
  - İstenen bütün senaryolar kapsandı: geç ödeme, hiç ödememe, potu alanın ödemeyi kesmesi, çıkış, çift ödeme, yanlış tutar, sıra dışı çekim, reentrancy, yuvarlama ve son turun kapanışı.
  - Ek olarak duraklatma, kara liste ve 30 üyede gas ölçümü test edildi.
- **Gas:** 30 üyede en ağır işlem yaklaşık 21 milyon gas harcıyor. Starknet'in işlem başı sınırı 1 milyar, yani sınırın yaklaşık %2'si.
- **Devnet'te uçtan uca test: 12/12 adım geçti.** Senaryo:
  - 3 gerçek hesap davet edilip onaylandı, sıra ve tarihler önerildi, herkes onayladı ve çember başladı.
  - 1. tur tam ödendi ve pot ödendi.
  - 2. turda bir üye ödemedi, tur kısmi kapandı.
  - 3. turda aynı üyenin borcu kendi potundan kesildi ve çember tamamlandı.
  - Sonunda kimse para kaybetmedi, kasada para kalmadı.
- `scripts/verify.sh all` ve `scripts/verify.sh e2e` ikisi de OK.

## Ne takıldı

- **Sepolia:** Deploy edilmedi. Hesap hazır ama bakiyesi hâlâ 0; faucet CAPTCHA istiyor. Adımlar aşağıda, 2. maddede.
- **Bağımsız inceleme bekliyor:** Kurallara göre kontratı yazandan farklı bir hesap incelemeli. Bu inceleme olmadan dal `main`'e birleştirilmemeli.
- **Uygulama tarafında küçük iş:** `app/src/lib/contract/names.ts` dosyasına yeni görünümler (`order_hash`, `proposed_schedule`) ve `RequestWithdrawn` olayı eklenmeli, `NOT_IMPLEMENTED` silinmeli. Klasör kuralı yüzünden ben dokunmadım; uygulama testleri şu haliyle de geçiyor.
- Bu bir yarıştı ama diğer işçilerin çözümlerini göremedim. Bu yüzden hakem karşılaştırmasını ve onların iyi testlerini eklemeyi yapamadım.
- Mainnet'e hiçbir şey gönderilmedi, gerçek para kullanılmadı.

## Sabah yapılacaklar

### 1. `main`'e göz atın (PR artık gerekmiyor)
- Faz 0 doğrudan `main`'e birleşti. Bu yüzden eski nottaki `gh pr create` adımı artık geçerli değil.
- Neyin eklendiğini görmek için: `git log --oneline 89254e3..main` ve `git diff --stat 89254e3 main`.
- Özet ve test sonuçları `docs/STATUS.md`'nin en üstünde.

### 2. Sepolia test parası, sonra deploy
- Hesap ADRESİ: `0x37b8b6d02c6f50c7209815c2fbe5afd8515971cb51cb73ffc053b040eac30` (anahtar sadece `~/.altinginibe-secrets/` altında; kimseyle paylaşmayın).
- Adımlar:
  1. https://starknet-faucet.vercel.app/ açın. CAPTCHA'yı çözün. GitHub ile giriş isteğe bağlı (girerseniz daha çok STRK veriyor).
  2. Sepolia STRK seçin, yukarıdaki adresi yapıştırın.
  3. Kontrol: https://sepolia.voyager.online/contract/0x00037b8b6d02c6f50c7209815c2fbe5afd8515971cb51cb73ffc053b040eac30
  4. Repo klasöründe: `./scripts/deploy-testnet.sh --sepolia`. Çıkan adresler `contracts/target/deployments/sepolia.json` içinde olur; bunları `docs/STATUS.md`'ye yazın (veya bana söyleyin).
- Not: Kasa fonksiyonları artık çalışıyor. Fon gelince deploy ettikten sonra `scripts/devnet-smoke.sh` içindeki tur adımları Sepolia'da da denenmeli. Sepolia'da zaman ileri sarılamadığı için bunlar gerçek tarihlerle yapılacak.

### 3. CI'yı açın (GitHub `workflow` izni)
- Neden: GitHub anahtarımızda `workflow` izni yok. CI dosyası geçici olarak `scripts/ci/github-ci.yml` içinde.
- Adımlar:
  1. `gh auth refresh -s workflow` (tarayıcı açılır, onaylayın). Doküman: https://cli.github.com/manual/gh_auth_refresh
  2. Repo klasöründe, `main` dalında: `git pull && mkdir -p .github/workflows && git mv scripts/ci/github-ci.yml .github/workflows/ci.yml && git commit -m "ci: enable GitHub Actions workflow" && git push`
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
- Faz 0'ın tamamı `main`'de. `ai-panel/*` dallarının hepsi artık eski; isterseniz sonra silebilirsiniz, şart değil.
- `ai-panel/f0-a-tooling` ve `ai-panel/eae63fec-4-2` sadece bu bilgisayarda vardı. İçerikleri `main`'de.

## Bilgi: kapanan konu
- Mainnet `USDC.e` adresi (A-02) artık uygulamada sahte token olarak kullanılmıyor; sadece "yasak adres" listesinde duruyor.
