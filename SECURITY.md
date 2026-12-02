# Security Policy

## Supported versions

The `1.x` line is supported with security fixes. The current release is
`1.3.0`.

| Version | Supported |
| --- | --- |
| 1.x | Yes |
| < 1.0 | No |

Because the extension has no auto-update channel of its own, the supported
version is whatever is on the `main` branch and the latest tagged release.
If you are running a fork, you are responsible for merging fixes.

## Reporting a vulnerability

**Do not open a public issue, discussion, or pull request for a
vulnerability.** Public reports give attackers a head start and cannot be
quietly contained.

Report privately through GitHub Security Advisories:

https://github.com/NamaniNikhil/local-fitting-room/security/advisories/new

Include, where possible:

- affected version or commit;
- which component is affected (extension, service worker, local server,
  token/CORS handling, URL fetching);
- reproduction steps or a minimal proof of concept;
- the security impact you believe it has;
- whether the issue requires a malicious page, a malicious server, or local
  access.

Please redact real API keys, access tokens, and personal photos. A synthetic
image or a throwaway key is enough to demonstrate a problem.

## Response targets

- **Acknowledgement:** within 72 hours.
- **Initial triage:** within 7 days, with a severity assessment and a
  remediation plan or a request for more information.
- **Fix and disclosure:** coordinated with you. We will credit reporters who
  want credit, and we will publish an advisory once a fix is available.

These are targets, not a service-level agreement. This is a single-maintainer
project; if a report is complex, expect an update rather than silence.

## Scope

In scope:

- The Chrome MV3 extension: `manifest.json`, `background.js`, content scripts
  in `content/`, `content.js`, `popup.js`, `setup.js`, and the associated HTML.
- The local server: `server/tryon_server.py` and `server/backends/`.
- Access control around `/tryon` and `/health`: bearer-token handling, CORS
  origin policy, preflight behavior, and constant-time comparison.
- SSRF protections for page-derived garment URLs in `background.js`
  (loopback, private, link-local, CGNAT, metadata, and encoded-host bypasses).
- Injection, path traversal, denial-of-service, and data-exposure issues in
  request parsing, base64/image decoding, payload limits, and response
  handling.
- Privacy issues where the code sends data somewhere the documentation does
  not disclose.

Out of scope:

- OpenRouter, CatVTON, and upstream model providers: their availability,
  pricing, content policies, model behavior, data retention, and account
  security. Report those to the provider.
- Chrome, Chromium, and the browser's extension sandbox, permission prompts,
  or rendering engine.
- Vulnerabilities that require an attacker who already controls the user's
  machine, browser profile, or the server process.
- Missing hardening that has no demonstrated impact, such as a report that a
  local server with no authentication would be dangerous if exposed — the
  documentation already states that it must stay on loopback.
- Model output quality, bias, or offensive generations. These are model
  properties, not server vulnerabilities; use the provider's reporting channel
  where applicable.
- Denial of service from an operator deliberately sending huge images to their
  own server beyond the documented payload limits.

## Known design boundaries

These are intentional and are not vulnerabilities by themselves:

- The server binds `127.0.0.1` by default. Exposing it is an operator decision
  that requires a token, TLS, and firewall rules.
- Requests with no `Origin` header are allowed so that curl, tests, and the
  extension's service worker can work. Browser cross-origin requests are
  filtered.
- The server has no rate limiting and no multi-user accounting.
- The person photo is stored in `chrome.storage.local` in plain form, readable
  by the extension. It is not encrypted at rest by this project.
- Local inference is not a confidentiality boundary against someone with
  access to the machine or the browser profile.

See [docs/threat-model.md](docs/threat-model.md) for the full model.

## Safe harbor

We will not pursue legal action against researchers who make a good-faith
effort to follow this policy, avoid privacy violations and destructive testing,
and give us reasonable time to fix an issue before public disclosure.
