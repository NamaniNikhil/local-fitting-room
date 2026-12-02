# Backends

The server is an HTTP shell around a pluggable inference backend. A backend is
a Python module in `server/backends/` that turns two images into one image. It
does not parse HTTP, handle auth, or decode request bodies.

## The contract

From [`server/backends/__init__.py`](../server/backends/__init__.py):

```python
NAME: str

def generate(
    person_png: bytes,
    garment_png: bytes,
    category: str | None,
) -> bytes | tuple[bytes, str]:
    ...

# Optional.
def availability() -> str | None:
    ...
```

- **`NAME`** is a short identifier shown by `/health` and used in logs. If the
  module omits it, the loader fills it with the module name.
- **`generate`** receives the decoded person image and garment image as bytes,
  plus an optional category string. It returns either encoded bytes (treated as
  `image/png`) or a `(bytes, mime)` tuple.
- **`availability`** is optional. It is called once at load time. Return a
  human-readable blocker string when the backend cannot serve inference — a
  missing environment variable, a missing model directory, missing Python
  modules — or `None` when it can.
- **`BackendUnavailable`** is the exception to raise when the module imports but
  cannot run. The server reports its message in a `503` instead of a generic
  `500`.

Rules that matter in practice:

1. **Never return the input image as a placeholder.** A clear blocker is better
   than output that looks like a working try-on.
2. **Do not do network calls or spend money in `availability()`.** It runs at
   startup, before any user request.
3. **Return the real MIME type when it may not be PNG.** The server accepts a
   tuple only when the MIME string starts with `image/`; a bare `bytes` return
   is labeled `image/png`.
4. **Confine optional dependencies to the backend.** Import `torch` or
   `diffusers` inside `generate()` or lazily inside the pipeline builder, not at
   module import, so `availability()` can report them missing instead of
   crashing the loader.
5. **Treat category as a hint.** The extension sends `top`, `outerwear`,
   `dress`, `bottom`, `shoes`, or `null`. A backend should have a sensible
   default for anything else.

Categories come from the widget and the setup page. Extending the set means
updating the extension's classifier and the backend prompt tables together.

## Minimal example

```python
"""Echo-free example that always fails clearly until configured."""

import os

NAME = "example"


def availability() -> str | None:
    if not os.environ.get("EXAMPLE_MODEL_DIR"):
        return "EXAMPLE_MODEL_DIR is not set; see docs/backends.md"
    return None


def generate(person_png: bytes, garment_png: bytes, category: str | None):
    # Real work goes here: decode, run the model, encode the result.
    # Return (bytes, "image/png") or bare bytes.
    raise RuntimeError("example backend has no model implementation")
```

Register it by starting the server with `--backend example`. The loader imports
`server.backends.<name>`; there is no registry file to edit.

## `catvton` — local GPU inference

A diffusers inpainting pipeline that runs on the operator's machine. The person
and garment images never leave the host.

### Environment

| Variable | Required | Meaning |
| --- | --- | --- |
| `CATVTON_MODEL_DIR` | Yes | Path to a CatVTON-compatible diffusers checkpoint (expanded with `~`) |
| `CATVTON_BASE_MODEL` | No | Base-model hint listed in the adapter docstring and `.env.example`; the current code loads the checkpoint at `CATVTON_MODEL_DIR` directly |

### Dependencies

```bash
pip install torch torchvision diffusers transformers accelerate safetensors pillow
```

`availability()` checks for `torch`, `diffusers`, `transformers`, and `PIL`, and
verifies that `CATVTON_MODEL_DIR` exists. If any check fails, `/health` reports
the reason and `/tryon` answers `503` with that reason.

### Run

```bash
export CATVTON_MODEL_DIR=~/models/CatVTON
export CATVTON_BASE_MODEL=stabilityai/stable-diffusion-inpainting
python3 server/tryon_server.py --backend catvton --port 8765
```

### Behavior and limits

