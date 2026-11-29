# Sabah notu · 29 Kasım 2026

## Ne bitti

- Son üç iş ana dala alındı:
  - **4-2:** Ana ekran ve sunucu tarafı bağımsız olarak incelendi, bulunan hatalar düzeltildi. Örneğin "Invite members" artık sadece çember kurulurken organizatöre görünüyor. Süresi geçen dönemde de "Pay" yerine "kapandı" uyarısı çıkıyor.
  - **4-3:** iPhone çentiği ve alt çubuk uyumu eklendi.
  - **4-4:** README, demo senaryosu ve hibe taslağı güncellendi.
- Tüm testler geçti: 76 kontrat testi, 183 uygulama testi ve tarayıcıda baştan sona çalışan test.
- Demo videosu yeniden üretildi: `demo-output/demo-final.mp4` (yaklaşık 2 dk 14 sn, altyazılı ve sesli). Bu klasör GitHub'a gönderilmez.
- Sepolia hesabı `circle-f0`'da **197,75 test STRK** var. Ek fona gerek yok.

## Uygulamayı tek komutla deneyin

```bash
scripts/demo.sh
```

Komut yerel test ağını açar ve örnek çemberleri kurar. Ardından uygulamayı http://127.0.0.1:3000 adresinde başlatır. Kapatmak için Ctrl+C'ye basın.

## Sepolia 2. tur

- Açılış **30 Kasım 08:42**, kapanış **8 Aralık 08:42** (İstanbul saati).
- Bu iş kendiliğinden yapılmaz. Bu aralıkta bir ajana **"Sepolia 2. turu bitir"** deyin ya da `scripts/sepolia-e2e.sh --resume` komutunu kendiniz çalıştırın.

## Sadece sizin yapabilecekleriniz

- **CI (otomatik testler):** Terminalde `gh auth refresh -h github.com -s workflow` komutunu çalıştırın ve tarayıcıda onaylayın. Şu an bu izin yok, bu yüzden CI kapalı.
- **Passkey denemesi:** Telefonda Sepolia uygulamasında **Sign in with passkey** ile giriş yapmayı deneyin. [Adımlar](notes/sepolia-passkey-and-ui.md#3-owners-passkey-test-on-sepolia--exact-env-lines)
- **Yayına alma:** Vercel'i ve ücretsiz Upstash Redis'i kurun. [Adımlar](DEPLOY.md#vercel--free-redis-store-off-chain-metadata)
- **Hibe taslağı:** `[OWNER: ...]` alanlarını doldurun. [Hibe taslağı](GRANT_DRAFT.md)
- **Kararlar:** Repo görünürlüğü, lisans ve marka adı. [Marka adayları](PLAN.md)

## Açık kalan küçük iş

- Alttaki menüde "Invite" sekmesi hâlâ herkese görünüyor (R4-09). Bunu düzeltmek için menünün çember bilgisini yüklemesi gerekiyor, bu turda yapılmadı. Ana ekrandaki davet düğmesi zaten doğru şekilde gizleniyor.
