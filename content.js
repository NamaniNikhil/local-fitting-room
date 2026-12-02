'use strict';

// Local Virtual Try-On — in-page fitting room.
//
// A floating fitting-room widget with a session budget: float pane, glass
// header, dashed drag pill, "session is up" card, server-error card,
// save/compare rail, powered-by footer. There is no camera and no video
// stream. Your saved still photo is the person, and every try-on returns one
// rendered still image.
//
// Nothing here opens a camera, records a stream, or talks to any origin other
// than the extension's own service worker.

(() => {
  if (window.top !== window) return;
  if (!/^https?:$/.test(location.protocol)) return;
  if (window.__ltryonMounted) return;
  window.__ltryonMounted = true;

  const CFG = {
    SESSION_MAX_IMAGES: 5,
    SESSION_INACTIVITY_SECONDS: 60,
    DETECT_MIN_AREA: 200 * 200,
    PICK_MIN_AREA: 120 * 120,
    GARMENT_MAX_BYTES: 12 * 1024 * 1024,
    HISTORY_LIMIT: 25,
  };

  const STORE_KEYS = { open: '_ltryon_open', history: 'ltryon_history' };

  // Loaded before this script by the manifest. Both are optional so a missing
  // module degrades to the local defaults instead of throwing at boot.
  const policy = window.__ltryon?.session || null;
  const gateApi = window.__ltryon?.gate || null;

  const state = {
    open: false,
    mode: 'empty', // empty | ready | working | result
    garmentRef: null,
    garmentLabel: '',
    garmentCategory: null,
    garmentGender: null,
    results: [],
    used: 0,
    error: null,
    errorCode: null,
    errorTerminal: false,
    ended: false,
    endedReason: null,
    deadline: 0,
    generation: 0,
    busySince: 0,
    lastActivity: Date.now(),
    personPhoto: null,
    comparing: false,
    picking: false,
    // Set when the visitor closes the pane or clears the garment, so the page's
    // own re-renders cannot re-open it on the next mutation.
    userCleared: false,
    lastTriedHash: null,
  };

  let host;
  let shadow;
  let elapsedTimer = 0;
  let idleTimer = 0;
  let dismissedFor = '';
  let restoreAttempted = false;
  // url -> dHash. A miss is cached as `null` so a page of thumbnails cannot
  // stampede the service worker with the same request.
  const hashCache = new Map();

  // ── DOM ────────────────────────────────────────────────────────────────────

  const CSS = `
    :host { all: initial; }
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
    /* Author rules outrank the UA's [hidden] rule; restore it explicitly or
       display:flex/block below would keep hidden nodes on screen. */
    [hidden] { display: none !important; }

    .pill, .panel, .picker { pointer-events: auto; }

    .pill {
      position: fixed; left: 18px; bottom: 20px;
      display: flex; align-items: center; gap: 9px;
      padding: 11px 16px; border: 0; border-radius: 999px;
      background: #1a1a1a; color: #fff; cursor: pointer;
      font: 500 12px/1 -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
      letter-spacing: 0.10em; text-transform: uppercase;
      box-shadow: 0 10px 30px rgba(0,0,0,0.26), 0 1px 3px rgba(0,0,0,0.16);
      transition: background 0.18s cubic-bezier(0.2, 0.7, 0.2, 1),
                  transform 0.18s cubic-bezier(0.2, 0.7, 0.2, 1);
    }
    .pill:hover { background: #2b2b2b; transform: translateY(-1px); }
    .pill[data-drop='1'] { outline: 2px dashed #10b981; outline-offset: 3px; }
    .pill svg { width: 14px; height: 14px; flex: none; }

    .panel {
      position: fixed; left: 18px; top: 50%;
      transform: translateY(-50%);
      width: min(420px, calc(100vw - 36px));
      height: min(660px, calc(100vh - 40px));
      display: flex; flex-direction: column;
      background: #fff; border-radius: 18px; overflow: hidden;
      box-shadow: 0 28px 72px rgba(0,0,0,0.28), 0 2px 10px rgba(0,0,0,0.08),
                  0 0 0 1px rgba(0,0,0,0.05);
      animation: panel-in 0.26s cubic-bezier(0.2, 0.7, 0.2, 1);
    }
    @keyframes panel-in {
      from { opacity: 0; transform: translateY(-50%) scale(0.985); }
    }

    /* Header — 54px glass bar, same height and type as the shipped widget. */
    .head {
      position: relative; flex: none; height: 54px;
      display: flex; align-items: center; justify-content: center;
      background: rgba(255,255,255,0.92);
      border-bottom: 1px solid rgba(0,0,0,0.07);
    }
    .wordmark { font-size: 15px; font-weight: 600; letter-spacing: 0.02em; color: rgba(0,0,0,0.82); }
    .wordmark .sub {
      font-size: 13px; font-weight: 500; color: rgba(0,0,0,0.50);
      margin-left: 6px; letter-spacing: 0.01em;
    }
    .close {
      position: absolute; right: 8px; top: 50%; transform: translateY(-50%);
      width: 30px; height: 30px; border: 0; border-radius: 8px; background: none;
      color: rgba(0,0,0,0.45); font: 400 20px/1 -apple-system, sans-serif;
      cursor: pointer; display: flex; align-items: center; justify-content: center;
    }
    .close:hover { background: rgba(0,0,0,0.06); color: #1a1a1a; }

    /* ── Stage — the image area that replaces the two video layers ── */
    .stage { position: relative; flex: 1 1 auto; min-height: 0; background: #f7f6f5; overflow: hidden; }
    .stage[data-drag='1'] { box-shadow: inset 0 0 0 2px #10b981; }

    .empty {
      position: absolute; inset: 0;
      display: flex; flex-direction: column;
      align-items: center; justify-content: center;
      gap: 0; padding: 24px 26px; text-align: center;
    }
    .eyebrow {
      font-size: 10px; font-weight: 400; letter-spacing: 0.20em;
      text-transform: uppercase; color: rgba(0,0,0,0.45); margin-bottom: 10px;
    }
    .empty h2 {
      font-size: 21px; font-weight: 300; letter-spacing: 0.05em;
      text-transform: uppercase; color: #1a1a1a; line-height: 1.15;
    }
    .empty p.sub {
      margin-top: 8px; font-size: 12px; line-height: 1.5; color: rgba(0,0,0,0.5);
      max-width: 260px;
    }

    /* The dashed drag pill, lifted from the shipped widget's bottom zone. */
    .drop-pill {
      position: relative; margin-top: 18px;
      display: flex; align-items: center; justify-content: center; gap: 10px;
      padding: 14px 18px; border-radius: 12px;
      border: 1.5px dashed rgba(0,0,0,0.26);
      background: rgba(0,0,0,0.03);
      font-size: 14px; font-weight: 500; color: rgba(0,0,0,0.72);
      white-space: nowrap;
    }
    .drop-pill svg { width: 16px; height: 16px; color: rgba(0,0,0,0.45); }

    .links { margin-top: 14px; display: flex; align-items: center; gap: 10px; }
    .links .sep { width: 1px; height: 12px; background: rgba(0,0,0,0.18); }
    .link {
      border: 0; background: none; padding: 0; cursor: pointer;
      font: 400 12px/1.4 -apple-system, sans-serif; color: rgba(0,0,0,0.55);
      text-decoration: underline; text-underline-offset: 2px;
    }
    .link:hover { color: rgba(0,0,0,0.85); }

    .preview, .result { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
    .preview { object-fit: contain; background: #f7f6f5; padding: 16px; }
    .result { object-fit: contain; background: #0d0d0d; animation: reveal 0.26s cubic-bezier(0.2, 0.7, 0.2, 1); }
    @keyframes reveal { from { opacity: 0; } }

    .tag {
      position: absolute; left: 12px; top: 12px; z-index: 4;
      padding: 5px 10px; border-radius: 999px; background: rgba(20,20,20,0.55); color: #fff;
      backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px);
      font-size: 9px; letter-spacing: 0.14em; text-transform: uppercase;
    }

    /* Recap grid — the replacement for the post-session video replay. */
    .grid {
      position: absolute; inset: 0; z-index: 3; padding: 12px;
      display: grid; grid-template-columns: repeat(2, 1fr); gap: 8px;
      overflow: auto; background: #f7f6f5;
    }
    .grid img { width: 100%; aspect-ratio: 3 / 4; object-fit: cover; display: block; background: #ddd; border-radius: 10px; }
    .grid p {
      grid-column: 1 / -1; font-size: 10px; letter-spacing: 0.14em;
      text-transform: uppercase; color: rgba(0,0,0,0.45); text-align: center;
      padding: 4px 0 8px;
    }

    /* Shimmer + spinner over the stage, as in the shipped loading state. */
    .shimmer { position: absolute; inset: 0; z-index: 5; pointer-events: none; overflow: hidden; }
    .shimmer i {
      position: absolute; inset: 0; display: block;
      background: rgba(255,255,255,0.45);
      -webkit-mask: linear-gradient(-60deg, transparent 30%, #fff 50%, transparent 70%) right/350% 100%;
      mask: linear-gradient(-60deg, transparent 30%, #fff 50%, transparent 70%) right/350% 100%;
      animation: shimmer 2.5s linear infinite;
    }
    .shimmer i + i {
      background: rgba(255,255,255,0.28);
      -webkit-mask: linear-gradient(-40deg, transparent 35%, #fff 50%, transparent 65%) right/450% 100%;
      mask: linear-gradient(-40deg, transparent 35%, #fff 50%, transparent 65%) right/450% 100%;
      animation-duration: 3.5s; animation-delay: 1.1s;
    }
    @keyframes shimmer { to { mask-position: left center; -webkit-mask-position: left center; } }

    .working {
      position: absolute; inset: 0; z-index: 6;
      display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px;
      background: rgba(12,12,12,0.42);
      backdrop-filter: blur(2px); -webkit-backdrop-filter: blur(2px);
    }
    .working p { font-size: 12px; color: rgba(255,255,255,0.92); letter-spacing: 0.04em; }
    .working .elapsed { font-size: 10px; letter-spacing: 0.14em; color: rgba(255,255,255,0.55); }
    .spinner {
      width: 30px; height: 30px; border-radius: 50%;
      border: 3px solid rgba(255,255,255,0.22); border-top-color: rgba(255,255,255,0.9);
      animation: spin 0.8s linear infinite;
    }
    @keyframes spin { to { transform: rotate(360deg); } }

    /* ── Bottom bar ── */
    .bar {
      flex: none; border-top: 1px solid rgba(0,0,0,0.07);
      background: #fff; padding: 11px 12px 10px;
      display: flex; flex-direction: column; gap: 8px;
    }
    @property --angle { syntax: '<angle>'; initial-value: 0deg; inherits: false; }
    @keyframes beam { to { --angle: 360deg; } }
    .cta {
      position: relative; width: 100%; padding: 13px 12px;
      border: 0; border-radius: 12px; background: #1a1a1a; color: #fff;
      font: 500 12px/1 -apple-system, sans-serif;
      letter-spacing: 0.16em; text-transform: uppercase;
      cursor: pointer; transition: background 0.15s;
    }
    .cta::before {
      content: ''; position: absolute; inset: -1px; padding: 1.5px; border-radius: 13px;
      background: conic-gradient(from var(--angle),
        transparent 0%, transparent 62%, rgba(255,255,255,0.35) 74%,
        rgba(255,255,255,0.95) 84%, rgba(255,255,255,0.35) 94%, transparent 100%);
      -webkit-mask: linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0);
      -webkit-mask-composite: xor; mask-composite: exclude;
      animation: beam 2.5s linear infinite; pointer-events: none;
    }
    .cta:hover { background: #2a2a2a; }
    .cta:disabled { opacity: 0.32; cursor: not-allowed; }
    .cta:disabled::before { animation: none; opacity: 0; }

    .rail { display: flex; gap: 6px; }
    .ghost {
      flex: 1; padding: 8px 6px; border: 1px solid rgba(0,0,0,0.16);
      border-radius: 9px; background: none; cursor: pointer;
      font: 400 10px/1 -apple-system, sans-serif; letter-spacing: 0.12em;
      text-transform: uppercase; color: rgba(0,0,0,0.62);
      transition: background 0.15s, color 0.15s, border-color 0.15s;
    }
    .ghost:hover { background: rgba(0,0,0,0.05); color: rgba(0,0,0,0.88); border-color: rgba(0,0,0,0.32); }
    .ghost[data-on='1'] { background: #1a1a1a; color: #fff; border-color: #1a1a1a; }

    /* Countdown — "1 min per garment", as the shipped widget promises. */
    .clock {
      display: flex; align-items: center; justify-content: center; gap: 6px;
      font-size: 10px; letter-spacing: 0.12em; text-transform: uppercase;
      color: rgba(0,0,0,0.42);
    }
    .clock b {
      font-variant-numeric: tabular-nums; font-weight: 500;
      min-width: 34px; text-align: center; padding: 2px 7px; border-radius: 999px;
      background: rgba(0,0,0,0.05); color: rgba(0,0,0,0.62); letter-spacing: 0.04em;
    }
    .clock[data-warn='1'] { color: #b45309; }
    .clock[data-warn='1'] b { background: rgba(180,83,9,0.12); color: #b45309; }

    .counter {
      font-size: 10px; letter-spacing: 0.12em; text-transform: uppercase;
      color: rgba(0,0,0,0.42); text-align: center;
    }
    .counter[data-warn='1'] { color: #b45309; }

    .foot {
      flex: none; padding: 0 0 8px; text-align: center;
      font-size: 10px; letter-spacing: 0.05em; color: rgba(0,0,0,0.34);
    }
    .foot b { font-weight: 500; color: rgba(0,0,0,0.45); }

    /* ── Card — error / session-end, floating over the stage ── */
    .card {
      position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%);
      z-index: 30; width: calc(100% - 36px); max-width: 300px;
      background: #f7f6f5; padding: 22px 20px 18px; border-radius: 18px;
      box-shadow: 0 18px 48px rgba(0,0,0,0.24), 0 0 0 1px rgba(0,0,0,0.04);
      display: flex; flex-direction: column;
    }
    .card-title {
      font-size: 15px; font-weight: 400; letter-spacing: 0.05em;
      text-transform: uppercase; color: #1a1a1a; line-height: 1.3;
      padding-right: 18px;
    }
    .card-sub { margin-top: 8px; font-size: 12px; line-height: 1.5; color: rgba(0,0,0,0.55); }
    .card-actions { margin-top: 16px; display: flex; flex-direction: column; gap: 8px; }
    .card-btn {
      width: 100%; padding: 11px 14px; border: 1px solid rgba(0,0,0,0.18);
      border-radius: 10px; background: none; cursor: pointer;
      font: 400 11px/1 -apple-system, sans-serif; letter-spacing: 0.12em;
      text-transform: uppercase; color: rgba(0,0,0,0.62);
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    }
    .card-btn:hover { background: rgba(0,0,0,0.05); color: rgba(0,0,0,0.88); }
    .card-btn:first-child { background: #1a1a1a; color: #fff; border: 0; font-weight: 500; }
    .card-btn:first-child:hover { background: #333; }
    .card-btn:disabled { opacity: 0.35; cursor: not-allowed; }
    .card-x {
      position: absolute; right: 10px; top: 10px; width: 26px; height: 26px;
      border: 0; background: none; cursor: pointer;
      color: rgba(0,0,0,0.3); font: 400 17px/1 -apple-system, sans-serif;
    }
    .card-x:hover { color: rgba(0,0,0,0.7); }

    /* ── Page-image picker ── */
    .picker { position: fixed; inset: 0; z-index: 2147483646; background: rgba(10,10,10,0.42); }
    .picker-hint {
      position: absolute; left: 50%; top: 18px; transform: translateX(-50%);
      display: flex; align-items: center; gap: 12px;
      padding: 10px 14px; background: #fff; box-shadow: 0 8px 30px rgba(0,0,0,0.28);
      border-radius: 12px;
      font: 500 11px/1 -apple-system, sans-serif; letter-spacing: 0.08em;
      text-transform: uppercase; color: rgba(0,0,0,0.72); white-space: nowrap;
    }
    .picker-hint button {
      border: 0; background: none; cursor: pointer; padding: 0;
      font: 500 11px/1 -apple-system, sans-serif; letter-spacing: 0.08em;
      text-transform: uppercase; color: #b91c1c;
    }
    .pick-target {
      position: absolute; border: 2px solid #10b981; border-radius: 10px; background: rgba(16,185,129,0.14);
      cursor: crosshair;
    }
    .pick-target:hover { background: rgba(16,185,129,0.30); }

    .file-input { display: none; }
  `;

  const TEMPLATE = `
    <button class="pill" id="launcher" type="button" title="Open the fitting room">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <path d="M4 4h16v16H4z" /><path d="M4 16l4-4 4 4 3-3 5 5" />
      </svg>
      <span>Try on locally</span>
    </button>

    <section class="panel" id="panel" hidden>
      <header class="head">
        <span class="wordmark">Local<span class="sub">Fitting Room</span></span>
        <button class="close" id="close" type="button" aria-label="Close">&#215;</button>
      </header>

      <div class="stage" id="stage">
        <div class="empty" id="empty">
          <p class="eyebrow">Virtual try-on</p>
          <h2>Image fitting room</h2>
          <p class="sub">Drop a product photo from this page, or pick one from the gallery below.</p>
          <div class="drop-pill">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M12 16V4" /><path d="M7 9l5-5 5 5" /><path d="M4 20h16" />
            </svg>
            <span>Drag a product image</span>
          </div>
          <div class="links">
            <button class="link" id="browse" type="button">Browse files</button>
            <span class="sep"></span>
            <button class="link" id="pick" type="button">Use image on page</button>
          </div>
        </div>

        <img class="preview" id="preview" alt="Selected garment" hidden />
        <span class="tag" id="tag" hidden>Garment</span>
        <img class="result" id="result" alt="Try-on result" hidden />
        <div class="grid" id="grid" hidden></div>

        <div class="shimmer" id="shimmer" hidden><i></i><i></i></div>
        <div class="working" id="working" hidden>
          <div class="spinner"></div>
          <p>Rendering your try-on</p>
          <p class="elapsed" id="elapsed">0s</p>
        </div>

        <div class="card" id="card" hidden>
          <p class="card-title" id="card-title"></p>
          <p class="card-sub" id="card-sub"></p>
          <div class="card-actions" id="card-actions"></div>
          <button class="card-x" id="card-x" type="button" aria-label="Dismiss">&#215;</button>
        </div>
      </div>

      <div class="bar">
        <button class="cta" id="primary" type="button">Choose a garment</button>
        <div class="rail">
          <button class="ghost" id="save" type="button" hidden>Save</button>
          <button class="ghost" id="compare" type="button" hidden>Compare</button>
          <button class="ghost" id="change" type="button" hidden>Change</button>
        </div>
        <div class="clock" id="clock" hidden title="One minute per garment. Drag another garment to restart the clock.">
          <span>Session</span><b id="clock-time">1:00</b>
        </div>
        <p class="counter" id="counter">5 of 5 left</p>
      </div>

      <footer class="foot">Powered by <b>your local server</b></footer>
      <input class="file-input" id="file" type="file" accept="image/*" />
    </section>

    <div class="picker" id="picker" hidden>
      <div class="picker-hint">
        <span>Click the garment image</span>
        <button type="button" id="pick-cancel">Cancel</button>
      </div>
    </div>
  `;

  // ── Utilities ──────────────────────────────────────────────────────────────

  const $ = (id) => shadow.getElementById(id);

  function absolutize(url) {
    try {
      return new URL(url, location.href).href;
    } catch {
      return null;
    }
  }

  function isDataUrl(value) {
    return typeof value === 'string' && value.startsWith('data:image/');
  }

  // Category and gender come from the ported gate module: twelve garment
  // families and gendered page signals, instead of the five-pattern list this
  // file used to carry inline. The gendered field is recorded for diagnostics;
  // the local server's request contract has no field for it.
  function classifyGarment() {
    if (!gateApi) return { category: null, gender: null };
    const meta = gateApi.detectGarmentMeta(gateApi.signalsFromPage(document));
    return { category: meta.category, gender: meta.gender };
  }

  // ── Garment discovery ──────────────────────────────────────────────────────

  function imageFromJsonLd() {
    for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
      let data;
      try {
        data = JSON.parse(script.textContent);
      } catch {
        continue;
      }
      const nodes = data?.['@graph'] ?? (Array.isArray(data) ? data : [data]);
      for (const node of nodes) {
        const types = [].concat(node?.['@type'] || []);
        if (!types.includes('Product') && !types.includes('ProductGroup')) continue;
        const image = node.image;
        const first = Array.isArray(image) ? image[0] : image;
        const url = typeof first === 'string' ? first : first?.url;
        if (url) return absolutize(url);
      }
    }
    return null;
  }

  function largestVisibleImage() {
    let best = null;
    let bestArea = 0;
    for (const img of document.querySelectorAll('img')) {
      const rect = img.getBoundingClientRect();
      const area = rect.width * rect.height;
      if (area < CFG.DETECT_MIN_AREA || area <= bestArea) continue;
      const src = img.currentSrc || img.src;
      if (!src || src.startsWith('data:')) continue;
      best = src;
      bestArea = area;
    }
    return best;
  }

  // `confident` gates auto-open: a lucky og:image is worth showing, a lucky
  // "largest image on the page" on a news site is not.
  function detectPageGarment() {
    const meta =
      document.querySelector('meta[property="og:image"]')?.content ||
      document.querySelector('meta[name="twitter:image"]')?.content;
    if (meta && absolutize(meta)) {
      return { ref: absolutize(meta), confident: true, label: 'Product image' };
    }

    const structured = imageFromJsonLd();
    if (structured) return { ref: structured, confident: true, label: 'Product image' };

    const itemprop = document.querySelector('[itemprop="image"]');
    const itempropSrc = itemprop?.currentSrc || itemprop?.src || itemprop?.content;
    if (itempropSrc && absolutize(itempropSrc)) {
      return { ref: absolutize(itempropSrc), confident: true, label: 'Product image' };
    }

    const fallback = largestVisibleImage();
    if (fallback) return { ref: absolutize(fallback), confident: false, label: 'Page image' };

    return null;
  }

  function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error('Could not read that image file.'));
      reader.readAsDataURL(file);
    });
  }

  // A drop can carry a file, a URL, or dragged HTML with an <img src> in it —
  // the last is what dragging a photo out of a product gallery provides.
  function garmentRefFromTransfer(transfer) {
    if (!transfer) return null;

    const file = transfer.files && transfer.files[0];
    if (file && file.type && file.type.startsWith('image/')) return file;

    const uri = (transfer.getData('text/uri-list') || transfer.getData('text/plain') || '')
      .split('\n')
      .map((line) => line.trim())
      .find((line) => line && !line.startsWith('#')) || '';
    if (/^https?:/i.test(uri)) return absolutize(uri);
    if (uri.startsWith('data:image/')) return uri;

    const html = transfer.getData('text/html') || '';
    const match = /<img[^>]+src=["']([^"']+)["']/i.exec(html);
    if (match) {
      const url = absolutize(match[1]);
      if (url) return url;
    }

    return null;
  }

  function describeTransfer(transfer) {
    if (!transfer) return 'types=[none]';
    const types = Array.from(transfer.types || []).join(',');
    return `types=[${types}] files=${transfer.files ? transfer.files.length : 0}`;
  }

  // ── Session ────────────────────────────────────────────────────────────────

  function remaining() {
    return Math.max(0, CFG.SESSION_MAX_IMAGES - state.used);
  }

  function touch() {
    state.lastActivity = Date.now();
    // Activity keeps the current garment's minute alive. Without this the pane
    // timed out mid-use, because only a new garment restarted the clock.
    if (state.deadline && !state.ended) {
      state.deadline = Date.now() + CFG.SESSION_INACTIVITY_SECONDS * 1000;
    }
  }

  function armClock() {
    state.deadline = Date.now() + CFG.SESSION_INACTIVITY_SECONDS * 1000;
  }

  function startSession() {
    state.generation += 1;
    state.ended = false;
    state.endedReason = null;
    state.used = 0;
    state.results = [];
    state.error = null;
    state.errorCode = null;
    state.errorTerminal = false;
    state.mode = state.garmentRef ? 'ready' : 'empty';
    if (state.garmentRef) armClock();
    else state.deadline = 0;
    startIdleWatch();
    render();
  }

  function endSession(reason) {
    state.ended = true;
    state.endedReason = reason || 'manual';
    state.mode = 'result';
    state.comparing = false;
    state.deadline = 0;
    render();
  }

  function startIdleWatch() {
    clearInterval(idleTimer);
    idleTimer = setInterval(() => {
      if (!state.open || state.ended || !state.deadline) return;
      const clock = policy
        ? policy.clockState(state.deadline, Date.now())
        : { armed: true, expired: Date.now() >= state.deadline, remainingMs: 0 };
      const el = $('clock-time');
      if (el && policy) el.textContent = policy.formatClock(clock.remainingMs);
      // The warn state has to live on the ticker too: render() only runs on
      // state changes, so the pill never turned amber while time ran out.
      const pill = $('clock');
      if (pill) pill.dataset.warn = clock.remainingMs <= 10000 ? '1' : '0';
      // A render in flight owns the moment; the budget is checked again after.
      if (state.mode === 'working') return;
      if (clock.expired) endSession('timeout');
    }, 250);
  }

  // ── Rendering ──────────────────────────────────────────────────────────────

  function render() {
    $('launcher').hidden = state.open;
    $('panel').hidden = !state.open;
    if (!state.open) {
      stopPicker();
      return;
    }

    const busy = state.mode === 'working';
    const hasResult = state.results.length > 0;
    const current = hasResult ? state.results[state.results.length - 1] : null;

    $('empty').hidden = Boolean(state.garmentRef) || state.ended;
    $('preview').hidden =
      state.ended || busy || state.mode !== 'ready' || !state.garmentRef;
    $('tag').hidden = $('preview').hidden;
    $('result').hidden = state.ended || !current || state.mode !== 'result';
    $('shimmer').hidden = !busy;
    $('working').hidden = !busy;

    if (!$('preview').hidden) {
      $('preview').src = state.garmentRef;
      $('tag').textContent = state.garmentLabel || 'Garment';
    }
    if (!$('result').hidden) {
      $('result').src = state.comparing && state.personPhoto ? state.personPhoto : current;
    }

    // Recap grid replaces the replay screen: one frame per try-on.
    const grid = $('grid');
    grid.hidden = !state.ended;
    if (state.ended) {
      grid.innerHTML = '';
      const label = document.createElement('p');
      label.textContent = `Your session \u00b7 ${state.results.length} try-on${state.results.length === 1 ? '' : 's'}`;
      grid.appendChild(label);
      for (const src of state.results) {
        const thumb = document.createElement('img');
        thumb.src = src;
        thumb.alt = 'Session try-on';
        grid.appendChild(thumb);
      }
    }

    const primary = $('primary');
    primary.disabled = busy || !state.garmentRef || state.ended;
    primary.textContent = busy
      ? 'Rendering\u2026'
      : state.mode === 'result'
        ? 'Try on again'
        : state.garmentRef
          ? 'Try on'
          : 'Choose a garment';

    $('save').hidden = !current || state.ended;
    $('compare').hidden = !current || state.ended || !state.personPhoto;
    $('compare').dataset.on = state.comparing ? '1' : '0';
    $('compare').textContent = state.comparing ? 'Showing you' : 'Compare';
    $('change').hidden = !state.garmentRef || busy || state.ended;

    // Countdown pill: visible only while a garment is loaded and the session is
    // live, which is the whole promise of "1 min per garment".
    const clock = $('clock');
    const clockValue = policy && state.deadline
      ? policy.clockState(state.deadline, Date.now())
      : null;
    clock.hidden = state.ended || !clockValue || !clockValue.armed;
    if (!clock.hidden) {
      $('clock-time').textContent = policy.formatClock(clockValue.remainingMs);
      clock.dataset.warn = clockValue.remainingMs <= 10000 ? '1' : '0';
    }

    const counter = $('counter');
    counter.textContent = state.ended
      ? 'Session ended'
      : `${remaining()} of ${CFG.SESSION_MAX_IMAGES} left`;
    counter.dataset.warn = !state.ended && remaining() <= 1 ? '1' : '0';

    renderCard();
  }

  function renderCard() {
    const card = $('card');
    const actions = $('card-actions');

    let spec = null;
    if (state.error) {
      const clearError = () => {
        state.error = null;
        state.errorCode = null;
        state.errorTerminal = false;
        render();
      };
      // A terminal cause cannot be retried: the visitor has to bring a
      // different image, so the retry slot becomes "change image".
      spec = {
        title: state.error.title,
        sub: state.error.sub,
        buttons: state.errorTerminal
          ? [
              { label: 'Change image', onClick: () => { clearError(); clearGarment(); } },
              { label: 'Close', onClick: clearError },
            ]
          : [
              { label: state.error.action || 'Try again', onClick: () => retryFromError() },
              { label: 'Close', onClick: clearError },
            ],
      };
    } else if (state.ended) {
      const ended = policy
        ? policy.sessionEndedSpec({
            reason: state.endedReason,
            used: state.results.length,
            max: CFG.SESSION_MAX_IMAGES,
            seconds: CFG.SESSION_INACTIVITY_SECONDS,
          })
        : {
            title: 'Your session is up.',
            sub: `${state.results.length} of ${CFG.SESSION_MAX_IMAGES} try-ons used.`,
          };
      spec = {
        title: ended.title,
        sub: ended.sub,
        buttons: [
          { label: 'Start again', onClick: () => startSession() },
          {
            label: 'Save all',
            disabled: !state.results.length,
            onClick: () => saveAll(),
          },
        ],
      };
    }

    card.hidden = !spec;
    if (!spec) return;

    $('card-title').textContent = spec.title;
    $('card-sub').textContent = spec.sub;
    actions.innerHTML = '';
    for (const button of spec.buttons) {
      const node = document.createElement('button');
      node.type = 'button';
      node.className = 'card-btn';
      node.textContent = button.label;
      node.disabled = Boolean(button.disabled);
      node.addEventListener('click', button.onClick);
      actions.appendChild(node);
    }
  }

  function retryFromError() {
    state.error = null;
    const code = state.errorCode;
    state.errorCode = null;
    if (code === 'NO_PERSON') {
      chrome.runtime.sendMessage({ type: 'OPEN_SETUP' }).catch(() => {});
      return;
    }
    if (state.garmentRef && !state.ended) {
      runTryOn();
      return;
    }
    render();
  }

  // ── Actions ────────────────────────────────────────────────────────────────

  function setGarment(ref, label, meta) {
    state.garmentRef = ref;
    state.garmentLabel = label || 'Garment';
    state.garmentCategory = meta?.category ?? null;
    state.garmentGender = meta?.gender ?? null;
    state.error = null;
    state.errorCode = null;
    state.errorTerminal = false;
    state.comparing = false;
    state.userCleared = false;
    if (!state.ended) {
      state.mode = state.results.length ? 'result' : 'ready';
    }
    // A new garment restarts the minute, exactly as the shipped copy promises.
    armClock();
    touch();
    startIdleWatch();
    render();
  }

  function clearGarment() {
    state.garmentRef = null;
    state.garmentLabel = '';
    state.garmentCategory = null;
    state.garmentGender = null;
    state.deadline = 0;
    state.comparing = false;
    state.userCleared = true;
    state.mode = state.results.length ? 'result' : 'empty';
    touch();
    render();
  }

  async function acceptTransfer(transfer, source) {
    const ref = garmentRefFromTransfer(transfer);
    if (!ref) {
      state.error = {
        title: "We couldn't read that",
        sub: `That drop carried no image (${describeTransfer(transfer)}). Drag a product photo, or use "Use image on page".`,
        action: 'Choose a file',
      };
      state.errorCode = 'GARMENT';
      state.errorTerminal = false;
      render();
      return;
    }

    if (ref instanceof File) {
      if (ref.size > CFG.GARMENT_MAX_BYTES) {
        state.error = {
          title: 'That image is too large',
          sub: 'Pick an image under 12 MB.',
          action: 'Choose a file',
        };
        state.errorCode = 'GARMENT';
      state.errorTerminal = false;
        render();
        return;
      }
      try {
        setGarment(await readFileAsDataUrl(ref), ref.name || 'Dropped image');
      } catch (err) {
        state.error = { title: "We couldn't read that", sub: String(err?.message || err) };
        state.errorCode = 'GARMENT';
      state.errorTerminal = false;
        render();
      }
      return;
    }

    setGarment(ref, source === 'page' ? 'Page image' : 'Dropped image');
  }

  async function runTryOn() {
    if (!state.garmentRef || state.mode === 'working') return;

    const generation = state.generation;
    state.error = null;
    state.errorCode = null;
    state.errorTerminal = false;
    state.mode = 'working';
    state.busySince = Date.now();
    state.comparing = false;
    render();

    clearInterval(elapsedTimer);
    elapsedTimer = setInterval(() => {
      const el = $('elapsed');
      if (el) el.textContent = `${Math.round((Date.now() - state.busySince) / 1000)}s`;
    }, 500);

    let response;
    try {
      response = await chrome.runtime.sendMessage({
        type: 'TRYON',
        garmentRef: state.garmentRef,
        category: state.garmentCategory || classifyGarment().category,
      });
    } catch (err) {
      response = { ok: false, code: 'NO_SERVER', error: String(err?.message || err) };
    }

    clearInterval(elapsedTimer);
    // A reply for a session that was restarted in the meantime must not repaint
    // the pane or spend a try-on from the new budget.
    if (generation !== state.generation) {
      if (state.mode === 'working') {
        state.mode = state.results.length ? 'result' : 'ready';
        render();
      }
      return;
    }
    startIdleWatch();
    touch();

    if (response?.ok && response.image) {
      state.results.push(response.image);
      state.used += 1;
      state.mode = 'result';
      state.error = null;
      state.lastTriedHash = hashOf(state.garmentRef);
      saveHistory(state.garmentRef);
      if (state.used >= CFG.SESSION_MAX_IMAGES) {
        render();
        endSession('limit');
        return;
      }
    } else {
      const mapped = mapError(response);
      state.error = mapped;
      state.errorTerminal = Boolean(mapped.terminal);
      state.errorCode = response?.code || null;
      state.mode = state.results.length ? 'result' : 'ready';
    }

    render();
  }

  function mapError(response) {
    const detail = response?.error || '';
    if (policy) return policy.errorSpec(response?.code || 'SERVER', detail);
    return {
      title: "We couldn't process that",
      sub: detail || 'Unknown error.',
      action: 'Try again',
      terminal: false,
    };
  }

  function saveCurrent() {
    const current = state.results[state.results.length - 1];
    if (!current) return;
    download(current, `try-on-${state.results.length}.png`);
  }

  function saveAll() {
    state.results.forEach((src, i) => {
      setTimeout(() => download(src, `try-on-session-${i + 1}.png`), i * 400);
    });
  }

  function download(src, filename) {
    const link = document.createElement('a');
    link.href = src;
    link.download = filename;
    link.style.display = 'none';
    shadow.appendChild(link);
    link.click();
    link.remove();
  }

  // ── Page-image picker ──────────────────────────────────────────────────────

  function startPicker() {
    const picker = $('picker');
    picker.hidden = false;
    state.picking = true;

    for (const node of picker.querySelectorAll('.pick-target')) node.remove();

    const viewport = { w: window.innerWidth, h: window.innerHeight };
    const seen = new Set();

    for (const img of document.querySelectorAll('img')) {
      const rect = img.getBoundingClientRect();
      if (rect.width * rect.height < CFG.PICK_MIN_AREA) continue;
      if (rect.bottom < 0 || rect.right < 0) continue;
      if (rect.top > viewport.h || rect.left > viewport.w) continue;
      const src = img.currentSrc || img.src;
      if (!src || src.startsWith('data:') || seen.has(src)) continue;
      seen.add(src);

      const target = document.createElement('button');
      target.type = 'button';
      target.className = 'pick-target';
      target.style.cssText = `left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;height:${rect.height}px;`;
      target.title = 'Use this image as the garment';
      target.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        stopPicker();
        setGarment(absolutize(src) || src, 'Page image');
      });
      picker.appendChild(target);
    }

    picker.addEventListener('click', onPickerBackground);
    document.addEventListener('keydown', onPickerKey, true);
  }

  function onPickerBackground(event) {
    if (event.target === $('picker')) stopPicker();
  }

  function onPickerKey(event) {
    if (event.key === 'Escape') stopPicker();
  }

  function stopPicker() {
    if (!state.picking) return;
    state.picking = false;
    const picker = $('picker');
    picker.hidden = true;
    picker.removeEventListener('click', onPickerBackground);
    for (const node of picker.querySelectorAll('.pick-target')) node.remove();
    document.removeEventListener('keydown', onPickerKey, true);
  }

  // ── Persistence ────────────────────────────────────────────────────────────
  // Open/closed survives a reload within the tab (sessionStorage) and the last
  // garment per host is remembered across visits (chrome.storage.local), so the
  // pane comes back the way it was left instead of resetting to the empty state.

  function persistOpen(isOpen) {
    try {
      window.sessionStorage.setItem(STORE_KEYS.open, isOpen ? '1' : '0');
    } catch {
      // Private mode or storage disabled: persistence is best-effort.
    }
  }

  function readOpenFlag() {
    try {
      return window.sessionStorage.getItem(STORE_KEYS.open) || '';
    } catch {
      return '';
    }
  }

  // dHash lookups are answered by the service worker. The first call for a URL
  // returns null and caches the eventual answer, so a miss never blocks render.
  function hashOf(url) {
    if (!url || isDataUrl(url)) return null;
    if (hashCache.has(url)) return hashCache.get(url);
    hashCache.set(url, null);
    try {
      chrome.runtime
        .sendMessage({ type: 'HASH_IMAGE', url })
        .then((result) => {
          if (result?.hash) hashCache.set(url, result.hash);
        })
        .catch(() => {});
    } catch {
      // Worker asleep or context invalidated.
    }
    return null;
  }

  function saveHistory(garmentUrl) {
    if (!garmentUrl || isDataUrl(garmentUrl)) return;
    try {
      chrome.storage.local.get(STORE_KEYS.history, (value) => {
        const list = Array.isArray(value?.[STORE_KEYS.history]) ? value[STORE_KEYS.history] : [];
        list.push({
          garment_url: garmentUrl.slice(0, 2048),
          product_url: location.href.slice(0, 2048),
          hostname: location.hostname,
          ts: Date.now(),
        });
        chrome.storage.local.set({ [STORE_KEYS.history]: list.slice(-CFG.HISTORY_LIMIT) });
      });
    } catch {
      // Best-effort.
    }
  }

  function restoreLastGarment() {
    if (restoreAttempted) return;
    restoreAttempted = true;
    if (readOpenFlag() !== '1') return;
    try {
      chrome.storage.local.get(STORE_KEYS.history, (value) => {
        const list = Array.isArray(value?.[STORE_KEYS.history]) ? value[STORE_KEYS.history] : [];
        const last = list.filter((row) => row?.hostname === location.hostname).pop();
        if (!last?.garment_url) return;
        if (state.garmentRef || state.userCleared) return;
        setGarment(last.garment_url, 'Last garment');
      });
    } catch {
      // Best-effort.
    }
  }

  // ── Wiring ─────────────────────────────────────────────────────────────────

  function mount() {
    host = document.createElement('div');
    host.id = '__ltryon_host';
    host.style.cssText =
      'all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none;display:block;';
    // Closed, not open: the pane shows the visitor's saved photo while
    // comparing, and an open root let any page script read it straight out of
    // `getElementById('__ltryon_host').shadowRoot`. The closure keeps its own
    // reference, so every `$()` call in this file still works unchanged.
    shadow = host.attachShadow({ mode: 'closed' });

    const style = document.createElement('style');
    style.textContent = CSS;
    shadow.appendChild(style);

    const wrap = document.createElement('div');
    wrap.innerHTML = TEMPLATE;
    while (wrap.firstChild) shadow.appendChild(wrap.firstChild);

    (document.body || document.documentElement).appendChild(host);

    $('launcher').addEventListener('click', open);
    $('close').addEventListener('click', close);
    $('browse').addEventListener('click', () => $('file').click());
    $('pick').addEventListener('click', startPicker);
    $('pick-cancel').addEventListener('click', stopPicker);
    $('primary').addEventListener('click', runTryOn);
    $('save').addEventListener('click', saveCurrent);
    $('change').addEventListener('click', clearGarment);

    // Hold to compare — the still-image analogue of the widget's
    // local-video / remote-video pair: press to see the photo you started from.
    const compare = $('compare');
    const down = (event) => {
      event.preventDefault();
      if (!state.personPhoto) return;
      state.comparing = true;
      render();
    };
    const up = () => {
      if (!state.comparing) return;
      state.comparing = false;
      render();
    };
    compare.addEventListener('pointerdown', down);
    compare.addEventListener('pointerup', up);
    compare.addEventListener('pointerleave', up);
    compare.addEventListener('pointercancel', up);

    $('card-x').addEventListener('click', () => {
      if (state.error) {
        state.error = null;
      } else if (state.ended) {
        close();
        return;
      }
      render();
    });

    $('file').addEventListener('change', async () => {
      const file = $('file').files?.[0];
      if (!file) return;
      try {
        setGarment(await readFileAsDataUrl(file), file.name || 'Selected image');
      } catch (err) {
        state.error = { title: "We couldn't read that", sub: String(err?.message || err) };
        render();
      } finally {
        $('file').value = '';
      }
    });

    // Drops land on the panel (open) or the launcher (closed). Page-wide drop
    // capture is deliberately avoided: hijacking every drop breaks editors and
    // upload widgets that legitimately own the gesture.
    for (const zone of [$('panel'), $('stage')]) {
      zone.addEventListener('dragover', (event) => {
        if (!event.dataTransfer) return;
        const types = Array.from(event.dataTransfer.types || []);
        if (!types.some((t) => t === 'Files' || t === 'text/html' || t === 'text/uri-list')) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
        $('stage').dataset.drag = '1';
      });
      zone.addEventListener('dragleave', (event) => {
        if (zone.contains(event.relatedTarget)) return;
        $('stage').dataset.drag = '';
      });
      zone.addEventListener('drop', (event) => {
        event.preventDefault();
        event.stopPropagation();
        $('stage').dataset.drag = '';
        acceptTransfer(event.dataTransfer, 'drop');
      });
    }

    const launcher = $('launcher');
    launcher.addEventListener('dragover', (event) => {
      event.preventDefault();
      launcher.dataset.drop = '1';
    });
    launcher.addEventListener('dragleave', () => {
      launcher.dataset.drop = '';
    });
    launcher.addEventListener('drop', (event) => {
      event.preventDefault();
      launcher.dataset.drop = '';
      open();
      acceptTransfer(event.dataTransfer, 'drop');
    });

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && state.open && !state.picking) close();
    });
  }

  function open() {
    state.open = true;
    state.userCleared = false;
    touch();
    if (state.garmentRef && !state.deadline) armClock();
    startIdleWatch();
    persistOpen(true);
    render();
  }

  function close() {
    state.open = false;
    state.comparing = false;
    state.userCleared = true;
    dismissedFor = location.href;
    clearInterval(idleTimer);
    clearInterval(elapsedTimer);
    stopPicker();
    persistOpen(false);
    render();
  }

  function loadPersonPhoto() {
    try {
      chrome.storage.local.get('person_photo', (value) => {
        state.personPhoto = value?.person_photo || null;
        render();
      });
    } catch {
      state.personPhoto = null;
    }
  }

  // ── Boot ───────────────────────────────────────────────────────────────────

  // ── Public API ─────────────────────────────────────────────────────────────
  // The per-image buttons and any page script reach the pane through this.
  window.__ltryon = window.__ltryon || {};
  window.__ltryon.widget = {
    open,
    close,
    isOpen: () => state.open,
    setGarment: (ref, label, meta) => setGarment(ref, label, meta),
    clearGarment,
    openWithGarment: (ref, meta) => {
      if (ref) setGarment(ref, meta?.category || 'Product image', meta || null);
      open();
    },
  };

  mount();
  loadPersonPhoto();

  if (chrome.storage?.onChanged) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !changes.person_photo) return;
      state.personPhoto = changes.person_photo.newValue || null;
      render();
    });
  }

  let refreshQueued = false;
  function refresh() {
    if (!document.body) return;

    const signals = gateApi ? gateApi.signalsFromPage(document) : null;
    const allowed = gateApi ? gateApi.isFashionSite(signals.hostname, signals) : true;
    if (!allowed) return;
    const onProduct = gateApi ? gateApi.isProductPage(signals) : true;
    const meta = gateApi ? gateApi.detectGarmentMeta(signals) : null;

    const detected = detectPageGarment();
    if (!detected) return;

    // Auto-open once per URL on a product page we are confident about. An
    // og:image on an article is not a try-on invitation, hence `onProduct`.
    if (
      detected.confident &&
      onProduct &&
      !state.open &&
      !state.garmentRef &&
      !state.userCleared &&
      dismissedFor !== location.href
    ) {
      setGarment(detected.ref, detected.label, meta);
      open();
      return;
    }
    if (state.garmentRef || state.userCleared) return;
    // A page that swaps between identical product shots (colour swatches) must
    // not restart the clock; the dHash is the shipped dedupe.
    const hash = hashOf(detected.ref);
    if (hash && hash === state.lastTriedHash && state.results.length) return;
    setGarment(detected.ref, detected.label, meta);
  }

  refresh();

  const observer = new MutationObserver(() => {
    if (refreshQueued) return;
    refreshQueued = true;
    requestAnimationFrame(() => {
      refreshQueued = false;
      refresh();
    });
  });

  if (document.body) {
    observer.observe(document.body, { childList: true, subtree: true });
  }

  window.addEventListener('popstate', () => {
    dismissedFor = '';
    state.garmentRef = null;
    state.userCleared = false;
    refresh();
  });

  restoreLastGarment();

  // Per-image buttons only make sense where we would auto-open: a recognised
  // commerce host with product markup. Everywhere else the launcher stays.
  const tryOnable = gateApi
    ? () => {
        const signals = gateApi.signalsFromPage(document);
        return gateApi.isFashionSite(signals.hostname, signals) && gateApi.isProductPage(signals);
      }
    : () => true;

  if (tryOnable() && window.__ltryon.buttons?.start) window.__ltryon.buttons.start();
})();
