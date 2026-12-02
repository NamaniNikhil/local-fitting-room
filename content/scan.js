'use strict';

// Image discovery and garment-URL resolution.
//
// Reverse-engineered from the shipped widget's page scanner:
//   • `Ae`/`Se`  — breadth-first open-shadow-root enumeration, depth cap 6,
//                  results cached for 2s, one MutationObserver per new root.
//   • `De`       — union of document images and shadow-root images.
//   • `Qe`       — prefers the first same-parent image at least 80px wide,
//                  falling back to the clicked node, then to a supplied URL.
//   • `Je`/`te`  — a same-size two-up group is stitched into one image.
//
// `bestSrc()` is an INFERENCE, not a port: the original's source-URL helper is
// minified beyond recovery. It prefers an explicit hi-res attribute, then the
// widest `srcset` candidate, then `currentSrc`/`src`. Behaviour is documented
// here so the guess is visible rather than buried.

(() => {
  const MAX_DEPTH = 6;
  const CACHE_MS = 2000;
  const SIBLING_MIN_WIDTH = 80;

  const HIGH_RES_ATTRS = [
    'data-zoom-image',
    'data-large_image',
    'data-large-image',
    'data-old-hires',
    'data-highres',
    'data-full-image',
  ];

  const rootCache = new WeakMap(); // root -> { stamp, list }
  const observed = new WeakSet();
  const invalidators = new Set();

  function notify() {
    for (const cb of invalidators) {
      try {
        cb();
      } catch {
        // A failing listener must not break the scanner for everyone else.
      }
    }
  }

  function canQuery(node) {
    return node && typeof node.querySelectorAll === 'function';
  }

  function collectRoots(root, depth, out) {
    if (!root || depth > MAX_DEPTH) return out;
    let nodes;
    try {
      nodes = root.querySelectorAll('*');
    } catch {
      return out;
    }
    for (const node of nodes) {
      const shadow = node && node.shadowRoot;
      if (!shadow) continue;
      out.push(shadow);
      collectRoots(shadow, depth + 1, out);
    }
    return out;
  }

  function shadowRoots(root) {
    const scope = root || (typeof document !== 'undefined' ? document : null);
    if (!scope) return [];
    const now = Date.now();
    const hit = rootCache.get(scope);
    if (hit && now - hit.stamp < CACHE_MS) return hit.list;

    const list = collectRoots(scope, 0, []);
    rootCache.set(scope, { stamp: now, list });

    // A gallery can mount its shadow tree after we first looked, so every new
    // root gets its own observer; `observed` keeps that from stacking up.
    for (const shadow of list) {
      if (observed.has(shadow)) continue;
      observed.add(shadow);
      try {
        new MutationObserver(() => notify()).observe(shadow, { childList: true, subtree: true });
      } catch {
        // No MutationObserver (test harness) — the 2s cache still re-scans.
      }
    }
    return list;
  }

  function allImages(root) {
    const scope = root || (typeof document !== 'undefined' ? document : null);
    if (!canQuery(scope)) return [];
    const out = Array.from(scope.querySelectorAll('img'));
    for (const shadow of shadowRoots(scope)) {
      try {
        out.push(...shadow.querySelectorAll('img'));
      } catch {
        // A torn-down root can throw mid-iteration; skip it.
      }
    }
    return out;
  }

  function absolutize(url) {
    if (!url || typeof url !== 'string') return null;
    if (/^(data|blob):/i.test(url)) return url;
    if (typeof location === 'undefined') return url;
    try {
      return new URL(url, location.href).href;
    } catch {
      return null;
    }
  }

  function bestSrc(img) {
    if (!img) return null;

    for (const attr of HIGH_RES_ATTRS) {
      const value = img.getAttribute ? img.getAttribute(attr) : img[attr];
      if (value) return absolutize(value);
    }

    const srcset = img.srcset || '';
    if (srcset) {
      let best = null;
      let bestWidth = -1;
      for (const part of srcset.split(',')) {
        const bits = part.trim().split(/\s+/);
        const url = bits[0];
        const descriptor = bits[1] || '';
        const widthMatch = /^(\d+)w$/.exec(descriptor);
        const width = widthMatch ? Number(widthMatch[1]) : 0;
        if (url && width > bestWidth) {
          best = url;
          bestWidth = width;
        }
      }
      if (best) return absolutize(best);
    }

    return absolutize(img.currentSrc || img.src || null);
  }

  function garmentUrlFor(img, fallback) {
    const parent = img && img.parentElement;
    let siblings = [];
    if (canQuery(parent)) {
      siblings = Array.from(parent.querySelectorAll('img')).filter(
        (node) => (node.offsetWidth || 0) >= SIBLING_MIN_WIDTH,
      );
    }
    const node = siblings[0] || img;
    const fromNode = node ? bestSrc(node) : null;
    return fromNode || absolutize(fallback) || (node ? absolutize(node.currentSrc || node.src) : null);
  }

  // Two views of the same product (front/back, or a colour pair) are rendered
  // at identical size inside one container. Anything else is not a pair.
  function groupFor(img) {
    const parent = img && img.parentElement;
    if (!canQuery(parent)) return null;
    const width = img.offsetWidth || 0;
    const height = img.offsetHeight || 0;
    if (!width || !height) return null;
    const same = [];
    for (const other of parent.querySelectorAll('img')) {
      if (Math.abs((other.offsetWidth || 0) - width) <= 1 && Math.abs((other.offsetHeight || 0) - height) <= 1) {
        same.push(other);
      }
    }
    return same.length === 2 ? same : null;
  }

  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('image load failed'));
      img.src = src;
    });
  }

  // Stitch a same-size pair side by side. Returns null on any failure — a
  // tainted canvas (cross-origin image without CORS) is the common case, and
  // the caller then falls back to the single clicked view.
  async function composite(frontSrc, backSrc) {
    try {
      if (!frontSrc || !backSrc) return null;
      const [front, back] = await Promise.all([loadImage(frontSrc), loadImage(backSrc)]);
      const height = Math.max(front.naturalHeight, back.naturalHeight);
      if (!height) return null;
      const frontWidth = Math.round((front.naturalWidth / front.naturalHeight) * height);
      const backWidth = Math.round((back.naturalWidth / back.naturalHeight) * height);
      const width = frontWidth + backWidth;
      if (!Number.isFinite(width) || width <= 0) return null;

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(front, 0, 0, frontWidth, height);
      ctx.drawImage(back, frontWidth, 0, backWidth, height);
      return canvas.toDataURL('image/jpeg', 0.92);
    } catch {
      return null;
    }
  }

  // A pair is only stitched when the click landed on the front view of a
  // genuinely two-up gallery; otherwise the clicked image is used as-is.
  async function garmentImageFor(img, fallback) {
    const url = garmentUrlFor(img, fallback);
    if (!url) return null;
    const group = img ? groupFor(img) : null;
    if (!group) return url;

    const neighbour = group[0] === img ? group[1] : group[0];
    const frontUrl = bestSrc(img);
    const backUrl = bestSrc(neighbour);
    if (!frontUrl || !backUrl || frontUrl === backUrl) return url;

    const stitched = await composite(frontUrl, backUrl);
    return stitched || url;
  }

  function onChange(cb) {
    invalidators.add(cb);
    return () => invalidators.delete(cb);
  }

  const api = {
    MAX_DEPTH,
    collectRoots,
    shadowRoots,
    allImages,
    bestSrc,
    garmentUrlFor,
    garmentImageFor,
    groupFor,
    composite,
    onChange,
    invalidate: () => {
      rootCache.delete(typeof document !== 'undefined' ? document : null);
      notify();
    },
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;

  if (typeof window !== 'undefined') {
    window.__ltryon = window.__ltryon || {};
    window.__ltryon.scan = api;
  }
})();
