# Architecture

Local Fitting Room has two processes: a Chrome extension and a user-run Python
server. They talk over HTTP on loopback by default. There is no build step, no
package manager, and no hosted component owned by the project.

## Components

| Component | Path | Runtime | Role |
| --- | --- | --- | --- |
| Gate | `content/gate.js` | Content script (isolated world) | Decides whether the page is a fashion/product context; classifies garment category |
| Scanner | `content/scan.js` | Content script | Finds candidate garment images, including inside shadow roots; resolves URLs and groups two-up galleries |
| Buttons | `content/buttons.js` | Content script | Qualifies image elements and computes placement for the Try-On control |
| Session | `content/session.js` | Content script | Pure clock formatting, error taxonomy, and session-end copy |
| Widget | `content.js` | Content script | Shadow-DOM UI, state machine, drag/drop, page picker, history, save |
| Service worker | `background.js` | MV3 background | Sole network boundary: validate/fetch garments, attach token, POST `/tryon`, hash images |
| Popup | `popup.html`, `popup.js`, `ui.css` | Extension page | Server status, endpoint and token fields, portrait add/replace |
| Setup | `setup.html`, `setup.js`, `ui.css` | Options page (full tab) | Webcam capture, file upload, manual garment and test render, delete actions |
| Server | `server/tryon_server.py` | Python process | HTTP shell: origin policy, bearer auth, payload limits, base64 decoding, response framing |
| Backends | `server/backends/*.py` | Python process | Inference adapters behind a small contract |

Content scripts are listed in `manifest.json` in the order `gate`, `scan`,
`buttons`, `session`, `content`. They run at `document_idle` on `<all_urls>` and
communicate through `window.__ltryon` globals rather than imports. Changing the
load order breaks the widget.

## Execution contexts

| Context | DOM access | Network | Extension APIs | Notes |
| --- | --- | --- | --- | --- |
| Content scripts | Yes (page DOM, isolated JS world) | No direct cross-origin fetches | `chrome.storage`, `chrome.runtime` | Cannot read page JavaScript variables; see the page DOM only |
| Service worker | No | Yes, subject to host permissions | `chrome.storage`, `chrome.runtime` | Host permissions include `<all_urls>` and `http://127.0.0.1/*` |
| Popup | Yes | Indirect via messages | `chrome.storage`, `chrome.runtime` | Closes when a camera permission prompt would appear, which is why capture lives on the setup page |
| Setup page | Yes | Indirect via messages | `chrome.storage`, `chrome.runtime` | Full tab; owns `getUserMedia` and file inputs |
| Server | No | Inbound loopback; outbound only for OpenRouter | None | Separate OS process with the operator's environment and credentials |

The service worker is the only place that fetches page-derived URLs or talks to
the inference server. Content scripts ask it to do so by message.

## Message flow

### Try-on

```text
[page] user drops/picks a garment
  content.js
    ├─ optional HASH_IMAGE {url} ──► background.js ──► dHash of 9×8 thumbnail
    └─ TRYON {garmentRef, category}
         │
         ▼
  background.js
    ├─ reads chrome.storage.local: person_photo, endpoint, server_token
    ├─ resolveGarment(ref):
    │    data URL  → use as-is (size checked)
    │    http(s)   → isPublicHttpUrl() → fetch (20 s budget, credentials omitted)
    │                 content-type must be image/*, max 12 MiB
    └─ POST {endpoint}/tryon
         Authorization: Bearer <token>   (when a token is stored)
         {
           "person_image":  "data:image/...;base64,...",
           "garment_image": "data:image/...;base64,...",
           "category":      "top" | "outerwear" | "dress" | "bottom" | "shoes" | null
         }
              │
              ▼
  tryon_server.py
    ├─ Origin allowed?             no → 403
    ├─ Bearer token valid?         no → 401
    ├─ Content-Length ≤ 32 MiB?    no → 413
    ├─ JSON + base64 valid?        no → 400
    ├─ backend loaded?             no → 503 with reason
    └─ backend.generate(person, garment, category)
         → bytes | (bytes, mime)
              │
              ▼
  200 {"image": "data:<mime>;base64,..."}
              │
              ▼
  content.js renders the still image; result stays in the widget
```

