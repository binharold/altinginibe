# Sabah notu · 29 Kasım 2026

Sepolia kurulumu tamamlandı. İlk turda alıcıya 10 test USDC ödendi. Bugün 08:21 İstanbul saatinde bakiyeyi okuduk. `circle-f0` hesabında **197,754394699185424416 test STRK** var. Daha fazla STRK gerekmiyor. Bu kontrolde işlem gönderilmedi.

2-2 ve 2-3 ana dala alındı. Sepolia passkey bağlantısı ZAN kullanıyor. Salt okunur tarayıcı kontrolünün [ekran görüntüleri burada](assets/sepolia/). Yerel test ağında yaklaşık 70 saniyelik sessiz demo kaydını `scripts/record-demo.sh` hazırlıyor.

İkinci turu ajanlar **30 Kasım 2026 saat 08:42:01 ile 8 Aralık 2026 saat 08:42:01 arasında** (İstanbul) tamamlayacak. Sizin işlem yapmanız gerekmiyor.

## Sabah yapılacaklar

- CI için `gh auth refresh -h github.com -s workflow` çalıştırıp tarayıcıda onaylayın. Kalanını ajanlar yapacak.
- Kendi cihazınızda Sepolia uygulamasını açıp **Sign in with passkey** ile girişi deneyin. [Kurulum ve test adımları](notes/sepolia-passkey-and-ui.md#3-owners-passkey-test-on-sepolia--exact-env-lines)
- Yayın için Vercel hesabını ve ücretsiz Redis deposunu hazırlayın. [Vercel](https://vercel.com/new) · [Redis](https://vercel.com/marketplace/upstash)
- Hibe taslağındaki `[OWNER: ...]` alanlarını doldurun. [Hibe taslağı](GRANT_DRAFT.md)
- İsterseniz sessiz demoya kendi anlatımınızı ekleyin. [Demo metni](DEMO_SCRIPT.md)
- Repo görünürlüğünü, lisansı ve marka adını seçin. [Marka adayları](PLAN.md)
