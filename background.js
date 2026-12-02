'use strict';

// The only endpoint this extension ever talks to. It is loopback by design:
// no third-party origin, no token exchange, no billing or telemetry calls.
const DEFAULT_ENDPOINT = 'http://127.0.0.1:8765';
const GARMENT_MAX_BYTES = 12 * 1024 * 1024;
// A stalled request used to leave the in-page spinner running forever, so every
// outbound call carries its own budget. Inference on CPU is slow, hence the
// generous ceiling — the point is to fail loudly rather than hang.
const GARMENT_FETCH_TIMEOUT_MS = 20000;
const TRYON_TIMEOUT_MS = 180000;
const HEALTH_TIMEOUT_MS = 5000;

// Failures are tagged so the in-page widget can pick the right card: a missing
// photo, a dead server and a failed render are three different conversations.
function failure(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

async function getEndpoint() {
  const { endpoint } = await chrome.storage.local.get('endpoint');
  return (endpoint || DEFAULT_ENDPOINT).replace(/\/+$/, '');
}

// The server prints this token at startup. Without it, /tryon answers 401: a
// page can always issue a no-preflight POST it cannot read, so origin filtering
// alone cannot stop someone else's site from spending the operator's credit.
async function getToken() {
  const { server_token } = await chrome.storage.local.get('server_token');
  return typeof server_token === 'string' ? server_token.trim() : '';
}

function arrayBufferToB64(buffer) {
  const bytes = new Uint8Array(buffer);
  const CHUNK = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

// Garment references and hash lookups both arrive from page markup, so the URL
// is untrusted. Refusing loopback, link-local and private ranges keeps a page
// from turning this worker's <all_urls> grant into a probe of the user's LAN or
// of the local inference server itself.
const BLOCKED_HOST_SUFFIXES = ['.localhost', '.local', '.internal', '.home.arpa'];

function isPublicIPv4(host) {
  const octets = host.split('.').map(Number);
  if (octets.length !== 4) return false;
  if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b] = octets;
  if (a === 0 || a === 10 || a === 127) return false;
  if (a === 169 && b === 254) return false; // link-local, incl. cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && b === 168) return false;
  if (a === 100 && b >= 64 && b <= 127) return false; // carrier-grade NAT
  if (a >= 224) return false; // multicast + reserved
  return true;
}

function isPublicHttpUrl(raw) {
  if (typeof raw !== 'string' || !raw) return false;
  let url;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
  if (url.username || url.password) return false;
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || host === 'localhost') return false;
  if (BLOCKED_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))) return false;
  if (host.includes(':')) {
    if (host === '::' || host === '::1' || host.startsWith('::ffff:')) return false;
    if (/^f[cd][0-9a-f]{2}:/.test(host)) return false; // fc00::/7 unique-local
    if (/^fe[89ab][0-9a-f]:/.test(host)) return false; // fe80::/10 link-local
    return true;
  }
  // Bare single-label hosts are intranet names; the all-numeric and 0x-prefixed
  // forms are integer-encoded IPv4 that resolvers map to loopback.
  if (!host.includes('.')) return false;
  if (/^\d+(\.\d+){3}$/.test(host)) return isPublicIPv4(host);
  return true;
}

async function fetchGarmentAsDataUrl(url) {
  if (!isPublicHttpUrl(url)) {
    throw failure(
      'GARMENT',
      'That image URL points at a local or private address, so it will not be fetched.',
    );
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), GARMENT_FETCH_TIMEOUT_MS);
  let res;
  try {
    res = await fetch(url, { credentials: 'omit', signal: controller.signal });
  } catch {
    throw failure(
      'GARMENT',
      controller.signal.aborted
        ? 'That image took too long to load.'
        : 'That image could not be loaded from this page.',
    );
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) throw failure('GARMENT', `Could not load garment image (HTTP ${res.status}).`);
  const type = (res.headers.get('content-type') || '').split(';')[0].trim();
  if (!/^image\//i.test(type)) {
    throw failure('GARMENT', `Garment URL is not an image (${type || 'unknown type'}).`);
  }
  const buffer = await res.arrayBuffer();
  if (buffer.byteLength > GARMENT_MAX_BYTES) throw failure('GARMENT', 'Garment image is too large.');
  return `data:${type};base64,${arrayBufferToB64(buffer)}`;
}

async function getPersonPhoto() {
  const { person_photo } = await chrome.storage.local.get('person_photo');
  if (!person_photo) {
    throw failure('NO_PERSON', 'No photo saved yet.');
  }
  return person_photo;
}

async function ping() {
  const endpoint = await getEndpoint();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), HEALTH_TIMEOUT_MS);
  try {
    const res = await fetch(`${endpoint}/health`, { cache: 'no-store', signal: controller.signal });
    if (!res.ok) return { ok: false, endpoint, error: `Server returned HTTP ${res.status}.` };
    return { ok: true, endpoint, ...(await res.json()) };
  } catch {
    return { ok: false, endpoint, error: `Cannot reach ${endpoint} — is the local server running?` };
  } finally {
    clearTimeout(timer);
  }
}

