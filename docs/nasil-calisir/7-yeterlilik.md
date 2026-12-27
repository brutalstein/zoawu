# 7. Araçlar yeterli mi?

Kısa cevap: **Hitman tarzı tek görev ve hafif oyunlar için temel zincir tamam. Her türden AAA oyun için değil.** Aşağıda alan alan durum var.

Zoawu yapamadığını kendisi de söyler: istediğin şey listede yoksa başlangıç ekranında ve sohbette adı geçer. Kanıtıyla birlikte 22 alanlık İngilizce puan kartı: [production-readiness.md](../production-readiness.md).

## Hangi yol neyi yapabilir?

Bu tablo koddaki listenin aynısıdır (`features.ts`). "Evet" yalnızca o yolda kodu olan şey demektir.

| İstek | Unreal görevi | Hafif oyun | Unity odası |
|---|:--:|:--:|:--:|
| Gerçekçi insanlar | evet | hayır | hayır |
| Telefon, tarayıcı | hayır | evet | hayır |
| Araç sürme | hayır | basit | hayır |
| Yakın dövüş, yapı kurma, hayatta kalma, seviye atlama | hayır | basit | hayır |
| Kar, çöl, şehir, orman | hayır (tropik, kuzey, Akdeniz kıyısı) | çizilmiş arka plan | hayır |
| Oyunun ortasında kayıt | hayır | evet | hayır |
| Oyun kolu | evet | evet | hayır |
| Birlikte oynama, konsol, iOS uygulaması, sanal gerçeklik, satın alma | hayır | hayır | hayır |

## Sinematik, AAA'ya yakın oyun

| Alan | Bugün | Durum |
|---|---|---|
| Motor, ışık, fizik | Unreal 5.9 (Lumen, Nanite, Chaos) | Yeterli |
| İnsan yüzü ve bedeni | MetaHuman | Yeterli; kalabalıkta 16 baş var, yüzler tekrar eder |
| Kıyafet | Fab ve hazır gardırop | Zayıf; takım elbise, gömlek, önlük az |
| Hareket | Epic örnekleri, ücretsiz paketler | Yürüme ve durma yeterli; konuşma jesti az |
| Mekân | Ada; üç doğa: tropik, kuzey (köknar, çakıl), Akdeniz (zeytinlik, kiremit) | Kuzey ve Akdeniz kuruldu ve resimle bakıldı, görev denemesi yalnız tropikte yapıldı. Şehir, kar, çöl için paket ve tarif gerekir |
| Eşya | Paketler, taramalar, Blender | Sık görülen şeyler için yeterli |
| Özel 3D model (yazıdan ya da resimden) | Z-Image Turbo, FLUX.2 klein (resmi değiştirir) ve TRELLIS.2 bilgisayarda; Meshy kendi anahtarınla | Gerçek programlarla beş nesnede denendi, dördü iyi çıktı; model başına 8 ile 14 dakika, en ince ayarda yaklaşık 32; Unreal görevinde henüz denenmedi. Meshy denenmedi |
| Ses | VoxCPM2 (Apache-2.0, ticari yayına uygun) ya da eski ses programı (ticari değil) | VoxCPM2 yazıldı; gerçek programla **henüz denenmedi** |
| Müzik | ACE-Step 1.5 (MIT) | Var; kalitesini kulakla değerlendiren olmadı |
| Ses efekti | Hazır paketler (28 ses); tuzak ve şalterlere özel ses için MOSS-SoundEffect 2 | Üretici yazıldı; gerçek programla **henüz denenmedi** |
| Kavram çizimi, doku üretimi | Resim yalnızca 3D modele giden yolda üretilir | **Eksik** |
| Oyun türü | Üçüncü şahıs gizlilik | Tek tür; araç sürme ve yakın dövüş ağırlıklı oyun yok. Çok oyunculu çevrim içi oyun kapsam dışı |
| Deneme | Kendi kendini oynama, yedi kural, kare süresi | Güçlü yan |

