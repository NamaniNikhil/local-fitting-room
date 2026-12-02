# Threat model

This document describes what the project protects, where trust changes hands,
and which risks are accepted. It covers the extension and the local server. It
does not cover OpenRouter's or a model provider's internal security.

## Assets

| Asset | Where it lives | Why it matters |
| --- | --- | --- |
| Person photo | `chrome.storage.local` as a data URL; in memory in the service worker; on the server during a request | A portrait is personal data. With the OpenRouter backend it leaves the machine |
| Garment and product data | Page DOM, extension storage history, request body | Reveals browsing and shopping activity |
| Server access token | `chrome.storage.local`; printed at server startup | Anyone with it can spend the operator's inference budget |
| OpenRouter API key | Server process environment (`.env`, shell) | Directly billable; compromise means charges and access to the account |
| Compute and credit | GPU/CPU on the host; OpenRouter account balance | Abuse causes cost, thermal load, and denial of service to the owner |
| Model weights | Operator-chosen `CATVTON_MODEL_DIR` outside the repository | Large, sometimes license-restricted assets |
| Integrity of the rendered image | Returned data URL, displayed by the widget | A tampered result misleads the user, but is not a privilege boundary |

## Trust boundaries

```text
┌──────────────────────────────┐
│ Untrusted page               │  DOM, markup, image URLs, scripts
│  (any site, <all_urls>)      │
└──────────────┬───────────────┘
               │ content scripts read DOM; page cannot call runtime directly
┌──────────────▼───────────────┐
│ Extension isolated world      │  gate / scan / buttons / session / content
│  + extension pages            │  popup, setup (trusted extension code)
└──────────────┬───────────────┘
               │ chrome.runtime messages, sender checked
┌──────────────▼───────────────┐
│ Service worker                │  sole network boundary; SSRF guard
└──────────────┬───────────────┘
               │ HTTP to 127.0.0.1 by default; bearer token; Origin policy
┌──────────────▼───────────────┐
│ Local server process          │  holds env secrets, reads model weights
└──────────────┬───────────────┘
               │ HTTPS (OpenRouter backend only) — leaves the trust boundary
┌──────────────▼───────────────┐
│ OpenRouter + upstream model   │  third party: retention, logging, policy
└──────────────────────────────┘
```

Boundary notes:

1. **Page → extension.** Content scripts share the DOM with the page but run in
   an isolated JavaScript world. Page markup is untrusted input: image URLs,
   dimensions, and page text can all be attacker-controlled. URL validation is
   literal-address validation; see the DNS residual risk below.
2. **Content script → service worker.** Messages are accepted only from this
   extension's own contexts (`sender.id` check). A page has no route to the
   worker.
3. **Service worker → server.** The worker has broad host permissions, so it
   validates page-derived URLs before fetching. The server trusts the token, not
   the network.
4. **Server → OpenRouter.** TLS protects the wire. Once accepted by OpenRouter,
   the images are outside this project's control.
5. **Process → host.** The server has the operator's file access and
   environment. A malicious backend is equivalent to running arbitrary code;
   backends are reviewed like code.

## STRIDE

