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

## Faz 4 — Modern Roleplay Arayüzü, Görsel Kişiselleştirme & Etkileşimli Kadraj `[ ]` Bekliyor
- [ ] 4 modern koyu tema paleti (*Gece Yarısı*, *Obsidyen & Kehribar*, *Kızıl Kadife*, *Siber Zümrüt*), tutarlı satır içi SVG ikon seti ve geliştirilmiş roleplay tipografisi (`config.json` altında taşınabilir `appearance` ayarları).
- [ ] Atmosferik sohbet sahnesi, 3 sohbet düzeni (*Modern Akış*, *Balon*, *Roman / Hikaye*), hover-reveal mesaj araç çubuğu, yüzen yazma alanı, görsel bağlam doluluk çubuğu ve tek tık Odak (Zen) Modu.
- [ ] Karakter Vitrini (büyük portreli, etiketli, aramalı galeri görünümü) + tarih gruplu/aramalı sol panel ve hızlı aktif Persona kartı.
- [ ] Kullanıcı (Persona) ve Karakter için hazır yerleşik avatar galerisi + harici görsel yükleme + HTML5 Canvas tabanlı fare ile sürükle/yakınlaştır (`1:1`) kadraj düzenleyici.
- [ ] Genel ve karaktere özel Roleplay sahne arka planı (karakter ambiyansı, 8 hazır çevrimdışı sahne, `data/backgrounds/` altına harici yükleme + `.stbak` yedekleme uyumu) ve `16:9` önizleme üzerinde fare ile odak/zoom/opaklık/bulanıklık ayarlayıcı.

## Faz 5 — Çevrimdışı Kurulum (`Setup.exe`), `Uninstall.exe` & Otomatik Güncelleyici `[ ]` Bekliyor
- [ ] Gömülü RTX CUDA motorunu içeren, sıfır Kayıt Defteri ve `%APPDATA%` dışı `HeyST-Studio-Setup.exe` kurulum sihirbazı (kullanıcı dizin seçimi, RTX kontrolü, masaüstü `.lnk` kısayolu, `data/` ve `backups/` için `attrib +I`).
- [ ] Verileri koru / her şeyi sil seçenekli ve masaüstü kısayolunu temizleyen `Uninstall.exe`.
- [ ] `RidvanTurgut/HeyST-Studio` GitHub Releases üzerinden açılışta arka plan sürüm kontrolü ve Discord tarzı yeşil güncelleme bildirimi (`data/`, `models/`, `backups/` korunarak güvenli güncelleme).
