# Sabah notu · 29 Kasım 2026

## Ne bitti

- Bütün işler ana dala (`main`) alındı ve GitHub'a gönderildi. Birleştirilmeyi bekleyen dal kalmadı.
- Son üç iş:
  - **4-2:** Ana ekran ve sunucu tarafı bağımsız olarak incelendi, bulunan hatalar düzeltildi. Örneğin "Invite members" artık sadece çember kurulurken organizatöre görünüyor. Süresi geçen dönemde "Pay" yerine "kapandı" uyarısı çıkıyor.
  - **4-3:** iPhone çentiği ve alt çubuk uyumu eklendi.
  - **4-4:** README, demo senaryosu ve hibe taslağı güncellendi.
- Testlerin hepsi geçti: 76 kontrat testi ve 183 uygulama testi. Lint, tip kontrolü ve build de sorunsuz.
- Demo videosu hazır: `demo-output/demo-final.mp4` (yaklaşık 2 dk 14 sn, altyazılı ve sesli). Bu klasör GitHub'a gönderilmez.
- **Sepolia:** Gönderdiğiniz test STRK hesaba ulaşmış. `circle-f0` hesabında şu an **197,75 test STRK** var. Ek fona gerek yok. Kontratlar Sepolia'da kurulu ve 1. tur baştan sona denendi. Adresler `docs/STATUS.md` dosyasında.

## Ne takıldı

- **Sepolia 2. tur henüz açılmadı.** Komutu bu sabah çalıştırdım. Komut "tur açılmadı" deyip işlem göndermeden durdu. Tur kontratta haftalık olduğu için beklemek gerekiyor:
  - Açılış: **30 Kasım 08:42**
  - Son gün: **8 Aralık 08:42** (İstanbul saati)
  - Bu aralıkta bir ajana **"Sepolia 2. turu bitir"** deyin ya da bu klasörde şu komutu çalıştırın:

    ```bash
    scripts/sepolia-e2e.sh --resume
    ```

    Komut ödemeyi yapar, potu alıcıya gönderir ve çemberin kapandığını kontrol eder. Erken çalıştırırsanız hiçbir şey göndermez.
- **CI (GitHub'da otomatik testler):** GitHub girişinde `workflow` izni hâlâ yok. Bu yüzden CI dosyası `scripts/ci/github-ci.yml` olarak bekliyor. Codex'in GitHub erişimi olsa da bu bilgisayardaki giriş bu izni içermiyor.

## Uygulamayı tek komutla deneyin

```bash
scripts/demo.sh
```

Bu komut yerel test ağını açar ve örnek çemberleri kurar. Ardından uygulamayı http://127.0.0.1:3000 adresinde başlatır. Kapatmak için Ctrl+C'ye basın.

## Sabah sizin yapmanız gerekenler

1. **CI'ı açmak için:** Terminalde şu komutu çalıştırın ve tarayıcıda onaylayın:

   ```bash
   gh auth refresh -h github.com -s workflow
   ```

   Sonra bir ajana "CI'ı aç" deyin. Ajan hazır duran dosyayı `.github/workflows/` altına taşıyıp gönderir.
2. **Sepolia 2. tur:** 30 Kasım 08:42'den sonra yukarıdaki komutu çalıştırın ya da bir ajana yaptırın.
3. **Passkey denemesi:** Telefonda Sepolia uygulamasında **Sign in with passkey** ile giriş yapmayı deneyin. [Adımlar](notes/sepolia-passkey-and-ui.md#3-owners-passkey-test-on-sepolia--exact-env-lines)
4. **Yayına alma:** Vercel'i ve ücretsiz Upstash Redis'i kurun. [Adımlar](DEPLOY.md#vercel--free-redis-store-off-chain-metadata)
5. **Hibe taslağı:** `[OWNER: ...]` alanlarını doldurun. Başvuruyu siz gönderirsiniz, ajanlar göndermez. [Hibe taslağı](GRANT_DRAFT.md)
6. **Kararlar:** Repo görünürlüğü, lisans ve marka adı. [Marka adayları](PLAN.md)

## Açık kalan küçük iş

- Alttaki menüde "Invite" sekmesi hâlâ herkese görünüyor (R4-09). Bunu düzeltmek için menünün çember bilgisini yüklemesi gerekiyor. Bu iş yapılmadı. Ana ekrandaki davet düğmesi zaten doğru şekilde gizleniyor.
