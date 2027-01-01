<p align="center">
  <img src="src/ui/assets/icon.png" alt="HeyST Studio Logo" width="96" />
</p>

# HeyST Studio

![Platform](https://img.shields.io/badge/Platform-Windows%20x64-0078D6?style=flat-square&logo=windows)
![Motor](https://img.shields.io/badge/Motor-CUDA%20%C2%B7%20Vulkan%20%C2%B7%20CPU-76B900?style=flat-square)
![Sürüm](https://img.shields.io/badge/S%C3%BCr%C3%BCm-v0.3.2-5865F2?style=flat-square)
![Dil](https://img.shields.io/badge/Dil-11%20Dil-0EA5E9?style=flat-square)
![Kayıt Defteri](https://img.shields.io/badge/Sistem%20Kirlili%C4%9Fi-S%C4%B1f%C4%B1r%20(Ta%C5%9F%C4%B1nabilir)-23A55A?style=flat-square)

**HeyST Studio**, Windows için geliştirilmiş; **kurulumsuz / taşınabilir**, gömülü çoklu motor (**CUDA · Vulkan · CPU**) `llama-server` yapısına sahip, tamamen yerel ve gizlilik odaklı modern bir **roleplay uygulamasıdır**.

> **Sürüm Notu:** HeyST Studio şu anda **v0.3.2** sürümündedir. Hata bildirimleri ve öneriler için GitHub Issues bölümünü kullanabilirsiniz. Öne çıkan değişiklikler için [RELEASE_NOTES.md](RELEASE_NOTES.md) dosyasına göz atabilirsiniz.

---

## Öne Çıkan Özellikler

### 1. Çoklu Motor (`CUDA` / `Vulkan` / `CPU`) & Süreç Güvenliği
- Harici CUDA Toolkit, Python veya ek sunucu kurulumu gerektirmez; izole `engine/{cuda,vulkan,cpu}` altında `llama-server.exe` ve gerekli runtime DLL'leri uygulama paketine gömülüdür.
- **Otomatik Donanım Algılama:** NVIDIA ekran kartlarında **CUDA**, AMD/Intel kartlarda **Vulkan**, ekran kartsız sistemlerde **CPU (RAM)** motorunu otomatik seçer; ayarlardan elle değiştirildiğinde belleği boşaltıp yeni motorla yeniden yükler.
- **Win32 Job Object Koruması (`st-job-guard.exe`):** Uygulama beklenmedik şekilde kapansa bile arka planda asılı kalan `llama-server` süreci veya VRAM/RAM sızıntısı bırakmaz.
- Üst çubukta tıklanabilir renk kodlu **motor rozeti** ve dinamik **VRAM Boşalt / RAM Boşalt / Belleği Boşalt** kontrolü bulunur.
- `cache_prompt` KV önbellek desteğiyle doğrudan SSE streaming yanıt akışı sunar.

### 2. Grup Sohbeti (Çoklu Karakter & Çoklu Model)
- Aynı sahnede **2–4 karakter** ile doğal/akıllı yönlendirme, sıralı veya manuel tur seçimi ve **paralel yanıt** modu *(Deneysel)*.
- **Karakter Bazlı Model & Motor Atama *(Deneysel)*:** Grup içindeki her karaktere farklı `.gguf` modeli ve motor (`CUDA` / `Vulkan` / `CPU`) atanabilir.
- Aynı `(model, motor)` çiftini kullanan karakterler tek slotu paylaşır; kullanılmayan ana GPU modeli ve eski ek slotlar otomatik temizlenir.
- Grup oluşturma/düzenleme ekranında **canlı VRAM/RAM tahmini** gösterilir.

### 3. CPU Yönetmen (Director) Modeli *(Deneysel)*
- Ana modelden tamamen bağımsız, **0 VRAM** harcayan ayrı CPU slotu (`-ngl 0 -c 2048`) üzerinde çalışır.
- **3 Zaman Aşımı Korumalı Görev:**
  1. Akıllı grup konuşmacı yönlendirme (`4.5 sn` zaman aşımı → anlık kural tabanlı fallback)
  2. Her *N* mesajda arka planda otomatik sahne özeti (manuel *Otomatik Özetle* de yönetmen hazırsa onu kullanır)
  3. Yanıt sonrası arka planda 1 cümlelik sahne/tempo devamlılık ipucu
- **Önerilen Hafif Modeller:** `Qwen 2.5 1.5B Instruct`, `Qwen 2.5 0.5B Instruct` ve `Llama 3.2 1B Instruct` (yereldeyse tek tıkla *Seç*, değilse kuyruklu indiriciyle *İndir*; 3 GB üstü modellerde sarı performans uyarısı).
- Fiziksel CPU çekirdeği, toplam RAM ve model boyutuna göre tek tık **"CPU & RAM İçin Önerilen Yönetmen Ayarlarını Uygula"** hesaplayıcısı.

### 4. Modern Roleplay Arayüzü & Görsel Kişiselleştirme
- **8 Koyu Tema Paleti:** *Gece Yarısı* (varsayılan), *Kurşun*, *Kuzey*, *Espresso*, *Yosun*, *Obsidyen & Kehribar*, *Kızıl Kadife* ve *Siber Zümrüt*.
- **3 Sohbet Düzeni:** *Modern Akış*, *Balon* ve *Roman / Hikaye*.
- **Özelleştirilebilir Yazı Renkleri:** Konuşma (`"..."`), betimleme (`*...*`) ve düz anlatım metinleri için ayrı renk seçimi ve biçimlendirme rehberi.
- Atmosferik sohbet sahnesi, üzerine gelince açılan mesaj araç çubuğu, yüzen yazma alanı, bağlam doluluk göstergesi ve tek tık **Odak (Zen) Modu**.
- **Etkileşimli Kadrajlama:** **102 avatar** + **43 sahne arka planı** hazır WebP galerisi, harici görsel yükleme ve HTML5 Canvas tabanlı fare ile sürükle/yakınlaştır (`1:1` daire avatar ve `16:9` sahne arka planı) kadraj düzenleyici.

### 5. Roleplay Motoru, Hafıza & SillyTavern Uyumu
- **SillyTavern V2 / V3** `.png` ve `.json` karakter kartları ile **Lorebook / World Info** içe ve dışa aktarma (sürükle-bırak dahil).
- Çoklu **Persona** yönetimi ve sol panelde hızlı aktif persona kartı.
- **Author's Note** (derinlik ayarlı), uzun süreli **Sahne Özeti** (manuel + tek tık otomatik özetleme) ve **bağlam taşması (sliding window)** koruması.
- **Modern Örnekleyiciler (Samplers):** `DRY` tekrar önleme, `Presence Penalty` ve `Frequency Penalty` ayarları.
- Sohbet **dallandırma (Branch)**, sohbet içi arama, `.md` / `.txt` / `.json` dışa aktarma, satır içi sohbet başlığı düzenleme ve klavye kısayolları (`Ctrl+K`, `Ctrl+N`).

### 6. Hazır Roleplay Kütüphanesi (Çift Dilli: TR + EN)
- Yerel **8B–24B** modellere göre optimize edilmiş **10 adet SFW** hazır roleplay paketi.
- Kategori filtreleme, arama, önizleme modalı ve tek tık **`TR` / `EN`** dil geçişi.
- Her pakette eşleştirilmiş portre, kadraj ayarı, sahne arka planı, Lorebook kayıtları ve başlangıç `Author's Note` bulunur.

### 7. 11 Dilli Arayüz & Çift Modlu Çeviri (Online + 0 VRAM Yerel CPU)
- **11 Dil Desteği:** Arayüz, kurulum ve kaldırma sihirbazı `tr`, `en`, `de`, `es`, `fr`, `it`, `pt`, `ru`, `zh-CN`, `ja`, `ko` dillerinde eksiksiz çalışır.
- **Çift Modlu Çeviri:** Çevrimiçi hızlı çeviri + **7 çift yönlü çevrimdışı CPU modeli** (`en↔tr/de/es/fr/it/ru/zh`, `@huggingface/transformers`, **0 VRAM**) ve internet kesildiğinde otomatik yerel yedekleme.
- Kullanıcı ve karakter adlarını çeviri sırasında koruyan ad koruması (`protectedNames`) ve saf İngilizce motor bağlamı (`enCache` / `modelEn`).

### 8. Model Yöneticisi, Kuyruklu İndirici & Profiller
- **Önerilen Modeller:** Ekran kartınızın VRAM miktarına (**8 GB / 12 GB / 16+ GB**) göre uyum rozetli GGUF önerileri ve tek tık indirme.
- **Kuyruklu Hugging Face İndirici:** Arama, GGUF dosya listeleme, aktif indirme sürerken diğer modelleri tek tıkla sıraya ekleme, yerinde ilerleme güncellemesi, duraklat/devam/iptal ve SHA-256 doğrulama.
- **GGUF Metadata & Dosya İmzalı Profiller:** Yerel model kartlarında mimari/şablon/bağlam bilgisi; her model için dosya imzalı ayar profili ve tek tık **"Donanım İçin Önerilen Ayarları Uygula"**.

### 9. Sıfır Sistem Kirliliği, Modüler `.stbak` Yedekleme & Otomatik Güncelleyici
- `%APPDATA%`, `%LOCALAPPDATA%`, `%TEMP%` veya **Windows Kayıt Defteri** kesinlikle kullanılmaz.
- Tüm veriler uygulama klasöründeki `data/`, `models/` ve `backups/` altında tutulur; Windows Search içerik indekslemesi (`attrib +I`) otomatik kapatılır.
- **4 Modüllü `.stbak` Yedekleme:** SHA-256 doğrulamalı ve geri yükleme öncesi otomatik güvenlik kopyalı (1: Ayarlar & çeviri, 2: Model profilleri, 3: Karakterler/avatarlar/arka planlar/sohbetler, 4: Personalar & Lorebook).
- **Otomatik Güncelleyici:** Açılışta GitHub Releases sürümünü denetler; sade ana başlık ve kısa maddelerden oluşan sürüm notlarını gösterir, isteğe bağlı GitHub bağlantısı sunar ve `data/`, `models/`, `backups/` klasörlerine dokunmadan güvenli güncelleme yapar.

---

## Sistem Gereksinimleri

| Bileşen | Gereksinim |
| :--- | :--- |
| **İşletim Sistemi** | Windows 10 veya Windows 11 (64-bit) |
| **Ekran Kartı / Motor** | **NVIDIA** (CUDA önerilir) · **AMD / Intel** (Vulkan) · **Ekran Kartsız** (CPU + RAM) |
| **VRAM Rehberi** | **8 GB:** 7B–9B (Q4) • **12 GB:** 12B–14B (Q4/Q5) • **16+ GB:** 22B–24B (Q4) |
| **RAM** | En az 16 GB önerilir (CPU veya Yönetmen modeli kullanımında daha yüksek RAM faydalıdır) |
| **Disk Alanı** | Uygulama için ~1.5–2.5 GB + indireceğiniz her GGUF model için ek alan |

---

## Kurulum ve Kaldırma

### Kurulum (`HeyST-Studio-Setup.exe`)
1. [GitHub Releases](https://github.com/RidvanTurgut/HeyST-Studio/releases) sayfasından en güncel **`HeyST-Studio-Setup.exe`** dosyasını indirin.
2. Çok dilli kurulum sihirbazını çalıştırın (seçtiğiniz dil ilk açılışta uygulamaya aktarılır).
3. İsterseniz varsayılan `C:\Program Files\HeyST-Studio` yerine başka bir klasör seçebilirsiniz. Kurulum sırasında klasöre kullanıcı yazma izni tanımlanır; böylece `%APPDATA%` kullanmadan verileriniz uygulama klasöründe güvenle saklanır.
4. Sihirbaz donanımınızı kontrol eder, isteğe bağlı masaüstü kısayolu oluşturur ve uygulamayı başlatır.

### Kaldırma (`Uninstall.exe`)
Uygulama klasöründeki **`Uninstall.exe`** dosyasını çalıştırın. İki seçenek sunulur:
- **Verileri Koru (Önerilen):** Yalnızca uygulama dosyalarını ve masaüstü kısayolunu siler; `data/`, `models/` ve `backups/` klasörleri korunur.
- **Her Şeyi Sil:** Tüm sohbetler, modeller, yedekler ve uygulama klasörü kalıcı olarak silinir.

---

## Klasör Yapısı

```text
HeyST-Studio/
├── HeyST Studio.exe     # Ana uygulama
├── Uninstall.exe        # Kalıntısız kaldırıcı
├── resources/engine/    # Gömülü motorlar: cuda/, vulkan/, cpu/
├── data/                # Ayarlar, karakterler, sohbetler, personalar, avatarlar, arka planlar, loglar
├── models/              # İndirdiğiniz veya eklediğiniz .gguf model dosyaları
└── backups/             # .stbak yedekleri ve otomatik güvenlik kopyaları
```

---

## Geliştiriciler İçin

### Kaynaktan Çalıştırma
```powershell
git clone https://github.com/RidvanTurgut/HeyST-Studio.git
cd HeyST-Studio
npm ci
npm start
```

### Yerelleştirme (i18n) Kontrolü
```powershell
node scripts/check-i18n.js
```

### Windows Paketini ve Kurulum Dosyasını Derleme
```powershell
# 1. Yerel yardımcı araçları derle (.NET Framework 4.x csc.exe)
$csc = "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
mkdir bin -Force | Out-Null
& $csc /nologo /target:exe /platform:x64 /optimize+ /out:bin\st-job-guard.exe src\native\st-job-guard.cs
& $csc /nologo /target:winexe /platform:x64 /optimize+ /r:System.Windows.Forms.dll /r:System.Drawing.dll /r:System.IO.Compression.dll /r:System.IO.Compression.FileSystem.dll /r:System.Management.dll /r:System.Web.Extensions.dll /out:bin\heyst-setup.exe src\native\heyst-setup.cs
& $csc /nologo /target:winexe /platform:x64 /optimize+ /r:System.Windows.Forms.dll /r:System.Drawing.dll /out:bin\Uninstall.exe src\native\heyst-uninstall.cs

# 2. Uygulamayı paketle ve tek dosya HeyST-Studio-Setup.exe üret
npm run build:dir
npm run build:setup
```

Oluşturulan kurulum dosyası `dist/HeyST-Studio-Setup.exe` konumunda hazır olur.

> **Otomatik Release:** `v*` biçiminde bir tag push edildiğinde (ör. `v0.3.2`), GitHub Actions (`windows-latest`) en güncel `CUDA`, `Vulkan` ve `CPU` `llama-server` motorlarını otomatik indirir, `HeyST-Studio-Setup.exe` dosyasını derler ve `RELEASE_NOTES.md` içindeki ilgili bölümle GitHub Release olarak yayınlar.
