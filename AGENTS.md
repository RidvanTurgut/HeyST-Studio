# HeyST Studio — Proje Haritası ve Ajan Kuralları

## Mimari Özeti
- **Platform:** Windows odaklı, kurulumsuz, Electron + gömülü çoklu motor (`CUDA`, `Vulkan`, `CPU`) `llama-server` kullanan modern yerel roleplay uygulaması.
- **Sıfır Sistem Kirliliği:** Tüm çalışma verisi uygulama kökündeki `data/`, `models/`, `backups/` altında tutulur. `%APPDATA%` veya Windows Kayıt Defteri kesinlikle kullanılmaz.
- **Süreç Güvenliği:** `src/supervisor.js` + `src/native/st-job-guard.cs` (Win32 Job Object) sızıntısız kapanış sağlar; bu mekanizmayı bozma.
- **Tasarım Dili:** Seçilebilir koyu tema paletleri, 11 dilli sade arayüz, özel ince üst başlık çubuğu (`frame: false`), taşınabilir `data/avatars/` ve `data/backgrounds/` görselleri ve etkileşimli kadrajlama.

## Dosya Yapısı
- `AGENTS.md` — Proje haritası ve ajan çalışma kuralları.
- `ROADMAP.md` — Faz bazlı proje yol haritası ve ilerleme takibi.
- `package.json` — Bağımlılıklar (`@huggingface/transformers`), `electron-builder` ayarları (`asarUnpack`, `extraResources`) ve derleme komutları.
- `.github/workflows/build.yml` — Windows derleme iş akışı (`actions/checkout@v6`, `actions/setup-node@v6`, `actions/upload-artifact@v7`, Win32 Job Guard derlemesi ve `CUDA` / `Vulkan` / `CPU` `llama-server` paketleme).
- `src/main.js` — Electron ana süreci, pencere/tray yönetimi, IPC köprüsü.
- `src/preload.js` — Güvenli `window.heyst` köprüsü (`contextIsolation: true`).
- `src/paths.js` — Taşınabilir klasör yolları (`data/`, `models/`, `backups/`), izole çoklu motor yol çözümleme (`resolveEngineBackends`: `engine/cuda`, `engine/vulkan`, `engine/cpu`) ve NTFS `NOT_CONTENT_INDEXED`.
- `src/config.js` — Atomik `data/config.json` okuma/yazma (UTF-8 BOM temizliği, varsayılan `User` adı, `runtime.engineBackend` `auto`/`cuda`/`vulkan`/`cpu`, 8 koyu tema ve özelleştirilebilir `appearance.textColors`).
- `src/store.js` — Karakterler (`enCache` EN önbellekli), tekli ve grup sohbetleri (2–4 karakter, `parallelReplies` ve karakter bazlı `characterModels`), personalar, Lorebook, Author's Note, Sahne Özeti (hafıza) ve sohbet dallandırma deposu.
- `src/card-io.js` — SillyTavern V2/V3 `.png` ve `.json` karakter kartı ile Lorebook içe/dışa aktarma.
- `src/translator.js` — Online çeviri (18 dil), 7 çift yönlü yerel 0 VRAM CPU çeviri modeli (`en↔tr/de/es/fr/it/ru/zh`), otomatik çevrimiçi → yerel yedekleme, `«...»` tırnak segmentasyonu ve kullanıcı/karakter adı koruması (`protectedNames`).
- `src/i18n-main.js` — Ana süreç ve motor mesajları için 11 dilli paylaşımlı yerelleştirme yükleyicisi.
- `src/llm-host.js` — Çoklu motor (`CUDA` / `Vulkan` / `CPU`) `llama-server` yaşam döngüsü, çoklu slot havuzu (`extraSlots`, tekilleştirme ve otomatik bellek temizliği), port seçimi, akıllı sohbet şablonu + topluluk RP Jinja desteği, bağlam pencereleme (sliding window), RP rol koruma, sabit KV cache önekli grup promptu (`cache_prompt: true`), tek modelde eşzamanlı paralel akış (`activeAbortControllers`), saf EN dil kuralı, OOC/meta-not sızıntı temizliği (`stripLeakedMetaNotes`), Gemma grup ardışık rol koruması, boş yanıt kurtarma, CUDA/Vulkan OOM tanılama, DRY/ceza örnekleyicileri, otomatik özetleme ve SSE streaming.
- `src/gguf-meta.js` — Yalnızca başlık/KV alanlarını (şablon, mimari, `context_length`) okuyan, dosya imzasıyla önbellekli hafif GGUF metadata okuyucu.
- `src/model-downloader.js` — Kuyruklu Hugging Face GGUF indirici (duraklat/devam/iptal, SHA-256, `nvidia-smi` + `llama-server --list-devices` ile çoklu GPU/VRAM ölçümü: CUDA/Vulkan/CPU).
- `src/recommended-models.js` — RTX VRAM katmanlarına (8 GB / 12 GB / 16+ GB) göre önerilen GGUF model kataloğu ve sürüm çözümleyici.
- `src/model-profiles.js` — Dosya imzalı (boyut + baş/son SHA-256) model bazlı ayar profilleri ve tek tık RTX öneri hesaplayıcısı.
- `src/backup.js` — Harici bağımlılıksız, SHA-256 doğrulamalı modüler `.stbak` yedekleme ve otomatik güvenlik kopyalı geri yükleme modülü.
- `src/roleplay-packs.js` — 10 adet SFW, 8B–24B optimize çift dilli (`TR + EN`) hazır Roleplay paketi kataloğu ve görsel katman birleştirici.
- `src/roleplay-pack-visuals.json` — 10 hazır paketin gömülü varsayılan portre, `1:1` kadraj ve `16:9` arka plan eşleştirmeleri (son kullanıcı özelleştirmeleri `data/pack-visual-overrides.json` altında saklanır).
- `src/supervisor.js` — Alt süreç gözetmeni (çoklu slot `Map<slotId>` `llama-server` süreç havuzu ve Win32 Job Guard yaşam döngüsü yönetimi).
- `src/updater.js` — GitHub Releases üzerinden arka plan sürüm kontrolü, indirme ve sessiz güncelleme başlatıcı.
- `src/native/st-job-guard.cs` — Win32 Job Object kaynak kodu (`bin/st-job-guard.exe` olarak derlenir).
- `src/native/heyst-setup.cs` — Sıfır Kayıt Defteri, 11 dilli otomatik sistem dili algılamalı, CUDA/Vulkan/CPU donanım kontrollü, UAC sonrası dil taşıyan (`--lang-changed`), BOM'suz UTF-8 `config.json` üreten, güncelleme sonrası eski düz motor DLL artıklarını temizleyen, gömülü ZIP'li çevrimdışı kurulum ve 11 dilli sessiz güncelleme sihirbazı.
- `src/native/heyst-uninstall.cs` — Yönetici izni (UAC) destekli, 11 dilli (`data/config.json` `appLang` + sistem dili algılamalı), verileri koru / her şeyi sil seçenekli, kendini temizleyen kaldırıcı (`Uninstall.exe`).
- `scripts/build-setup.js` — `dist/win-unpacked` + `Uninstall.exe` paketini tek dosya `dist/HeyST-Studio-Setup.exe` haline getiren derleme betiği.
- `scripts/check-i18n.js` — 11 dil anahtar/`{placeholder}` eşitliği ve HTML/JS yerelleştirme doğrulama betiği.
- `src/ui/` — `index.html`, `styles.css`, `app.js`, `i18n.js`, `locales/` (11 dil dosyası, 859 anahtar: `tr`, `en`, `de`, `es`, `fr`, `it`, `pt`, `ru`, `zh-CN`, `ja`, `ko`), `icons.js`, `presets.js` (8 koyu tema paleti — 4 göz yormayan mat tema dahil, *Gece Yarısı* varsayılan), `cropper.js`, `logs.html` ve optimize `assets/` (`icon.png`, `icon.ico`, `avatars/`, `backgrounds/`) klasörleri (harici framework yok, saf modern JS/CSS; biçimlendirme rehberi baloncuğu ve özelleştirilebilir yazı renkleri dahil).

