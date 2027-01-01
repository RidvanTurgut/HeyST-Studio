# HeyST Studio — Yol Haritası (Roadmap)

> Tamamlanan Faz 1–8 ve Faz 9'un biten aşamaları için [ROADMAP_ARCHIVE.md](ROADMAP_ARCHIVE.md) dosyasına bakınız.

## Aktif Görev — Faz 9
- [ ] **CPU Yönetmen (Director) Modeli (Aşama 3 — Deneysel — Planlandı, Uygulama Bekliyor):**
  - **Yapılandırma (`src/config.js`):** `config.director` (`enabled: false`, `modelPath`, `threads: 4`, `routeGroupSpeakers: true`, `autoSummarize: true`, `summarizeEvery: 10`, `sceneCue: true`).
  - **Ayrı 0 VRAM CPU Slotu (`src/director.js`, `src/llm-host.js`, `src/main.js`, `src/preload.js`):** Mevcut çoklu slot `supervisor.js` + Win32 Job Guard üzerinde ayrı `slotId: "director"` (`--device none -ngl 0 -c 2048 -np 1 -t <threads>`, ayrı port ve `data/logs/llama-director.log`).
  - **3 Hata/Zaman Aşımı Korumalı Görev:** (1) Son 4 mesaj + kısa karakter rolleriyle akıllı grup konuşmacı yönlendirmesi (4.5 sn timeout → anlık kural tabanlı fallback), (2) her *N* mesajda arka planda sıfır gecikmeli otomatik sahne özeti (manuel *Otomatik Özetle* de yönetmen hazırsa onu kullanır), (3) yanıt sonrası arka planda 1 cümlelik sahne/tempo devamlılık ipucu.
  - **Önerilen Hafif Modeller (`src/recommended-models.js`):** `Qwen 2.5 1.5B Instruct` (`Q4_K_M`, ~1.1 GB — *Önerilen/Dengeli*), `Qwen 2.5 0.5B Instruct` (`Q4_K_M`, ~0.4 GB — *Ultra Hafif*), `Llama 3.2 1B Instruct` (`Q4_K_M`, ~0.8 GB — *Hızlı/EN Odaklı*). Yerelde olanlar tek tıkla seçilecek, olmayanlar kuyruklu indiriciye eklenecek; 3 GB üstü modelde sarı performans uyarısı gösterilecek.
  - **Ayar Önerisi, Arayüz & Yerelleştirme:** Fiziksel CPU çekirdeği, toplam RAM ve seçili model boyutuna göre tek tık *"CPU & RAM İçin Önerilen Yönetmen Ayarlarını Uygula"* hesaplayıcısı; sağ çekmece **Ayarlar → CPU YÖNETMEN MODELİ `[Deneysel]`** bölümü (durum rozeti, Başlat/Durdur, model & öneri kartları, görev seçenekleri) ve 11 dilli yerelleştirme.

## Sıradaki Adım
- [ ] **İsteğe Bağlı Seslendirme (TTS):** Karakter yanıtlarını yerel/hafif motorla sesli dinleme.
