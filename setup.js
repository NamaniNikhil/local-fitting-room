'use strict';

// Camera and drag-and-drop live on this page rather than the popup on purpose:
// a 320px popup is dismissed by any focus change, and Chrome's camera
// permission prompt is exactly that — so the device request would die with it.

const MAX_DIM = 1280;
const JPEG_QUALITY = 0.9;

const statusDot = document.getElementById('status-dot');
const statusLabel = document.getElementById('status-label');
const statusDetail = document.getElementById('status-detail');
const diagEl = document.getElementById('diag');

const video = document.getElementById('video');
const cameraIdle = document.getElementById('camera-idle');
const cameraActions = document.getElementById('camera-actions');
const startCameraBtn = document.getElementById('start-camera');
const captureBtn = document.getElementById('capture');
const stopCameraBtn = document.getElementById('stop-camera');
const pickPersonBtn = document.getElementById('pick-person');
const personFile = document.getElementById('person-file');
const personPreview = document.getElementById('person-preview');
const clearPersonBtn = document.getElementById('clear-person');

const garmentZone = document.getElementById('garment-zone');
const pickGarmentBtn = document.getElementById('pick-garment');
const garmentFile = document.getElementById('garment-file');
const garmentPreview = document.getElementById('garment-preview');
const clearGarmentBtn = document.getElementById('clear-garment');
const categorySelect = document.getElementById('category');

const runBtn = document.getElementById('run');
const resultWrap = document.getElementById('result-wrap');
const resultImg = document.getElementById('result');

let stream = null;
let lastError = '';

function setStatus(state, label, detail = '') {
  statusDot.dataset.state = state;
  statusLabel.textContent = label;
  statusDetail.textContent = detail;
}

function setError(label, detail) {
  lastError = `${label}: ${detail}`;
  setStatus('error', label, detail);
  updateDiag();
}

/* ---------- diagnostics ---------- */

async function updateDiag() {
  if (!diagEl) return;
  const lines = [];
  lines.push(`extension id  : ${chrome.runtime?.id || 'unknown (not an extension page)'}`);
  lines.push(`page          : ${location.href}`);
  lines.push(`secure context: ${window.isSecureContext}`);
  lines.push(`mediaDevices  : ${navigator.mediaDevices ? 'available' : 'MISSING'}`);
  lines.push(`getUserMedia  : ${typeof navigator.mediaDevices?.getUserMedia === 'function' ? 'present' : 'MISSING'}`);
  try {
    const status = await navigator.permissions.query({ name: 'camera' });
    lines.push(`camera perm   : ${status.state}`);
    status.onchange = () => updateDiag();
  } catch (err) {
    lines.push(`camera perm   : unqueryable (${err?.name || err})`);
  }
  lines.push(`camera tracks : ${stream ? stream.getTracks().length : 0}${stream ? ` (${stream.getVideoTracks()[0]?.label || 'no label'})` : ''}`);
  lines.push(`last error    : ${lastError || 'none'}`);
  diagEl.textContent = lines.join('\n');
}

/* ---------- image helpers ---------- */

