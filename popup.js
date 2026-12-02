'use strict';

const DEFAULT_ENDPOINT = 'http://127.0.0.1:8765';

const $ = (id) => document.getElementById(id);

const dot = $('status-dot');
const label = $('status-label');
const detail = $('status-detail');
const endpointInput = $('endpoint');
const tokenInput = $('server-token');
const photoInput = $('photo');
const preview = $('photo-preview');
const placeholder = $('photo-placeholder');
const photoName = $('photo-name');
const photoNote = $('photo-note');
const editPhoto = $('edit-photo');

$('version').textContent = `v${chrome.runtime.getManifest().version}`;

function setStatus(state, text, extra = '') {
  dot.dataset.state = state;
  label.textContent = text;
  detail.textContent = extra;
}

async function checkServer() {
  setStatus('busy', 'Checking server…');
  let response;
  try {
    response = await chrome.runtime.sendMessage({ type: 'PING' });
  } catch (err) {
    setStatus('error', 'Extension not reachable', String(err?.message || err));
    return;
  }

  if (!response?.ok) {
    setStatus('error', 'Server offline', response?.error || 'Start the local server.');
    return;
  }
  if (response.ready) {
    setStatus('ok', 'Ready', `${response.backend || 'unknown'} · ${response.endpoint || ''}`);
    return;
  }
  setStatus('error', 'Model not loaded', response.reason || 'See the server README.');
}

function showPhoto(dataUrl) {
  const has = Boolean(dataUrl);
  if (has) preview.src = dataUrl;
  else preview.removeAttribute('src');
  preview.dataset.has = has ? '1' : '0';
  placeholder.dataset.has = has ? '1' : '0';
  photoName.textContent = has ? 'Photo saved' : 'No photo yet';
  photoNote.textContent = has ? 'Used for every try-on.' : 'Try-on needs one photo of you.';
  editPhoto.textContent = has ? 'Replace' : 'Add';
}

async function loadSettings() {
  const { endpoint, server_token: token, person_photo: photo } = await chrome.storage.local.get([
    'endpoint',
    'server_token',
    'person_photo',
  ]);
  endpointInput.value = endpoint || DEFAULT_ENDPOINT;
  tokenInput.value = token || '';
  showPhoto(photo || null);
}

async function savePhoto(file) {
  if (!file.type.startsWith('image/')) {
    setStatus('error', 'Unsupported file', 'Pick a JPG, PNG, or WebP image.');
    return;
  }
  const reader = new FileReader();
  reader.onload = async () => {
    await chrome.storage.local.set({ person_photo: reader.result });
    showPhoto(reader.result);
    setStatus('ok', 'Photo saved', 'Stored in this browser profile.');
  };
  reader.onerror = () => setStatus('error', 'Could not read that file');
  reader.readAsDataURL(file);
}

// A photo is a two-state control: Add when empty, Replace when set. Removing it
// lives on the setup page, where the camera and drag-drop already are.
editPhoto.addEventListener('click', () => photoInput.click());

photoInput.addEventListener('change', () => {
  const file = photoInput.files?.[0];
  if (file) savePhoto(file);
  photoInput.value = '';
});

endpointInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') $('save-endpoint').click();
});

tokenInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') $('save-endpoint').click();
});

$('save-endpoint').addEventListener('click', async () => {
  const value = endpointInput.value.trim().replace(/\/+$/, '') || DEFAULT_ENDPOINT;
  endpointInput.value = value;
  await chrome.storage.local.set({ endpoint: value, server_token: tokenInput.value.trim() });
  checkServer();
});

$('recheck').addEventListener('click', checkServer);

$('open-setup').addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
  window.close();
});

loadSettings().then(checkServer);
