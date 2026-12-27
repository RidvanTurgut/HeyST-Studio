# HeyST Studio — Proje Haritası ve Ajan Kuralları

## Mimari Özeti
- **Platform:** Windows odaklı, kurulumsuz, Electron + gömülü RTX CUDA `llama-server` kullanan modern yerel roleplay uygulaması.
- **Sıfır Sistem Kirliliği:** Tüm çalışma verisi uygulama kökündeki `data/`, `models/`, `backups/` altında tutulur. `%APPDATA%` veya Windows Kayıt Defteri kesinlikle kullanılmaz.
- **Süreç Güvenliği:** `src/supervisor.js` + `src/native/st-job-guard.cs` (Win32 Job Object) sızıntısız kapanış sağlar; bu mekanizmayı bozma.
- **Tasarım Dili:** Koyu tema, sade Türkçe arayüz, özel ince üst başlık çubuğu (`frame: false`).

## Dosya Yapısı
- `src/main.js` — Electron ana süreci, pencere/tray, IPC köprüsü.
- `src/preload.js` — Güvenli `window.heyst` köprüsü (`contextIsolation: true`).
- `src/paths.js` — Taşınabilir klasör yolları ve NTFS `NOT_CONTENT_INDEXED`.
- `src/config.js` — Atomik `data/config.json` okuma/yazma.
- `src/store.js` — Karakterler, sohbetler, personalar, Lorebook ve dallandırma deposu.
- `src/llm-host.js` — `llama-server` yaşam döngüsü, port seçimi, Gemma/Mistral/Qwen uyumlu SSE streaming.
- `src/model-downloader.js` — Kuyruklu Hugging Face GGUF indirici (duraklat/devam/iptal, SHA-256, RTX VRAM ölçümü).
- `src/ui/` — `index.html`, `styles.css`, `app.js`, `logs.html` (harici framework yok, saf modern JS/CSS).

## Geliştirme ve Doğrulama Kuralları
1. Değiştirdiğin her `.js` dosyasında `node --check <dosya>` çalıştırarak sözdizimi hatası olmadığını doğrula.
2. Mevcut çalışan özellikleri (kuyruklu indirme, Job Guard, `build.yml` Node 24 action sürümleri) bozma.
3. Yeni npm paketi eklersen `package.json` içinde `dependencies` altına ekle ve `electron-builder` paketlemesiyle (Windows `asar` uyumu) sorun çıkarmadığını kontrol et.
4. Aynı hatada en fazla 2 kez deneme yap; çözülmüyorsa durup kök nedeni kullanıcıya raporla.
5. Kullanıcı yerel testten sonra açıkça onay vermeden ASLA `git commit` veya `git push` çalıştırma.
