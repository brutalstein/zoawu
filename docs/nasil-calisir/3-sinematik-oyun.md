# 3. Sinematik oyun: bir cümleden Unreal görevine

![Play odası](gorseller/play-odasi.webp)

*Play odası. Solda sohbet ve çalışan araçlar, ortada oyunun kendi denemesinden bir kare, sağda dokuz adım.*

## Önce konuşma

```mermaid
sequenceDiagram
  actor Sen
  participant S as Studio
  participant D as Daemon
  participant Z as Claude, Codex ya da Ollama
  Sen->>S: Cümle, dosyalar, Enter
  S->>D: Proje oluştur, dosyaları koy
  D->>Z: Dosyaları bir kez oku
  Z-->>D: Kısa notlar
  loop Sen onaylayana kadar
    D->>Z: Şimdiye kadarki sohbet
    Z-->>D: 1-3 soru, gerekirse örnek görsel tarifi
    D-->>Sen: Sorular, seçenekler, örnek görseller
    Sen->>D: Cevaplar ya da "Enough questions"
  end
  Z-->>Sen: "Seni böyle anladım" ve araçlarıyla kendi planı
  Sen->>D: Düzeltme ya da "Yes, make it like this"
  D->>D: Planın adımlarını yürüt
  D->>Z: Çıkan sonuca bak, eksik varsa ekle
```

Uzun belge yalnızca bir kez okunur. Sonraki bütün adımlar çıkan notlarla çalışır, böylece aynı belgeye tekrar token harcanmaz.

Sen onay vermeden hiçbir şey yapılmaz. İstemediğin kişi, isim, hikâye ya da film sahnesi eklenmez; açık bıraktığın her şey onaydan önce "bunu şöyle yapardım" diye yazılır. Aynı sohbet hafif oyunlarda da vardır. Örnek görselleri açıksa ChatGPT ya da Antigravity, yoksa *Pictures* paketi çizer; hiçbiri yoksa sohbet görselsiz sürer. Onaydan sonra canlı bir ekran hangi adımda olunduğunu, geçen süreyi ve yaklaşık yüzdeyi gösterir. Yüzde, adımların alışılmış sürelerinden tahmindir.

Hiçbir oyun türünün sabit bir yolu yoktur. Model bütün araçları, ne işe yaradıklarını ve hangi oyunlara uyduklarını bilir: hikâye, yer, kişi, film sahnesi, seslendirme, görev, hedefli oda, hafif oyun, 3B model. İsteğine göre hangilerini alacağını kendi seçer ve planını yazar; planı onaydan önce nedenleriyle görürsün. Bir adım olmazsa plan yeniden yazılır, bitince model sonuca bakıp eksik kalanı ekleyebilir. Liste tek yerdedir: `services/local-daemon/src/plan/toolbox.ts`.

Var olan bir oyuna yeni görev eklerken de aynı sohbet yapılır ve onayın istenir. *Leave the talk* ile vazgeçebilirsin; önceki işler durur.

## Dokuz adım

| # | Adım | Kim yapar | Ne çıkar | Token |
|--:|---|---|---|:--:|
| 1 | **Mission** | Seçtiğin model | Binalar, insanlar, kıyafetler, eşyalar, hikâyeler, hedefler | var |
| 2 | **Layout** | Zoawu | Ölçülmüş odalar, kapılar, yollar, devriye noktaları | yok |
| 3 | **Voices** | Voice studio ve Speech check | Herkese ayrı ses, her satırın kaydı | yok |
| 4 | **Music** | ACE-Step 1.5 | Sakin, gergin, aranıyor, kazandın, kaybettin parçaları | yok |
| 5 | **Cast and props** | Zoawu | Paketler bağlanır, herkes role göre giydirilir | yok |
| 6 | **Rules of play** | Unreal derleyicisi | ZoawuPlay eklentisi oyuna derlenir | yok |
| 7 | **World** | Unreal ve `world.py` | Ada, binalar, eşyalar, bitkiler, ışık, yürüme alanı | yok |
| 8 | **Play test** | Oyunun kendi oyuncusu | Her yol sonuna kadar oynanır | yok |
| 9 | **Windows build** | Unreal paketleyicisi | Unreal'sız çalışan oyun. Yalnızca sen istersen | yok |

Ses ya da müzik programı yoksa görev yine yapılır: sözler yazıyla gösterilir, müzik olmaz ve bu söylenir.

### Plan nasıl denetlenir?

```mermaid
flowchart LR
  A[Model planı yazar] --> B[Biçim doğru mu?]
  B --> C[Yer kurulabilir mi?]
  C --> D[Görev kazanılabilir mi?<br>Her eşya ulaşılır mı?]
  D -->|Hayır| E[Yanlışlar cümleyle geri gider<br>en çok 3 kez]
  E --> A
  D -->|Evet| F[Yerleşime geç]
```

Düzeltme turunda model planın tamamını değil, yalnızca değişen parçaları yazar.

### Oyunun içinde ne var?

Bütün görevleri tek bir Unreal eklentisi oynatır: **ZoawuPlay** (C++). Görev bir veri dosyasıdır; eklenti hiçbir oyunu özel olarak tanımaz.

