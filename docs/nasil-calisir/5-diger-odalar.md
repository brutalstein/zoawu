# 5. Diğer odalar

Play odası her şeyi kendisi kurar. Bu odalar ise bir parçayı elle yapmak ya da düzeltmek içindir.

```mermaid
flowchart LR
  G[Game<br>fikir ve plan] --> W[World<br>yer]
  G --> C[Cast<br>insanlar]
  W --> F[Film<br>sahne]
  C --> F
  CR[Create<br>eşya] --> W
  L[Library<br>taramalar, modeller] --> W
```

## World: yer

Bir tarif dosyası yeri anlatır; Unreal onu kurar ve görüntüsünü tarayıcıya canlı gönderir (Pixel Streaming). Arazi, bina, oda, bitki ve ışık, düzenleyici açıkken değişir. İstersen elle değiştirir, istersen cümleyle söylersin.

![Kuşbakışı deneme adası](../images/island.webp)

## Cast: insanlar

MetaHuman kullanılır. Yüz, beden, ten, saç ve kıyafet ayarlanır; Epic'in otomatik iskelet servisi yüzü konuşabilir hale getirir (ölçülen süre kişi başına yaklaşık 100 saniye). Kalabalık için hazır insanlardan bir takım kurulur: aynı işi yapanlar aynı giyinir, misafirler ayrı ayrı giyinir. Görevlerin kalabalığında bugün 16 farklı baş vardır.

![Konuşan insanlar](../images/people.webp)

## Film: sahne

```mermaid
flowchart LR
  A[Model: kim, nerede, ne der, ne hisseder] --> B[Yönetmen kodu:<br>hangi plan, ne kadar, neden]
  B --> C[Unreal içinde kamera çözücü:<br>duvara ve insana çarpmayan yer]
  C --> D[Yüze göre ışık ölçümü]
  D --> E[Kareler ve sesler]
  E --> F[FFmpeg: film]
```

Model kamera yazmaz. Türün ağırlığına göre (gerilim, dram gibi) planları sabit kurallar seçer.

## Create: eşya

Odanın iki yolu var.

**Your words: istediğin nesne.** Nesneyi anlat ya da bir resmini ver. Önce resmi çizilir (Z-Image Turbo). Beğenmediğin yeri sözle değiştirir, istersen üstünü boyarsın; boyarsan yalnızca o yer değişir (FLUX.2 klein). Her resim saklanır, eskisine dönebilirsin. Resim olunca 3D modeli yapılır (TRELLIS.2), en, boy ve yüksekliği ayarlanır, oyunun bir mekânına konur ya da GLB olarak iner. Yeni model, aynı tasarımın mekândaki eski modelinin yerine geçer. Tools odasında *Pictures* ve *Shapes* kurulu olmalı (birlikte yaklaşık 21 GB).

Sınırları: model tek resimden yapılır, görünmeyen arka yüz uydurulur. Verdiğin resimle başlayan nesnenin hakları bilinmediği için yayında kullanılmaz. Renkli cam 3D'de siyah çıkabilir. Gerçek programlarla 26 ve 27 Aralık'ta beş nesneyle denendi (kask, varil, iki sandık, çizgi film arabası): çizim 24 saniye, değişiklik 18 saniye, model *High* ayarında 8 ile 14, *Highest* ayarında yaklaşık 32 dakika sürdü (varil yalnızca eski, kaba ayarla denendi). Araba iyi çıkmadı: resimde yan yatmış duruyordu, modelde ön tekerlekler yok ve yazılar okunmuyor. Nesnenin düz durduğu, bütünüyle göründüğü bir resim ver. Resmi aboneliğin de çizebilir (ChatGPT 41 saniye, Antigravity 92 saniye); o resmin hakları bilinmediği için modeli yayında kullanılmaz. Unreal görevinin içinde henüz denenmedi. Örnekler: [galeri](../evidence/gallery/README.md#create-by-words).

**Silmek.** Bir modeli *Remove this model*, bütün tasarımı *Remove this design*, hazır kalıptan yapılan nesneyi *Remove this prop* siler. Tasarım silinince modelleri oyunda kalır. Sildiğin şey Library'den geri alınabilir.

**A kit: ölçülü hazır türler.** Blender arka planda çalışır ve sekiz hazır türden ölçülü eşya üretir: kapı, terminal, kart, sandık, varil, lamba, boru, panel. Renk, yıpranma ve boyut cümleden ya da düğmelerden gelir. Bu yol cümlendeki kelimeleri türlerle eşleştirir.

![Create odası](gorseller/create-odasi.webp)

## Library: taranmış nesneler ve kendi modellerin

Poly Haven ve ambientCG kataloglarını tek listede gösterir. İstenen şey o an projeye iner, kaynağı ve lisansı yanına yazılır. Kendi GLB modelini de ekleyebilirsin; önce denetlenir.

## Unity yolu: tek odalık oyun

"Su basmış denizaltı, iki vanayı çevir, üç dakikada kaç" gibi istekler Unity'ye gider. Plan onaylanınca departmanlar aynı anda çalışır: stil, ses, eşyalar, oda, altyazı (Türkçe ve İngilizce), giriş sahnesi, Windows derlemesi, oyunun kendi kendine bitirilmesi ve onayından sonra yayın paketi. Her adım hangi bilgiyi okuduğunu bildirir; bir satırı değiştirirsen yalnızca o satırı okuyan adımlar yeniden yapılır.

Sınırı: tek kapalı oda, en çok beş hedef. Düşman, silah, karakter yoktur.