### Health

`PING` from the popup or setup page → service worker `GET {endpoint}/health`
with a 5-second budget → `{ok, ready, backend, reason, endpoint}`. A reachable
server with no ready backend is shown as "Model not loaded"; an unreachable
server is "Server offline".

### Other messages

| Message | Sender | Handler |
| --- | --- | --- |
| `TRYON` | Content script, setup page | `runTryOn()` in `background.js` |
| `PING` | Popup, setup page | `ping()` in `background.js` |
| `HASH_IMAGE` | Content script | `hashImage()` dHash dedupe |
| `OPEN_SETUP` | Content script | `chrome.runtime.openOptionsPage()` |

The service worker ignores messages whose `sender.id` is not this extension.
Content scripts never receive page-originated `runtime` messages.

## Storage

All persistent extension state is in `chrome.storage.local`. There is no sync
storage and no server-side account.

| Key | Written by | Shape | Purpose |
| --- | --- | --- | --- |
| `person_photo` | Popup, setup page | Data URL (`data:image/...`) | The single portrait used for every try-on |
| `garment_image` | Setup page | Data URL | Manual test render on the setup page only |
| `endpoint` | Popup | String, default `http://127.0.0.1:8765` | Inference server base URL |
| `server_token` | Popup | String | Bearer token sent on `/tryon` |
| `ltryon_history` | `content.js` | Array of up to 25 `{garment_url, product_url, hostname, ts}` | Restores the last garment per host and feeds the widget's history |

`window.sessionStorage` holds `_ltryon_open` (`"1"` or `"0"`) so the widget's
open state survives a tab reload. It is not shared across tabs.

Deleting the extension or clearing its data removes the portrait and token.
There is no backup, export, or recovery path.

## Limits and timeouts

These are enforced in code; they are product and robustness limits, not a
security boundary.

| Limit | Value | Where |
| --- | --- | --- |
| Try-ons per session | 5 | `content.js` (`SESSION_MAX_IMAGES`) |
| Inactivity reset | 60 s | `content.js` (`SESSION_INACTIVITY_SECONDS`) |
| Garment history | 25 entries | `content.js` (`HISTORY_LIMIT`) |
| Garment fetch size | 12 MiB | `background.js` |
| Garment fetch timeout | 20 s | `background.js` |
| Try-on request timeout | 180 s | `background.js` |
| Health timeout | 5 s | `background.js` |
| Server request body | 32 MiB | `server/tryon_server.py` |
| OpenRouter request timeout | 180 s | `server/backends/openrouter.py` |

The session counter resets when the user starts a new session or after the
inactivity window. It is client-side state; restarting the page or clearing
storage resets it.

## Server internals

`tryon_server.py` is a `ThreadingHTTPServer` with two routes:

- `GET /health` → readiness, backend name, and a blocker reason when degraded.
- `POST /tryon` → validation, inference, and a base64 data URL response.

Backend loading happens once at startup. A backend that cannot run still
leaves the server up and answering `/health`; `/tryon` returns `503` with the
specific blocker. Request handling order is deliberate: origin, token,
`Content-Length`, body parsing, then backend readiness, so a malformed body is a
`400` rather than a masked `503`.

The server logs request lines to stderr. It does not persist images, write
request bodies to disk, or send telemetry. The OpenRouter backend logs the
reported per-request cost to stderr when the response includes it.

## Why there is no build step

The extension is small enough to read: plain scripts, inline CSS in the widget,
and no framework. Avoiding a bundler keeps the shipped code identical to the
source, removes a supply-chain surface, and lets a user load the repository
directly with "Load unpacked". The cost is that modules are loaded in manifest
order and communicate through globals, which is why load order and the dual
`module.exports` / `window.__ltryon` exports must be preserved.
