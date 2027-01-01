# HeyST Studio — Yol Haritası (Roadmap)

## Faz 1 — Çekirdek & Modern Sohbet Kabuğu `[x]` Tamamlandı
- [x] Electron + gömülü RTX CUDA `llama-server`, özel üst başlık çubuğu, doğrudan SSE streaming, temel sohbet/karakter yönetimi, kuyruklu HF indirme, Win32 Job Guard.

## Faz 2 — Roleplay Motoru & Çeviri `[x]` Tamamlandı
- [x] ST V2/V3 `.png`/`.json` kart ve Lorebook uyumu, çoklu Persona, Author's Note, sohbet dallandırma, Online + Yerel 0 VRAM CPU çeviri, toast bildirim düzeltmesi.

## Faz 3 — Model Profilleri, Önerilen Modeller & Yedekleme `[x]` Tamamlandı
- [x] Model Yöneticisi'ne RTX VRAM'a (8 GB / 12 GB / 16+ GB) göre **Önerilen Modeller** sekmesi eklenmesi (uyum rozetleriyle doğrudan indirme).
- [x] Dosya imzalı (boyut + hızlı başlık özeti) model bazlı ayar profilleri (`-c`, `-ngl`, KV cache, Flash Attention, örnekleme ayarları) + RTX VRAM'a göre tek tık "Önerilen Ayarları Uygula".
- [x] Modüler `.stbak` yedekleme ve geri yükleme ekranı (1: Uygulama & çeviri ayarları, 2: Model profilleri, 3: Karakterler, avatarlar & sohbetler, 4: Personalar & Lorebook; geri yükleme öncesi `backups/` altına otomatik güvenlik kopyası).
- [x] Faz 2'de eklenen paketlerin (`@huggingface/transformers` / `onnxruntime-node` vb.) `electron-builder` Windows `asarUnpack` ve `build.yml` ile hatasız paketlendiğinin doğrulanması.

## Faz 4 — Modern Roleplay Arayüzü, Görsel Kişiselleştirme & Etkileşimli Kadraj `[x]` Tamamlandı
- [x] 4 modern koyu tema paleti (*Gece Yarısı*, *Obsidyen & Kehribar*, *Kızıl Kadife*, *Siber Zümrüt*), tutarlı satır içi SVG ikon seti ve geliştirilmiş roleplay tipografisi (`config.json` altında taşınabilir `appearance` ayarları).
- [x] Atmosferik sohbet sahnesi, 3 sohbet düzeni (*Modern Akış*, *Balon*, *Roman / Hikaye*), hover-reveal mesaj araç çubuğu, yüzen yazma alanı, görsel bağlam doluluk çubuğu ve tek tık Odak (Zen) Modu.
- [x] Karakter Vitrini (büyük `832×1216` portreli, etiketli, aramalı galeri görünümü) + tarih gruplu/aramalı sol panel ve hızlı aktif Persona kartı.
- [x] Kullanıcı (Persona) ve Karakter için hazır yerleşik avatar galerisi (optimize WebP + Erkek/Kadın SVG) + harici görsel yükleme + HTML5 Canvas tabanlı fare ile sürükle/yakınlaştır (`1:1` daire) kadraj düzenleyici.
- [x] Genel ve karaktere özel Roleplay sahne arka planı (6 düz/tonlu koyu tema, karakter ambiyansı, optimize WebP + 2 SVG hazır sahne, `data/backgrounds/` altına harici yükleme + `.stbak` yedekleme uyumu) ve `16:9` önizleme üzerinde fare ile odak/zoom/opaklık/bulanıklık ayarlayıcı.

