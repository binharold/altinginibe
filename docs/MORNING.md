# Sabah okunacak not (son hâli)

Son güncelleme: 2026-11-29 (bitiş adımı). Faz 3 bitti, `main`'de ve GitHub'a gönderildi. Bitiş adımında testler `main` üzerinde bir kez daha çalıştırıldı, hepsi geçti. Bu dosya sade Türkçe.

## Ne bitti

- **Faz 0 (temel):** Proje düzeni, kurallar (`AGENTS.md`), kontrat arayüzü (`docs/CONTRACT_INTERFACE.md`), plan, araştırma ve kurulum/test betikleri (`scripts/setup.sh`, `scripts/verify.sh`).
- **Faz 1 (kasa kontratı):** Her çember için ayrı bir kasa (`CircleVault`) ve onu kuran `CircleFactory`. Admin anahtarı yok, yükseltme yok, parayı çekme/kurtarma fonksiyonu yok. Geç ödeme, ödememe, çıkış, çift ödeme, yanlış tutar, reentrancy, yuvarlama ve son tur testleri var. Bağımsız incelemeden geçti.
- **Faz 2 (uygulama kontrata bağlandı):** Telefona uygun web uygulaması: çember kurma, davet linki (WhatsApp/Telegram/SMS), katılma, ödeme sırasını onaylama, başlatma, ödeme ve pot ödemesi. Passkey girişi (Cartridge), yerel test cüzdanı, ülke engelleme (Hindistan, Gana, Güney Afrika), saat dilimi doğru gösterimi. Bağımsız inceleme yapıldı, bulgular düzeltildi.
- **Faz 3 (kalite ve hibe dosyası):**
  - **Güvenlik incelemesi:** Kontratı yazmayan bir hesap inceledi (`docs/reviews/F3-contract-security-review.md`). Sonuç: 0 yüksek, 0 orta risk. 3 düşük bulgu düzeltildi (arayüz değişmedi), 2 bilgi notu açık.
  - **Düzeltmelerin çapraz kontrolü** (`docs/reviews/F3-fix-crosscheck.md`, başka bir hesap): **MERGE OK**, önemli bulgu yok. XC-01 (arayüz dokümanındaki cümle) düzeltildi. XC-02 (factory için daha sıkı bir test) **kapandı**: testi yazan hesaptan (codex) farklı bir hesap inceledi, sonuç MERGE OK (`docs/reviews/F3-xc02-review.md`). Kontratı bilerek bozunca test kırıldı, geri alınca geçti; yani test gerçekten işe yarıyor.
  - **DX-05** (Chromium yokken `verify.sh e2e`'nin yanlışlıkla "geçti" demesi) düzeltmesi ayrıca bağımsız olarak doğrulandı (`docs/reviews/F3-dx05-check.md`). XC-03/04 (küçük doküman notları) düzeltildi.
  - **Doküman/demo doğruluk kontrolü** (`docs/reviews/F3-docs-crosscheck.md`): bütün bulgular uygulandı. README ve hibe taslağı artık abartmıyor (hangi kural kontratta, hangisi sadece web katmanında, hangisi "o kod hiç yok" diye geçerli, açıkça yazıyor). Davet kodu cümlesi düzeltildi (kod adres çubuğunda görünmez ama sunucuya POST içinde gider; sunucu sadece SHA-256 özetini saklar). Demo senaryosundaki düğme adı `v4` oldu. `scripts/demo.sh` artık eksik araçları baştan söylüyor, dolu portu yakalıyor ve önceden var olan `app/.env.development.local` dosyanızı geri koyuyor. Tarayıcı testi yalnızca yerel test ağında açılıyor.
  - **Tarayıcı testi (Playwright):** Gerçek bir Chromium tarayıcısında baştan sona akış: çember kur, davet et, iki kişi katılsın, sıra onayı, başlat, iki ödeme, pot ilk kişiye gitsin. Geçiyor.
  - **Belgeler:** İngilizce `README.md`, 2-3 dakikalık demo video senaryosu (`docs/DEMO_SCRIPT.md`), hibe başvuru taslağı (`docs/GRANT_DRAFT.md`, uydurma rakam yok; boş yerler `[OWNER: ...]` ile işaretli).
- **Bitiş adımı testleri (`main` = `1d8ec39` üzerinde, 2026-11-29):**
  - `scripts/verify.sh`: **OK**. 76 kontrat testi ve 136 uygulama testi geçti. Lint, typecheck ve build tamam.
  - `scripts/verify.sh e2e`: **OK**. Devnet duman testi, deploy, demo verisi ve uygulama devnet testi geçti (3 geçti, 1 atlandı). Chromium tarayıcı testi de geçti (1 test, 16,7 sn).
  - Sepolia deployer bakiyesine sadece okuyarak baktım: hâlâ **0**. Hiçbir işlem gönderilmedi.
- **Önceki ölçümler (işçi dalları, 2026-11-29):**
  - `scripts/verify.sh`: **OK** — 76 kontrat testi, 136 uygulama testi geçti; lint, typecheck, build tamam. (XC-02 birleştirildikten sonra tekrar ölçüldü, sonuç aynı.)
  - `scripts/verify.sh e2e`: **OK** — devnet duman testi, deploy, demo verisi, uygulama devnet testi (3 geçti, 1 atlandı) ve Chromium testi geçti. (XC-02 sonrası tekrar geçti.)
  - `scripts/verify.sh browser`: **OK** — Chromium testi geçti.
  - `shellcheck scripts/*.sh`: temiz.
  - `scripts/demo.sh` 5091/3091 portlarında: ana sayfa 200 döndü; dolu port doğru yakalandı; kapanınca portlar boşaldı ve önceden var olan env dosyası aynen geri kondu.
- Sepolia'ya hâlâ deploy yok (test parası yok). Mainnet'e hiçbir şey gönderilmedi, gerçek para kullanılmadı.

### Açık küçük maddeler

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

## Ne takıldı

- Kod veya test tarafında takılan bir şey yok.
- **Sepolia:** Test parası (faucet) CAPTCHA istiyor. Ajanlar bunu çözemez, bu yüzden Sepolia'ya deploy yapılmadı. Her şey yerel test ağında (devnet) uçtan uca denendi.
- **CI:** GitHub oturumunda `workflow` izni yok. CI dosyası şimdilik `scripts/ci/github-ci.yml` içinde bekliyor.
- **Passkey, Vercel, hibe başvurusu, video:** Bunlar giriş, hesap veya sizin kararınızı gerektiriyor. Aşağıdaki "Sabah yapılacaklar" listesinde.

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
  2. Repo klasöründe `main` dalında: `git pull && mkdir -p .github/workflows && git mv scripts/ci/github-ci.yml .github/workflows/ci.yml && git commit -m "ci: enable GitHub Actions workflow" && git push`
  3. Kontrol: https://github.com/binharold/altinginibe/actions

### 4. Vercel için ücretsiz kalıcı veri deposu
- Davet bilgileri (çember adı, saat dilimi, davet kodu özeti, görünen adlar) yerelde `app/.data/circles.json` dosyasında durur; Vercel'de bu dosya kalıcı değildir.
- Yayından önce **ücretsiz** bir kalıcı depo (ör. ücretsiz katman KV/Redis veya Postgres) seçin. Ücretli servis veya kredi kartı yok.
- Yayın: https://vercel.com/new → `binharold/altinginibe` → Root Directory: `app`. Ortam değişkenleri `app/.env.example` ile aynı olmalı (`BLOCKED_COUNTRIES=IN,GH,ZA` dahil; `NEXT_PUBLIC_USDC_TOKEN_ADDRESS` her zaman MockUSDC). Adresi `docs/STATUS.md`'ye yazın.

### 5. Hibe taslağı (sadece siz gönderebilirsiniz)
- `docs/GRANT_DRAFT.md` içindeki bütün `[OWNER: ...]` yerlerini doldurun (tutarlar, hedefler, ekip, iletişim, repo linki). Bölüm 13'teki kontrol listesine bakın.
- **Yeni kilometre taşı maddesini onaylayın:** 1. ay altında "dış güvenlik denetimi (external audit) talebi hazırlamak" maddesi var. Yapılıp yapılmayacağına ve kiminle yapılacağına siz karar verin (`[OWNER: decide whether and with whom]`); istemezseniz maddeyi silin.
- Program sayfasının linki ve kaynaklar: `docs/GRANT_DRAFT.md` ("About the program" bölümü) ve `docs/notes/f3-grant.md`.
- KYC/KYB (kimlik ve şirket doğrulaması) için hazır olun.

### 6. Demo videosunu kaydedin
- `scripts/demo.sh` çalıştırın ve `docs/DEMO_SCRIPT.md` senaryosunu sahne sahne izleyin (yaklaşık 2:40).
- Videoyu yükledikten sonra linkini `docs/GRANT_DRAFT.md`'ye ekleyin.

### 7. İsteğe bağlı: AVNU paymaster anahtarı (sadece sunucu)
- Cartridge yolu kendi paymaster'ını kullanır; AVNU anahtarı zorunlu değil.
- İsterseniz: https://portal.avnu.fi adresinden anahtar alın (kredi kartı isterse durun).
- Anahtarı **repoya değil**, sadece `app/.env.local` ve Vercel'e yazın:
  - `PAYMASTER_API_KEY=<anahtar>` (başına asla `NEXT_PUBLIC_` koymayın)
  - `PAYMASTER_URL=https://sepolia.paymaster.avnu.fi`

### 8. Repo görünürlüğü ve lisans (karar sizin)
- Repo şu an **özel (private)**. Hibe değerlendiricilerinin kodu görebilmesi için ya repoyu herkese açın ya da onlara erişim verin. Bu kararı siz verin; ajanlar GitHub ayarlarına dokunmaz.
- Repoda henüz `LICENSE` dosyası yok (README'de "to be decided by the owner" yazıyor). Kontratların başkaları tarafından kullanılmasını istiyorsanız bir açık kaynak lisansı seçin.

### 9. Marka adı
- Adaylar `docs/PLAN.md` bölüm 9'da: Rondo, Orbita, Kinloop, Turnwise, Sava. Ön taramada (`docs/research/R4_CHECKS.md`) en temiz aday **Turnwise**.
- Resmi marka taraması yapılmadı. Örnek: https://branddb.wipo.int , https://www.gov.uk/search-for-trademark , https://tmsearch.uspto.gov

### 10. Diğer (öncekiden kalan, hâlâ geçerli)
- **E-posta ile giriş** kapalı: anahtarı kimin tuttuğu netleşmeden açılmamalı (https://docs.cartridge.gg/controller/signer-management).
- **Avukata sorular:** [docs/LEGAL_QUESTIONS.md](LEGAL_QUESTIONS.md). Sadece siz gönderebilirsiniz.
- **Ramp kontrolleri:** `docs/RAMPS.md` içindeki `UNVERIFIED` satırlar giriş/KYC istiyor.
- **Git kimliği:** Commit'ler `akay <akay@akay-MacBook-Pro.local>` ile atıldı. Düzeltmek için: `git config --global user.name "Adınız"` ve `git config --global user.email "github-e-postanız"` (eski commit'ler değişmez).


## Dallar

- Faz 0, 1, 2 ve 3 `main`'de. Faz 3 zinciri: `ai-panel/2efaa880-1-1`, `1-2`, `1-3`, `1-4` → `ai-panel/2efaa880-2-2` (birleştirme) → `ai-panel/2efaa880-3-1` (çapraz kontrol bulguları) → `main`.
- Faz 3 `main`'e alındı ve GitHub'a gönderildi. Son adım `ai-panel/2efaa880-4-1` (XC-02 testi + inceleme + DX-05 raporu) da `main`'e alınıp gönderildi; "push" için sizin bir şey yapmanız gerekmiyor.
- **Bitiş adımı kontrolü:** 11 Faz 3 dalının hepsi `main`'de. 7'si zaten `main`'in geçmişinde. Diğer 4'ünün (`2-1`, `2-3`, `3-2`, `3-3`) commit'leri `main`'e cherry-pick ile alınmış, aynı değişiklikler orada (`git cherry` ile kontrol edildi). Yeni birleştirme gerekmedi, çakışma çıkmadı. Bu adımda sadece `docs/STATUS.md` ve bu dosya güncellendi.
- Açık XC-02 işi kalmadı.
