# 7. Araçlar yeterli mi?

Kısa cevap: **Hitman tarzı tek görev ve hafif oyunlar için temel zincir tamam. Her türden AAA oyun için değil.** Aşağıda alan alan durum var.

## Sinematik, AAA'ya yakın oyun

| Alan | Bugün | Durum |
|---|---|---|
| Motor, ışık, fizik | Unreal 5.9 (Lumen, Nanite, Chaos) | Yeterli |
| İnsan yüzü ve bedeni | MetaHuman | Yeterli; kalabalıkta 16 baş var, yüzler tekrar eder |
| Kıyafet | Fab ve hazır gardırop | Zayıf; takım elbise, gömlek, önlük az |
| Hareket | Epic örnekleri, ücretsiz paketler | Yürüme ve durma yeterli; konuşma jesti az |
| Mekân | Tropik ada paketi | Tek tür; şehir, kar, çöl için paket ve tarif gerekir |
| Eşya | Paketler, taramalar, Blender | Sık görülen şeyler için yeterli |
| Özel 3D model (yazıdan ya da resimden) | Meshy bağlantısı yazıldı, gerçek hesapla denenmedi | **Eksik** |
| Ses | Yerel ses programı | Deneme için yeterli; lisansı ticari yayına izin vermez |
| Müzik | ACE-Step 1.5 (MIT) | Var; kalitesini kulakla değerlendiren olmadı |
| Ses efekti | Hazır paketler (28 ses) | Zayıf; tarif edilen sesi üreten araç yok |
| Kavram çizimi, doku üretimi | Yok | **Eksik** |
| Oyun türü | Üçüncü şahıs gizlilik | Tek tür; araç sürme, yakın dövüş ağırlıklı oyun, çok oyunculu yok |
| Deneme | Kendi kendini oynama, yedi kural, kare süresi | Güçlü yan |

## Hafif oyun

| Alan | Bugün | Durum |
|---|---|---|
| 2D ve basit 3D, fizik, resim, ses | Kabuğun içinde | Yeterli |
| Web ve Android | HTML, imzalı `.apk` | Var |
| Google Play paketi (`.aab`), iOS, Windows `.exe` | Yok | **Eksik**; iOS için Mac gerekir |
| Reklam, satın alma, çevrim içi sıralama | Yok | **Eksik**; oyun ağa kapalı |

## Bu bilgisayar sınıfının sınırı

8 GB ekran belleği, TRELLIS.2 (24 GB) ve Step1X-3D (yaklaşık 27 GB) gibi yerel 3D üreticilere yetmez. Hunyuan3D'nin lisansı bazı ülkeleri dışarıda bırakır. TripoSR çalışır, ama kalitesi taranmış modelin altındadır. Bu yüzden özel 3D model için bugün gerçekçi yol, kendi anahtarınla kullanacağın ücretli bir servistir. Ayrıntı: [providers.md](../providers.md).

## Neler eklenebilir?

Öneri sırası, oyuna katkısına göre. Bunların **hiçbiri henüz yazılmadı**:

1. Ticari kullanıma açık bir ses modeli.
2. Kendi anahtarınla yazıdan ve resimden 3D model, Studio'dan kullanılır biçimde.
3. Şehir ve soğuk iklim için mekân tarifleri.
4. Daha çok baş, saç ve kıyafet.
5. Tarif edilen ses efektini üreten yerel araç.
6. Hafif oyunlar için `.aab` ve Windows paketi.

Yeni araç eklemek iki kayıt ister: `packages/engine-adapters/src/tools.ts` içinde aracın kendisi, `packages/core/src/orchestration/toolset.ts` içinde hangi işe ne kadar uyduğu. Seçim ve Araçlar odası gerisini kendisi yapar. Aracı işe bağlayan kod ayrıca yazılır.

## Kanıtlanmamış olanlar

- Kendi kendini oynayan oyuncu görevin **kazanılabildiğini** gösterir; eğlenceli ya da güzel olduğunu göstermez.
- Paketlenmiş oyun yalnızca yapıldığı bilgisayarda ve yalnızca doğrudan yolla denendi.
- Kare hızı 60'ı her an tutmaz: 1280×720'de on beş deneme ortalaması saniyede 51 ile 75 kare.
- Hafif oyun yolunda bir modelin yazdığı oyun canlı denenmedi.

## Geliştirirken kullanılan, üründe olmayan araçlar

Antigravity ve Ruflo, Zoawu'nun kendisi geliştirilirken kullanılır. Zoawu bir oyun yaparken bunları çağırmaz. Codex her iki yerde de vardır.