## Faz 5 — Hazır Roleplay Kütüphanesi & Optimize Hikaye Paketleri `[x]` Tamamlandı
- [x] 10 adet SFW, yerel 8B–24B modellere optimize edilmiş çift dilli (**TR + EN**) hazır Roleplay paketi (`src/roleplay-packs.js`).
- [x] Karakter Vitrini içinde **Hazır Roleplay Paketleri** sekmesi (kategori filtresi, arama, önizleme modalı, `TR`/`EN` geçişi, tekil `packinst_*` sohbet başlatma ve "Karakterlerime Kopyala").
- [x] Çeviri modu aktifken `EN` paketlerde önceden hazırlanmış Türkçe açılış çevirisi + tek tık `Orijinal / Çeviri` geçişi ve karaktere özel başlangıç `Author's Note` aktarımı.
- [x] İki katmanlı görsel eşleştirici/özelleştirici (`src/roleplay-pack-visuals.json` + `data/pack-visual-overrides.json` + sıfırlama + `.stbak` yedeği), "Anlatıcı" kaldırma, boş başlangıç sahnesi, sol panel `5×2` Son 10 Karakter gridi + Hızlı Kart ve tüm sohbet geçmişi (`✕` ile kalıcı silme).
- [x] Faz 5 sonu kullanıcı görsel eşleştirmesi (`src/roleplay-pack-visuals.json`): **10/10 tamamlandı** (`102` avatar ve `43` sahne arka planı 3 haneli WebP setiyle eşleştirildi).

## Faz 6 — Çevrimdışı Kurulum (`Setup.exe`), `Uninstall.exe` & Otomatik Güncelleyici `[x]` Tamamlandı
- [x] Gömülü RTX CUDA motorunu içeren, sıfır Kayıt Defteri ve `%APPDATA%` dışı `HeyST-Studio-Setup.exe` kurulum sihirbazı (kullanıcı dizin seçimi, RTX kontrolü, masaüstü `.lnk` kısayolu, `data/` ve `backups/` için `attrib +I`).
- [x] Verileri koru / her şeyi sil seçenekli ve masaüstü kısayolunu temizleyen `Uninstall.exe`.
- [x] `RidvanTurgut/HeyST-Studio` GitHub Releases üzerinden açılışta arka plan sürüm kontrolü ve Discord tarzı yeşil güncelleme bildirimi (`data/`, `models/`, `backups/` korunarak güvenli güncelleme).

## Faz 7 — Hata Avı & Kararlılık `[x]` Tamamlandı
- [x] **Bağlam Taşması (Context Overflow) Koruması:** Uzun sohbetlerde token sayısı `ctxSize` sınırına yaklaştığında sistem mesajı, Lorebook ve `Author's Note` korunarak eski mesajların akıllıca pencereye alınması (sliding window).
- [x] **Çeviri & Akış Kenar Durumları:** Çeviri modu açıkken hızlı yeniden üretme (swipe), iptal etme (`Durdur`) ve dallandırma (branch) senaryolarının denetlenip sağlamlaştırılması.
- [x] **Kurulum, Kaldırma & Hata Kurtarma:** `C:\Program Files\HeyST-Studio` altında `Uninstall.exe` (UAC/klasör temizliği) ve güncelleyici kenar durumlarının testi; VRAM dolması veya bozuk GGUF durumlarında anlaşılır Türkçe uyarı ve tek tık çözüm önerisi.
- [x] **Çekirdek Kod Taraması:** `src/ui/app.js`, `src/llm-host.js`, `src/store.js` ve `src/translator.js` üzerinde sessiz hata/sızıntı noktalarının taranıp giderilmesi.

## Faz 8 — Roleplay Kalitesi & Kullanım İyileştirmeleri `[x]` Tamamlandı
- [x] **Modern RP Örnekleyicileri (Samplers):** `DRY` (tekrar önleme) ve `Presence / Frequency Penalty` ayarlarının eklenmesi ve model profilleriyle uyumu.
- [x] **Uzun Süreli Hafıza / Sahne Özeti:** Uzun sohbetlerde önceki olayların kısa özetini tutan hafıza kutusu (manuel + tek tık otomatik özetleme).
- [x] **Dışa Aktarma, Arama & Kısayollar:** Sohbeti `.md` / `.txt` / `.json` olarak dışa aktarma, sohbet içi mesaj arama ve klavye kısayolları (`Ctrl+K`, `Ctrl+N`).
- [x] **GGUF Metadata Görünümü:** Model yöneticisinde yerel GGUF kartlarında mimari, şablon durumu (`Jinja` / `Sablonsuz`) ve bağlam bilgisinin gösterilmesi.

