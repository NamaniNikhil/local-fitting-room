'use strict';

// Fashion-site gating, product-page detection and garment classification.
//
// Reverse-engineered from the shipped extension's `content.js`
// (`determineIfFashionWebsite`, `isProductPage`, `detectGarmentMeta`).
// The decision logic is kept pure — it takes a plain `signals` object — so it
// can be exercised without a browser. `signalsFromPage()` is the only part
// that touches the DOM.
//
// Why this exists: without it the widget auto-opens on any page that happens
// to carry an og:image, including articles and homepages. The original gates
// on an allow-list, a deny-list, commerce-platform markup, a `cart` term that
// only counts next to apparel vocabulary, and a body-vocabulary score.

(() => {
  // Hosts that are always fashion contexts, even before markup is inspected.
  // `host === entry || host.endsWith('.' + entry)` — subdomains included.
  const ALLOW_HOSTS = [
    'instagram.com', 'www.instagram.com',
    'www.amazon.com',
    'zara.com', 'www.zara.com',
    'bershka.com', 'www.bershka.com',
    'stradivarius.com', 'www.stradivarius.com',
    'pullandbear.com', 'www.pullandbear.com',
    'oysho.com', 'www.oysho.com',
    'massimodutti.com', 'www.massimodutti.com',
    'zalando.com', 'www.zalando.com',
    'zalando.co.uk', 'www.zalando.co.uk',
    'zalando.de', 'www.zalando.de',
    'aboutyou.com', 'www.aboutyou.com',
    'poshmark.com', 'www.poshmark.com',
    'vinted.com', 'www.vinted.com',
    'vinted.fr', 'www.vinted.fr',
    'aerie.com', 'www.aerie.com',
    'musinsa.com', 'www.musinsa.com',
    'wconcept.co.kr', 'www.wconcept.co.kr',
    'loropiana.com',
  ];

  // Substring denials. Checked after the allow-list so an explicit fashion
  // host still wins over a broad denial such as `people.com`.
  const DENY_HOST_PARTS = [
    'google.', 'bing.', 'duckduckgo.', 'yahoo.', 'baidu.',
    'youtube.', 'spotify.', 'soundcloud.', 'genius.com', 'nme.com',
    'pitchfork.com', 'rollingstone.com', 'last.fm',
    'cnn.com', 'bbc.', 'theguardian.', 'nytimes.', 'washingtonpost.',
    'huffpost.', 'reuters.', 'apnews.', 'bloomberg.', 'cnbc.',
    'vice.com', 'techcrunch.', 'theverge.', 'wired.', 'engadget.',
    'gizmodo.', 'arstechnica.', '9to5mac.', 'macrumors.',
    'espn.com', 'bleacherreport.', 'si.com', 'nba.com', 'nfl.com', 'mlb.com',
    'reddit.', 'wikipedia.', 'stackoverflow.', 'github.', 'medium.com',
    'tripadvisor.', 'booking.com', 'airbnb.', 'expedia.', 'kayak.',
    'ikea.com', 'wayfair.', 'westelm.', 'crateandbarrel.', 'cb2.com',
    'potterybarn.', 'article.com', 'houzz.', 'homedepot.', 'lowes.',
    'staples.', 'bestbuy.', 'officedepot.', 'foodnetwork.', 'epicurious.',
    'allrecipes.', 'yelp.', 'opentable.', 'webmd.', 'mayoclinic.',
    'healthline.', 'medicalnewstoday.', 'imdb.', 'rottentomatoes.', 'tmz.',
    'people.com', 'eonline.', 'usmagazine.', 'vogue.com', 'harpersbazaar.',
    'skyscanner.', 'instacart.com', 'overstock.com',
  ];

  const PLATFORM_PATTERNS = [
    /cdn\.shopify\.com|myshopify\.com/i,
    /demandware\.net|demandware\.store/i,
    /woocommerce|wc-add-to-cart/i,
    /Magento_Ui|cdn\.bigcommerce\.com/i,
    /add[_\-]?to[_\-]?(bag|basket)/i,
    /size[_\-]?(guide|chart|selector|picker)|sizeguide/i,
    /color[_\-]?swatch|colour[_\-]?swatch/i,
    /add[_-\s]?to[_-\s]?wish[_-\s]?list|class=["'][^"']*wishlist/i,
  ];

  const APPAREL_WORDS = /^(dresses|womenswear|menswear|apparel|footwear|boutique|lookbook|outerwear|eyewear|sunglasses|eyeglasses)$/i;
  const APPAREL_PROSE = /\b(dresses|womenswear|menswear|apparel|footwear|boutique|lookbook|outerwear|eyewear|sunglasses|eyeglasses)\b/i;
  const CLOTHING_TITLE = /\b(clothing|clothes|apparel|womenswear|menswear|dresses|footwear|boutique|eyewear|sunglasses|eyeglasses)\b/;
  const BODY_VOCAB = [
    'dresses', 'jeans', 'jackets', 'sweaters', 'hoodies', 'skirts',
    'blouses', 'trousers', 'sneakers', 'sandals', 'knitwear', 'swimwear',
  ];
  const BODY_VOCAB_MIN = 2;

  const CART_TERM = /(?<![a-zA-Z])cart(?![a-zA-Z])/i;
  const PRODUCT_DATA_ATTR = /data[_\-](variant[_\-]?id|product[_\-]?id|sku)\b/i;

  // Ordered: first match wins, so specific garment words come before the
  // generic `top` / `bottom` buckets.
  const CATEGORY_PATTERNS = [
    ['swimwear', /\b(bikinis?|swimsuits?|swimwear|bathing\s+suits?|one[_-\s]piece|tankini|boardshorts?|swim\s*trunks?)\b/i],
    ['shoes', /\b(shoes?|boots?|sneakers?|sandals?|heels?|pumps?|loafers?|oxfords?|mules?|slippers?|clogs?|stilettos?|espadrilles?|trainers?|flats?|slides?)\b/i],
    ['bag', /\b(bags?|purses?|handbags?|totes?|backpacks?|clutches?|clutch|satchels?|fanny\s*packs?|crossbodys?|wallets?|pouches?|card\s*holders?)\b/i],
    ['eyewear', /\b(sunglasses?|eyeglasses?|eyewear|optical\s*frames?|spectacles?)\b/i],
    ['jewelry', /\b(necklaces?|earrings?|bracelets?|rings?\b|anklets?|pendants?|jewel(?:ry|lery)|diamonds?|charms?)\b/i],
    ['accessory', /\b(belts?|hats?|beanies?|scarves?|scarf|gloves?|watches?|headbands?|bandanas?)\b/i],
    ['outerwear', /\b(jackets?|coats?|blazers?|puffers?|parkas?|trenches?|windbreakers?|anoraks?|overcoats?|vests?)\b/i],
    ['activewear', /\b(sports?\s+bras?|activewear|athletic\s+wear|yoga\s+(?:pants?|wear)|gymwear|workout\s+wear|sportswear)\b/i],
    ['lingerie', /\b(bras?|bralettes?|underwear|panties?|thong|lingerie|intimates?|corset|pajamas?|pyjamas?|pj\s*sets?)\b/i],
    ['dress', /\b(dress(?:es)?|gown|sundress|maxi\s*dress|wrap\s*dress|bodycon|rompers?|jumpsuits?|playsuits?)\b/i],
    ['top', /\b(shirts?|blouses?|t[- \s]?shirts?|tees?\b|tank\s+tops?|camisoles?|sweaters?|hoodies?|sweatshirts?|polos?|tunics?|knitwear|cardigans?|tops?)\b/i],
    ['bottom', /\b(jeans?|pants?|trousers?|\bshorts?\b|skirts?|leggings?|chinos?|joggers?|sweatpants?|bottoms?)\b/i],
  ];

  const PATH_WOMEN = /\/(?:women|womens|woman|ladies|womenswear|female)(?:$|\/|-)/i;
  const PATH_MEN = /\/(?:mens?|menswear|male)(?:$|\/|-)/i;
  const PATH_MAN = /\/man(?:$|\/)/i;
  const BREADCRUMB_WOMEN = /^(?:women'?s?|woman|ladies|womenswear)$/i;
  const BREADCRUMB_MEN = /^(?:men'?s?|man|menswear)$/i;
  const UNISEX = /\bunisex\b|gender[- ]?neutral/i;
  const COUNT_WOMEN = /\b(?:womens?|woman|ladies|womenswear|maternity)\b/gi;
  const COUNT_MEN = /\b(?:mens'?|menswear)\b/gi;

  function hostMatches(hostname, entry) {
    return hostname === entry || hostname.endsWith('.' + entry);
  }

  function parseJsonLd(jsonLd) {
    const out = [];
    for (const raw of jsonLd || []) {
      try {
        out.push(JSON.parse(raw));
      } catch {
        // A malformed block is skipped, exactly like the original.
      }
    }
    return out;
  }

  function nodesOf(data) {
    if (!data || typeof data !== 'object') return [];
    if (Array.isArray(data)) return data;
    return Array.isArray(data['@graph']) ? data['@graph'] : [data];
  }

  // ── Pure decisions ─────────────────────────────────────────────────────────

  function isFashionSite(hostname, signals) {
    const host = String(hostname || '').toLowerCase();
    const s = signals || {};

    for (const entry of ALLOW_HOSTS) {
      if (hostMatches(host, entry)) return true;
    }
    for (const part of DENY_HOST_PARTS) {
      if (host.includes(part)) return false;
    }

    const html = s.html || '';
    for (const pattern of PLATFORM_PATTERNS) {
      if (pattern.test(html)) return true;
    }

    // A bare "cart" is everywhere (shopping carts in code samples, headings).
    // It only counts alongside apparel vocabulary or product data attributes.
    if (CART_TERM.test(html)) {
      if (APPAREL_PROSE.test(html) || PRODUCT_DATA_ATTR.test(html)) return true;
    }

    const title = `${s.title || ''} ${s.description || ''}`.toLowerCase();
    if (CLOTHING_TITLE.test(title)) return true;

    const body = String(s.bodyText || '').toLowerCase();
    let hits = 0;
    for (const word of BODY_VOCAB) {
      if (body.includes(word)) hits += 1;
    }
    return hits >= BODY_VOCAB_MIN;
  }

  function isProductPage(signals) {
    const s = signals || {};
    if (s.woocommerceBody) return true;

    for (const data of parseJsonLd(s.jsonLd)) {
      for (const node of nodesOf(data)) {
        if (!node || typeof node !== 'object') continue;
        const types = [].concat(node['@type'] || []);
        if (types.includes('ProductGroup')) return true;
        if (!types.includes('Product')) continue;

        const offers = node.offers;
        if (!offers) return true;
        const offerType = offers['@type'];
        if (offerType === 'Offer') return true;
        if (offerType !== 'AggregateOffer') return true;
        if (node.sku || node.mpn || node.productID || node.gtin) return true;
      }
    }
    return false;
  }

  function classify(text) {
    for (const [category, pattern] of CATEGORY_PATTERNS) {
      const match = pattern.exec(text);
      if (match) return { category, raw: match[0].toLowerCase().trim() };
    }
    return { category: null, raw: null };
  }

  function detectGender(candidates, pathname, breadcrumbText, jsonLd) {
    const path = pathname || '';
    if (PATH_WOMEN.test(path)) return 'women';
    if (PATH_MEN.test(path) || PATH_MAN.test(path)) return 'men';

    for (const data of parseJsonLd(jsonLd)) {
      const stack = [data];
      while (stack.length) {
        const node = stack.pop();
        if (!node) continue;
        if (Array.isArray(node)) {
          stack.push(...node);
          continue;
        }
        if (typeof node !== 'object') continue;
        if ([].concat(node['@type'] || []).includes('BreadcrumbList')) {
          for (const item of node.itemListElement || []) {
            const name = String((item && item.item && item.item.name) || item.name || '').trim();
            if (BREADCRUMB_WOMEN.test(name)) return 'women';
            if (BREADCRUMB_MEN.test(name)) return 'men';
          }
        }
        if (node['@graph']) stack.push(node['@graph']);
      }
    }

    if (breadcrumbText) {
      const parts = breadcrumbText.split(/[\s/›>|·\n\r]+/).map((t) => t.trim()).filter(Boolean);
      for (const part of parts) {
        if (BREADCRUMB_WOMEN.test(part)) return 'women';
        if (BREADCRUMB_MEN.test(part)) return 'men';
      }
    }

    const joined = candidates.join(' ');
    if (UNISEX.test(joined)) return 'unisex';

    const women = (joined.match(COUNT_WOMEN) || []).length;
    const men = (joined.match(COUNT_MEN) || []).length;
    if (women > 0 && men === 0) return 'women';
    if (men > 0 && women === 0) return 'men';
    return null;
  }

  function detectGarmentMeta(signals) {
    const s = signals || {};
    try {
      // Candidate strings in the original's order: structured product fields
      // first, then breadcrumb, path, and finally the visible heading copy.
      const candidates = [];
      for (const data of parseJsonLd(s.jsonLd)) {
        for (const node of nodesOf(data)) {
          if (!node || typeof node !== 'object') continue;
          const types = [].concat(node['@type'] || []);
          if (!types.includes('Product') && !types.includes('ProductGroup')) continue;
          const fields = [
            node.category,
            node.name,
            node.description,
            node.audience && node.audience.audienceType,
            node.audience && node.audience.suggestedGender,
          ].filter(Boolean);
          if (fields.length) candidates.push(fields.join(' '));
        }
      }
      if (s.breadcrumbText) candidates.push(s.breadcrumbText);
      candidates.push(String(s.pathname || '').replace(/[_\-/]/g, ' '));
      candidates.push([s.title, s.ogTitle, s.h1, s.description].join(' '));

      let category = null;
      let categoryRaw = null;
      for (const candidate of candidates) {
        if (!candidate) continue;
        const found = classify(candidate);
        if (found.category) {
          category = found.category;
          categoryRaw = found.raw;
          break;
        }
      }

      const gender = detectGender(candidates, s.pathname, s.breadcrumbText, s.jsonLd);
      return { category, gender, categoryRaw };
    } catch {
      return { category: null, gender: null, categoryRaw: null };
    }
  }

  // ── Page adapter ───────────────────────────────────────────────────────────

  function signalsFromPage(doc) {
    const d = doc || document;
    // String() first: `el && ...` returns null for a missing element, and
    // `.trim()` on null throws — which it did on every page without an <h1>.
    const textOf = (el) => String((el && el.textContent) || '').trim();
    const metaContent = (selector) => {
      const el = d.querySelector ? d.querySelector(selector) : null;
      return el ? el.getAttribute('content') || '' : '';
    };

    const jsonLd = [];
    const scripts = d.querySelectorAll ? d.querySelectorAll('script[type="application/ld+json"]') : [];
    for (const script of scripts) jsonLd.push(script.textContent || '');

    const breadcrumb =
      (d.querySelector &&
        d.querySelector('[aria-label*="breadcrumb" i], [class*="breadcrumb" i], [data-testid*="breadcrumb" i]')) ||
      null;

    let html = '';
    try {
      html = (d.documentElement && d.documentElement.innerHTML) || '';
    } catch {
      html = '';
    }

    let bodyText = '';
    try {
      bodyText = ((d.body && (d.body.innerText || d.body.textContent)) || '').toLowerCase();
    } catch {
      bodyText = '';
    }

    return {
      hostname: String((typeof location !== 'undefined' && location.hostname) || '').toLowerCase(),
      pathname: String((typeof location !== 'undefined' && location.pathname) || ''),
      title: d.title || '',
      h1: textOf(d.querySelector ? d.querySelector('h1') : null),
      description: metaContent('meta[name="description"]'),
      ogTitle: metaContent('meta[property="og:title"]'),
      breadcrumbText: breadcrumb ? breadcrumb.innerText || breadcrumb.textContent || '' : '',
      bodyText,
      html,
      jsonLd,
      woocommerceBody: Boolean(d.body && d.body.classList && d.body.classList.contains('woocommerce-product-page')),
    };
  }

  const api = {
    ALLOW_HOSTS,
    DENY_HOST_PARTS,
    CATEGORY_PATTERNS,
    isFashionSite,
    isProductPage,
    detectGarmentMeta,
    signalsFromPage,
    shouldInject: (doc) => {
      const signals = signalsFromPage(doc);
      return isFashionSite(signals.hostname, signals);
    },
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;

  if (typeof window !== 'undefined') {
    window.__ltryon = window.__ltryon || {};
    window.__ltryon.gate = api;
  }
})();