## Hafif oyun

| Alan | Bugün | Durum |
|---|---|---|
| 2D ve basit 3D, fizik, resim, ses | Kabuğun içinde | Yeterli |
| Web ve Android | HTML, imzalı `.apk` | Var |
| Google Play paketi (`.aab`) | Android SDK kuruluysa `.apk` ile birlikte | Var; mağazanın kendi denetiminden geçirilmedi |
| Windows `.exe` | Edge ya da Chrome motoruyla açılan tek dosya | Var; imzasız, Windows ilk açılışta uyarabilir |
| iOS | Yok | **Eksik**; Mac gerekir |
| Reklam, satın alma, çevrim içi sıralama | Yok | **Eksik**; oyun ağa kapalı |

## Bu bilgisayar sınıfının sınırı

TRELLIS.2'nin asıl sürümü 24 GB ekran belleği ister. Zoawu, 8 GB'lık kartlar için küçültülmüş sürümünü kullanır; bu bilgisayarda bir model 1024 ayarında 8 ile 14 dakika sürer ve yaklaşık 300 bin üçgen taşır; iki kat adım ve dört kat büyük dokuyla yaklaşık 32 dakika. 1536 ayarı bir saatte bitmedi, bu yüzden kullanılmıyor. Step1X-3D (yaklaşık 27 GB) sığmaz, Hunyuan3D'nin lisansı bazı ülkeleri dışarıda bırakır. Yerel sonuç yetmezse yol, kendi anahtarınla kullanacağın ücretli bir servistir. Ayrıntı: [providers.md](../providers.md).

## Neler eklenebilir?

Öneri sırası, oyuna katkısına göre. Bunların **hiçbiri henüz yazılmadı**:

1. Şehir ve soğuk iklim için mekân tarifleri.
2. Daha çok baş, saç ve kıyafet.
3. Kavram çizimi ve doku üretimi.
4. Hafif oyunlar için tarif edilen ses efekti.
5. Araç sürme.

Yeni araç eklemek iki kayıt ister: `packages/engine-adapters/src/tools.ts` içinde aracın kendisi, `packages/core/src/orchestration/toolset.ts` içinde hangi işe ne kadar uyduğu. Seçim ve Araçlar odası gerisini kendisi yapar. Aracı işe bağlayan kod ayrıca yazılır.

## Kanıtlanmamış olanlar

- Kendi kendini oynayan oyuncu görevin **kazanılabildiğini** gösterir; eğlenceli ya da güzel olduğunu göstermez.
- Paketlenmiş oyun yalnızca yapıldığı bilgisayarda ve yalnızca doğrudan yolla denendi.
- Kare hızı 60'ı her an tutmaz. 1280×720 ve üç kat hızda son denemeler saniyede 63 ile 74 kare verdi, ama en yavaş yüz karede biri 23 ile 31 milisaniye sürdü. Gerçek hızda, Full HD ölçümü yazıldı, henüz çalıştırılmadı.
- Hafif oyun yolunda bir modelin yazdığı iki oyun canlı denendi (2D ve 3D). İkisini de yalnızca kendi oyuncuları oynadı; Android dosyaları gerçek telefonda çalıştırılmadı.
- VoxCPM2 ve MOSS-SoundEffect 2 ile konuşan kod yalnızca yerlerine geçen deneme programlarıyla sınandı. Üretilen sesler henüz dinlenmedi.
- Sözle yapılan 3D modeller yalnızca beş nesnede, gözle değerlendirildi. Resimde görünmeyen yüzler uydurulur, renkli cam siyah çıkabilir.

## Geliştirirken kullanılan, üründe olmayan araçlar

Ruflo, Zoawu'nun kendisi geliştirilirken kullanılır. Zoawu bir oyun yaparken onu çağırmaz. Codex ve Antigravity her iki yerde de vardır: Tools odasında açılırlarsa Create için resim çizerler.
