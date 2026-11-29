# Sabah okunacak not

Son güncelleme: 2026-11-29 (Faz 1 kasa kontratı `main`'e birleştirildi ve GitHub'a gönderildi; birleştirme sonrası bütün testler geçti). Bu dosya sade Türkçe.

## Ne bitti (Faz 1: kasa kontratı, artık `main`'de)

- **Faz 1 `main`'de.** Bu bir yarıştı; sadece en iyi dal (`ai-panel/5dc90be5-3-1`) `main`'e alındı (fast-forward, çakışma yok, geçmiş yeniden yazılmadı). Kaybeden yarış dalları (`1-1`, `1-3`, `1-4`, `1-5`) bilerek alınmadı; iyi testleri zaten taşındı.
- Birleştirmeden sonra `main` üzerinde tekrar çalıştırıldı: `scripts/verify.sh` **OK** (74 kontrat testi, 64 uygulama testi, lint, typecheck, build) ve `scripts/verify.sh e2e` **OK** (devnet 12/12 adım).
- Önce `main` kontrol edildi: Faz 0'ın bütün çıktıları yerinde.
- Yarışın kazananı `ai-panel/5dc90be5-1-2` seçildi; diğer çözümlerdeki iyi testler (`ai-panel/5dc90be5-2-1`) ve bağımsız güvenlik incelemesi (`ai-panel/5dc90be5-2-2`) bu dalda birleştirildi.
- Önce `docs/CONTRACT_INTERFACE.md` güncellendi, sonra kod yazıldı. İncelemede kabul edilen bulgular uygulandı:
  - **C-01 (yüksek):** Önceki turlarda ödeme yapmamış bir üyenin sırası gelince, borcu kendi potundan kesilip o turların sahiplerine aktarılıyor. Faiz yok, ceza yok.
  - **C-03:** Önerilen sıra ve tarihler artık zincirde okunabiliyor (`proposed_schedule`, `order_hash`).
  - **C-04:** USDC duraklatma ve kara liste davranışı yazıldı ve test edildi.
- Kasada 13 işlemin hepsi çalışıyor: katılma, onay, sıra, onaylama, başlatma, ödeme, tur kapama, pot ödemesi, borç ödeme, çıkış ve iptal. Admin anahtarı, yükseltme veya parayı çekme yolu yok.
- **Bağımsız incelemeler tamamlandı:**
  - Kasa kontratı (`docs/reviews/F1-vault-review.md`): **MERGE OK** (0 Yüksek, 0 Orta, 1 Düşük, 3 Bilgi). Düşük bulgu (F1-01 zincirleme tur kapama gas'ı) için 2 yeni gas testi eklendi; 3 Bilgi bulgusu MVP'de kod değişikliği olmadan kabul edildi (uygulama `is_pending` göstermeden önce `phase` kontrolü yapacak).
  - Port edilen testler (`docs/reviews/F1-tests-review.md`): **MERGE OK** (0 Yüksek, 0 Orta, 0 Düşük, 1 Bilgi).
- Testler:
  - **74 kontrat testi geçti** (0 hata, 0 atlanan) ve **64 uygulama testi geçti**.
  - İstenen bütün senaryolar kapsandı: geç ödeme, hiç ödememe, potu alanın ödemeyi kesmesi, çıkış, çift ödeme, yanlış tutar, sıra dışı çekim, reentrancy (`transfer` ve `balance_of` üzerinden), yuvarlama, doğrudan token gönderimi, duraklatma/kara liste ve son turun kapanışı.
- **Gas:** 30 üyede en ağır tek işlem (F1-01: 15 dolu turun zincirleme kapanıp 225 borcun mahsup edilmesi) **166,7 milyon gas** harcıyor (500 milyonluk test bütçesinin ve 1 milyarlık Starknet sınırının oldukça altında). 29 dolu turun tek işlemde kapanması **105,3 milyon gas**.
- **Devnet'te uçtan uca test: 12/12 adım geçti.**
- `scripts/verify.sh all` ve `scripts/verify.sh e2e` ikisi de OK.

## Ne takıldı

- **Sepolia:** Deploy edilmedi. Hesap hazır ama bakiyesi hâlâ 0 (birleştirmeden sonra tekrar bakıldı); faucet CAPTCHA istiyor. Adımlar aşağıda, 2. maddede.
- **Uygulama tarafında küçük işler (Faz 2):** `app/src/lib/contract/names.ts` yeni görünümleri ve `RequestWithdrawn` olayını aldı; `NOT_IMPLEMENTED` silinmeli ve arayüz `is_pending` göstermeden önce `Forming` aşamasını kontrol etmeli.
- Mainnet'e hiçbir şey gönderilmedi, gerçek para kullanılmadı.

## Sabah yapılacaklar

### 1. `main`'e göz atın (PR gerekmiyor)
- Faz 0 ve Faz 1 doğrudan `main`'e birleşti.
- Faz 1'de neyin eklendiğini görmek için: `git pull`, sonra `git log --oneline 10a18e8..main` ve `git diff --stat 10a18e8 main`.
- En önemli dosyalar: `contracts/src/circle_vault.cairo` (kasa), `contracts/tests/` (testler), `docs/reviews/F1-vault-review.md` (güvenlik incelemesi).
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
- Faz 0 ve Faz 1'in tamamı `main`'de. `ai-panel/*` dallarının hepsi artık eski; isterseniz sonra silebilirsiniz, şart değil.
- Faz 1 dalları (`ai-panel/5dc90be5-*`) sadece bu bilgisayarda; GitHub'a gönderilmedi. İçeriğin kazanan kısmı `main`'de.
- `ai-panel/f0-a-tooling` ve `ai-panel/eae63fec-4-2` sadece bu bilgisayarda vardı. İçerikleri `main`'de.

## Bilgi: kapanan konu
- Mainnet `USDC.e` adresi (A-02) artık uygulamada sahte token olarak kullanılmıyor; sadece "yasak adres" listesinde duruyor.