## Çalışma ve Doğrulama Kuralları
1. **Sohbet Başlangıcı:** Her yeni sohbet başında `AGENTS.md` ve `ROADMAP.md` dosyalarını oku.
2. **Önce Plan, Sonra Onay:** Her yeni özellik, faz veya düzeltme isteğinde KOD YAZMADAN ÖNCE kısa ve net bir plan sun; kullanıcıdan onay almadan dosya düzenleme.
3. **Sözdizimi Kontrolü:** Değiştirdiğin her `.js` dosyasında `node --check <dosya>` çalıştırarak sözdizimi hatası olmadığını doğrula.
4. **Çekirdek Koruması:** Kalıntısız çalışma kuralını (`%APPDATA%` ve Windows Kayıt Defteri yasağı), Win32 Job Guard mekanizmasını, mevcut çalışan özellikleri (kuyruklu indirme vb.) ve `.github/workflows/build.yml` içindeki Node.js 24 action sürümlerini (`actions/checkout@v6`, `actions/setup-node@v6`, `actions/upload-artifact@v7`) koru.
5. **Paketleme Uyumu:** Yeni npm paketi eklersen `package.json` içinde `dependencies` altına ekle ve `electron-builder` paketlemesiyle (Windows `asar` / `asarUnpack` uyumu) sorun çıkarmadığını kontrol et.
6. **Hata Limiti:** Aynı hatada en fazla 2 kez deneme yap; çözülmüyorsa durup kök nedeni kullanıcıya raporla.
7. **Dokümantasyon Senkronizasyonu:** Bir faz veya özellik tamamlanıp kullanıcı test onayını verdiğinde, commit öncesinde `AGENTS.md` (dosya listesi değiştiyse) ve `ROADMAP.md` (ilgili maddeleri `[x]` yaparak) dosyalarını otomatik güncelle.
8. **Git Güvenliği:** Kullanıcı yerelde test edip açıkça onay vermeden ASLA `git commit` veya `git push` çalıştırma.