function scaleToCanvas(source, width, height) {
  const scale = Math.min(1, MAX_DIM / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  canvas.getContext('2d').drawImage(source, 0, 0, w, h);
  return { dataUrl: canvas.toDataURL('image/jpeg', JPEG_QUALITY), width: w, height: h };
}

async function blobToJpeg(blob) {
  const bitmap = await createImageBitmap(blob);
  const out = scaleToCanvas(bitmap, bitmap.width, bitmap.height);
  if (bitmap.close) bitmap.close();
  return out;
}

async function refToDataUrl(ref) {
  if (typeof ref !== 'string') return (await blobToJpeg(ref)).dataUrl;
  if (ref.startsWith('data:image/')) return ref;
  const res = await fetch(ref, { credentials: 'omit' });
  if (!res.ok) throw new Error(`Could not fetch that image (HTTP ${res.status}).`);
  const blob = await res.blob();
  if (!blob.type.startsWith('image/')) throw new Error(`That URL is not an image (${blob.type || 'unknown'}).`);
  return (await blobToJpeg(blob)).dataUrl;
}

async function ping() {
  let response;
  try {
    response = await chrome.runtime.sendMessage({ type: 'PING' });
  } catch (err) {
    setError('Cannot talk to the extension', String(err?.message || err));
    return;
  }
  if (!response?.ok) {
    setError('Server unreachable', response?.error || 'Start the local server.');
    return;
  }
  if (response.ready) {
    setStatus('ok', 'Ready', `${response.backend || 'unknown'} · ${response.endpoint || ''}`);
    return;
  }
  setError('Server up, no model loaded', response.reason || 'See the server README.');
}

/* ---------- camera ---------- */

async function startCamera() {
  if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
    setError(
      'No camera API on this page',
      'Open this page with the popup\'s "Open setup" button. A chrome-extension:// tab is required.'
    );
    return;
  }
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 960 } },
      audio: false,
    });
  } catch (err) {
    const name = err?.name || 'Error';
    const hints = {
      NotAllowedError:
        'Permission denied. Click the camera icon in the address bar, set it to Allow, then press Start camera again.',
      NotFoundError: 'No camera was found on this machine.',
      NotReadableError: 'The camera is busy — close any other app or tab using it.',
      OverconstrainedError: 'This camera does not support the requested resolution.',
      SecurityError: 'Camera blocked for this origin. Open setup.html via the extension options page.',
      AbortError: 'The device was interrupted. Try again.',
    };
    setError('Camera unavailable', `${name}: ${hints[name] || err?.message || err}`);
    return;
  }

  video.hidden = false;
  video.srcObject = stream;
  await video.play().catch(() => {});
  cameraIdle.hidden = true;
  cameraActions.hidden = false;
  setStatus('ok', 'Camera live', 'Frame yourself head to knee, then press Capture.');
  updateDiag();
}

function stopCamera() {
  if (stream) {
    for (const track of stream.getTracks()) track.stop();
    stream = null;
  }
  video.srcObject = null;
  video.hidden = true;
  cameraActions.hidden = true;
  cameraIdle.hidden = false;
  updateDiag();
}

async function capture() {
  if (!stream || !video.videoWidth) {
    setError('No frame yet', 'Give the camera a second to start, then press Capture.');
    return;
  }
  const { dataUrl, width, height } = scaleToCanvas(video, video.videoWidth, video.videoHeight);
  await chrome.storage.local.set({ person_photo: dataUrl });
  showPerson(dataUrl);
  stopCamera();
  setStatus('ok', 'Photo saved', `Captured ${width}×${height}, stored locally.`);
}

/* ---------- storage ---------- */

function showPerson(dataUrl) {
  if (dataUrl) {
    personPreview.src = dataUrl;
    personPreview.dataset.has = '1';
  } else {
    personPreview.removeAttribute('src');
    personPreview.dataset.has = '0';
  }
}

function showGarment(dataUrl) {
  if (dataUrl) {
    garmentPreview.src = dataUrl;
    garmentPreview.dataset.has = '1';
  } else {
    garmentPreview.removeAttribute('src');
    garmentPreview.dataset.has = '0';
  }
}

async function savePersonFile(file) {
  try {
    const dataUrl = await refToDataUrl(file);
    await chrome.storage.local.set({ person_photo: dataUrl });
    showPerson(dataUrl);
    setStatus('ok', 'Photo saved', 'Uploaded and stored locally.');
  } catch (err) {
    setError('Could not read that image', String(err?.message || err));
  }
}

async function saveGarment(ref) {
  try {
    const dataUrl = await refToDataUrl(ref);
    await chrome.storage.local.set({ garment_image: dataUrl });
    showGarment(dataUrl);
    setStatus('ok', 'Garment saved', 'Press Run try-on to test it.');
  } catch (err) {
    setError('Could not use that image', String(err?.message || err));
  }
}

/* ---------- drag and drop ---------- */

function describeTransfer(transfer) {
  if (!transfer) return 'no dataTransfer';
  const types = Array.from(transfer.types || []);
  const files = transfer.files ? transfer.files.length : 0;
  return `types=[${types.join(',')}] files=${files}`;
}

