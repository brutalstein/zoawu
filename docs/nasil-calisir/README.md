# Zoawu nasıl çalışır?

**Başlatmak:** `zoawu.bat` dosyasına çift tıkla; Studio tarayıcında açılır. Pencereyi kapatınca Zoawu durur.

Bu klasör Zoawu'nun bugünkü halini baştan sona anlatır: hangi parçalardan oluştuğunu, hangi aracı ne zaman seçtiğini, bir cümlenin nasıl oyuna dönüştüğünü ve henüz neyi yapamadığını. Anlatılanlar 25 Aralık 2026 tarihli koda dayanır. Tasarlanan ama yazılmayan şeyler ayrıca belirtilmiştir. Denemelerden kareler ve filmler [kanıt galerisinde](../evidence/gallery/README.md), her alanın kanıtlı durumu [puan kartında](../production-readiness.md) durur.

| Bölüm | Ne anlatır |
|---|---|
| [1. Mimari](1-mimari.md) | Programlar, katmanlar, veriler, güvenlik, işlerin sırası |
| [2. Araçlar](2-araclar.md) | Her araç ne işe yarar, ne zaman ve nasıl seçilir, nasıl kurulur ve kaldırılır |
| [3. Sinematik oyun](3-sinematik-oyun.md) | Unreal görevinin dokuz adımı |
| [4. Hafif oyun](4-hafif-oyun.md) | 2D, hypercasual ve basit 3D oyunlar, sanal telefon |
| [5. Diğer odalar](5-diger-odalar.md) | World, Cast, Film, Create, Library ve Unity yolu |
| [6. Senaryolar](6-senaryolar.md) | "Şunu yazarsam ne olur?" sorusunun adım adım cevapları |
| [7. Yeterlilik ve sınırlar](7-yeterlilik.md) | Araçlar yeterli mi, ne eksik, neler eklenebilir |

## Bir bakışta

Zoawu internetteki bir servis değildir. Bilgisayarında çalışan bir yönetmendir: senin aboneliğini, senin motorunu ve senin ekran kartını kullanır.

```mermaid
flowchart TD
  S[Bir cümle ve istersen dosyalar] --> O{Ne tür oyun?}
  O -->|Gerçekçi, sinematik| U[Unreal yolu]
  O -->|2D, hypercasual, basit 3D| W[Hafif oyun yolu]
  O -->|Vanalı, kapılı tek oda| N[Unity yolu]
  U --> P1[Plan, yerleşim, ses, müzik, dünya]
  W --> P2[Tasarım ve tek betik]
  N --> P3[Plan, eşyalar, oda, altyazı]
  P1 --> T[Oyun kendi kendini oynar]
  P2 --> T
  P3 --> T
  T -->|Hata| D[Hata cümleyle söylenir]
  T -->|Bitti| G[Oynanabilir oyun]
```

![Yeni oyun ekranı](gorseller/yeni-oyun.webp)

*Her şey bu ekranda başlar. Oyunu anlatır, istersen resim, PDF, Word ya da metin ekler ve Enter'a basarsın.*

## Temel fikir

**Yapay zekâ yalnızca karar verilecek yerde çalışır. Ölçülecek, denetlenecek ve kurulacak her şeyi sabit kod yapar.**

Bir dil modeli her seferinde başka bir hata yapabilir. Bu yüzden Unreal görevlerinde modele oyun kodu ya da koordinat yazdırılmaz. Model yalnızca planı yazar: hangi binalar, hangi insanlar, hangi hikâyeler. Duvarların yerini, kapıların genişliğini, muhafızların yolunu Zoawu'nun kodu hesaplar. Sonuçları şunlardır:

- Aynı plan aynı yeri verir.
- Hata, "şu kural bozuldu" diye bir cümle olarak görünür.
- Token yalnızca plan, sorular, eklenen dosyalar ve değişiklik istekleri için harcanır. Sohbetteki canlı satırları program kendisi yazar.