| Bölüm | Davranış |
|---|---|
| İnsan aklı (`ZwMind`) | Rutin, merak, arama, uyarı, çatışma, kaçış. Görür, duyar, şüphelenir. Eğilen kişi daha geç fark edilir; küçük sesi duvar keser |
| Korumalar | Özel yerdekini önce dışarı kadar götürür, sonra bırakır. Baygın birini uyandırır, ölünün başında bekler |
| Kıyafet | Herkesten alınabilir. Doğru kıyafet yasak bölgede dolaşmayı sağlar |
| Bölgeler | Açık, özel, düşman. Yanlış yerdeysen önce uyarılırsın |
| Hikâyeler | Zehir, elektrik, düşen eşya, gaz gibi farklı yollar |
| Beden (`ZwBody`, `ZwAnim`) | Ayak zemine basar, el silahı ve eşyayı kavrar |
| Yüz (`ZwFace`) | Dudaklar kaydın kendisinden okunur |
| Ses (`ZwEar`) | Müzik tehlikeye göre değişir, yakındaki konuşmada kısılır |

Tuşlar: `WASD` yürü, `Shift` koş, `C` eğil, sağ tık nişan, sol tık ateş, `R` doldur, `E` kullan, `T` al, `G` sürükle, `1` silah, `2` para at, `Alt` içgüdü, `Tab` hikâyeler, `P` duraklat. Oyun kolu da çalışır.

### Kendi kendini oynama

Oyun, görüntüsü ekrana gelmeden (`-RenderOffscreen`) 1280×720 açılır ve üç kat hızla oynanır. Oyuncu, bir insanın verdiği girdileri verir: önce doğrudan yol, sonra her hikâye ayrı ayrı. Kaybedilen yol bir kez daha denenir. Durdurursan, devam ettiğinde yalnızca kazanılmamış yollar oynanır.

Bu sırada yedi dünya kuralı izlenir. Belirlenen sınırı aşan yol kazanılmış sayılmaz:

| Kural | Anlamı |
|---|---|
| Floats | Havada durma |
| Falls | Zeminden düşme |
| Inside | Duvarın içinde olma |
| Shares | İki kişinin iç içe geçmesi |
| Leaps | Bir yerden başka yere sıçrama |
| Lost | Yürünen alanın dışında kalma |
| Torn | Bedenin parçalanması |

Ayrıca ayak kayması, elin eşyadan kopması, nişan sapması ve ani beden hareketleri ölçülür.

### Paketlenen oyunun ölçümü

*Windows build* iki sürüm çıkarır: dağıtılacak olan (Shipping) ve yanında kayıt tutan aynı oyun (Development). Hakkı ticari kullanıma uygun olmayan bir şey varsa dağıtılacak sürüm üretilmez. Kayıt tutan sürüm **gerçek hızda ve 1920×1080** baştan sona oynanır. Kural: 100 karenin 95'i 16,7 milisaniyeyi aşmamalı, yani oyun 60 kareyi sabit tutmalı. Aşarsa oyun yine senindir, ama sonuçta "slower than … a steady 60" yazar. Sayılar ve oyunun neden yapıldığı `Builds/<görev>/pace.json` dosyasında kalır.

Bu ölçüm 25 Aralık'ta yazıldı ve otomatik testlerden geçti; **gerçek bir paketle henüz çalıştırılmadı**. Dağıtılan Shipping sürümünün içinde kendi kendine oynayan oyuncu yoktur, bu yüzden o doğrudan ölçülmez.

### Ölçülmüş bir örnek

*Low Tide at Paradise*, tek cümleden, RTX 5070 Laptop (8 GB) ve 31 GB bellekle, 23 Aralık 2026:

| Adım | Süre | Sonuç |
|---|---:|---|
| Plan | 9 dk 42 sn | 9 bina, 34 kişi, 5 hikâye |
| Sesler | 20 dk 11 sn | 34 ses, 269 satırın 269'u anlaşılır |
| Dünya | 1 dk 14 sn | 1.160 parça |
| Deneme | 19 dk 48 sn | 6 yolun 6'sı kazanıldı |

İlk kurulumlarda Zoawu'nun kendi hataları çıktı. Bunlar düzeltilip adımlar yeniden çalıştırıldı; yani ilk koşu tamamen kendi başına bitmedi.

![Görevden bir kare](../images/play-villas.webp)

25 Aralık'taki son koşuda dört yol kazanıldı, sonra deneme durduruldu. Kareler, filmler ve sayılar [galeride](../evidence/gallery/README.md).

## Sonradan değiştirmek

Sohbete "havuz başına bir hikâye ekle, gece olsun" yazarsın. Model yalnızca farkı yazar. Değişmeyen ses kayıtları ve değişmeyen dünya yeniden yapılmaz. İş sürerken yazarsan istek sıraya girer.

Yeri *World* odasında elle değiştirdiysen o değişiklik kalır. Yeni bir plan yerin tamamını değiştirirse senin halin silinmez; World'de `<görev>-kept` adıyla yanında durur.
