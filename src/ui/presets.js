"use strict";

(function () {
  function svgToDataUrl(svgString) {
    const encoded = btoa(unescape(encodeURIComponent(svgString)));
    return `data:image/svg+xml;base64,${encoded}`;
  }

  const THEMES = [
    {
      id: "midnight",
      name: "Gece Yarısı",
      nameKey: "theme_midnight",
      swatches: ["#0d1017", "#141824", "#5b8cff"],
    },
    {
      id: "slate",
      name: "Yumuşak Arduvaz",
      nameKey: "theme_slate",
      swatches: ["#121418", "#1a1e25", "#6c9bd2"],
    },
    {
      id: "nordic",
      name: "Kuzey Sisi",
      nameKey: "theme_nordic",
      swatches: ["#151921", "#1e2430", "#78b4c4"],
    },
    {
      id: "espresso",
      name: "Gece Kahvesi",
      nameKey: "theme_espresso",
      swatches: ["#141210", "#1d1916", "#c99362"],
    },
    {
      id: "moss",
      name: "Adaçayı Gecesi",
      nameKey: "theme_moss",
      swatches: ["#111614", "#19211e", "#6fb596"],
    },
    {
      id: "obsidian",
      name: "Obsidyen & Kehribar",
      nameKey: "theme_obsidian",
      swatches: ["#100e0d", "#191513", "#e29a3b"],
    },
    {
      id: "crimson",
      name: "Kızıl Kadife",
      nameKey: "theme_crimson",
      swatches: ["#120c10", "#1d1319", "#d94f70"],
    },
    {
      id: "emerald",
      name: "Siber Zümrüt",
      nameKey: "theme_emerald",
      swatches: ["#091111", "#101d1c", "#20c997"],
    },
  ];

  const SOLID_TONES = [
    {
      id: "theme",
      name: "Tema Varsayılanı",
      nameKey: "tone_theme",
      swatch: "var(--bg)",
      css: "var(--bg)",
    },
    {
      id: "midnight-deep",
      name: "Gece Laciverti",
      nameKey: "tone_midnight",
      swatch: "linear-gradient(155deg, #0b1222 0%, #090c14 55%, #111b33 100%)",
      css: "radial-gradient(ellipse at 20% 10%, rgba(91,140,255,0.16), transparent 55%), linear-gradient(160deg, #0a1020 0%, #070a11 60%, #10182b 100%)",
    },
    {
      id: "obsidian-warm",
      name: "Sıcak Obsidyen",
      nameKey: "tone_obsidian",
      swatch: "linear-gradient(155deg, #1e1610 0%, #0e0c0a 60%, #241910 100%)",
      css: "radial-gradient(ellipse at 80% 15%, rgba(226,154,59,0.14), transparent 55%), linear-gradient(160deg, #17120e 0%, #0b0908 60%, #1d150f 100%)",
    },
    {
      id: "crimson-shadow",
      name: "Bordo Gölge",
      nameKey: "tone_crimson",
      swatch: "linear-gradient(155deg, #241018 0%, #0d080b 60%, #2a121c 100%)",
      css: "radial-gradient(ellipse at 75% 15%, rgba(217,79,112,0.15), transparent 55%), linear-gradient(160deg, #1c0e15 0%, #0a0608 60%, #231018 100%)",
    },
    {
      id: "emerald-forest",
      name: "Zümrüt Derinlik",
      nameKey: "tone_emerald",
      swatch: "linear-gradient(155deg, #0c211f 0%, #070e0e 60%, #102925 100%)",
      css: "radial-gradient(ellipse at 25% 15%, rgba(32,201,151,0.14), transparent 55%), linear-gradient(160deg, #0a1917 0%, #060b0b 60%, #0d211d 100%)",
    },
    {
      id: "graphite-smoke",
      name: "Füme Grafit",
      nameKey: "tone_graphite",
      swatch: "linear-gradient(155deg, #1c2028 0%, #0d0f13 60%, #222731 100%)",
      css: "radial-gradient(ellipse at 50% 0%, rgba(160,174,192,0.12), transparent 60%), linear-gradient(160deg, #161920 0%, #0b0d10 60%, #1c2028 100%)",
    },
  ];

  // 832x1216 dikey portre oraninda 2 stilize SVG avatar (Erkek & Kadin)
  const SVG_AVATARS = [
    {
      id: "svg_male",
      name: "Erkek Karakter",
      nameKey: "avatar_male",
      gender: "male",
      svg: `<svg xmlns="http://www.w3.org/2000/svg" width="832" height="1216" viewBox="0 0 832 1216">
  <defs>
    <linearGradient id="mBg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#141d34"/>
      <stop offset="52%" stop-color="#0d1220"/>
      <stop offset="100%" stop-color="#192848"/>
    </linearGradient>
    <radialGradient id="mGlow" cx="50%" cy="30%" r="45%">
      <stop offset="0%" stop-color="#5b8cff" stop-opacity="0.45"/>
      <stop offset="60%" stop-color="#3b5fc2" stop-opacity="0.14"/>
      <stop offset="100%" stop-color="#0d1220" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="mCoat" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#222e4d"/>
      <stop offset="100%" stop-color="#111729"/>
    </linearGradient>
    <linearGradient id="mSkin" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#e2bfa6"/>
      <stop offset="100%" stop-color="#c49a80"/>
    </linearGradient>
    <linearGradient id="mHair" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#2c354c"/>
      <stop offset="100%" stop-color="#141926"/>
    </linearGradient>
  </defs>
  <rect width="832" height="1216" fill="url(#mBg)"/>
  <circle cx="416" cy="360" r="340" fill="url(#mGlow)"/>
  <circle cx="416" cy="340" r="245" fill="none" stroke="#7aa4ff" stroke-opacity="0.18" stroke-width="2"/>
  <path d="M90 1216 C100 940 165 760 285 690 L416 742 L547 690 C667 760 732 940 742 1216 Z" fill="url(#mCoat)"/>
  <path d="M285 690 L372 950 L416 865 L460 950 L547 690 L495 668 L416 742 L337 668 Z" fill="#18223a"/>
  <path d="M352 676 L416 840 L480 676 L456 662 L416 730 L376 662 Z" fill="#3a4b73" fill-opacity="0.45"/>
  <path d="M366 530 L466 530 L478 680 C442 710 390 710 354 680 Z" fill="url(#mSkin)"/>
  <path d="M364 530 L468 530 L470 595 C442 622 390 622 362 595 Z" fill="#a87d65" fill-opacity="0.35"/>
  <ellipse cx="295" cy="395" rx="22" ry="38" fill="#d1aa90"/>
  <ellipse cx="537" cy="395" rx="22" ry="38" fill="#c79e83"/>
  <path d="M300 350 C300 220 352 178 416 178 C480 178 532 220 532 350 C532 465 486 565 416 582 C346 565 300 465 300 350 Z" fill="url(#mSkin)"/>
  <path d="M416 178 C480 178 532 220 532 350 C532 465 486 565 416 582 L416 178 Z" fill="#0d1424" fill-opacity="0.1"/>
  <path d="M294 358 C286 245 330 156 420 148 C508 140 554 218 544 356 C530 296 510 250 472 226 C428 242 368 258 320 278 C306 306 302 332 294 358 Z" fill="url(#mHair)"/>
  <path d="M312 246 C362 214 432 210 490 232" fill="none" stroke="#6d8be0" stroke-opacity="0.28" stroke-width="6" stroke-linecap="round"/>
  <path d="M332 204 C382 178 450 176 498 198" fill="none" stroke="#8fb4ff" stroke-opacity="0.22" stroke-width="4" stroke-linecap="round"/>
  <path d="M342 362 C356 352 380 350 398 358" fill="none" stroke="#222a3d" stroke-width="7" stroke-linecap="round"/>
  <path d="M434 358 C452 350 476 352 490 362" fill="none" stroke="#222a3d" stroke-width="7" stroke-linecap="round"/>
  <ellipse cx="370" cy="390" rx="16" ry="9" fill="#1e273d"/>
  <ellipse cx="462" cy="390" rx="16" ry="9" fill="#1e273d"/>
  <circle cx="374" cy="388" r="3" fill="#a8c5ff"/>
  <circle cx="466" cy="388" r="3" fill="#a8c5ff"/>
  <path d="M416 392 L410 456 C410 462 422 464 428 458" fill="none" stroke="#b0866c" stroke-width="4" stroke-linecap="round"/>
  <path d="M380 500 C404 514 428 514 452 500" fill="none" stroke="#9e6f5c" stroke-width="5" stroke-linecap="round"/>
  <path d="M126 1216 C140 990 185 832 285 745" fill="none" stroke="#7aa4ff" stroke-opacity="0.25" stroke-width="3"/>
  <path d="M706 1216 C692 990 647 832 547 745" fill="none" stroke="#7aa4ff" stroke-opacity="0.18" stroke-width="3"/>
  <circle cx="170" cy="210" r="2.5" fill="#9dbaff" fill-opacity="0.65"/>
  <circle cx="670" cy="180" r="2" fill="#9dbaff" fill-opacity="0.5"/>
  <circle cx="635" cy="490" r="2.5" fill="#9dbaff" fill-opacity="0.4"/>
  <circle cx="195" cy="540" r="2" fill="#9dbaff" fill-opacity="0.45"/>
</svg>`,
    },
    {
      id: "svg_female",
      name: "Kadın Karakter",
      nameKey: "avatar_female",
      gender: "female",
      svg: `<svg xmlns="http://www.w3.org/2000/svg" width="832" height="1216" viewBox="0 0 832 1216">
  <defs>
    <linearGradient id="fBg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#2a1626"/>
      <stop offset="52%" stop-color="#140e18"/>
      <stop offset="100%" stop-color="#261830"/>
    </linearGradient>
    <radialGradient id="fGlow" cx="50%" cy="30%" r="46%">
      <stop offset="0%" stop-color="#e47ca0" stop-opacity="0.42"/>
      <stop offset="60%" stop-color="#9b4d82" stop-opacity="0.14"/>
      <stop offset="100%" stop-color="#140e18" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="fHair" x1="0" y1="0" x2="0.8" y2="1">
      <stop offset="0%" stop-color="#3b2638"/>
      <stop offset="60%" stop-color="#211420"/>
      <stop offset="100%" stop-color="#130b14"/>
    </linearGradient>
    <linearGradient id="fSkin" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#f0cbb5"/>
      <stop offset="100%" stop-color="#d5a68e"/>
    </linearGradient>
    <linearGradient id="fDress" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#47233a"/>
      <stop offset="100%" stop-color="#1b0e18"/>
    </linearGradient>
  </defs>
  <rect width="832" height="1216" fill="url(#fBg)"/>
  <circle cx="416" cy="360" r="345" fill="url(#fGlow)"/>
  <circle cx="416" cy="342" r="245" fill="none" stroke="#f29cb9" stroke-opacity="0.2" stroke-width="2"/>
  <path d="M242 350 C235 190 315 132 416 132 C517 132 597 190 590 350 C596 520 622 690 612 850 C540 810 490 780 416 780 C342 780 292 810 220 850 C210 690 236 520 242 350 Z" fill="url(#fHair)"/>
  <path d="M126 1216 C140 945 196 778 308 712 L416 792 L524 712 C636 778 692 945 706 1216 Z" fill="url(#fDress)"/>
  <path d="M308 712 L416 838 L524 712 L488 688 L416 772 L344 688 Z" fill="#291423" fill-opacity="0.55"/>
  <path d="M378 525 L454 525 L466 704 C434 734 398 734 366 704 Z" fill="url(#fSkin)"/>
  <path d="M376 525 L456 525 L458 588 C432 612 400 612 374 588 Z" fill="#b9836d" fill-opacity="0.34"/>
  <path d="M366 672 Q416 710 466 672" fill="none" stroke="#f2b8cb" stroke-opacity="0.65" stroke-width="3"/>
  <circle cx="416" cy="698" r="5" fill="#f7c9da"/>
  <path d="M312 345 C312 226 358 184 416 184 C474 184 520 226 520 345 C520 456 476 552 416 566 C356 552 312 456 312 345 Z" fill="url(#fSkin)"/>
  <path d="M416 184 C474 184 520 226 520 345 C520 456 476 552 416 566 L416 184 Z" fill="#2b1422" fill-opacity="0.08"/>
  <ellipse cx="348" cy="442" rx="22" ry="11" fill="#e87a90" fill-opacity="0.22"/>
  <ellipse cx="484" cy="442" rx="22" ry="11" fill="#e87a90" fill-opacity="0.22"/>
  <path d="M292 348 C298 228 345 154 416 154 C487 154 534 228 540 348 C504 282 470 242 426 226 C380 248 336 286 292 348 Z" fill="url(#fHair)"/>
  <path d="M318 226 C366 190 442 184 494 214" fill="none" stroke="#e48cae" stroke-opacity="0.32" stroke-width="5" stroke-linecap="round"/>
  <path d="M268 410 C276 540 264 660 250 755" fill="none" stroke="#f0a2be" stroke-opacity="0.16" stroke-width="3" stroke-linecap="round"/>
  <path d="M564 410 C556 540 568 660 582 755" fill="none" stroke="#f0a2be" stroke-opacity="0.16" stroke-width="3" stroke-linecap="round"/>
  <path d="M344 354 C360 342 384 342 400 352" fill="none" stroke="#301e2b" stroke-width="5" stroke-linecap="round"/>
  <path d="M432 352 C448 342 472 342 488 354" fill="none" stroke="#301e2b" stroke-width="5" stroke-linecap="round"/>
  <ellipse cx="372" cy="388" rx="17" ry="10" fill="#2b1926"/>
  <ellipse cx="460" cy="388" rx="17" ry="10" fill="#2b1926"/>
  <circle cx="377" cy="385" r="3.5" fill="#ffd6e5"/>
  <circle cx="465" cy="385" r="3.5" fill="#ffd6e5"/>
  <path d="M416 392 L412 446 C412 452 420 454 424 449" fill="none" stroke="#c3917b" stroke-width="3.5" stroke-linecap="round"/>
  <path d="M388 492 C406 507 426 507 444 492" fill="none" stroke="#c45c76" stroke-width="5" stroke-linecap="round"/>
  <path d="M394 492 C408 486 424 486 438 492" fill="none" stroke="#d8758e" stroke-width="2.5" stroke-linecap="round"/>
  <circle cx="176" cy="220" r="2.5" fill="#f7b7cd" fill-opacity="0.65"/>
  <circle cx="662" cy="195" r="2" fill="#f7b7cd" fill-opacity="0.5"/>
  <circle cx="650" cy="520" r="2.5" fill="#f7b7cd" fill-opacity="0.4"/>
  <circle cx="185" cy="510" r="2" fill="#f7b7cd" fill-opacity="0.45"/>
</svg>`,
    },
  ];

  // 16:9 oraninda 2 adet cevrimdisi atmosferik SVG sahne
  const SVG_BACKGROUNDS = [
    {
      id: "svg_starfield",
      name: "Gece Nebula",
      nameKey: "bg_starfield",
      svg: `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900" viewBox="0 0 1600 900">
  <defs>
    <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#050814"/>
      <stop offset="52%" stop-color="#0f1730"/>
      <stop offset="100%" stop-color="#192140"/>
    </linearGradient>
    <radialGradient id="neb1" cx="28%" cy="32%" r="42%">
      <stop offset="0%" stop-color="#5b8cff" stop-opacity="0.34"/>
      <stop offset="55%" stop-color="#3b4d9b" stop-opacity="0.14"/>
      <stop offset="100%" stop-color="#0f1730" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="neb2" cx="76%" cy="28%" r="36%">
      <stop offset="0%" stop-color="#a855f7" stop-opacity="0.28"/>
      <stop offset="60%" stop-color="#4c1d95" stop-opacity="0.1"/>
      <stop offset="100%" stop-color="#0f1730" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="moonGlow" cx="70%" cy="24%" r="16%">
      <stop offset="0%" stop-color="#dbeafe" stop-opacity="0.45"/>
      <stop offset="40%" stop-color="#93c5fd" stop-opacity="0.14"/>
      <stop offset="100%" stop-color="#0f1730" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="1600" height="900" fill="url(#sky)"/>
  <rect width="1600" height="900" fill="url(#neb1)"/>
  <rect width="1600" height="900" fill="url(#neb2)"/>
  <rect width="1600" height="900" fill="url(#moonGlow)"/>
  <g fill="#e2e8f0">
    <circle cx="110" cy="120" r="1.4" opacity="0.7"/><circle cx="240" cy="80" r="2" opacity="0.9"/>
    <circle cx="380" cy="180" r="1.2" opacity="0.6"/><circle cx="490" cy="95" r="1.8" opacity="0.85"/>
    <circle cx="620" cy="210" r="1.2" opacity="0.55"/><circle cx="760" cy="110" r="2.1" opacity="0.9"/>
    <circle cx="880" cy="190" r="1.3" opacity="0.65"/><circle cx="990" cy="70" r="1.5" opacity="0.75"/>
    <circle cx="1220" cy="110" r="1.8" opacity="0.8"/><circle cx="1360" cy="170" r="1.4" opacity="0.7"/>
    <circle cx="1490" cy="90" r="2" opacity="0.9"/><circle cx="1520" cy="270" r="1.3" opacity="0.6"/>
    <circle cx="170" cy="290" r="1.5" opacity="0.65"/><circle cx="310" cy="340" r="1.1" opacity="0.5"/>
    <circle cx="540" cy="310" r="1.6" opacity="0.75"/><circle cx="700" cy="360" r="1.2" opacity="0.5"/>
    <circle cx="950" cy="300" r="1.5" opacity="0.65"/><circle cx="1290" cy="320" r="1.2" opacity="0.6"/>
    <circle cx="1430" cy="370" r="1.7" opacity="0.7"/><circle cx="440" cy="430" r="1.1" opacity="0.45"/>
    <circle cx="830" cy="410" r="1.4" opacity="0.55"/><circle cx="1160" cy="390" r="1.1" opacity="0.5"/>
  </g>
  <circle cx="1120" cy="215" r="56" fill="#e2eeff" opacity="0.9"/>
  <circle cx="1142" cy="200" r="50" fill="#131a33"/>
  <path d="M0 640 L210 535 L420 605 L650 510 L890 595 L1140 500 L1380 585 L1600 520 L1600 900 L0 900 Z" fill="#11182c" opacity="0.82"/>
  <path d="M0 710 L270 615 L520 675 L790 590 L1060 670 L1310 600 L1600 665 L1600 900 L0 900 Z" fill="#0b101e" opacity="0.94"/>
  <path d="M0 785 Q400 735 820 790 T1600 770 L1600 900 L0 900 Z" fill="#070a12"/>
</svg>`,
    },
    {
      id: "svg_night_city",
      name: "Loş Şehir",
      nameKey: "bg_night_city",
      svg: `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900" viewBox="0 0 1600 900">
  <defs>
    <linearGradient id="cSky" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#09080f"/>
      <stop offset="48%" stop-color="#191626"/>
      <stop offset="100%" stop-color="#2c1d28"/>
    </linearGradient>
    <radialGradient id="cHorizon" cx="50%" cy="68%" r="55%">
      <stop offset="0%" stop-color="#e29a3b" stop-opacity="0.22"/>
      <stop offset="55%" stop-color="#d94f70" stop-opacity="0.1"/>
      <stop offset="100%" stop-color="#191626" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="cWater" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#18121f"/>
      <stop offset="100%" stop-color="#07060b"/>
    </linearGradient>
  </defs>
  <rect width="1600" height="900" fill="url(#cSky)"/>
  <rect width="1600" height="900" fill="url(#cHorizon)"/>
  <circle cx="800" cy="480" r="88" fill="#f7d5a8" opacity="0.22"/>
  <circle cx="800" cy="480" r="52" fill="#f7dec0" opacity="0.78"/>
  <g fill="#12101a">
    <rect x="0" y="470" width="110" height="230"/><rect x="120" y="420" width="85" height="280"/>
    <rect x="220" y="510" width="120" height="190"/><rect x="355" y="350" width="95" height="350"/>
    <rect x="465" y="460" width="110" height="240"/><rect x="590" y="395" width="75" height="305"/>
    <rect x="680" y="520" width="100" height="180"/><rect x="860" y="505" width="90" height="195"/>
    <rect x="970" y="365" width="105" height="335"/><rect x="1090" y="455" width="90" height="245"/>
    <rect x="1195" y="330" width="110" height="370"/><rect x="1320" y="435" width="95" height="265"/>
    <rect x="1430" y="485" width="80" height="215"/><rect x="1520" y="410" width="80" height="290"/>
  </g>
  <g fill="#0a090f">
    <rect x="45" y="520" width="95" height="180"/><rect x="275" y="455" width="88" height="245"/>
    <rect x="520" y="495" width="95" height="205"/><rect x="1030" y="475" width="88" height="225"/>
    <rect x="1250" y="495" width="100" height="205"/><rect x="1475" y="515" width="95" height="185"/>
  </g>
  <g fill="#f3b868" opacity="0.65">
    <rect x="140" y="450" width="8" height="12"/><rect x="162" y="450" width="8" height="12"/>
    <rect x="140" y="486" width="8" height="12"/><rect x="162" y="522" width="8" height="12"/>
    <rect x="375" y="390" width="9" height="14"/><rect x="405" y="390" width="9" height="14"/>
    <rect x="375" y="430" width="9" height="14"/><rect x="405" y="470" width="9" height="14"/>
    <rect x="405" y="510" width="9" height="14"/><rect x="610" y="430" width="8" height="12"/>
    <rect x="610" y="470" width="8" height="12"/><rect x="995" y="400" width="9" height="14"/>
    <rect x="1025" y="435" width="9" height="14"/><rect x="995" y="470" width="9" height="14"/>
    <rect x="1218" y="370" width="10" height="14"/><rect x="1248" y="370" width="10" height="14"/>
    <rect x="1218" y="415" width="10" height="14"/><rect x="1248" y="455" width="10" height="14"/>
    <rect x="1342" y="470" width="8" height="12"/><rect x="1370" y="505" width="8" height="12"/>
    <rect x="1540" y="450" width="8" height="12"/><rect x="1564" y="485" width="8" height="12"/>
  </g>
  <rect x="0" y="700" width="1600" height="200" fill="url(#cWater)"/>
  <g fill="#f5c98a" opacity="0.24">
    <rect x="740" y="718" width="120" height="4" rx="2"/>
    <rect x="710" y="736" width="180" height="5" rx="2.5"/>
    <rect x="755" y="758" width="90" height="4" rx="2"/>
    <rect x="728" y="782" width="144" height="5" rx="2.5"/>
    <rect x="770" y="810" width="60" height="3" rx="1.5"/>
  </g>
</svg>`,
    },
  ];

  const avatarDataUrlCache = new Map();
  const bgDataUrlCache = new Map();

  function getSvgAvatarDataUrl(id) {
    if (avatarDataUrlCache.has(id)) return avatarDataUrlCache.get(id);
    const found = SVG_AVATARS.find((a) => a.id === id);
    if (!found) return "";
    const url = svgToDataUrl(found.svg);
    avatarDataUrlCache.set(id, url);
    return url;
  }

  function getSvgBackgroundDataUrl(id) {
    if (bgDataUrlCache.has(id)) return bgDataUrlCache.get(id);
    const found = SVG_BACKGROUNDS.find((b) => b.id === id);
    if (!found) return "";
    const url = svgToDataUrl(found.svg);
    bgDataUrlCache.set(id, url);
    return url;
  }

  function getSolidToneCss(toneId) {
    const found = SOLID_TONES.find((t) => t.id === toneId);
    return found ? found.css : "var(--bg)";
  }

  window.HeystPresets = {
    THEMES,
    SOLID_TONES,
    SVG_AVATARS,
    SVG_BACKGROUNDS,
    svgToDataUrl,
    getSvgAvatarDataUrl,
    getSvgBackgroundDataUrl,
    getSolidToneCss,
  };
})();
