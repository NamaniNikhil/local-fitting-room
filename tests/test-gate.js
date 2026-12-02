'use strict';

// Verification for content/gate.js — the gating, product-page and
// classification core. Pure inputs, no DOM.

const gate = require('../content/gate.js');

let passed = 0;
const failures = [];

function eq(label, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (ok) passed += 1;
  else failures.push(`${label}\n    expected ${JSON.stringify(expected)}\n    actual   ${JSON.stringify(actual)}`);
}

const base = {
  hostname: 'example.com',
  pathname: '/',
  title: '',
  h1: '',
  description: '',
  ogTitle: '',
  breadcrumbText: '',
  bodyText: '',
  html: '',
  jsonLd: [],
  woocommerceBody: false,
};

const sig = (over) => Object.assign({}, base, over);

// ── allow-list ──────────────────────────────────────────────────────────────
eq('zara exact', gate.isFashionSite('zara.com', sig({})), true);
eq('zara subdomain', gate.isFashionSite('www.zara.com', sig({})), true);
eq('instagram', gate.isFashionSite('www.instagram.com', sig({})), true);
eq('loropiana', gate.isFashionSite('loropiana.com', sig({})), true);

// ── deny-list ───────────────────────────────────────────────────────────────
eq('nytimes denied', gate.isFashionSite('www.nytimes.com', sig({})), false);
eq('reddit denied', gate.isFashionSite('old.reddit.com', sig({})), false);
eq('unknown host, no signals', gate.isFashionSite('example.com', sig({})), false);
eq('fashion host beats deny word', gate.isFashionSite('www.instagram.com', sig({ html: 'vogue.com' })), true);

// ── commerce-platform markup ────────────────────────────────────────────────
eq('shopify cdn', gate.isFashionSite('shop.example.com', sig({ html: '<script src="https://cdn.shopify.com/s/x.js"></script>' })), true);
eq('demandware', gate.isFashionSite('shop.example.com', sig({ html: '<a href="https://x.demandware.net/on/demandware.store">x</a>' })), true);
eq('woocommerce', gate.isFashionSite('shop.example.com', sig({ html: 'woocommerce-page' })), true);
eq('magento ui', gate.isFashionSite('shop.example.com', sig({ html: 'Magento_Ui/js/core' })), true);
eq('add_to_bag', gate.isFashionSite('shop.example.com', sig({ html: 'data-add_to_bag' })), true);
eq('size guide', gate.isFashionSite('shop.example.com', sig({ html: 'size-chart' })), true);
eq('colour swatch', gate.isFashionSite('shop.example.com', sig({ html: 'colour-swatch' })), true);

// ── the `cart` term is context-dependent ────────────────────────────────────
eq('bare cart does not qualify', gate.isFashionSite('example.com', sig({ html: '<div>cart</div>' })), false);
eq('cart + apparel word', gate.isFashionSite('example.com', sig({ html: '<div>cart</div><p>boutique</p>' })), true);
eq('cart + variant attribute', gate.isFashionSite('example.com', sig({ html: '<div data-variant-id="9">cart</div>' })), true);
eq('cart_programming_identifier', gate.isFashionSite('example.com', sig({ html: 'shoppingCart.push(item)' })), false);

// ── title / body vocabulary ─────────────────────────────────────────────────
eq('boutique in title', gate.isFashionSite('example.com', sig({ title: 'Spring Boutique' })), true);
eq('body vocab 2 hits', gate.isFashionSite('example.com', sig({ bodyText: 'dresses and jeans' })), true);
eq('body vocab 1 hit', gate.isFashionSite('example.com', sig({ bodyText: 'dresses only' })), false);

// ── product page ────────────────────────────────────────────────────────────
eq('woocommerce body class', gate.isProductPage(sig({ woocommerceBody: true })), true);
eq('ProductGroup', gate.isProductPage(sig({ jsonLd: ['{"@type":"ProductGroup"}'] })), true);
eq('Product without offers', gate.isProductPage(sig({ jsonLd: ['{"@type":"Product"}'] })), true);
eq('Product with Offer', gate.isProductPage(sig({ jsonLd: ['{"@type":"Product","offers":{"@type":"Offer"}}'] })), true);
eq('AggregateOffer without id wins', gate.isProductPage(sig({ jsonLd: ['{"@type":"Product","offers":{"@type":"AggregateOffer"}}'] })), false);
eq('AggregateOffer with sku', gate.isProductPage(sig({ jsonLd: ['{"@type":"Product","offers":{"@type":"AggregateOffer"},"sku":"A1"}'] })), true);
eq('@graph wrapper', gate.isProductPage(sig({ jsonLd: ['{"@graph":[{"@type":"Product","offers":{"@type":"Offer"}}]}'] })), true);
eq('malformed json ignored', gate.isProductPage(sig({ jsonLd: ['not json'] })), false);
eq('array root', gate.isProductPage(sig({ jsonLd: ['[{"@type":"Product"}]'] })), true);

// ── category ────────────────────────────────────────────────────────────────
const cat = (text) => gate.detectGarmentMeta(sig({ title: text })).category;
eq('linen shirt → top', cat('Linen Shirt'), 'top');
eq('silk dress → dress', cat('Silk Dress'), 'dress');
eq('wool coat → outerwear', cat('Wool Coat'), 'outerwear');
eq('denim jeans → bottom', cat('Denim Jeans'), 'bottom');
eq('running sneakers → shoes', cat('Running Sneakers'), 'shoes');
eq('leather bag → bag', cat('Leather Bag'), 'bag');
eq('gold necklace → jewelry', cat('Gold Necklace'), 'jewelry');
eq('sunglasses → eyewear', cat('Sunglasses'), 'eyewear');
eq('bikini → swimwear', cat('Bikini Top'), 'swimwear');
eq('sports bra → activewear', cat('Sports Bra'), 'activewear');
eq('knit beanie → accessory', cat('Knit Beanie'), 'accessory');
eq('no garment word → null', cat('About our company'), null);

// ── gender ──────────────────────────────────────────────────────────────────
const gen = (over) => gate.detectGarmentMeta(sig(over)).gender;
eq('path women', gen({ pathname: '/women/dresses/1' }), 'women');
eq('path men', gen({ pathname: '/men/shirts/1' }), 'men');
eq('path man', gen({ pathname: '/man/1' }), 'men');
eq('breadcrumb women', gen({ breadcrumbText: 'Home / Women / Dresses' }), 'women');
eq('breadcrumb men', gen({ breadcrumbText: 'Home › Men › Shoes' }), 'men');
eq('jsonld breadcrumb women', gen({
  jsonLd: ['{"@type":"BreadcrumbList","itemListElement":[{"item":{"name":"Women"}}]}'],
}), 'women');
eq('unisex term', gen({ title: 'Unisex Hoodie' }), 'unisex');
eq('women word count', gen({ title: "Women's Coat" }), 'women');
eq('no gender signal', gen({ pathname: '/p/1', title: 'Oxford Shirt' }), null);

// ── combined shape ──────────────────────────────────────────────────────────
eq('combined meta', gate.detectGarmentMeta(sig({ title: "Women's Silk Dress", pathname: '/women/x' })), {
  category: 'dress',
  gender: 'women',
  categoryRaw: 'dress',
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) {
  for (const f of failures) console.log('  ✗ ' + f);
  process.exit(1);
}
console.log('gate ✓');
