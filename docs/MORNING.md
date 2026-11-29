# Sabah okunacak not (son hâli)

Son güncelleme: 2026-11-29. Faz 3 işleri `ai-panel/2efaa880-2-2` dalında birleştirildi ve test edildi. Bu dal henüz `main`'e birleştirilmedi ve GitHub'a gönderilmedi. Bu dosya sade Türkçe.

## Ne bitti

- **Faz 0 (temel):** Proje düzeni, kurallar (`AGENTS.md`), kontrat arayüzü (`docs/CONTRACT_INTERFACE.md`), plan, araştırma ve kurulum/test betikleri (`scripts/setup.sh`, `scripts/verify.sh`).
- **Faz 1 (kasa kontratı):** Her çember için ayrı bir kasa (`CircleVault`) ve onu kuran `CircleFactory`. Admin anahtarı yok, yükseltme yok, parayı çekme/kurtarma fonksiyonu yok. Geç ödeme, ödememe, çıkış, çift ödeme, yanlış tutar, reentrancy, yuvarlama ve son tur testleri var. Bağımsız incelemeden geçti.
- **Faz 2 (uygulama kontrata bağlandı):** Telefona uygun web uygulaması: çember kurma, davet linki (WhatsApp/Telegram/SMS), katılma, ödeme sırasını onaylama, başlatma, ödeme ve pot ödemesi. Passkey girişi (Cartridge), yerel test cüzdanı, ülke engelleme (Hindistan, Gana, Güney Afrika), saat dilimi doğru gösterimi. Bağımsız inceleme yapıldı, bulgular düzeltildi.
- **Faz 3 (kalite ve hibe dosyası):**
  - **Güvenlik incelemesi:** Kontratı yazmayan bir hesap inceledi (`docs/reviews/F3-contract-security-review.md`). Sonuç: 0 yüksek, 0 orta risk. 3 düşük bulgu düzeltildi (arayüz değişmedi), 2 bilgi notu açık. Düzeltmelerin çapraz kontrolü ayrı bir işçide (`docs/reviews/F3-fix-crosscheck.md`, bekleniyor).
  - **Tarayıcı testi (Playwright):** Gerçek bir Chromium tarayıcısında baştan sona akış test ediliyor: çember kur, davet et, iki kişi katılsın, sıra onayı, başlat, iki ödeme, pot ilk kişiye gitsin. Geçiyor.
  - **Belgeler:** İngilizce `README.md`, 2-3 dakikalık demo video senaryosu (`docs/DEMO_SCRIPT.md`), hibe başvuru taslağı (`docs/GRANT_DRAFT.md`, uydurma rakam yok; boş yerler `[OWNER: ...]` ile işaretli).
  - **Tek komutla demo:** `scripts/demo.sh`.
- **Test sonuçları (bu dalda, kendi ölçümüm):**
  - `scripts/verify.sh`: **OK** — 76 kontrat testi, 136 uygulama testi geçti; lint, typecheck, build tamam.
  - `scripts/verify.sh e2e`: **OK** — devnet duman testi 12/12, deploy, demo verisi, uygulama devnet testi ve Chromium testi geçti.
  - `scripts/verify.sh browser`: **OK** — Chromium testi geçti.
  - `shellcheck scripts/*.sh`: temiz.
  - `scripts/demo.sh` farklı portlarda denendi: ana sayfa açıldı (200), Ctrl-C her şeyi kapattı ve temizledi.
- Sepolia'ya hâlâ deploy yok (test parası yok). Mainnet'e hiçbir şey gönderilmedi, gerçek para kullanılmadı.

## Uygulamayı tek komutla deneme

