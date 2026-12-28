# 6. Senaryolar

Her senaryoda ne yazdığın, arkada ne olduğu ve elinde ne kaldığı anlatılır.

## A. "Maldivler'de geçen, Hitman gibi gerçekçi bir suikast görevi"

```mermaid
flowchart LR
  A[Cümle] --> B[Unreal, MetaHuman, Claude,<br>Voice studio, ACE-Step]
  B --> C[Sohbet, özet, onayın]
  C --> D[Plan] --> E[Yerleşim] --> F[Ses, müzik] --> G[Giydirme] --> H[Derleme] --> I[Dünya] --> J[Deneme]
  J --> K[Play düğmesi]
```

- **İnternete giden:** cümlen, cevapların, eklediğin dosyalar ve plan (Claude ya da Codex'e). Ses, müzik ve dünya bilgisayarında yapılır.
- **Süre:** [3. bölümde](3-sinematik-oyun.md) ölçülen örnekte adımların toplamı yaklaşık bir saat.
- **Elinde kalan:** Zoawu olmadan da açılan bir Unreal projesi. *Windows build* dersen Unreal istemeyen bir oyun klasörü. Bunun için en az 21 GB boş yer gerekir.

## B. "Telefon için tek dokunuşluk kuş oyunu"

- "Telefon için" sözü oyunu hafif sayar. **Light games** seçilir; Unreal hiç açılmaz.
- Model sohbetten sonra "tek dokunuşla tırmanma" tarifini seçer, senin onayladığın oyunun betiğini yazar.
- Oyun yavaş telefon ve bilgisayar olarak oynanır, hata varsa düzeltilir, resimlerine bakılıp güzelleştirilir.
- **Elinde kalan:** her tarayıcıda açılan tek HTML dosyası ve Android SDK varsa telefona kurulabilen `.apk`.

## C. "Şu engel çok dar, bir de renkler daha canlı olsun"

```mermaid
sequenceDiagram
  actor Sen
  participant T as Sanal telefon
  participant M as Model
  Sen->>T: Point, engele dokun
  T-->>Sen: İşaretli resim sohbete eklenir
  Sen->>M: "Bu aralık çok dar"
  M-->>T: Yalnızca değişen satırlar
  T->>T: Yeniden denenir ve açılır
  Sen->>T: Renk kutusundan yeni renk
  T-->>Sen: Anında değişir, model yok
```

## D. "Su basmış denizaltıda iki vanayı çevir, kaç"

- Zoawu kapalı oda ve vana isteğini tanır. **Unity** yolu seçilir.
- Kat planını ve hedefleri gösterir; kuramayacağı şeyleri listeler. Onaylamadan bir şey yapılmaz.
- **Elinde kalan:** Unity projesi, Windows oyunu, onayından sonra iki yayın paketi.

## E. "Senaryom ve referans resimlerim var"

- En çok sekiz dosya eklenir: resim, PDF, Word, metin. PDF ve Word'ün metni tarayıcıda çıkarılır, resim küçültülür.
- Kısa metin olduğu gibi kullanılır. Uzunsa seçtiğin model bir kez okur ve kısa not çıkarır. Bütün metinlerin toplamı 40.000 karakterde kesilir.

## F. "Bu proje bilgisayarımdan çıkmasın"

- Araçlar odasında *Keep … on this computer* açılır.
- Claude, Codex ve internetteki kütüphaneler bu proje için reddedilir. Yazma işini Ollama yapar. Planlar daha zayıf olur.
- Ollama modelinin Apache 2.0 ya da MIT lisanslı olduğunu bildirmesi gerekir; yoksa çıktısı oyuna alınmaz.

## G. "Bir yol kaybedildi" yazıyor

- Örnek mesaj: `st-uplink: music state=lost`. Kendi kendine oynayan oyuncu o hikâyeyi iki denemede de bitirememiştir.
- Görev "yapıldı" sayılmaz. Diğer yollar yine oynanabilir.
- *Play test* yeniden başlarsa kazanılmış yollar atlanır, yalnızca kaybedilen oynanır.
- Sohbete neyin değişeceğini yazarsın (örneğin "teknik odadaki muhafızı azalt") ya da *Play test* adımını yeniden başlatırsın.

## H. "Diskim doldu"

- Araçlar odasında *Room on this computer* açılır; en çok yer tutan üsttedir.
- "No new mission asks for it" yazan paketleri hazır görev kitapları kullanmaz; silmesi en az risk taşıyanlar bunlardır.
- "Build leftovers" ve "Prepared shaders" silinirse Unreal bunları yeniden üretir; ilk açılış uzar.

## I. "Açık dünya, araba kullanmalı, çok oyunculu bir oyun"

Bugün **tamamı yapılamaz** ve Zoawu bunu Enter'a basmadan önce söyler:

> Not possible yet: playing together; vehicles to drive or fly. It is made for one player. A light game can be about racing. …

- Devam edersen tek kişilik bir görev yazılır. Modele birlikte oynamayı ve araç sürmeyi anmaması söylenir.
- Araba asıl istediğin şeyse *Light games* seçip basit bir yarış oyunu yaptırabilirsin.
- Birden çok kişiyle oynanan çevrim içi oyun kapsam dışıdır.

 Ayrıntı [7. bölümde](7-yeterlilik.md).
