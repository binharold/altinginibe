# Sabah okunacak not

Son güncelleme: 2026-11-29. Bu dosya sade Türkçe.

## Gece ne oldu (kısa)

- 3. turun 5 dalı tek bir dalda birleştirildi: `ai-panel/eae63fec-4-1`. Hiçbir birleştirmede çakışma çıkmadı.
  - `-3-1`: önceki tüm işler (ileri sarma ile alındı).
  - `-3-2`: kontrat kararları D1–D12 arayüz dokümanına ve kontrat iskeletine işlendi; testler 3'ten 12'ye çıktı.
  - `-3-3`: uygulamanın güvenlik incelemesi (`docs/reviews/F0-app-review.md`).
  - `-3-5`: uygulama yeni kararlara göre güncellendi (bu dal sadece bu bilgisayarda vardı, GitHub'a gitmemişti; yerel dal kullanıldı).
  - `-3-4`: giriş/paymaster ve Starknet araştırması, avukat sorularına yeni sorular.
- Testler: `scripts/verify.sh all` iki kez geçti (kontrat 12 test, uygulama 36 test, lint, tip kontrolü, build). Yerel devnet testi 8/8 geçti. Script kontrolü (shellcheck) temiz. Gizli anahtar taraması temiz.
- Yeni kararlar (`docs/DECISIONS.md`): giriş için önce passkey (Cartridge Controller; anahtar kullanıcının cihazında kalır). E-posta ile giriş şimdilik açık konu, çünkü incelenen e-posta çözümlerinde anahtara sağlayıcı erişebiliyor. Bu da avukata soruldu.
- Uygulama incelemesinde önemli bir bulgu doğrulandı (A-02): uygulamadaki "sahte USDC" adresi aslında Starknet **mainnet**'teki gerçek köprülenmiş USDC (`USDC.e`) adresi. Kimse para göndermedi, ama bu adres değiştirilmeli. Uygulama bulguları A-01..A-07 4. turda düzeltiliyor.
- Kontratın yeni halinin bağımsız incelemesi (yazandan farklı hesapla) devam ediyor. Kasanın asıl işleyişi (para yatırma, pot ödemesi, çıkış) hâlâ yazılmadı; Faz 1'de yazılacak.
- Mainnet'e hiçbir şey gönderilmedi. Gerçek para kullanılmadı. Sepolia'ya deploy yok (hesapta test parası yok).
- Hiçbir şey `main`'e birleştirilmedi; karar sizde.

## Sabah yapılacaklar

### 1. GitHub `workflow` izni (CI dosyası için, önce bu)
- Neden: GitHub anahtarımızda `workflow` izni yok, bu yüzden `.github/workflows/` altına dosya push edilemiyor. CI dosyası geçici olarak `scripts/ci/github-ci.yml` içinde.
- Adımlar:
  1. Terminalde: `gh auth refresh -h github.com -s workflow` (tarayıcı açılır, onaylayın). Doküman: https://cli.github.com/manual/gh_auth_refresh
  2. `ai-panel/eae63fec-4-1` dalında: `mkdir -p .github/workflows && git mv scripts/ci/github-ci.yml .github/workflows/ci.yml`, sonra `git commit -m "ci: enable GitHub Actions workflow"` ve `git push`.
  3. İlk çalışmayı kontrol edin: https://github.com/binharold/altinginibe/actions

### 2. Vercel'de yayın
- Adımlar:
  1. https://vercel.com/new adresine GitHub hesabınızla girin, `binharold/altinginibe` reposunu seçin.
  2. Root Directory: `app`.
  3. Ortam değişkenleri (adlar `app/.env.example` dosyasından): `BLOCKED_COUNTRIES=IN,GH,ZA`, `NEXT_PUBLIC_APP_URL` (Vercel'in verdiği adres), `NEXT_PUBLIC_STARKNET_NETWORK=sepolia`. Kontratlar Sepolia'ya gidince: `NEXT_PUBLIC_STARKNET_RPC_URL`, `NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS`, `NEXT_PUBLIC_USDC_TOKEN_ADDRESS`.
  4. Deploy'a basın, adresi `docs/STATUS.md`'ye yazın.
- Dikkat: Uygulama şu an sahte (mock) cüzdanla çalışıyor ve bu henüz ekranda yeterince açık yazmıyor (bulgu A-01). A-01 düzeltilmeden yayın adresini başkalarıyla paylaşmayın.

### 3. Starkzap / AVNU / Cartridge anahtarları
- Değişken adları (`app/.env.example`):
  - `NEXT_PUBLIC_STARKZAP_APP_ID`: herkese açık kimlik.
  - `PAYMASTER_API_KEY` ve `PAYMASTER_URL`: **sadece sunucu**. Başına asla `NEXT_PUBLIC_` koymayın. Anahtar yoksa `/api/paymaster` 501 döner ve uygulama yerel test cüzdanıyla çalışır.
- Adımlar:
  1. Starkzap dokümanı: https://docs.starknet.io/build/starkzap/overview
  2. Cartridge (passkey girişi + kendi paymaster'ı, API anahtarı istemiyor): https://docs.cartridge.gg/controller/overview
  3. AVNU paymaster anahtarı: https://portal.avnu.fi (cüzdanla giriş). Sepolia adresi: `https://sepolia.paymaster.avnu.fi` → `PAYMASTER_URL`; anahtar → `PAYMASTER_API_KEY`. Kredi kartı isterse durun.
  4. Anahtarları **repoya değil**, `app/.env.local` dosyasına ve Vercel ortam değişkenlerine yazın.
- Not: Paymaster yönlendirmesi, sadece bizim kontratlarımıza izin veren bir liste yazılmadan açılmamalı (bulgu A-03).

### 4. Sepolia faucet (test parası)
- Deployer hesap ADRESİ: `0x00037b8b6d02c6f50c7209815c2fbe5afd8515971cb51cb73ffc053b040eac30` (anahtar sadece `~/.altinginibe-secrets/` altında; kimseyle paylaşmayın).
- Adımlar:
  1. https://starknet-faucet.vercel.app/ (diğer adres: https://faucet.starknet.io/) açın; GitHub girişi isterse kendi hesabınızla girin.
  2. Sepolia STRK seçin, yukarıdaki adresi yapıştırın.
  3. Kontrol: https://sepolia.voyager.online/contract/0x00037b8b6d02c6f50c7209815c2fbe5afd8515971cb51cb73ffc053b040eac30
  4. Bana "fon geldi" deyin. Deploy, kasa fonksiyonları yazılıp incelendikten sonra (Faz 1) yapılır.

### 5. Mainnet USDC adresini kontrol edin (bulgu A-02)
- Uygulamada `app/src/lib/mock.ts` içindeki `MOCK_USDC_ADDRESS` = `0x053c91253bc9682c04929ca02ed00b3e423f6710d2ee7e0d5ebb06f3ecf368a8`.
- Bizim `docs/RAMPS.md`'ye göre bu, Starknet mainnet'teki köprülenmiş `USDC.e` adresi. Kendiniz bakın:
  - https://github.com/starknet-io/starknet-addresses/blob/master/bridged_tokens/mainnet.json
  - https://voyager.online/contract/0x053c91253bc9682c04929ca02ed00b3e423f6710d2ee7e0d5ebb06f3ecf368a8
- Gerçek (Circle) USDC mainnet adresi ise `0x033068F6539f8e6e6b131e6B2B814e6c34A5224bC66947c47DaB9dFeE93b35fb` (https://developers.circle.com/stablecoins/usdc-contract-addresses).
- Uygulama tarafı 4. turda bu sabit adresi kaldırıyor; siz sadece doğrulayın.

### 6. Avukata sorular
- Dosya: [docs/LEGAL_QUESTIONS.md](LEGAL_QUESTIONS.md). İngiltere, Pakistan, Körfez ve Filipinler için.
- Yeni sorular: e-posta girişli cüzdanlarda anahtar saklama sorunu, çıkan üyenin sırasını ve ödediğini kaybetmesi, ödemeyi tetikleyen otomatik bot, gas ücretini bizim ödememiz.
- Bunu sadece siz gönderebilirsiniz (biz sizin adınıza e-posta göndermiyoruz).

### 7. Marka adı kontrolü
- `docs/PLAN.md` içindeki 5 öneri: Rondo, Orbita, Kinloop, Turnwise, Sava.
- Marka tescili ve alan adı kontrolü yapılmadı. Örnek: https://branddb.wipo.int ve https://www.gov.uk/search-for-trademark ; alan adı için herhangi bir kayıt sitesinde arama.

### 8. Git kimliği (isteğe bağlı)
- Commit'ler otomatik oluşan bir kimlikle atıldı: `akay <akay@akay-MacBook-Pro.local>`.
- İsterseniz bundan sonrası için düzeltin (eski commit'ler değişmez, force-push gerekmez):
  - `git config --global user.name "Adınız"`
  - `git config --global user.email "github-e-postanız"`

### 9. Ramp kontrolleri (giriş/KYC gerekiyor)
- `docs/RAMPS.md` içindeki `UNVERIFIED` satırlar: Due, Ramp Network, Alchemy Pay, Transak, MoonPay, borsalarda Starknet USDC ağı.

## Dallar
- İnceleme ve PR için: `ai-panel/eae63fec-4-1`.
- `ai-panel/eae63fec-3-5` sadece yerelde (push'u başarısız olmuştu); içeriği bu dalda var.
- Uygulama düzeltmeleri (A-01..A-07) ayrı bir 4. tur dalında yapılıyor; bitince bu dala eklenecek.

## Diğer engeller
- GitHub `workflow` izni eksik (1. madde).
- Faucet ve paymaster anahtarları için sizin girişiniz gerekiyor (3. ve 4. madde).
- E-posta ile giriş için anahtarı kullanıcıda tutan bir çözüm henüz seçilmedi; şimdilik passkey.
