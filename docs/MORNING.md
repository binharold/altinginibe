# Sabah okunacak not

Son güncelleme: 2026-11-29 (Bitiş adımı: Faz 2 `main`'de, testler `main` üzerinde tekrar geçti ve `main` GitHub'a gönderildi). Bu dosya sade Türkçe.

## Bu gece son adım (bitiş)

- **Push yapıldı:** `main` GitHub'a gönderildi (`b85b80e..0d0d1d9`, normal push, force yok). Artık GitHub'daki `main` ile bilgisayardaki `main` aynı (`0d0d1d9`). Sizin `git push` yapmanıza gerek yok.
- Faz 2'nin bütün dalları zaten `main`'in içindeydi; ek birleştirme gerekmedi. Faz 1 kontratı `main`'de duruyor ve Faz 2'de kontrata dokunulmadı.
- Push'tan önce `main` üzerinde testler tekrar çalıştırıldı, hepsi geçti:
  - `scripts/verify.sh`: **OK** (74 kontrat testi + 136 uygulama testi, lint/typecheck/build).
  - `scripts/verify.sh e2e`: **OK** (devnet duman testi, deploy, demo verisi, uygulama devnet testi).
  - Çalışan uygulama sunucusuna karşı canlı devnet testi: **4/4 geçti**.
  - Ülke engelleme elle denendi: Hindistan, Gana ve Güney Afrika `/blocked` sayfasına yönleniyor; Türkiye ve ABD açılıyor; API Hindistan için `451` dönüyor. (Not: Vercel dışında tarayıcının gönderdiği ülke bilgisine bilerek güvenilmiyor, sahte bilgiyle engel aşılmasın diye.)
- Sepolia bakiyesi tekrar kontrol edildi: hâlâ **0**, hiçbir işlem gönderilmedi.

## Tek komutla dene (yerel devnet + 3 demo çember)

Bilgisayarda tek komutla yerel devnet'i açıp kontratları kurabilir, 3 hazır demo çemberi (kurulma aşamasında, ortasında geç ödemeli aktif, tamamlanmış) yükleyip uygulamayı başlatabilirsiniz (`docs/DEPLOY.md` ve `app/README.md`):

```bash
scripts/devnet-up.sh --seed-demo --write-app-env
cd app && npm run dev
```

- Uygulama adresi: **http://localhost:3000**
- Demo çember adresleri ve davet kodları `contracts/target/deployments/demo-devnet.json` dosyasına yazılır (herkese açık liste olmadığı için ana ekranda `/?circle=<vault>` veya davet linkiyle açılır; üst çubuktaki "Local test wallet (devnet)" seçicisiyle hesaplar arasında geçiş yapılabilir).
- Bitince terminalde yazan `kill <PID> ...` komutuyla devnet'i kapatabilirsiniz.

## Ne bitti (Faz 2: `main`'de)

