# Support

## Where to ask

- **Usage questions and setup help:** GitHub Discussions is the right place.
  https://github.com/NamaniNikhil/local-fitting-room/discussions
- **Bug reports:** open an issue using the bug form. Include the extension and
  server versions, browser/OS, backend, and the steps that reproduce the
  problem.
- **Feature requests:** open an issue using the feature form. Describe the
  problem before the proposed solution.
- **Security vulnerabilities:** do **not** open an issue. Follow
  [SECURITY.md](SECURITY.md) and use GitHub Security Advisories.
- **Code of Conduct reports:** see [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) for
  the private reporting route.

The README and the files under [`docs/`](docs/) cover installation, the backend
contract, architecture, and the threat model. Check those first; most setup
failures are a missing token, an unset environment variable, or a server that
is not running.

## What is out of scope

Support does not extend to:

- **GPU driver and CUDA setup.** Installing NVIDIA drivers, matching CUDA and
  PyTorch versions, MPS configuration on macOS, and getting a GPU visible to
  Python are environment problems specific to your machine. Use your platform
  and PyTorch documentation. The server will tell you if `torch` is missing,
  but it will not configure your drivers.
- **Model weights, licenses, and model quality.** Where to obtain CatVTON
  weights, whether a checkpoint is licensed for your use, and why a particular
  render looks wrong are outside this project. The local mask is deliberately
  simple; see the limitations in the README.
- **OpenRouter accounts, credits, keys, billing, and model availability.**
  Those belong to OpenRouter and its upstream providers. An HTTP 401/402/404/429
  from OpenRouter is an account or catalog issue, not an extension bug.
- **Chrome Web Store support, browser policy, and enterprise installations.**
  This project is loaded unpacked from source. It does not provide a store
  listing, signing, or managed-policy support.
- **Recovering deleted photos or tokens.** The portrait lives only in the
  browser profile's extension storage. Removing the extension or clearing its
  data deletes it; there is no backup or account recovery.
- **Custom development, consulting, or guaranteed response times.** This is a
  volunteer, single-maintainer project.

## Before opening an issue

1. Restart the server and confirm the popup shows the backend as ready.
2. Confirm the token printed at startup matches the one saved in the popup.
3. Confirm `python3 server/backends/openrouter.py --check` succeeds if you use
   OpenRouter.
4. Reload the extension from `chrome://extensions` if you changed any content
   script or `manifest.json`.
5. Search existing issues and discussions.

When reporting a rendering bug, include the backend name, the browser and OS,
whether the garment came from a page URL or a local file, and the server's
stderr output with any keys or portraits redacted.