1. İlk sefer, repo klasöründe: `scripts/setup.sh` (araçları, uygulama paketlerini ve Playwright Chromium'u kurar; sudo istemez).
2. Sonra: `scripts/demo.sh`
   - Yerel test ağını açar, kontratları kurar, 3 demo çember yükler ve uygulamayı başlatır.
3. Tarayıcıda açın: **http://127.0.0.1:3000**
4. Kişi değiştirmek için üst çubuktaki **"Acting as"** menüsünü kullanın (organizatör ve üyeler arasında geçiş).
5. Bitirince terminalde **Ctrl-C** basın; uygulama ve test ağı kapanır, geçici dosyalar silinir.

Testleri çalıştırmak için:
- `scripts/verify.sh` — hızlı kontroller (kontrat + uygulama), test ağı gerekmez.
- `scripts/verify.sh browser` — yeni bir yerel test ağında gerçek tarayıcı testi.
- (İsterseniz) `scripts/verify.sh e2e` — test ağındaki bütün uçtan uca testler.

## Sabah yapılacaklar

### 1. Sepolia test parası, sonra deploy ve demo verisi
- Deployer hesap ADRESİ: `0x37b8b6d02c6f50c7209815c2fbe5afd8515971cb51cb73ffc053b040eac30` (anahtar sadece `~/.altinginibe-secrets/` altında; kimseyle paylaşmayın).
- Adımlar:
  1. https://starknet-faucet.vercel.app/ açın. CAPTCHA'yı çözün. GitHub ile giriş isteğe bağlı (girerseniz daha çok STRK veriyor).
  2. Sepolia STRK seçin, yukarıdaki adresi yapıştırın.
  3. Kontrol: https://sepolia.voyager.online/contract/0x00037b8b6d02c6f50c7209815c2fbe5afd8515971cb51cb73ffc053b040eac30
  4. Repo klasöründe: `./scripts/deploy-testnet.sh --sepolia`, ardından `./scripts/demo-seed.sh --sepolia`.
  5. Çıkan adresler `contracts/target/deployments/sepolia.json` içinde olur; bunları `docs/STATUS.md`'ye yazın (veya bana söyleyin).

### 2. Gerçek tarayıcıda passkey testi (Sepolia)
- Sepolia deploy'undan sonra:
  1. `app/.env.local` içine yazın (adresler `contracts/target/deployments/sepolia.json` dosyasından):
     - `NEXT_PUBLIC_WALLET_MODE=starkzap`
     - `NEXT_PUBLIC_STARKNET_NETWORK=sepolia`
     - `NEXT_PUBLIC_STARKNET_RPC_URL=https://api.cartridge.gg/x/starknet/sepolia`
     - `NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS=<factory>`
     - `NEXT_PUBLIC_USDC_TOKEN_ADDRESS=<token>`
     - `NEXT_PUBLIC_VAULT_CLASS_HASH=<vault_class>`
  2. `cd app && npm run build && npm start`
  3. "Sign in with passkey" düğmesine basıp bir çember kurmayı deneyin.
- Dokümanlar: https://docs.starknet.io/build/starkzap/integrations/cartridge-controller ve https://docs.cartridge.gg/controller/overview

### 3. CI'yı açın (bunu siz yaparsınız)
- GitHub oturumunda `workflow` izni yok; CI dosyası geçici olarak `scripts/ci/github-ci.yml` içinde.
  1. `gh auth refresh -s workflow` (tarayıcı açılır, onaylayın). Doküman: https://cli.github.com/manual/gh_auth_refresh
  2. Faz 3 `main`'e geldikten sonra, repo klasöründe `main` dalında: `git pull && mkdir -p .github/workflows && git mv scripts/ci/github-ci.yml .github/workflows/ci.yml && git commit -m "ci: enable GitHub Actions workflow" && git push`
  3. Kontrol: https://github.com/binharold/altinginibe/actions

### 4. Vercel için ücretsiz kalıcı veri deposu
- Davet bilgileri (çember adı, saat dilimi, davet kodu özeti, görünen adlar) yerelde `app/.data/circles.json` dosyasında durur; Vercel'de bu dosya kalıcı değildir.
- Yayından önce **ücretsiz** bir kalıcı depo (ör. ücretsiz katman KV/Redis veya Postgres) seçin. Ücretli servis veya kredi kartı yok.
- Yayın: https://vercel.com/new → `binharold/altinginibe` → Root Directory: `app`. Ortam değişkenleri `app/.env.example` ile aynı olmalı (`BLOCKED_COUNTRIES=IN,GH,ZA` dahil; `NEXT_PUBLIC_USDC_TOKEN_ADDRESS` her zaman MockUSDC). Adresi `docs/STATUS.md`'ye yazın.

### 5. İsteğe bağlı: AVNU paymaster anahtarı (sadece sunucu)
- Cartridge yolu kendi paymaster'ını kullanır; AVNU anahtarı zorunlu değil.
- İsterseniz: https://portal.avnu.fi adresinden anahtar alın (kredi kartı isterse durun).
- Anahtarı **repoya değil**, sadece `app/.env.local` ve Vercel'e yazın:
  - `PAYMASTER_API_KEY=<anahtar>` (başına asla `NEXT_PUBLIC_` koymayın)
  - `PAYMASTER_URL=https://sepolia.paymaster.avnu.fi`

### 6. Repo görünürlüğü ve lisans (karar sizin)
- Repo şu an **özel (private)**. Hibe değerlendiricilerinin kodu görebilmesi için ya repoyu herkese açın ya da onlara erişim verin. Bu kararı siz verin; ajanlar GitHub ayarlarına dokunmaz.
- Repoda henüz `LICENSE` dosyası yok (README'de "to be decided by the owner" yazıyor). Kontratların başkaları tarafından kullanılmasını istiyorsanız bir açık kaynak lisansı seçin.

### 7. Hibe başvurusu (sadece siz gönderebilirsiniz)
- `docs/GRANT_DRAFT.md` içindeki bütün `[OWNER: ...]` yerlerini doldurun (tutarlar, hedefler, ekip, iletişim). Bölüm 13'teki kontrol listesine bakın.
- Program sayfasının linki ve kaynaklar: `docs/GRANT_DRAFT.md` ("About the program" bölümü) ve `docs/notes/f3-grant.md`.
- Demo videosunu `docs/DEMO_SCRIPT.md` senaryosuyla ve `scripts/demo.sh` ile kaydedin, linki taslağa ekleyin.
- KYC/KYB (kimlik ve şirket doğrulaması) için hazır olun.

### 8. Marka adı
- Adaylar `docs/PLAN.md` bölüm 9'da: Rondo, Orbita, Kinloop, Turnwise, Sava. Ön taramada (`docs/research/R4_CHECKS.md`) en temiz aday **Turnwise**.
- Resmi marka taraması yapılmadı. Örnek: https://branddb.wipo.int , https://www.gov.uk/search-for-trademark , https://tmsearch.uspto.gov

### 9. Diğer (öncekiden kalan, hâlâ geçerli)
- **E-posta ile giriş** kapalı: anahtarı kimin tuttuğu netleşmeden açılmamalı (https://docs.cartridge.gg/controller/signer-management).
- **Avukata sorular:** [docs/LEGAL_QUESTIONS.md](LEGAL_QUESTIONS.md). Sadece siz gönderebilirsiniz.
- **Ramp kontrolleri:** `docs/RAMPS.md` içindeki `UNVERIFIED` satırlar giriş/KYC istiyor.
- **Git kimliği:** Commit'ler `akay <akay@akay-MacBook-Pro.local>` ile atıldı. Düzeltmek için: `git config --global user.name "Adınız"` ve `git config --global user.email "github-e-postanız"` (eski commit'ler değişmez).
- **Faz 3'ü `main`'e almak:** `ai-panel/2efaa880-2-2` dalı hazır; çapraz kontroller (`F3-fix-crosscheck.md`, `F3-docs-crosscheck.md`) bitince birleştirilmeli.

## Açık küçük maddeler

Hiçbiri para güvenliği veya kırmızı çizgi sorunu değil.

- **F2R-09:** Paymaster hız sınırı `x-forwarded-for` başlığına bakıyor; Vercel dışında çalışırsa istemci bu başlığı değiştirebilir.
- **F2R-10:** Bozuk `%` içeren çember adresi API'de genel bir 500 hatası veriyor (bilgi sızdırmıyor).
- **F2R-11:** Bilinmeyen çemberde cevap biraz daha hızlı dönüyor; çember zaten zincirde herkese açık, önemsiz.
- **F2R-12:** Yerel dosya deposu tek sunucu süreci için güvenli; Vercel'de kalıcı değil (yukarıdaki 4. madde).
- **F2R-13:** Bir turun potunun tamamı önceki borçlara gittiyse, o tur arayüzde "ödendi" görünebilir. Çözüm: `PayoutReleased` olaylarını okumak (henüz yapılmadı).
- **F2R-14:** Davet kodunu bilen biri, henüz kurulmamış bir hesaba "doğrulanmamış" isim yazabilir; arayüz bunu "unverified" diye işaretliyor.
- **F2R-15:** Ağ ayarı boş bırakılan derlemede devnet cüzdan kodu pakette kalıyor ama hiç çalışmıyor; anahtar içermiyor.
- **X-01:** Aynı saniyede iki imza olursa isim "unverified" kalabilir (Sepolia'da olası değil).
- **X-02:** İki cihazın saati farklıysa organizatörün ikinci cihazdan davet kodu eklemesi bir süre 409 verebilir; sonra düzelir.
- **X-03:** "Zaten ödenmiş" durumunda ilk bildirim eksik bilgi gösterebilir; ekran zincirden yenilenince doğrusu görünür.
- **F3C-04:** Kontrat değil, uygulama tarafı kontrolleri: çember başladıktan sonra bekleyen katılma isteklerini gizlemek, ilk son tarih yaklaşırken organizatörü uyarmak, çıkışlardan sonra küçülen potu göstermek, çember bilgisini zincire yazmamak.
- **F3C-05:** Gerçek USDC'nin davranışı (durdurma, kara liste, olay sınırı) sadece test tokeniyle doğrulanamaz; gerçek USDC kullanmadan önce hedef ağda kontrol edilmeli.

## Dallar
- Faz 0, 1 ve 2 `main`'de (yerel `main` = `86f29aa`). Faz 2 bitişinde GitHub'a `0d0d1d9` gönderilmişti; `86f29aa` sadece bir doküman commit'i.
- Faz 3: `ai-panel/2efaa880-2-2` (birleştirme dalı; `main`'e birleştirilmedi, push edilmedi).
