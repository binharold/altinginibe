# Sabah notu · 29 Kasım 2026

**Sepolia fonu yeterli, başka bir şey yapmanıza gerek yok.** Bugün 08:36 İstanbul saatinde salt okunur kontrol yaptık: `circle-f0` hesabında **197,754394699185424416 test STRK** var. İşlem gönderilmedi.

Ana dala alınan üç iş:

- **3-2:** Ana ekrandaki düğmeler artık giriş, üyelik ve dönem açılışına göre değişiyor ("Sign in to pay", "Payments open …").
- **3-3:** Vercel'de çember bilgilerini saklamak için ücretsiz Redis desteği. Yerelde eskisi gibi dosya kullanılıyor.
- **3-4:** Altyazılı ve sesli demo videosu üreten betik.

Tüm testler geçti (kontrat, uygulama, tarayıcı, yerel uçtan uca test).

**Demo videosu:** proje klasöründe `demo-output/demo-final.mp4` (yaklaşık 2 dakika 14 saniye, altyazılı ve sesli). Sessiz sürüm `demo-output/demo-captions-only.mp4`, altyazı dosyası `demo-output/demo-final.srt`. Bu klasör GitHub'a gönderilmez.

**İkinci tur** 30 Kasım saat 08:42 (İstanbul) itibarıyla açılıyor. Ajanlar tamamlayacak; sizin bir şey yapmanız gerekmiyor.

## Sabah yapılacaklar

- CI için terminalde `gh auth refresh -h github.com -s workflow` çalıştırın ve tarayıcıda onaylayın. Gerisini ajanlar yapacak.
- Telefonunuzda Sepolia uygulamasında **Sign in with passkey** ile girişi deneyin. [Adımlar](notes/sepolia-passkey-and-ui.md#3-owners-passkey-test-on-sepolia--exact-env-lines)
- Vercel hesabı açın ve ücretsiz Upstash Redis bağlayın. [Vercel](https://vercel.com/new) · [Upstash](https://vercel.com/marketplace/upstash) · [Adımlar](DEPLOY.md#vercel--free-redis-store-off-chain-metadata)
- Hibe taslağındaki `[OWNER: ...]` alanlarını doldurun. [Hibe taslağı](GRANT_DRAFT.md)
- Repo görünürlüğüne, lisansa ve marka adına karar verin. [Marka adayları](PLAN.md)