function garmentRefFromTransfer(transfer) {
  if (!transfer) return null;
  const file = transfer.files && transfer.files[0];
  if (file && file.type && file.type.startsWith('image/')) return file;
  const uri = (transfer.getData('text/uri-list') || transfer.getData('text/plain') || '')
    .split('\n')[0]
    .trim();
  if (/^https?:/i.test(uri) || uri.startsWith('data:image/')) return uri;
  const html = transfer.getData('text/html') || '';
  const match = /<img[^>]+src=["']([^"']+)["']/i.exec(html);
  return match ? match[1] : null;
}

function handleGarmentDrop(event) {
  const ref = garmentRefFromTransfer(event.dataTransfer);
  if (!ref) {
    setError('Nothing usable in that drop', `Got ${describeTransfer(event.dataTransfer)}. Drag the image itself, or use Choose a file.`);
    return;
  }
  saveGarment(ref);
}

['dragenter', 'dragover'].forEach((type) => {
  garmentZone.addEventListener(type, (event) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    garmentZone.dataset.over = '1';
  });
});
['dragleave', 'dragend'].forEach((type) => {
  garmentZone.addEventListener(type, () => {
    garmentZone.dataset.over = '';
  });
});
garmentZone.addEventListener('drop', (event) => {
  event.preventDefault();
  event.stopPropagation();
  garmentZone.dataset.over = '';
  handleGarmentDrop(event);
});

// Anywhere else on the page: also treat a drop as a garment, and never let
// Chrome navigate away to the dropped file.
window.addEventListener('dragover', (event) => event.preventDefault());
window.addEventListener('drop', (event) => {
  event.preventDefault();
  if (garmentZone.contains(event.target)) return; // zone handler already ran
  handleGarmentDrop(event);
});

garmentZone.addEventListener('click', () => garmentFile.click());

/* ---------- wiring ---------- */

startCameraBtn.addEventListener('click', startCamera);
stopCameraBtn.addEventListener('click', stopCamera);
captureBtn.addEventListener('click', capture);

pickPersonBtn.addEventListener('click', () => personFile.click());
personFile.addEventListener('change', () => {
  const file = personFile.files?.[0];
  if (file) savePersonFile(file);
});

clearPersonBtn.addEventListener('click', async () => {
  await chrome.storage.local.remove('person_photo');
  showPerson(null);
  personFile.value = '';
  setStatus('', 'Photo removed');
});

pickGarmentBtn.addEventListener('click', () => garmentFile.click());
garmentFile.addEventListener('change', () => {
  const file = garmentFile.files?.[0];
  if (file) saveGarment(file);
});

clearGarmentBtn.addEventListener('click', async () => {
  await chrome.storage.local.remove('garment_image');
  showGarment(null);
  garmentFile.value = '';
  setStatus('', 'Garment removed');
});

document.getElementById('copy-diag').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(diagEl.textContent || '');
    setStatus('ok', 'Diagnostics copied');
  } catch {
    setError('Could not copy', 'Select the text in the Diagnostics box manually.');
  }
});

runBtn.addEventListener('click', async () => {
  const { person_photo: person, garment_image: garment } = await chrome.storage.local.get([
    'person_photo',
    'garment_image',
  ]);
  if (!person) {
    setError('No photo yet', 'Capture one with the camera or upload a file.');
    return;
  }
  if (!garment) {
    setError('No garment yet', 'Drop one above or choose a file.');
    return;
  }

  runBtn.disabled = true;
  runBtn.textContent = 'Running…';
  const started = Date.now();
  setStatus('busy', 'Running inference…', 'Usually 15–20 s on the hosted backend.');

  let response;
  try {
    response = await chrome.runtime.sendMessage({
      type: 'TRYON',
      garmentRef: garment,
      category: categorySelect.value || null,
    });
  } catch (err) {
    response = { ok: false, error: String(err?.message || err) };
  }

  runBtn.disabled = false;
  runBtn.textContent = 'Run try-on';
  if (!response?.ok) {
    setError('Try-on failed', response?.error || 'Unknown error.');
    return;
  }
  resultImg.src = response.image;
  resultWrap.dataset.has = '1';
  setStatus('ok', 'Done', `${((Date.now() - started) / 1000).toFixed(1)} s`);
});

window.addEventListener('pagehide', stopCamera);

chrome.storage.local.get(['person_photo', 'garment_image']).then(({ person_photo, garment_image }) => {
  showPerson(person_photo);
  showGarment(garment_image);
});

updateDiag();
ping();
