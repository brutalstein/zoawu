# 1. Mimari

## Çalışan programlar

```mermaid
flowchart LR
  subgraph Bilgisayarın
    UI[Studio<br>tarayıcıda sayfa] <-->|HTTP ve WebSocket<br>127.0.0.1, anahtarlı| D[Daemon<br>Node.js]
    CLI[zoawu komutu] --> D2[Aynı çekirdek]
    D --> DB[(SQLite<br>projeler, işler, onaylar)]
    D --> F[Proje klasörleri]
    D --> UE[Unreal Engine]
    D --> UN[Unity]
    D --> BL[Blender]
    D --> PY[Python<br>ses ve müzik]
    D --> CH[Chrome ya da Edge<br>oyun denemesi]
    D --> OL[Ollama]
    D --> CC[Claude ve Codex<br>komut satırı programları]
  end
  CC -.->|izin verirsen| NET1[Kendi aboneliğin]
  D -.->|izin verirsen| NET2[Poly Haven, ambientCG, Fab]
```

- **Studio** gördüğün arayüzdür (React). Kendi başına iş yapmaz, daemon'a sorar.
- **Daemon** arkadaki yönetmendir. Programları başlatır, izler, durdurur, çıkanı denetler ve kaydeder.
- **Motorlar ve araçlar** ayrı programlardır. Daemon bunları komutla açar; dosya, çıktı ve yerel bağlantı üzerinden konuşur.

## Katmanlar

Her katman yalnızca altındakileri kullanır. Bir test bunu denetler.

```mermaid
flowchart TD
  A[Uygulamalar<br>apps/studio-ui, apps/cli] --> B[Daemon<br>services/local-daemon]
  B --> C[Bağlayıcılar<br>packages/engine-adapters, packages/providers]
  B --> W[İşçiler<br>workers: Unreal, Blender, ses, müzik]
  C --> S[Sağlayıcı sözleşmesi<br>packages/provider-sdk]
  C --> K[Çekirdek kurallar<br>packages/core]
  S --> K
  K --> Z[Veri sözleşmeleri<br>packages/contracts]
```

| Katman | Görevi | Örnek |
|---|---|---|
| Sözleşmeler | Verinin biçimini tanımlar. Uymayan veri kabul edilmez | Görev planı, oyun tasarımı, araç durumu |
| Çekirdek | Ağ ve motor kullanmayan saf hesap | Yerleşim, kamera yolu, araç seçimi, kim ne giyer |
| Bağlayıcılar | Dış programlarla konuşur | Unreal, Unity, Blender, Android, Claude, Codex, Ollama |
| Daemon | İşi sıraya koyar ve yürütür | Görev adımları, stok, canlı görüntü |
| İşçiler | Başka programın içinde çalışan Python | `world.py` Unreal içinde dünyayı kurar |

Kod aynı zamanda **departmanlara** ayrılır: `plan`, `script`, `sound`, `cast`, `world`, `film`, `play`, `arcade`, `library`. Bir departmanın adı bütün katmanlarda aynıdır.

## Veriler nerede durur?

| Yer | İçindekiler |
|---|---|
| Zoawu'nun ev klasörü (`%LOCALAPPDATA%\zoawu`) | Veritabanı, şifreli anahtar kasası, araç izinleri, ses ve müzik programları, hazır paketlerin deposu |
| Proje klasörü | Normal bir Unreal ya da Unity projesi, plan dosyaları, sesler, deneme kayıtları |
| Hazır paket deposu (`warehouse`) | Fab'den gelen mobilya, bitki, animasyon ve ses paketleri |

Depodaki paketler oyuna kopyalanmaz, **bağlanır**. Aynı dosya hem depoda hem oyunda görünür ve diskte bir kez yer tutar. Bu yüzden depodan bir paketi silmek, onu kullanan oyunu bozmaz.

## İşler nasıl sıraya girer?