- **Faz 2'nin tamamı `main` dalına birleştirildi** (birleştirme zinciri: `1-1`, `1-2` -> `2-1`, `2-2` -> `3-1`, `3-2` -> `4-1`, çakışmasız fast-forward).
- **Uygulama kontrata bağlandı (`app/`):**
  - `StarknetCircleService` (starknet.js 10.8.0) ile çember kurma, davet doğrulama (`vault_class_hash` + `factory.is_circle`), katılma/onay/red/çıkarma, ödeme sırası ve tarih önerme, onaylama, başlatma, katkı ödeme (son ödeyen için iyimser `[approve, contribute, release_payout]`, geri dönerse önce zincirden `has_paid` kontrolü ve yalnızca release hatasında `release_payout` olmadan tek yeniden deneme), tur kapama, borç ödeme (`pay_arrears`), çıkış ve iptal akışlarının tamamı çalışıyor.
  - Cüzdan modları: `mock` (varsayılan), `devnet` (yerel test cüzdanı, anahtarlar sadece bellekte, mainnet ağ kimliği her yerde reddedilir) ve `starkzap` (`starkzap@4.0.1` + `@cartridge/controller@0.13.16` passkey girişi; devnet'te yerel test cüzdanına düşer).
  - `/api/paymaster` zincir tabanlı izin listesiyle güncellendi; ülke engelleme (`IN, GH, ZA`) bütün sayfa ve API rotalarını kapsıyor ve üretimde coğrafi başlık yoksa güvenli tarafta kalıp engelliyor.
  - Davet meta verisi (`/api/circles/**`) liste/arama olmadan, davet kodu ve SNIP-12 imzasıyla çalışıyor; ikinci cihazdan organizatörün yeni davet kodu üretebilmesi (`add_code`), tekrar oynatma koruması ve eşzamanlı yazma güvenliği eklendi.
  - Son ödeme tarihleri kullanıcının kendi saat diliminde gösteriliyor (çemberin saat dilimi farklıysa ikinci satırda görünür).
- **Bağımsız inceleme ve çapraz kontrol:**
  - `docs/reviews/F2-app-review.md` (farklı hesap): 4 önemli ve 4 küçük bulgu düzeltilip test edildi (F2R-16 sözleşme notu netleştirmesiyle kapandı; F2R-09..15 küçük bulgu olarak not edildi).
  - `docs/reviews/F2-fix-crosscheck.md` (F2-REV yazarından farklı hesap): **önemli bulgu yok**, kod değişmedi, yalnızca 3 küçük not (`X-01..X-03`) ileriye bırakıldı.
- **Demo verisi ve tek komut kurulum (`scripts/`):**
  - `scripts/devnet-up.sh` yerel `starknet-devnet` başlatır, kontratları kurar, isteğe bağlı 3 demo çemberi (`forming`, `active` geç ödemeli, `completed`) MockUSDC ile oluşturur ve `app/.env.development.local` dosyasını yazar (gitignored).
- **Testler (`main` öncesi son kontrol):**
  - `scripts/verify.sh` **RESULT: OK** — 74 kontrat testi geçti, 136 uygulama testi (14 dosya) geçti, lint/typecheck/build OK.
  - `scripts/verify.sh e2e` **RESULT: OK** — `devnet-smoke.sh` (12/12), `deploy-testnet.sh`, `demo-seed.sh` ve `app devnet integration` (`3 passed | 1 skipped`) PASS.
  - Canlı `next start` sunucusu üzerinde `APP_BASE_URL` ile `npm --prefix app run test:devnet` **PASS** — `2/2` dosya, `4/4` test geçti (`httpMetadata.devnet.test.ts` dahil).
- **Faz 1 (kasa kontratı)** `main`'de zaten hazır ve bağımsız incelemelerden **MERGE OK** aldı.

## Ne takıldı

- **Sepolia:** Deploy edilmedi. Hesap bakiyesi hâlâ `0 fri` (2026-11-29 salt okunur kontrol); faucet CAPTCHA istiyor, işlem gönderilmedi. Adımlar aşağıda.
- **Gerçek tarayıcıda Cartridge passkey (Sepolia):** İnsan + passkey + fonlu Sepolia deploy'u gerekiyor.
- **E-posta ile giriş:** Şimdilik "Email sign-in (coming soon)" olarak kapalı; sağlayıcı anahtar saklama sorusu netleşmeden açılmadı.
- Mainnet'e hiçbir şey gönderilmedi, gerçek para kullanılmadı.

## Sabah yapılacaklar

### 1. Sepolia test parası, sonra deploy ve demo verisi
- Hesap ADRESİ: `0x37b8b6d02c6f50c7209815c2fbe5afd8515971cb51cb73ffc053b040eac30` (anahtar sadece `~/.altinginibe-secrets/` altında; kimseyle paylaşmayın).
- Adımlar:
  1. https://starknet-faucet.vercel.app/ açın. CAPTCHA'yı çözün. GitHub ile giriş isteğe bağlı (girerseniz daha çok STRK veriyor).
  2. Sepolia STRK seçin, yukarıdaki adresi yapıştırın.
  3. Kontrol: https://sepolia.voyager.online/contract/0x00037b8b6d02c6f50c7209815c2fbe5afd8515971cb51cb73ffc053b040eac30
  4. Repo klasöründe: `./scripts/deploy-testnet.sh --sepolia`, ardından `./scripts/demo-seed.sh --sepolia`. Çıkan adresler `contracts/target/deployments/sepolia.json` içinde olur; bunları `docs/STATUS.md`'ye yazın (veya bana söyleyin).

### 2. Gerçek tarayıcıda Cartridge passkey testi (Sepolia)
- Sepolia deploy'undan sonra gerçek bir tarayıcıda passkey akışını doğrulayın:
  1. `app/.env.local` içine şu değişkenleri yazın (adresler `contracts/target/deployments/sepolia.json` dosyasından):
     - `NEXT_PUBLIC_WALLET_MODE=starkzap`
     - `NEXT_PUBLIC_STARKNET_NETWORK=sepolia`
     - `NEXT_PUBLIC_STARKNET_RPC_URL=https://api.cartridge.gg/x/starknet/sepolia`
     - `NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS=<factory>`
     - `NEXT_PUBLIC_USDC_TOKEN_ADDRESS=<token>`
     - `NEXT_PUBLIC_VAULT_CLASS_HASH=<vault_class>`
  2. `cd app && npm run build && npm start` çalıştırın.
  3. "Sign in with passkey" düğmesine basıp bir çember kurmayı deneyin.
- Dokümanlar: https://docs.starknet.io/build/starkzap/integrations/cartridge-controller ve https://docs.cartridge.gg/controller/overview

### 3. İsteğe bağlı: AVNU paymaster anahtarı (sadece sunucu)
- Cartridge yolu kendi paymaster'ını kullanır, AVNU anahtarı zorunlu değildir.
- İsteğe bağlı AVNU sponsorlu modu açmak isterseniz:
  1. https://portal.avnu.fi adresinden (kredi kartı isterse durun) anahtar alın.
  2. Anahtarı **repoya değil**, sadece sunucu tarafı ortam değişkeni olarak `app/.env.local` ve Vercel'e yazın:
     - `PAYMASTER_API_KEY=<anahtar>` (başına asla `NEXT_PUBLIC_` koymayın)
     - `PAYMASTER_URL=https://sepolia.paymaster.avnu.fi`
  - Not: `NEXT_PUBLIC_STARKZAP_APP_ID` artık **kullanılmıyor** (Starkzap 4.0.1 ve Cartridge için uygulama kimliği veya API anahtarı gerekmez). Gerçek değişken listesi `app/.env.example` içindedir.

### 4. CI'yı açın (GitHub `workflow` izni)
- Neden: GitHub oturumu (`binharold`) açık ama anahtarda `workflow` izni yok (şu anki izinler: `gist`, `read:org`, `repo`). CI dosyası geçici olarak `scripts/ci/github-ci.yml` içinde.
- Adımlar:
  1. `gh auth refresh -s workflow` (tarayıcı açılır, onaylayın). Doküman: https://cli.github.com/manual/gh_auth_refresh
  2. Repo klasöründe, `main` dalında: `git pull && mkdir -p .github/workflows && git mv scripts/ci/github-ci.yml .github/workflows/ci.yml && git commit -m "ci: enable GitHub Actions workflow" && git push`
  3. Kontrol: https://github.com/binharold/altinginibe/actions

### 5. Vercel'de yayın ve ücretsiz kalıcı meta veri deposu
- **Önemli:** Uygulamanın davet meta verisi (çember adı, saat dilimi, davet kodu özeti, görünen adlar) yerelde `app/.data/circles.json` dosyasında durur; bu dosya Vercel serverless dağıtımlarında kalıcı değildir. Vercel yayını öncesinde **ücretsiz** bir kalıcı depo (ör. ücretsiz katman KV/Redis veya Postgres) seçilip bağlanmalıdır (ücretli servis/kredi kartı yok).
- Yayın adımları:
  1. https://vercel.com/new adresine GitHub hesabınızla girin, `binharold/altinginibe` reposunu seçin, Root Directory: `app`.
  2. Ortam değişkenleri (`app/.env.example` ile birebir): `NEXT_PUBLIC_WALLET_MODE` (`starkzap`, veya sadece test önizlemesi için `mock` + `ALLOW_MOCK_IN_PRODUCTION=1`), `NEXT_PUBLIC_STARKNET_NETWORK=sepolia`, `NEXT_PUBLIC_STARKNET_RPC_URL`, `NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS`, `NEXT_PUBLIC_USDC_TOKEN_ADDRESS` (MockUSDC; asla mainnet USDC değil), `NEXT_PUBLIC_VAULT_CLASS_HASH`, `NEXT_PUBLIC_APP_URL`, `BLOCKED_COUNTRIES=IN,GH,ZA`, isteğe bağlı sunucu-only `PAYMASTER_API_KEY` ve `PAYMASTER_URL`.
  3. Deploy'a basın, adresi `docs/STATUS.md`'ye yazın.

### 6. E-posta ile giriş: anahtar saklama sorusu
- Şimdilik giriş passkey ile (Cartridge Controller; anahtar kullanıcının cihazında kalır).
- E-posta/sosyal giriş kapalı duruyor: Privy sunucu-imza riski nedeniyle yasak; Cartridge sosyal girişinde anahtarı kimin tuttuğu ve Cartridge'ın kullanıcı adına imza atıp atamayacağı dokümanda açık değil (https://docs.cartridge.gg/controller/signer-management). Bu netleşmeden e-posta girişi açılmamalı. Hukuki tarafı da [docs/LEGAL_QUESTIONS.md](LEGAL_QUESTIONS.md) içinde.

### 7. Avukata sorular
- Dosya: [docs/LEGAL_QUESTIONS.md](LEGAL_QUESTIONS.md). İngiltere, Pakistan, Körfez ve Filipinler için.
- Bunu sadece siz gönderebilirsiniz (biz sizin adınıza e-posta göndermiyoruz).

### 8. Marka adı
- `docs/PLAN.md` içindeki 5 öneri: Rondo, Orbita, Kinloop, Turnwise, Sava.
- `docs/research/R4_CHECKS.md` ön taramasına göre en temiz aday **Turnwise** (aynı adla görev/oyun uygulamaları var ama kripto/finans tarafında çakışma bulunmadı). **Sava** ve **Orbita** kripto/finans tarafında çok çakışıyor. Rondo ve Kinloop orta risk.
- Resmi marka taraması yapılmadı (hukuki tavsiye değil). Örnek: https://branddb.wipo.int , https://www.gov.uk/search-for-trademark , https://tmsearch.uspto.gov ; alan adı için herhangi bir kayıt sitesi.

### 9. Git kimliği
- Commit'ler otomatik bir kimlikle atıldı: `akay <akay@akay-MacBook-Pro.local>`.
- Düzeltmek için (eski commit'ler değişmez, force-push gerekmez):
  - `git config --global user.name "Adınız"`
  - `git config --global user.email "github-e-postanız"`

### 10. Ramp kontrolleri (giriş/KYC gerekiyor)
- `docs/RAMPS.md` içindeki `UNVERIFIED` satırlar: Due, Ramp Network, Alchemy Pay, Transak, MoonPay, borsalarda Starknet USDC ağı.

## Dallar
- Faz 0, Faz 1 ve Faz 2'nin tamamı `main`'de (`ai-panel/16786e4e-4-1` üzerinden fast-forward).
- `main` GitHub'a gönderildi (`origin/main` = `0d0d1d9`). Eski `ai-panel/*` dallarını isterseniz silebilirsiniz; hepsi `main`'in içinde.

## Bilgi: kapanan konu
- Mainnet `USDC.e` adresi (A-02) artık uygulamada sahte token olarak kullanılmıyor; sadece "yasak adres" listesinde duruyor.
- `NEXT_PUBLIC_STARKZAP_APP_ID` değişkeni kaldırıldı.
