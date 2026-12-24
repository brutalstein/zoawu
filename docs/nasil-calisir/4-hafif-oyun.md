# 4. Hafif oyun: 2D, hypercasual, bulmaca, basit 3D

Bu yolda model oyunun betiğini yazar. Ama boş sayfadan başlamaz: ekranlar, dokunma, fizik, ses, müzik, resimler ve puanlama Zoawu'nun hazır **kabuğunda** gelir. Model yalnızca oyunu oyun yapan kısmı yazar.

![Hafif oyun odası, yer gösterme](gorseller/yer-gosterme.webp)

*Hafif oyun odası. Fare burada parmaktır. "Point" ile bir yer gösterilmiş; resmi sohbete eklenmiş. Resimdeki oyun ve sıfır saniyelik süreler otomatik testin örneğidir, bir modelin yazdığı oyun değildir.*

## Dört adım

```mermaid
flowchart TD
  A[Cümle ve cevaplar] --> R[18 tür tarifinden uygun olanlar seçilir]
  R --> W[1. Game: model tasarımı ve betiği yazar]
  W --> C{Betik okunuyor mu?<br>Resim adları, hedefler doğru mu?}
  C -->|Hayır, en çok 2 kez| W
  C -->|Evet| T[2. Play test: yavaşlatılmış telefon,<br>bilgisayar ve hiçbir şey yapmayan oyuncu]
  T -->|Hata, en çok 3 kez| F[Model yalnızca hatalı satırları değiştirir]
  F --> T
  T -->|Tamam| L[3. Polish: model oyun karelerine bakar,<br>en çok 5 şeyi güzelleştirir]
  L --> T2{Hâlâ sağlam mı?}
  T2 -->|Hayır| K[Önceki sağlam hali kalır]
  T2 -->|Evet| X[4. Files]
  K --> X
  X --> H[Tek HTML dosyası]
  X --> P[İmzalı Android uygulaması]
```

## Kabuk ne getirir?

| Konu | Hazır gelen |
|---|---|
| Ekranlar | Başlık, puan, can, duraklatma, bitiş, en iyi puan |
| Girdi | Dokunma, sürükleme, kaydırma, klavye, telefonda başparmak düğmeleri |
| 2D | Phaser 4; basit ya da gerçek fizik (Matter) |
| 3D | three.js; hazır şekiller, gölge, gerçek fizik (cannon-es) |
| Resim | Microsoft Fluent Emoji'den 1.584 adlandırılmış resim, dokuz tür katmanlı manzara |
| Ses | Müzik ve bütün küçük sesler aynı tonda; seri yapınca ses bir basamak yükselir |
| His | Ezilme, sarsıntı, donma anı, ağır çekim, parçacık, iz, titreşim |
| Bağlılık | Turlar arası hedefler, seri çarpanı, dalga dalga artan zorluk |

Tür tarifleri tek dokunuş, sonsuz koşu, platform, eşleştirme, kule savunma, yarış, yılan, kelime, kart, roguelike, ritim, gizlilik gibi türlerin sınanmış ölçülerini içerir: hız, zıplama, ne zaman yenilik geleceği gibi.

## Deneme neye bakar?

- Oyun açılıyor mu, başlat düğmesine basılabiliyor mu?
- Oyunun kendi oyuncusu puan alabiliyor mu?
- Hiçbir şey yapmayan biri aynı puanı alıyor mu? Alıyorsa oyun hatalıdır.
- Bitince sıfırdan başlıyor mu?
- Kareler zamanında geliyor mu? Telefon denemesinde işlemci dört kat yavaşlatılır. Yirmi kareden biri telefonda 40, bilgisayarda 28 milisaniyeyi aşarsa hata sayılır.
- Sahnede 2.500'den çok nesne birikiyor mu?

## Sanal telefon ve canlı değişiklik

| İşlem | Model gerekir mi? |
|---|:--:|
| Telefon ya da bilgisayar çerçevesinde oynamak | hayır |
| Renk, müzik havası, tempo, başlık değiştirmek | hayır, anında olur |
| *Point* ile yer gösterip "bunu büyüt" demek | evet; işaretli resim de gider |
| Yeni kural, düşman, bölüm istemek | evet |

## Ne kadar kanıtlı?

Hafif oyunun yapamadığı bir şey istersen (birlikte oynama, reklam, satın alma, iPhone uygulaması, oyun kolu) sohbet bunu baştan söyler ve oyun onsuz yazılır.

Bu yol, küçük örnek oyunlarla otomatik testlerden geçer; Android uygulaması testte gerçekten derlenir ve imzalanır. **Bir modelin bu yolla yazdığı oyun henüz canlı denenip değerlendirilmedi.**
