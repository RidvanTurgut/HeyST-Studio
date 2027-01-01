# HeyST Studio — Yol Haritası (Roadmap)

> Tamamlanan Faz 1–8 ve Faz 9'un biten aşamaları için [ROADMAP_ARCHIVE.md](ROADMAP_ARCHIVE.md) dosyasına bakınız.

## Tamamlanan Faz 9 Aşaması
- [x] **CPU Yönetmen (Director) Modeli (Aşama 3 — Deneysel — Tamamlandı):**
  - `src/config.js` (`config.director`), `src/paths.js` (`llama-director.log`), `src/store.js` (`directorSceneCue`, `directorLastSummaryCount`), `src/director.js` (yönlendirme, arka plan özet, sahne ipucu, donanım önerisi), ayrı 0 VRAM CPU slotu (`src/llm-host.js`), önerilen 3 hafif model (`src/recommended-models.js`), IPC/preload, ayarlar arayüzü, log sekmesi ve 11 dilli yerelleştirme tamamlandı.
  - İndirme kuyruğu yerinde (in-place) ilerleme güncellemesi ile aktif indirme sürerken diğer modellerin sıraya alınması düzeltildi.
  - **Son İyileştirmeler:** Üst çubukta `Ana` ve `Yönetmen` durum göstergeleri, Ayarlar içinde ana model seçici/önerilen kartlar, Yönetmen `smart` modda 2 konuşmacı garantisi & tekel (anti-monopoly) koruması, sade `Aynı Anda Paralel Yanıt` etiketi ve yenilenen güncelleme penceresi (`RELEASE_NOTES.md` + özellik kartları) tamamlandı.
  - **Bellek & Grup Kararlılığı (`v0.3.2`):** GPU modunda `--load-mode none` ile ~6.5–7.5 GB RAM tasarrufu, ayarlanabilir ve sade dilli `Aynı Anda Yanıt Kapasitesi` (`runtime.parallelSlots`, varsayılan `1`), donanım/model bazlı öneri, grup modalında dinamik 2–4 karakter paralel kapasite uyarısı/senkronu, ana motor yenilenirken Yönetmen slotunun korunması ve ünvan atlayan (`Dr.`, `Inspector`, `Komiser` vb.) karakter adı eşleştirmesi tamamlandı.
  - **Gelişmiş V2 Karakter Kartı Alanları & Post-History Yerleşimi:** Karakter modalında açılır-kapanır `Gelişmiş Kart Alanları` bölümü (`alternate_greetings`, `mes_example`, `post_history_instructions`, `creator_notes`), `tagline`/`creator_notes` ayrımı, destekleyen modellerde `post_history_instructions`'ın otomatik sohbet sonuna eklenmesi ve katı/tanınmayan şablonlar için ayarlanabilir sona-enjekte anahtarı (`sampling.forcePostHistoryAtEnd`) + 11 dil desteği tamamlandı.

## Aktif / Sıradaki Adım
- [ ] **İsteğe Bağlı Seslendirme (TTS):** Karakter yanıtlarını yerel/hafif motorla sesli dinleme.
