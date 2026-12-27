# 2. Araçlar

![Araçlar odası](gorseller/araclar.webp)

*Araçlar odası. Üstte bu oyun için seçilenler, altta bilgisayardaki her araç, durumu ve kapladığı yer.*

## Hangi araç ne yapar, ne zaman çalışır?

| Araç | Ne yapar | Ne zaman çalışır | Nerede çalışır |
|---|---|---|---|
| **Claude** | Dosyaları okur, soru sorar, plan ve hafif oyun yazar, resimlere bakar | Bir karar ya da metin gerektiğinde | Kendi aboneliğin, internet |
| **ChatGPT (Codex)** | Claude ile aynı işler | Sen seçersen ya da Claude hazır değilse | Kendi aboneliğin, internet |
| **Ollama** | Aynı işler, daha zayıf planlarla | Proje bilgisayardan çıkmayacaksa | Bilgisayarın |
| **Unreal Engine** | Gerçekçi dünya, insan, film, görev | Sinematik oyunlarda | Bilgisayarın |
| **Unity** | Tek odalık birinci şahıs oyun | Vana, terminal, kaçış kapısı gibi oda oyunlarında | Bilgisayarın |
| **Light games** | Phaser (2D) ve three.js (3D) ile hafif oyun | 2D, hypercasual, bulmaca, mobil oyunlarda | Zoawu'nun içinde |
| **MetaHuman** | Gerçekçi yüz ve beden | Unreal'da insan varsa | Bilgisayarın; yeni yüzün iskeleti Epic'in servisinden gelir |
| **Fab** | Hazır kıyafet | Cast odasında | İnternet |
| **Blender** | Ölçülü eşya, doku, uzak görünüm için hafif kopya | Create odasında ve Unity yolunda | Bilgisayarın |
| **Poly Haven, ambientCG** | Taranmış nesne, zemin, gökyüzü (CC0) | World ve Library odalarında | İnternetten iner, sonra bilgisayarda kalır |
| **Voice studio** | Tarif edilen sesle İngilizce konuşma | Görevin "Voices" adımında | Bilgisayarın |
| **Speech check** | Kaydı dinler, yanlış söylenen satırı yeniden söyletir | Ses kaydının hemen ardından | Bilgisayarın |
| **ACE-Step 1.5** | Göreve özel beş müzik parçası | Görevin "Music" adımında | Bilgisayarın |
| **FFmpeg** | Kareleri ve sesi film yapar, dokuları paketler | Film odasında ve ambientCG'de | Bilgisayarın |
| **Chrome ya da Edge** | Hafif oyunu telefon ve bilgisayar olarak oynar | Her hafif oyun değişikliğinde | Bilgisayarın |
| **Android SDK** | İmzalı Android uygulaması üretir | Hafif oyunun son adımında | Bilgisayarın |

## Zoawu aracı nasıl seçer?

Önce cümleni okur ve oyunu birkaç ölçüye çevirir: insan, gerçekçilik, film, konuşma, çatışma, hafiflik (her biri 0 ile 3 arası), bakış açısı ve mekân. Türkçe ve İngilizce kelimeleri tanır. Sonra her iş için adayları puanlar.

**Puandan önce eleme gelir.** Telefon, tarayıcı ve gerçekçi insan "olmazsa olmaz" sayılır: bunu yapamayan motor, puanı ne olursa olsun aday olmaz. "Çok oyunculu olmasın" gibi istemediğin şeyler istek sayılmaz.

Hiçbir motorun yapamadığı bir şey istersen (birlikte oynama, konsol, iPhone uygulaması, sanal gerçeklik, satın alma) Zoawu bunu başlangıç ekranında ve sohbette adıyla söyler, en yakın seçeneği yazar. Planı yazan modele de bunu dışarıda bırakması söylenir. Liste tek yerdedir: `packages/core/src/orchestration/features.ts`.

Motor puanının gerçek formülü:

| Motor | Taban | Eklenen |
|---|---:|---|
| Unreal | 2 | insan × 2, gerçekçilik × 2, film × 2, çatışma × 1, açık mekân + 2 |
| Light games | 1 | hafiflik × 6 |
| Unity | 8 | film × 1, açık mekân − 6 (yalnızca kapalı oda kurabilir) |

**Örnek 1.** "Gerçekçi, sinematik bir ajan oyunu, adada": insan 3, gerçekçilik 3, film 3, açık mekân. Unreal 2 + 6 + 6 + 6 + 2 = 22 puan alır, Unity 8 + 3 − 6 = 5'te kalır. **Unreal seçilir.**

**Örnek 2.** "Telefon için şeker eşleştirme": hafiflik 3. Light games 1 + 18 = 19. **Light games seçilir.**

```mermaid
flowchart TD
  Z[Olmazsa olmazı yapamayan motoru ele] --> A[Kalanları puanla]
  A --> B{Sen bir araç seçtin mi?}
  B -->|Evet| C[Seninki kullanılır]
  B -->|Hayır| D{En iyisi hazır mı?}
  D -->|Evet| E[En iyisi kullanılır]
  D -->|Hayır| F[Hazır olanların en iyisi kullanılır<br>ve daha uygun olan sana söylenir]
```

## Araçları yönetmek

| İstediğin | Ne olur |
|---|---|
| **Kurmak** | Eksik aracın yanında *Install* çıkar. Windows'un paket yöneticisi kendi penceresinde açılır, orada onaylarsın |
| **Kaldırmak** | *Remove* aynı yolla kaldırıcıyı açar. Unreal için Epic Games Launcher, Unity için Unity Hub açılır |
| **İnternet iznini kapatmak** | Aracın yanındaki anahtarı kapatırsın |
| **Yer açmak** | Sayfanın altındaki *Room on this computer* bölümünden paket, model, ses ve müzik programı, yarım kalmış indirme ya da derleme artığı silersin |

Silmeden önce şu üç şey yazılır: ne kadar yer açılacağı, yeni oyunların bunu kullanıp kullanmadığı, geri nasıl getirileceği.

Silme iki aşamalıdır. Önce klasör kenara alınır; bir program onu kullanıyorsa bu başarısız olur ve hiçbir şey silinmez. Zoawu kendi koymadığı klasörleri silmez, yalnızca yerini söyler. Oyunlarına ve projelerine buradan dokunulmaz.
