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