- Device selection is CUDA when available, then Apple MPS, then CPU. Half
  precision is used on CUDA; CPU and MPS use float32.
- The pipeline is built once and cached in the module for the process lifetime.
- The mask is a fixed rectangle over the torso
  (`28%–72%` width, `18%–62%` height). It is deliberately conservative, not a
  human-parsing segmentation. Dresses, shoes, and unusual poses will not be
  masked correctly.
- The garment image is decoded and passed into scope, but the current adapter
  does not condition on it beyond the fixed prompt; full garment conditioning is
  an integration point. The output is an inpainting render, not a claim of
  production CatVTON quality.
- Generation uses 30 inference steps, guidance scale 2.5, and a fixed seed
  (`42`) for reproducibility. Inference time depends entirely on the hardware.

## `openrouter` — hosted image model

Sends the person image, the garment image, and an instruction prompt to
OpenRouter's Image API (`POST https://openrouter.ai/api/v1/images`). This is a
request/response image edit, not a video stream.

### Environment

| Variable | Required | Default | Meaning |
| --- | --- | --- | --- |
| `OPENROUTER_API_KEY` | Yes | — | OpenRouter API key, sent as a bearer token |
| `OPENROUTER_MODEL` | No | `bytedance-seed/seedream-5-0-flash` | Image model id |
| `OPENROUTER_SITE_URL` | No | `http://127.0.0.1:8765` | `HTTP-Referer` attribution header |
| `OPENROUTER_APP_NAME` | No | `Local Virtual Try-On` | `X-Title` attribution header |

No SDK is used: the backend is standard-library `urllib`, `json`, `base64`, and
`zlib`.

### Run

```bash
export OPENROUTER_API_KEY=sk-or-...
export OPENROUTER_MODEL=bytedance-seed/seedream-5-0-flash
python3 server/tryon_server.py --backend openrouter --port 8765
```

### Privacy and cost

The person photo and garment are sent to OpenRouter, which routes them to the
selected upstream model provider. The request is billed to the OpenRouter
account that owns the key. The server writes the reported `usage.cost` to stderr
when the response includes it. There is no batching, caching, or retry that
would spend more without another request.

### Response handling

The backend accepts the documented buffered shape:

```json
{"data": [{"b64_json": "<base64>", "media_type": "image/png"}], "usage": {"cost": 0.04}}
```

`media_type` is authoritative. When it is absent, the bytes are sniffed for PNG,
JPEG, WebP, GIF, or SVG, defaulting to `image/png`. Vector models can return
`image/svg+xml`, which is why the backend returns `(bytes, mime)` rather than
bare bytes. The parser also tolerates URL-based and flat response variants
defensively.

HTTP errors get actionable messages: `401` key rejected, `402` no credits,
`404` unknown model, `429` rate limited. A `402` is an account-credit problem,
not an auth problem.

### Discovering and validating models

The catalog endpoint is public; no key or credits are needed:

```bash
python3 server/backends/openrouter.py --check
```

This prints the model id, whether it was found, the catalog size, whether it
advertises `input_references`, and its input/output modalities. A model that
does not accept reference images will not work for try-on.

To perform one real generation and inspect the returned shape (this spends
credit):

```bash
python3 server/backends/openrouter.py --live
```

The live check writes a PNG to `/tmp/openrouter-tryon.png` and prints MIME,
byte count, elapsed seconds, and the sniffed MIME. It uses generated solid-color
images, not personal photos.

## Adding a backend

1. Add `server/backends/<name>.py` with `NAME`, `generate`, and optionally
   `availability`.
2. Keep dependencies inside the backend and report them through
   `availability()`.
3. Test the failure path: with the environment unset, `/health` must explain
   why, and `/tryon` must return `503`, not `500` or a fake image.
4. Document environment variables, install commands, and privacy implications in
   this file, and add a row to the backend table in the [README](../README.md).
5. If the backend transmits images to a third party, update
   [docs/threat-model.md](threat-model.md) and say who receives them, what is
   retained, and who pays.