function isDataUrl(value) {
  return typeof value === 'string' && value.startsWith('data:image/');
}

// A garment can arrive as a page URL, a remote URL, or bytes already read by a
// drop / file picker. Only the first two need fetching.
async function resolveGarment(ref) {
  if (!ref) throw failure('GARMENT', 'No garment image was provided.');
  if (isDataUrl(ref)) {
    if (ref.length > GARMENT_MAX_BYTES * 1.4) throw failure('GARMENT', 'Garment image is too large.');
    return ref;
  }
  if (!/^https?:/i.test(ref)) {
    throw failure('GARMENT', 'Garment reference is neither an image URL nor a data URL.');
  }
  return fetchGarmentAsDataUrl(ref);
}

async function runTryOn(garmentRef, category) {
  const endpoint = await getEndpoint();
  const token = await getToken();
  const [personImage, garmentImage] = await Promise.all([
    getPersonPhoto(),
    resolveGarment(garmentRef),
  ]);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TRYON_TIMEOUT_MS);
  let res;
  try {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    res = await fetch(`${endpoint}/tryon`, {
      method: 'POST',
      headers,
      signal: controller.signal,
      body: JSON.stringify({
        person_image: personImage,
        garment_image: garmentImage,
        category: category || null,
      }),
    });
  } catch {
    throw failure(
      controller.signal.aborted ? 'TIMEOUT' : 'NO_SERVER',
      controller.signal.aborted
        ? `No answer from ${endpoint} within ${Math.round(TRYON_TIMEOUT_MS / 1000)}s.`
        : `Nothing answered on ${endpoint}.`,
    );
  } finally {
    clearTimeout(timer);
  }

  const payload = await res.json().catch(() => null);
  if (res.status === 401 || res.status === 403) {
    // Origin refusal or a missing token: retrying cannot help until the
    // operator pastes the current token into the popup.
    throw failure(
      'AUTH',
      payload?.error
        ? `The local server refused this request: ${payload.error}.`
        : 'The local server refused this request. Check the access token in the popup.',
    );
  }
  if (!res.ok) {
    // 503 means the server answered but has no backend; a refused connection is
    // NO_SERVER. Collapsing both into "server not running" sent users to check a
    // process that was already up.
    throw failure(res.status === 503 ? 'NO_MODEL' : 'SERVER',
      payload?.error || payload?.reason || `Local inference failed (HTTP ${res.status}).`);
  }
  if (!payload?.image) throw failure('EMPTY', 'Local server returned no image.');
  return payload.image;
}

// 8x8 dHash over a 9x8 greyscale thumbnail — the shipped extension's dedupe
// primitive: 72 luma samples, 64 left/right comparisons, 16 hex characters.
function packHash(luma) {
  let bits = 0n;
  for (let row = 0; row < 8; row += 1) {
    for (let col = 0; col < 8; col += 1) {
      const left = luma[row * 9 + col];
      const right = luma[row * 9 + col + 1];
      bits = (bits << 1n) | (left > right ? 1n : 0n);
    }
  }
  return bits.toString(16).padStart(16, '0');
}

async function hashImage(url) {
  if (!isPublicHttpUrl(url)) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), GARMENT_FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, { credentials: 'omit', signal: controller.signal });
    if (!res.ok) return null;
    const type = (res.headers.get('content-type') || '').split(';')[0].trim();
    if (type && !/^image\//i.test(type)) return null;
    const bitmap = await createImageBitmap(await res.blob(), {
      resizeWidth: 9,
      resizeHeight: 8,
      resizeQuality: 'low',
    });
    const canvas = new OffscreenCanvas(9, 8);
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(bitmap, 0, 0, 9, 8);
    const data = ctx.getImageData(0, 0, 9, 8).data;
    const luma = [];
    for (let i = 0; i < 72; i += 1) {
      luma.push(0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]);
    }
    return packHash(luma);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage)
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  // Only this extension's own contexts may drive the worker. A page has no
  // route here today, and this keeps that true if a bridge is ever added.
  if (sender?.id && sender.id !== chrome.runtime.id) return false;
  if (message?.type === 'PING') {
    ping().then(sendResponse);
    return true;
  }

  if (message?.type === 'HASH_IMAGE') {
    hashImage(message.url)
      .then((hash) => sendResponse(hash ? { hash } : {}))
      .catch(() => sendResponse({}));
    return true;
  }

  if (message?.type === 'OPEN_SETUP') {
    chrome.runtime.openOptionsPage();
    sendResponse({ ok: true });
    return false;
  }

  if (message?.type === 'TRYON') {
    runTryOn(message.garmentRef || message.garmentUrl, message.category)
      .then((image) => sendResponse({ ok: true, image }))
      .catch((err) =>
        sendResponse({
          ok: false,
          code: err?.code || 'SERVER',
          error: String(err?.message || err),
        }),
      );
    return true;
  }

  return false;
});

if (typeof module !== 'undefined' && module.exports) module.exports = { packHash, isPublicHttpUrl };