| Threat | Example | Mitigation | Residual risk |
| --- | --- | --- | --- |
| **Spoofing** | A page pretends to be the extension and calls `/tryon`; a non-browser client forges `Origin` | Bearer token required; constant-time comparison; worker checks `sender.id` | A non-browser client that knows the token can call the server. Any `chrome-extension://` origin is accepted by the CORS policy, so another installed extension that learns the token could call it |
| **Tampering** | A page swaps a garment URL for a local address or an enormous file; malformed JSON confuses the parser | `isPublicHttpUrl()` blocks private/loopback/link-local/CGNAT/metadata hosts; 12 MiB fetch cap; 32 MiB body cap; strict JSON/base64 validation; content-type check | A public attacker-controlled image URL is still fetched. The extension displays untrusted images; image decoders are the browser's responsibility |
| **Repudiation** | No record of who ran which inference | Token is per-server instance and held by one operator; OpenRouter has its own account logs | There is no local audit log. Usage cannot be attributed beyond "whoever had the token" |
| **Information disclosure** | Portrait sent to a third party; token in terminal scrollback; photo in an unencrypted profile store | Loopback default; explicit privacy documentation; OpenRouter is opt-in; no image bodies in server logs | OpenRouter and its upstream provider receive the portrait and garment. `chrome.storage.local` is not encrypted by this project. Anyone with the browser profile or the `.env` can read the photo/key |
| **Denial of service** | Huge uploads, repeated inference, many concurrent requests | 32 MiB request cap; 12 MiB garment cap; request timeouts; validation before inference | **No rate limiting and no queue.** A local process or an exposed server can saturate GPU/CPU or spend credit. Threading means concurrent requests can exhaust memory |
| **Elevation of privilege** | Binding to `0.0.0.0` exposes inference and `/health` to the LAN; a malicious backend reads secrets | Loopback default; token; documented warning; backend code review | An operator who exposes the port without TLS, token, and firewall rules has effectively published an unauthenticated compute endpoint. `/health` is readable without a token, subject to CORS |

## Accepted residual risks

These are known and accepted for this project's scope. They are not
vulnerabilities by themselves, but a report that demonstrates a concrete path
to more impact is welcome.

- **The portrait is stored in plain form** in `chrome.storage.local`. The
  extension must read it to send it. It is not encrypted at rest and is
  readable by anyone with access to the browser profile or an extension with
  equivalent permissions.
- **OpenRouter sees the images and bills the account.** The operator chooses
  this backend; the documentation states the trade-off. Retention and model
  behavior are governed by OpenRouter and the upstream provider.
- **The local server has no authentication beyond the bearer token and no rate
  limiting.** It is designed for one user on one machine. Exposing it is an
  operator decision, and the README says what that requires.
- **Any `chrome-extension://` origin is allowed by CORS.** The policy is a
  prefix match, not an allow-list of this extension's ID. A token is still
  required for `/tryon`, and `/health` carries no user data. An extension ID
  allow-list would be stricter but would break unpacked installs whose ID
  changes; the current choice is deliberate.
- **Garment fetching still reaches arbitrary public hosts.** The SSRF guard
  blocks private and local targets, but a page can point the worker at any
  public image URL. Requests omit credentials and are size- and type-limited.
- **The SSRF guard validates the URL, not the resolved address.** Hostnames
  that resolve to a private or link-local address (for example a wildcard DNS
  service encoding `169.254.169.254`) pass `isPublicHttpUrl()`, because a
  content script cannot resolve DNS before `fetch`. The impact is bounded: the
  fetched bytes go only to the operator's own inference server and the rendered
  result is shown to the operator, so there is no path to return the response
  to the page. Closing it fully needs resolution checks in the service worker
  or a proxy that re-validates the connected peer.
- **The client-side session limit is not a security control.** It is a UX
  budget (5 try-ons, 60-second inactivity reset) and can be reset by reloading
  or clearing storage.
- **Model behavior is not a security boundary.** The local mask is a fixed
  torso rectangle, and the hosted model may produce unexpected output. Neither
  is treated as an authorization or safety control.
- **No integrity protection on the returned image.** The server response is
  trusted as the configured endpoint's output. A compromised server can return
  anything; it already has the portrait.
- **Secrets can leak through process listings or shell history** if passed with
  `--token` on the command line or exported carelessly. Prefer `.env` with
  restrictive permissions, and remember `.env` is gitignored.

## Out of scope

- Security of OpenRouter, CatVTON, the selected model, and their hosting.
- Chrome's extension sandbox, permission model, image decoders, and network
  stack.
- An attacker who already controls the machine, the browser profile, or the
  server process.
- Availability, pricing, content policy, and output quality of third-party
  models.
- Physical access and device theft.

Report vulnerabilities in this project through
[GitHub Security Advisories](../SECURITY.md), not public issues.