- Bir görevin adımları sırayla yürür. Her adımın süresi ve sonucu saklanır.
- Bir adım bozulursa zincir orada durur. Düzeltip **aynı adımdan** devam edilir.
- Durdurulan ya da bozulan bir deneme, kazanılmış yolları baştan oynamaz. Bunun şartı hiçbir şeyin değişmemiş olmasıdır: görev, yer, oyun kuralları ve motor sürümü bir kayıtta (`Saved/Play/<görev>.record.json`) özetleriyle durur, biri bile değiştiyse bütün yollar yeniden oynanır.
- Ses kaydı, dünya kurma, deneme gibi ekran kartını isteyen işlerden aynı anda yalnızca biri çalışır. Bu sıra bütün odalar için ortaktır: Unreal görevleri, hafif oyunun denemesi ve sesleri, model yapımı, Cast ve Film kayıtları, Blender ve Unity işleri. Sırası gelmeyen iş bekler. Bekleyen ya da süren kayıt durdurulabilir.
- İş sürerken yazdığın istek dosyada durur. Zoawu o sırada kapanırsa istek kaybolmaz: *Go on* dediğinde yapılır, kendiliğinden başlamaz.
- Bilgisayarın tek bir Unreal düzenleyicisi vardır. World, Cast ve Film odaları onu paylaşır.
- Yapılan her adım aynı veritabanına yazılır: Unity işleri, Unreal görevleri ve hafif oyunlar. Kaçıncı deneme olduğu, sonucu ve kanıtı orada durur. Önceki bir adım yeniden yapılırsa ona dayananlar "eskidi" diye işaretlenir.
- Program çökerse Unity işi kaldığı yerden sürer. Görev ve hafif oyun kendiliğinden başlamaz: yarım kalan adım "kesildi" diye kapanır, *Go on* dediğinde oradan sürer.
- Görevin dosyası projeyle birlikte taşınır. Veritabanı ise bu bilgisayarın geçmişidir.
- Görevin kaydında planı kimin yazdığı, sesleri hangi modellerin ürettiği ve hangi paketin hangi sürümünün kullanıldığı da yazar. Bunlar yalnızca bilgidir, değişmeleri yeni deneme istemez.
- Bir proje silinirse onun için süren indirmeler de biter.
- Ücretsiz bir indirme sırasında bağlantı koparsa Zoawu üç kez dener. Yine olmazsa bunu yazar, yeri yeniden açtığında indirme tekrar başlar. Ücretli bir istek kendiliğinden ikinci kez gönderilmez.
- Ekran kartının ya da bilgisayarın belleği dolarsa bunu açıkça söyler. Başka programları kapatıp aynı adımdan devam edersin, biten kayıtlar yeniden yapılmaz.
- Yapay zekâya sorulan her sorunun kaç token tuttuğu projeye yazılır. Toplam, sohbet kutusunun altında ve denetim raporunda görünür. Sayıyı yazıyı üreten programın kendisi verir; vermezse "bildirmedi" diye sayılır.

## Güvenlik kuralları

| Kural | Nasıl sağlanır |
|---|---|
| Dışarıdan erişim yok | Daemon yalnızca `127.0.0.1` dinler ve gizli anahtar ister |
| Başka program Studio'yu açamaz | Sayfa, içindeki anahtarla birlikte yalnızca senin izin verdiğin tarayıcıya gider. Zoawu açılırken bir bağlantı yazar; onu bir kez açman yeter. `pnpm zoawu studio` bağlantıyı yeniden gösterir |
| Proje dışına yazma yok | Her dosya yolu denetlenir; `..` ve dışarı çıkan bağlantılar reddedilir |
| Anahtarlar açıkta durmaz | Windows'un kendi şifrelemesiyle (DPAPI) saklanır |
| Sürpriz fatura yok | Yerel ya da abonelikli bir araçtan ücretliye kendiliğinden geçilmez. Claude ve Codex çağrılırken ücretli API anahtarları ortamdan çıkarılır |
| Bilgin izinsiz gitmez | İnternete bir şey gönderen her araç kapalı gelir, sen açarsın. Bir projeyi "bilgisayarımda kalsın" yaparsan açık araçlar da onu göremez |
| Hakkı belirsiz içerik yayınlanmaz | Unity yolundaki yayın paketi, lisansı bilinmeyen ya da ticari olmayan içerik varsa hazırlanmaz. Unreal görevinde böyle bir şey varsa *Windows build* dağıtılacak sürümü hiç üretmez; yalnızca kendi denemen için kayıt tutan sürümü çıkarır ve yanına eksikleri sayan bir `PRIVATE TEST ONLY.txt` koyar |
| Modelin yazdığı oyun kodu hiçbir şeye ulaşamaz | Kod kapalı bir çerçevede, onu deneyen oyuncu da oyunun dışında ayrı bir yerde çalışır. İkisi de sayfaya, diske ve birbirine erişemez. Ayrıntı: [arcade-isolation.md](../arcade-isolation.md) |
| Hafif oyun dışarı bağlanamaz | Sayfa ağ bağlantısına kapalıdır; Android uygulaması internet izni istemez |
