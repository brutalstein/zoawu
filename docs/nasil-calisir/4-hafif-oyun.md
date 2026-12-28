# 4. Hafif oyun: 2D, hypercasual, bulmaca, basit 3D

Bu yolda model oyunun betiğini yazar. Ama boş sayfadan başlamaz: ekranlar, dokunma, fizik, ses, müzik, resimler ve puanlama Zoawu'nun hazır **kabuğunda** gelir. Model yalnızca oyunu oyun yapan kısmı yazar.

![Hafif oyun odası, yer gösterme](gorseller/yer-gosterme.webp)

*Hafif oyun odası. Fare burada parmaktır. "Point" ile bir yer gösterilmiş; resmi sohbete eklenmiş. Resimdeki oyun ve sıfır saniyelik süreler otomatik testin örneğidir, bir modelin yazdığı oyun değildir.*

## Dört adım

```mermaid
flowchart TD
  A[Cümle ve cevaplar] --> R[Model, sohbette onayladığın plandaki<br>becerileri ve tür tariflerini alır]
  R --> W[1. Game: model tasarımı ve betiği yazar]
  W --> C{Betik okunuyor mu?<br>Resim adları, hedefler doğru mu?}
  C -->|Hayır, en çok 2 kez| W
  C -->|Evet| T[2. Play test: yavaşlatılmış telefon,<br>bilgisayar ve hiçbir şey yapmayan oyuncu]
  T -->|Hata, en çok 3 kez| F[Model yalnızca hatalı satırları değiştirir]
  F --> T
  T -->|Tamam| L[3. Polish: model oyun karelerine bakar,<br>en çok 5 şeyi güzelleştirir]
  L --> T2{Hâlâ sağlam mı?}
  T2 -->|Hayır| K[Önceki sağlam hali kalır]
  T2 -->|Evet| O[4. Ready: Stüdyo'da oynanır]
  K --> O
  O -->|"Bitti" dersin: Pack the game| X[Package klasörü]
  X --> H[Tek HTML dosyası]
  X --> E[Kendi penceresi olan Windows programı]
  X --> P[İmzalı Android uygulaması]
```

## Kabuk ne getirir?

| Konu | Hazır gelen |
|---|---|
| Ekranlar | Resimli giriş ekranı, bölüm seçimi (yıldız ve kilit), ayarlar (müzik, ses, titreşim, sarsıntı, tam ekran), duraklatma, bitiş, en iyi puan |
| Açılış | Stüdyo adı, bir kez çizilen kapak resmi, oyuna uygun yazı tipiyle başlık. Büyük PC oyunlarında "bir tuşa bas", solda menü ve arkada yaşayan sahne |
| Birinci şahıs | Fareyle bakış, koşma, eğilme, kullanma tuşları; oyun kolunun sağ çubuğu |
| Girdi | Dokunma, sürükleme, kaydırma, klavye, fare, oyun kolu; telefonda başparmak düğmeleri ve geri tuşu |
| 2D | Phaser 4; basit ya da gerçek fizik (Matter) |
| 3D | three.js; gölge; modelin oyuna göre seçtikleri: taranmış gerçek eşyalar, Jolt fiziği, Recast ile yol bulma, Effekseer efektleri. Hareketli her 3B oyunda ilk önerilen Jolt'tur |
| Kendi modellerin | Create'te yaptığın ya da getirdiğin modeller; iskelet verilen kendi başına yürür, koşar, vurur. |
| Dünya | Gerçekçi görünecek 3B dünyalarda ilk önerilen, hazır taramalardır: Poly Haven ve ambientCG'den eşya, kaya, ağaç, zemin, duvar ve gökyüzü. Uzaktaki az üçgenle çizilir, görünmeyen hiç çizilmez |
| Resim | Microsoft Fluent Emoji'den 1.584 adlandırılmış resim, dokuz tür katmanlı manzara |
| Ses | Müzik ve bütün küçük sesler aynı tonda; seri yapınca ses bir basamak yükselir |
| His | Ezilme, sarsıntı, donma anı, ağır çekim, parçacık, iz, titreşim |
| Bağlılık | Turlar arası hedefler, seri çarpanı, dalga dalga artan zorluk |

Tür tarifleri tek dokunuş, sonsuz koşu, platform, eşleştirme, kule savunma, yarış, yılan, kelime, kart, roguelike, ritim, gizlilik gibi türlerin sınanmış ölçülerini içerir: hız, zıplama, ne zaman yenilik geleceği gibi.

## Deneme neye bakar?

- Oyun açılıyor mu, başlat düğmesine basılabiliyor mu?
- Oyunun kendi oyuncusu puan alabiliyor mu?
- Hiçbir şey yapmayan biri aynı puanı (onda dokuzunu) alıyor ya da kazanıyor mu? Alıyorsa oyun hatalıdır. Oyunun "kazandım" demesi tek başına sayılmaz: yanında aynı oyunun hiç dokunulmayan bir kopyası çalışır.
- Bitince sıfırdan başlıyor mu?
- Kareler zamanında geliyor mu? Telefon denemesinde işlemci dört kat yavaşlatılır. Yirmi kareden biri telefonda 40, bilgisayarda 28 milisaniyeyi aşarsa hata sayılır.
- Sahnede 2.500'den çok nesne birikiyor mu?
- Bölümlü oyunda her bölüm kazanılabiliyor mu? Oyunun kendi oyuncusu bütün bölümleri oynar (12'den çoksa baştan sona yayılmış 12'sini). Kazanamadığı bölüm adıyla hata sayılır ve modele geri gider.

Oyunun kendi oyuncusu oyunun içinde değildir. Yalnızca gösterilenin bir kopyasını görür ve dokunma, kaydırma ya da tuşla cevap verir; Zoawu bunu denetleyip gerçek bir el gibi uygular. Eskiden yapılmış oyunlar aynen açılır ve oynanır; yeniden denenirken oyuncuları yeni düzene göre yazdırılır. Denemeden geçmek oyunun eğlenceli olduğunu kanıtlamaz. Ayrıntı: [arcade-isolation.md](../arcade-isolation.md).

## Sanal telefon ve canlı değişiklik

| İşlem | Model gerekir mi? |
|---|:--:|
| Telefon ya da bilgisayar çerçevesinde oynamak | hayır |
| Renk, müzik havası, tempo, başlık değiştirmek | hayır, anında olur |
| *Point* ile yer gösterip "bunu büyüt" demek | evet; işaretli resim de gider |
| Yeni kural, düşman, bölüm istemek | evet |

## Ne kadar kanıtlı?

Hafif oyunun yapamadığı bir şey istersen (birlikte oynama, reklam, satın alma, iPhone uygulaması) sohbet bunu baştan söyler ve oyun onsuz yazılır.

Bu yol, küçük örnek oyunlarla otomatik testlerden geçer; Android uygulaması testte gerçekten derlenir ve imzalanır. 27 Aralık 2026'da iki tam oyun birer cümleden canlı yapıldı: *Fox in Bloom* (2D platform, 10 bölüm, Claude yazdı) ve *Cloudglass* (3D bilye, 8 bölüm, Codex yazdı). İkisinde de oyunun kendi oyuncusu bütün bölümleri kazandı; web sayfası, Windows programı ve imzalı Android dosyaları çıktı. Kayıt: [light-games.json](../evidence/light-games.json), resimler: [galeri](../evidence/gallery/README.md#light-games). **Android dosyaları gerçek bir telefonda henüz çalıştırılmadı; oyunları kendi oyuncularından başka kimse sonuna kadar oynamadı.**
