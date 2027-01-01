# HeyST Studio — Proje Özeti ve Ajan Kuralları

## Proje Özeti & Klasör Yapısı
- Windows odaklı, kurulumsuz Electron + gömülü çoklu motor (`CUDA`, `Vulkan`, `CPU`) `llama-server` yerel roleplay uygulaması; saf JS/CSS 11 dilli arayüz.
- Kalıntısız yapı: tüm çalışma verisi `data/`, `models/`, `backups/` altında tutulur; `%APPDATA%` ve Windows Kayıt Defteri kesinlikle kullanılmaz.
- Süreç güvenliği: `src/supervisor.js` + `src/native/st-job-guard.cs` (Win32 Job Object) sızıntısız kapanış sağlar.
- `src/` — Electron ana süreç (`main.js`, `preload.js`), LLM host, çeviri, yedekleme ve sohbet/karakter deposu modülleri.
- `src/ui/` — Saf JS/CSS arayüz, 11 dil dosyası (`locales/`), tema paletleri (`presets.js`) ve görseller (`assets/`).
- `src/native/`, `scripts/`, `.github/workflows/build.yml` — Kurulum/kaldırma/Job Guard (C#), derleme ve i18n kontrol betikleri, Windows CI iş akışı.

## Çalışma Kuralları
- **Sade Türkçe:** Benimle her zaman sade Türkçe konuş, gereksiz teknik jargona boğma.
- **Sohbet Başlangıcı:** Her yeni sohbet başında `AGENTS.md` ve `ROADMAP.md` dosyalarını oku (`ROADMAP_ARCHIVE.md` yalnızca gerektiğinde okunur).
- **Önce Plan, Sonra Onay:** Büyük özellik, yeni faz veya yapısal değişiklik yapmadan önce kısa bir plan sun ve onayım olmadan kod yazma.
- **Doğrulama:** Her değişiklikten sonra ilgili build/lint/test veya `node --check <dosya>` komutunu çalıştırıp hatasız geçtiğini doğrulamadan görevi tamamlama.
- **Hata Limiti:** Aynı hatayı çözmek için en fazla 2 deneme yap; 2. denemede çözülmezse dur, sorunu sade dille özetle ve alternatif çözüm öner.
- **Kapsam Disiplini:** Sadece görevle ilgili dosyalara dokun; çalışır durumdaki ilgisiz kodları "iyileştirme" adı altında değiştirme.

## Proje Koruma & Git Kuralları
- **Çekirdek Koruması:** `%APPDATA%`/Kayıt Defteri yasağını, Win32 Job Guard mekanizmasını, mevcut çalışan özellikleri ve `build.yml` Node 24 action sürümlerini (`actions/checkout@v6`, `actions/setup-node@v6`, `actions/upload-artifact@v7`) koru.
- **Paketleme Uyumu:** Yeni npm paketini `package.json` `dependencies` altına ekle ve `electron-builder` Windows `asar`/`asarUnpack` uyumunu kontrol et.
- **Dokümantasyon:** Bir faz veya özellik tamamlanıp test onayı alındığında, commit öncesinde `AGENTS.md` (gerekirse) ve `ROADMAP.md` dosyalarını güncelle.
- **Git Güvenliği:** Kullanıcı yerelde test edip açıkça onay vermeden ASLA `git commit` veya `git push` çalıştırma.