## Faz 9 — İleri Özellikler `[ ]` Devam Ediyor
- [x] **Grup Sohbeti (Çoklu Karakter — Deneysel):** Aynı sahnede 2–4 karakterin doğal/akıllı yönlendirme, zincirleme çoklu yanıt (`smart` / `one` / `all`), grup kök sistem promptu + lazy karakter özeti ve hazır karakterlerden doğrudan grup kurulumuyla konuşması.
- [x] **11 Dilli Global Arayüz, Akıllı Sohbet Dili & Çok Dilli Kurulum/Kaldırma (`v0.2.0` / `v0.2.1`):** `tr`, `en`, `de`, `es`, `fr`, `it`, `pt`, `ru`, `zh-CN`, `ja`, `ko` için paylaşımlı UMD yerelleştirme (800 anahtar), 7 çift yönlü yerel çeviri modeli (`en↔tr/de/es/fr/it/ru/zh`) + otomatik çevrimiçi → yerel yedekleme, `Other (Online)` geniş dil desteği, saf EN motor bağlamı (`enCache` + `modelEn`), UAC sonrası dil koruyan BOM'suz `heyst-setup.cs` ve 11 dilli `heyst-uninstall.cs`.
- [x] **Dil Aktarımı, Varsayılan `User`, Tam Yerelleştirme & Arka Plan Izgarası İyileştirmeleri:** `heyst-setup.cs` → `config.json` BOM'suz UTF-8 aktarımı (`--lang-changed` ve `loadConfig` BOM temizliği), varsayılan kullanıcı/persona adının tüm projede `User` yapılması, `rerenderAllLocalizedUi` düzeltmesi (`renderAppState`), kalan tüm UI/backend/kurulum metinlerinin 11 dile taşınması ve `.bg-preset-grid` yüksekliğinin (`360px` / modallarda 3 sütun `440px`) büyütülmesi.
- [x] **Dalga 1 Kararlılık, Çeviri Koruması & Roleplay Tipografi İyileştirmeleri:** Eksik `crypto` import'u, `renderQueueBox`, erken `streamChat` hata yayını, Gemma grup/continue ardışık `user` tur koruması, `modelEnUpdates` önbellek eşitlemesi, `deleteCharacter` grup sohbeti koruma, `translator.js` `auto→en` fallback düzeltmesi, `updater.js` yönlendirme/bütünlük sağlamlaştırması, `#updateModal`/`.chat-char-text`/`var(--panel)` CSS düzeltmeleri, mesaj düzenleme/abort/yarış durumu/kısayol düzeltmeleri; `protectedNames` ile kullanıcı/karakter adı çeviri koruması, `stripLeakedMetaNotes()` ile meta-not/OOC sızıntı engeli, gelişmiş `formatRoleplayText()` ayrıştırıcısı, 11 dilli biçimlendirme rehberi baloncuğu, 4 yeni göz yormayan tema paleti (toplam 8, *Gece Yarısı* ilk ve varsayılan) ve özelleştirilebilir `appearance.textColors` (11 dil × 815 anahtar).
- [x] **Dalga 2 — Native Kurulum/Kaldırma (`heyst-setup.cs`, `heyst-uninstall.cs`, `st-job-guard.cs`), Paketleme & CI Düzeltmeleri:** `Uninstall.exe` kendi kendini silme yarış durumu ve klasör güvenlik doğrulaması, `package.json` `extraResources` (`st-job-guard.exe` filtresi), UAC sonrası de-elevate başlatma, `ExtractEntryWithRetry` `UnauthorizedAccessException` ve sessiz güncelleme UAC desteği, `WriteInitialLanguageConfig` JSON güvenliği, `DetectGpuAsync` düzeltmeleri, WinForms çok dilli metin/buton boyutları, `st-job-guard.cs` Win32 hata/thread güvenliği, `build-setup.js` runtime klasör hariç tutma ve `build.yml` `tar.exe` / `cudart` / prerelease kontrolleri.
- [x] **Dalga 3 — Yerelleştirme Tamamlama & Düşük Öncelikli İyileştirmeler:** `tr.js` (`ui_0139` HTML entity), `en.js` hatalı çeviriler (`resetBtn`, `ui_0180`, `js_0059`, `js_0083`, `js_0098`/`0099`, `ui_0296`, `ctx_trimmed`, `%{v0}`), `es`/`it`/`ru`/`ko` bozuk klasör yolları, kalan sabit kodlanmış metinler ve `rerenderAllLocalizedUi` eksikleri; `index.html` 16 hatalı `/` input etiketi, `card-io.js` `iTXt`/BOM temizliği, `recommended-models.js` parçalı GGUF koruması, `store.js` `branchChat` `NaN` koruması, `logs.html` 2 sn yenileme/seçim düzeltmesi ve grup sohbeti arama / karakter düzenleyici renk önizleme iyileştirmeleri.
- [x] **Yeni Sohbet Karakter Seçici, Yerelleştirilmiş/Düzenlenebilir Sohbet Başlıkları & Arayüz Düzeltmeleri (`v0.2.3`):** Grup Sohbeti ve Yeni Sohbet modallarında hazır paket dairesel avatar kadrajı (`renderPackCircleAvatar` + `.mini-avatar img` `object-fit: cover`), aktif sohbet silindiğinde ana ekrana dönüş (`rawQuery` `ReferenceError` düzeltmesi + `syncChatEmptyState` temizliği), uygulama diline uygun otomatik sohbet/grup/dal başlıkları (`store.js` + `main.js`), sol panelde satır içi sohbet başlığı düzenleme (`renameChat` IPC + kalem/çift tıklama) ve `#newChatModal` karakter seçme ekranı (11 dil × 826 anahtar).
- [x] **Çoklu Motor Seçeneği (CUDA / Vulkan / CPU):** İzole `engine/{cuda,vulkan,cpu}` motor yapısı, `nvidia-smi` + `llama-server --list-devices` ile NVIDIA/AMD/Intel çoklu donanım ve ayrık GPU VRAM algılama, `runtime.engineBackend` (`auto`/`cuda`/`vulkan`/`cpu`) seçicisi, CPU modunda dinamik `RAM Boşalt` etiketi ve 7B+ performans uyarısı, backend değişiminde otomatik bellek boşaltıp yeniden yükleme, 11 dilli yerelleştirme (845 anahtar) ve `build.yml` / `heyst-setup.cs` üçlü motor paketleme desteği.
- [x] **Grup Sohbeti Akış & Hız Optimizasyonu (Aşama 1) + Başlık Çubuğu İyileştirmeleri:** Sabit KV cache önekli grup sistem promptu (`cache_prompt: true`), çeviriyi bekletmeyen anlık grup zincirleme (`translateCompletedMessageBg` + `saveChatSerialized`), tek model üzerinde 0 ek VRAM ile **Aynı Anda Paralel Yanıt (Deneysel)** modu (`parallelReplies`, `activeRequests` havuzu), başlık çubuğunda renk kodlu tıklanabilir backend rozeti (`#backendPill`), yükleme sırasında gizlenen durdurma butonu, etkin motor değişmediğinde gereksiz yeniden yükleme engeli ve güncelleme sırasında eski düz motor DLL temizliği (11 dil × 848 anahtar).
- [ ] **Grup Sohbetinde Çoklu Model / Çoklu Backend Desteği (Aşama 2 — Deneysel):** Grup sohbetlerinde birden fazla `llama-server` örneğini (aynı GPU'da 2+ küçük model veya farklı GPU/backend havuzları) ayrı portlarda paralel yöneterek karakter başına farklı model/backend atama.
- [ ] **CPU Yönetmen (Director) Modeli (Aşama 3 — Deneysel):** 0 VRAM, hafif CPU modeli (`0.5B–1.5B`) ile akıllı grup konuşmacı yönlendirmesi ve arka planda sıfır gecikmeli otomatik sahne hafızası/özeti.
- [ ] **İsteğe Bağlı Seslendirme (TTS):** Karakter yanıtlarını yerel/hafif motorla sesli dinleme.
