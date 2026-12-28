<p align="center">
  <img src="src/ui/assets/icon.png" alt="HeyST Studio Logo" width="96" />
</p>

# HeyST Studio

![Platform](https://img.shields.io/badge/Platform-Windows%20x64-0078D6?style=flat-square&logo=windows)
![GPU](https://img.shields.io/badge/GPU-NVIDIA%20RTX%20CUDA-76B900?style=flat-square&logo=nvidia)
![Sürüm](https://img.shields.io/badge/Sürüm-v0.1.3%20(Erken%20Geliştirme)-5865F2?style=flat-square)
![Kayıt Defteri](https://img.shields.io/badge/Sistem%20Kirliliği-Sıfır%20(Taşınabilir)-23A55A?style=flat-square)

**HeyST Studio**, Windows için geliştirilmiş; **kurulumsuz / taşınabilir**, gömülü **RTX CUDA `llama-server`** motoruna sahip, tamamen yerel ve gizlilik odaklı modern bir **roleplay uygulamasıdır**.

> **Erken Geliştirme Uyarısı:** HeyST Studio şu anda **v0.1.3** erken geliştirme aşamasındadır. Tüm temel özellikler çalışır durumdadır; hata bildirimleri ve öneriler için GitHub Issues bölümünü kullanabilirsiniz.

---

## Öne Çıkan Özellikler

### 1. Gömülü RTX CUDA Motoru & Süreç Güvenliği
- Harici CUDA Toolkit, Python veya ek sunucu kurulumu gerektirmez; `llama-server.exe` ve gerekli runtime DLL'leri uygulama paketine gömülüdür.
- **Win32 Job Object Koruması (`st-job-guard.exe`):** Uygulama beklenmedik şekilde kapansa bile arka planda asılı kalan `llama-server` süreci veya VRAM sızıntısı bırakmaz.
- Üst çubuktan **tek tık "VRAM Boşalt"** ile çalışan modeli anında durdurabilirsiniz.
- Gemma, Mistral ve Qwen gibi popüler GGUF aileleriyle uyumlu doğrudan SSE streaming yanıt akışı sunar.

### 2. Sıfır Sistem Kirliliği (Tamamen Taşınabilir)
- `%APPDATA%`, `%LOCALAPPDATA%`, `%TEMP%` veya **Windows Kayıt Defteri** kesinlikle kullanılmaz.
- Tüm ayarlar, sohbetler, karakterler, modeller, avatarlar, arka planlar ve yedekler uygulama klasöründeki `data/`, `models/` ve `backups/` altında tutulur.
- `data/` ve `backups/` klasörleri için Windows Search içerik indekslemesi (`NOT_CONTENT_INDEXED` / `attrib +I`) otomatik kapatılır.

### 3. Modern Roleplay Arayüzü & Görsel Kişiselleştirme
- **4 Seçilebilir Koyu Tema Paleti:** *Gece Yarısı*, *Obsidyen & Kehribar*, *Kızıl Kadife* ve *Siber Zümrüt*.
- **3 Sohbet Düzeni:** *Modern Akış*, *Balon* ve *Roman / Hikaye*.
- Atmosferik sohbet sahnesi, üzerine gelince açılan mesaj araç çubuğu, yüzen yazma alanı, bağlam doluluk göstergesi ve tek tık **Odak (Zen) Modu**.
- **Etkileşimli Kadrajlama:** Kullanıcı (Persona) ve karakterler için hazır yerleşik galeri (**102 avatar** + **43 sahne arka planı** WebP seti), harici görsel yükleme ve HTML5 Canvas tabanlı fare ile sürükle/yakınlaştır (`1:1` daire avatar ve `16:9` sahne arka planı) kadraj düzenleyici.

### 4. Hazır Roleplay Kütüphanesi (Çift Dilli: TR + EN)
- Yerel **8B–24B** modellere göre optimize edilmiş **10 adet SFW** hazır roleplay paketi.
- Kategori filtreleme, arama, önizleme modalı ve tek tıkla **`TR` / `EN`** dil geçişi.
- Her pakette özel eşleştirilmiş portre, kadraj ayarı, sahne arka planı, Lorebook kayıtları ve başlangıç `Author's Note` bulunur.
- Çeviri modu açıkken `EN` paketlerde önceden hazırlanmış Türkçe açılış çevirisiyle anında **`Orijinal / Çeviri`** geçişi yapılabilir.

### 5. Roleplay Motoru & SillyTavern Uyumu
- **SillyTavern V2 / V3** `.png` ve `.json` karakter kartları ile **Lorebook / World Info** dosyalarını içe ve dışa aktarma (sürükle-bırak desteği dahil).
- Çoklu **Persona** yönetimi ve sol panelde hızlı aktif persona kartı.
- **Author's Note** (derinlik/depth ayarlı) ve sohbetin herhangi bir noktasından **dallandırma (Branch)**.

### 6. Çift Modlu Çeviri (Online + 0 VRAM Yerel CPU)
- **Online Çeviri:** Hızlı ve hafif çeviri desteği.
- **Yerel CPU Çeviri:** `@huggingface/transformers` (`opus-mt-tc-big`) ile **0 VRAM** kullanarak tamamen çevrimdışı çeviri.

### 7. Model Yöneticisi, Önerilen Modeller & Ayar Profilleri
- **Önerilen Modeller:** RTX ekran kartınızın VRAM miktarına (**8 GB / 12 GB / 16+ GB**) göre uyum rozetli GGUF önerileri ve tek tık indirme.
- **Kuyruklu Hugging Face İndirici:** Arama, GGUF dosya listeleme, indirme kuyruğu, duraklat/devam/iptal ve SHA-256 doğrulama.
- **Dosya İmzalı Model Profilleri:** Her model için (dosya boyutu + baş/son SHA-256 imzalı) ayrı `-c`, `-ngl`, KV cache, Flash Attention ve örnekleme ayarları + tek tık **"Önerilen Ayarları Uygula"**.

### 8. Modüler `.stbak` Yedekleme & Otomatik Güncelleyici
- **4 Modüllü `.stbak` Yedekleme:** Harici bağımlılıksız ve SHA-256 doğrulamalı; geri yükleme öncesinde `backups/` altına otomatik güvenlik kopyası alır.
  1. Uygulama, görünüm ve çeviri ayarları
  2. Model profilleri
  3. Karakterler, avatarlar, arka planlar ve sohbetler
  4. Personalar ve Lorebook
- **Otomatik Güncelleyici:** Açılışta arka planda GitHub Releases sürümünü denetler. Yeni sürüm varsa üst başlıkta **yeşil güncelleme bildirimi** belirir; `data/`, `models/` ve `backups/` klasörlerinize dokunmadan güvenli güncelleme yapar.

---

## Sistem Gereksinimleri

| Bileşen | Gereksinim |
| :--- | :--- |
| **İşletim Sistemi** | Windows 10 veya Windows 11 (64-bit) |
| **Ekran Kartı** | NVIDIA RTX serisi GPU önerilir (CUDA destekli) |
| **VRAM Rehberi** | **8 GB:** 7B–9B (Q4) • **12 GB:** 12B–14B (Q4/Q5) • **16+ GB:** 22B–24B (Q4) |
| **RAM** | En az 16 GB önerilir |
| **Disk Alanı** | Uygulama için ~1–2 GB + indireceğiniz her GGUF model için ek alan |

---

## Kurulum ve Kaldırma

### Kurulum (`HeyST-Studio-Setup.exe`)
1. [GitHub Releases](https://github.com/RidvanTurgut/HeyST-Studio/releases) sayfasından en güncel **`HeyST-Studio-Setup.exe`** dosyasını indirin.
2. Kurulum sihirbazını çalıştırın (yönetici izni gerektirmez).
3. İsterseniz varsayılan `C:\Program Files\HeyST-Studio` yerine başka bir klasör seçebilirsiniz. Kurulum sırasında klasöre kullanıcı yazma izni tanımlanır; böylece `%APPDATA%` kullanmadan verileriniz uygulama klasöründe güvenle saklanır.
4. Sihirbaz, ekran kartınızı (RTX / VRAM) kontrol eder, isteğe bağlı masaüstü kısayolu oluşturur ve uygulamayı başlatır.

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

### Windows Paketini ve Kurulum Dosyasını Derleme
```powershell
# 1. Yerel yardımcı araçları derle (.NET Framework 4.x csc.exe)
$csc = "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
mkdir bin -Force | Out-Null
& $csc /nologo /target:exe /platform:x64 /optimize+ /out:bin\st-job-guard.exe src\native\st-job-guard.cs
& $csc /nologo /target:winexe /platform:x64 /optimize+ /r:System.Windows.Forms.dll /r:System.Drawing.dll /r:System.IO.Compression.dll /r:System.IO.Compression.FileSystem.dll /r:System.Management.dll /out:bin\heyst-setup.exe src\native\heyst-setup.cs
& $csc /nologo /target:winexe /platform:x64 /optimize+ /r:System.Windows.Forms.dll /r:System.Drawing.dll /out:bin\Uninstall.exe src\native\heyst-uninstall.cs

# 2. Uygulamayı paketle ve tek dosya HeyST-Studio-Setup.exe üret
npm run build:dir
npm run build:setup
```

Oluşturulan kurulum dosyası `dist/HeyST-Studio-Setup.exe` konumunda hazır olur.

> **Otomatik Release:** `v*` biçiminde bir tag push edildiğinde (ör. `v0.1.2`), GitHub Actions (`windows-latest`) en güncel RTX CUDA `llama-server` motorunu otomatik olarak indirir, `HeyST-Studio-Setup.exe` dosyasını derler ve GitHub Release olarak yayınlar.
