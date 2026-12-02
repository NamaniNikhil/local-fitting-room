'use strict';

// Per-image "Try-On" button.
//
// Reverse-engineered from `widget-core.js` (`oe`, `Ue`, `Be`, `be`, `yt`):
// a white pill pinned 8px inside the image's nearest media-only ancestor,
// qualified by size, placement and gallery statistics, marked with
// `data-vton-pinned="pre"` so it is never injected twice, and clicked through
// a document-level capture handler that survives shadow-DOM retargeting.
//
// KNOWN INFERENCE: the original's `Ue` tail (the median-size test) is truncated
// in the shipped bundle — only the `> 1.8 × median` clause is recoverable, so
// that is all this implements. Likewise the exact `.vton-btn` declaration block
// is reconstructed from the surviving `svg`/hover rules.

(() => {
  const MEDIA_TAGS = ['IMG', 'PICTURE', 'SOURCE', 'VIDEO', 'CANVAS', 'SVG'];
  const MIN_SIZE = 120;
  const MAX_MEDIA_DEPTH = 4;
  const MAX_SWEEPS = 6;
  const SWEEP_DELAY_MS = 250;
  const OFFSET = 8;

  // ── Pure helpers (unit-tested) ─────────────────────────────────────────────

  function containerIsMediaOnly(children) {
    if (!children || !children.length) return false;
    return children.every((child) => {
      if (child && child.classList && child.classList.contains && child.classList.contains('vton-btn')) return true;
      return MEDIA_TAGS.includes(String(child && child.tagName).toUpperCase());
    });
  }

  function zIndexFrom(childZIndexes, hostZIndex) {
    let max = 0;
    for (const value of childZIndexes || []) {
      const n = Number.parseInt(value, 10);
      if (!Number.isNaN(n) && n > max) max = n;
    }
    const host = Number.parseInt(hostZIndex, 10);
    if (!Number.isNaN(host) && host > max) max = host;
    return max > 0 ? max + 1 : 1;
  }

  // Absolute page coordinates for a static host, host-relative coordinates
  // otherwise. The button sits 8px inside the image's top-left corner.
  function positionFor(rect, hostRect, hostPosition, borderTop, borderLeft) {
    if (hostPosition === 'static') {
      const scrollX = typeof window !== 'undefined' ? window.scrollX || 0 : 0;
      const scrollY = typeof window !== 'undefined' ? window.scrollY || 0 : 0;
      return {
        top: Math.round(rect.top + scrollY) + OFFSET,
        left: Math.round(rect.left + scrollX) + OFFSET,
        relativized: true,
      };
    }
    return {
      top: Math.round(rect.top - hostRect.top - (borderTop || 0)) + OFFSET,
      left: Math.round(rect.left - hostRect.left - (borderLeft || 0)) + OFFSET,
      relativized: false,
    };
  }

  // Decides whether an image deserves a button. `styleFor(img)` builds the
  // statistics in the adapter; the rules live here so they can be tested.
  function qualifies(stats) {
    const s = stats || {};
    if (s.pinned) return false;
    if (!s.visible) return false;
    if (s.width < MIN_SIZE || s.height < MIN_SIZE) return false;
    // No camera in this build, so the mobile exemption never applies.
    if (s.width > 0.85 * s.innerWidth) return false;
    if (s.navLike) return false;
    if (s.asideLike && !s.heroOfGroup) return false;
    if (s.sameSizeCount >= 3) return true;
    if (s.totalImages >= 4 && s.ratio > 1.8 * s.medianRatio) return false;
    return true;
  }

  const api = {
    containerIsMediaOnly,
    zIndexFrom,
    positionFor,
    qualifies,
    MIN_SIZE,
    mediaTags: MEDIA_TAGS,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window === 'undefined') return;

  const NS = window.__ltryon || (window.__ltryon = {});
  NS.buttons = api;

  // ── DOM adapter ────────────────────────────────────────────────────────────

  const records = new Map(); // img -> { btn, host, relativized }
  const heroAttempts = new WeakMap();
  let observer = null;
  let sweepTimer = 0;
  let started = false;
  let styleInjected = false;

  const STYLE = `
    .vton-btn {
      all: initial;
      position: absolute;
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 5px 9px;
      border-radius: 0;
      background: #ffffff;
      color: #111111;
      font: 600 10px/1 -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
      letter-spacing: 0.01em;
      cursor: pointer;
      pointer-events: auto;
      user-select: none;
      box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.10), 0 2px 8px rgba(0, 0, 0, 0.14);
      transition: background 0.15s, box-shadow 0.15s, transform 0.15s;
      z-index: 1;
    }
    .vton-btn svg { flex-shrink: 0; fill: #111; }
    .vton-btn:hover {
      background: rgba(255, 255, 255, 0.99);
      box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.18), 0 4px 14px rgba(0, 0, 0, 0.12);
      transform: scale(1.02);
    }
    .vton-btn:focus-visible { outline: 2px solid #10b981; outline-offset: 2px; }
    .vton-btn::before {
      content: '';
      position: absolute;
      inset: -1px;
      border-radius: 0;
      padding: 1.5px;
      background: conic-gradient(
        from var(--vton-beam-angle),
        transparent 0%,
        transparent 62%,
        rgba(200, 155, 30, 0.55) 74%,
        rgba(255, 210, 60, 0.95) 84%,
        rgba(200, 155, 30, 0.55) 94%,
        transparent 100%
      );
      -webkit-mask: linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0);
      -webkit-mask-composite: xor;
      mask-composite: exclude;
      animation: vton-beam 2.5s linear infinite;
      pointer-events: none;
      opacity: 0;
      transition: opacity 0.2s;
    }
    .vton-btn:hover::before { opacity: 1; }
    @property --vton-beam-angle { syntax: '<angle>'; initial-value: 0deg; inherits: false; }
    @keyframes vton-beam { to { --vton-beam-angle: 360deg; } }
    @media (prefers-reduced-motion: reduce) {
      .vton-btn, .vton-btn::before { animation: none; transition: none; }
      .vton-btn:hover { transform: none; }
    }
  `;

  const STAR_SVG =
    '<svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' +
    '<path d="M12 2l1.8 7.2L21 12l-7.2 1.8L12 21l-1.8-7.2L3 12l7.2-1.8z"/>' +
    '<path d="M19 3l.7 1.8L21.5 5.5l-1.8.7L19 8l-.7-1.8L16.5 5.5l1.8-.7z"/>' +
    '</svg>';

  function injectStyle() {
    if (styleInjected || !document.head) return;
    styleInjected = true;
    const style = document.createElement('style');
    style.id = '__ltryon-image-buttons';
    style.textContent = STYLE;
    document.head.appendChild(style);
  }

  // Styles do not cross shadow boundaries, but selectors still need the host
  // chain, so walk out through `getRootNode().host`.
  function closestAcrossShadow(node, selector) {
    let current = node;
    for (let i = 0; current && i < 50; i += 1) {
      if (current.closest) {
        const hit = current.closest(selector);
        if (hit) return hit;
      }
      const root = current.getRootNode ? current.getRootNode() : null;
      current = root && root.host ? root.host : null;
    }
    return null;
  }

  function isRendered(img) {
    try {
      const rect = img.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return false;
      const style = getComputedStyle(img);
      if (style.display === 'none' || style.visibility === 'hidden') return false;
      if (parseFloat(style.opacity) === 0) return false;
      return true;
    } catch {
      return false;
    }
  }

  function sizeStats(images) {
    const ratios = [];
    const counts = Object.create(null);
    for (const img of images) {
      const width = img.offsetWidth || 0;
      const height = img.offsetHeight || 0;
      if (width < MIN_SIZE || height < MIN_SIZE) continue;
      const ratio = width / height;
      if (!Number.isFinite(ratio)) continue;
      ratios.push(ratio);
      const key = `${width}x${height}`;
      counts[key] = (counts[key] || 0) + 1;
    }
    ratios.sort((a, b) => a - b);
    return {
      total: ratios.length,
      median: ratios.length ? ratios[Math.floor(ratios.length / 2)] : 1,
      counts,
    };
  }

  function statsFor(img, stats) {
    const width = img.offsetWidth || 0;
    const height = img.offsetHeight || 0;
    const ratio = height ? width / height : 0;
    const group = NS.scan ? NS.scan.groupFor(img) : null;
    return {
      pinned: Boolean(img.dataset && img.dataset.vtonPinned),
      visible: isRendered(img),
      width,
      height,
      ratio,
      innerWidth: window.innerWidth || 0,
      navLike: Boolean(closestAcrossShadow(img, 'nav, header, footer, [role="banner"], [role="navigation"], [role="contentinfo"]')),
      asideLike: Boolean(closestAcrossShadow(img, 'aside')),
      heroOfGroup: Boolean(group && group[0] === img),
      sameSizeCount: stats.counts[`${width}x${height}`] || 0,
      totalImages: stats.total,
      medianRatio: stats.median,
    };
  }

  // The host is the nearest ancestor that holds nothing but media, growing up
  // to 4 levels as long as the ancestor does not start containing other images.
  function hostFor(img) {
    let host = img.parentElement;
    if (!host) return null;
    const startCount = host.querySelectorAll ? host.querySelectorAll('img').length : 0;
    for (let i = 0; i < MAX_MEDIA_DEPTH; i += 1) {
      const parent = host.parentElement;
      if (!parent || parent === document.body || parent === document.documentElement) break;
      if (!containerIsMediaOnly(Array.from(host.children || []))) break;
      const parentCount = parent.querySelectorAll ? parent.querySelectorAll('img').length : 0;
      if (parentCount > startCount) break;
      host = parent;
    }
    return host;
  }

  function zIndexFor(host) {
    const children = Array.from(host.children || []).map((child) => {
      try {
        return getComputedStyle(child).zIndex;
      } catch {
        return 'auto';
      }
    });
    let hostZ = 'auto';
    try {
      hostZ = getComputedStyle(host).zIndex;
    } catch {
      hostZ = 'auto';
    }
    return zIndexFrom(children, hostZ);
  }

  function inject(img, stats) {
    if (records.has(img)) return null;
    const host = hostFor(img);
    if (!host || !host.appendChild) return null;

    const rect = img.getBoundingClientRect();
    const hostRect = host.getBoundingClientRect();
    let hostStyle;
    try {
      hostStyle = getComputedStyle(host);
    } catch {
      hostStyle = { position: 'static', borderTopWidth: '0px', borderLeftWidth: '0px' };
    }

    const pos = positionFor(
      rect,
      hostRect,
      hostStyle.position,
      parseFloat(hostStyle.borderTopWidth) || 0,
      parseFloat(hostStyle.borderLeftWidth) || 0,
    );

    let relativized = false;
    if (pos.relativized) {
      host.style.position = 'relative';
      relativized = true;
    }

    const btn = document.createElement('div');
    btn.className = 'vton-btn';
    btn.setAttribute('role', 'button');
    btn.setAttribute('tabindex', '0');
    btn.setAttribute('aria-label', 'Try this product on');
    btn.innerHTML = `${STAR_SVG}<span class="vton-label">Try-On</span>`;
    btn.style.position = 'absolute';
    btn.style.top = `${pos.top}px`;
    btn.style.left = `${pos.left}px`;
    btn.style.zIndex = String(zIndexFor(host));

    // Capture phase: the button usually sits inside the product's <a>, so the
    // page's own navigation must be stopped before it runs.
    btn.addEventListener(
      'click',
      (event) => {
        event.preventDefault();
        event.stopImmediatePropagation();
        pick(img);
      },
      true,
    );
    btn.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      pick(img);
    });

    img.dataset.vtonPinned = 'pre';
    host.appendChild(btn);
    records.set(img, { btn, host, relativized });
    return btn;
  }

  async function pick(img) {
    const scan = NS.scan;
    if (!scan) return;
    const url = await scan.garmentImageFor(img, img.currentSrc || img.src || null);
    if (!url) return;

    const gate = NS.gate;
    const meta = gate ? gate.detectGarmentMeta(gate.signalsFromPage(document)) : { category: null };
    const widget = NS.widget;
    if (widget && typeof widget.openWithGarment === 'function') {
      widget.openWithGarment(url, meta);
    }
  }

  function remove(img) {
    const record = records.get(img);
    if (!record) return;
    try {
      record.btn.remove();
    } catch {
      // Already detached by the page's own re-render.
    }
    if (record.relativized && record.host && record.host.style) {
      record.host.style.position = '';
    }
    delete img.dataset.vtonPinned;
    records.delete(img);
  }

  function sweep() {
    const scan = NS.scan;
    if (!scan || !document.body) return;

    const images = scan.allImages();
    const stats = sizeStats(images);
    let injected = 0;

    for (const img of images) {
      if (records.has(img)) {
        if (!img.isConnected) remove(img);
        else continue;
      }
      if (!qualifies(statsFor(img, stats))) continue;
      if (inject(img, stats)) injected += 1;
    }

    // Hero re-check: if the page's first large image is back on screen with no
    // button attached, run one more pass. Bounded so a hostile layout cannot
    // make this loop.
    const first = images[0];
    if (first && !records.has(first) && typeof first.getBoundingClientRect === 'function') {
      const rect = first.getBoundingClientRect();
      const visibleWidth = Math.max(0, Math.min(rect.right, window.innerWidth) - Math.max(rect.left, 0));
      const visibleHeight = Math.max(0, Math.min(rect.bottom, window.innerHeight) - Math.max(rect.top, 0));
      const area = rect.width * rect.height;
      const attempts = heroAttempts.get(first) || 0;
      if (area > 0 && visibleWidth * visibleHeight >= area / 2 && attempts < MAX_SWEEPS) {
        heroAttempts.set(first, attempts + 1);
        if (attempts > 0) scheduleSweep();
      }
    }

    return injected;
  }

  function scheduleSweep() {
    if (sweepTimer) return;
    sweepTimer = window.setTimeout(() => {
      sweepTimer = 0;
      sweep();
    }, SWEEP_DELAY_MS);
  }

  function start() {
    if (started || !document.body) return false;
    started = true;
    injectStyle();

    observer = new MutationObserver(() => scheduleSweep());
    observer.observe(document.body, { childList: true, subtree: true });

    window.addEventListener('scroll', scheduleSweep, { passive: true });
    window.addEventListener('resize', scheduleSweep, { passive: true });
    document.addEventListener('visibilitychange', scheduleSweep);

    if (NS.scan && typeof NS.scan.onChange === 'function') NS.scan.onChange(scheduleSweep);

    sweep();
    return true;
  }

  function stop() {
    if (!started) return;
    started = false;
    if (observer) observer.disconnect();
    observer = null;
    window.removeEventListener('scroll', scheduleSweep);
    window.removeEventListener('resize', scheduleSweep);
    document.removeEventListener('visibilitychange', scheduleSweep);
    for (const img of Array.from(records.keys())) remove(img);
    const style = document.getElementById('__ltryon-image-buttons');
    if (style) style.remove();
    styleInjected = false;
  }

  NS.buttons.start = start;
  NS.buttons.stop = stop;
  NS.buttons.sweep = sweep;
  NS.buttons.records = records;
})();
