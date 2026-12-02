"""OpenRouter image-model adapter.

Uses OpenRouter's dedicated Image API (POST /api/v1/images) with two reference
images: the person, then the garment. Request/response image editing — seconds
per result, not a realtime video stream.

Stdlib only: no SDK, no requests, no torch.

    export OPENROUTER_API_KEY=sk-or-...
    export OPENROUTER_MODEL=bytedance-seed/seedream-5-0-flash   # default
    python3 server/tryon_server.py --backend openrouter

Validate the chosen model against the live catalog before switching (no key
needed — the discovery endpoint is public):

    python3 server/backends/openrouter.py --check

Verified response shape (buffered):

    {"created": ..., "data": [{"b64_json": "<base64>", "media_type": "image/png"}],
     "usage": {"cost": 0.04, ...}}

`media_type` is authoritative and may not be PNG (vector models return
image/svg+xml), which is why `generate` returns (bytes, mime) rather than bytes.
"""

from __future__ import annotations

import base64
import json
import os
import struct
import sys
import urllib.error
import urllib.request
import zlib

NAME = "openrouter"

API_URL = "https://openrouter.ai/api/v1/images"
DISCOVERY_URL = "https://openrouter.ai/api/v1/images/models"
DEFAULT_MODEL = "bytedance-seed/seedream-5-0-flash"
TIMEOUT_SECONDS = 180

# Reference-image editors worth trying for try-on, strongest identity
# preservation first. All verified present in the catalog with
# `input_references` advertised on the model record.
SUGGESTED_MODELS = (
    "bytedance-seed/seedream-5-0-flash",
    "bytedance-seed/seedream-5-0-pro",
    "krea/k3-edit",
    "google/gemini-3-pro-image",
    "openai/gpt-image-2.6-sunburst",
)

# Category -> how the garment is referred to in the instruction.
CATEGORY_PROMPTS = {
    "top": "top / shirt",
    "outerwear": "jacket or coat",
    "dress": "dress",
    "bottom": "trousers / skirt",
    "shoes": "shoes",
}


def _env(name: str, default: str | None = None) -> str | None:
    value = os.environ.get(name)
    if isinstance(value, str) and value.strip():
        return value.strip()
    return default


def availability() -> str | None:
    """Return a human-readable blocker, or None when inference can run."""
    if not _env("OPENROUTER_API_KEY"):
        return (
            "OPENROUTER_API_KEY is not set. Create a key at "
            "https://openrouter.ai/keys and export it before starting the server."
        )
    return None


def sniff_mime(data: bytes) -> str:
    """Label bytes we did not get a media_type for."""
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    if data[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    if data[:6] in (b"GIF87a", b"GIF89a"):
        return "image/gif"
    if data[:5] == b"<?xml" or data.lstrip()[:4] == b"<svg":
        return "image/svg+xml"
    return "image/png"


HINTS = {
    401: "key rejected - check OPENROUTER_API_KEY",
    402: "no credits on this account - add them at https://openrouter.ai/settings/credits",
    404: "unknown model - run --check to list valid ids",
    429: "rate limited - retry shortly",
}


def explain_http_error(status: int, body: str) -> str:
    """Turn an OpenRouter error body into something actionable.

    The interesting part is usually not the status code: a 402 says the
    account has no purchased credits, which reads like an auth failure but is
    not one.
    """
    detail = body.strip()[:300]
    try:
        payload = json.loads(body)
        message = (payload.get("error") or {}).get("message")
        if isinstance(message, str) and message:
            detail = message
    except Exception:
        pass
    hint = HINTS.get(status) or ("provider error - retry or switch model" if status >= 500 else "")
    return f"OpenRouter HTTP {status}: {detail}" + (f" ({hint})" if hint else "")


def _data_url(data: bytes) -> str:
    return f"data:{sniff_mime(data)};base64," + base64.b64encode(data).decode("ascii")


def build_payload(person_image: str, garment_image: str, category: str | None) -> dict:
    """Assemble the request body. Split out so it can be checked without network."""
    subject = CATEGORY_PROMPTS.get(category or "", "garment")
    prompt = (
        "Photorealistic virtual try-on. Keep the person in the first image exactly as they are: "
        "same face, hair, skin tone, body shape, pose, camera framing and background. "
        f"Replace only their {subject} with the item of clothing in the second image, matching its "
        "colour, pattern, texture, seams and cut, with realistic fabric drape and lighting. "
        "Change nothing else. Do not add text, watermarks, logos or extra limbs."
    )
    return {
        "model": _env("OPENROUTER_MODEL", DEFAULT_MODEL),
        "prompt": prompt,
        "input_references": [
            {"type": "image_url", "image_url": {"url": person_image}},
            {"type": "image_url", "image_url": {"url": garment_image}},
        ],
        "output_format": "png",
        "n": 1,
    }


def _fetch(url: str) -> bytes:
    request = urllib.request.Request(url, headers={"User-Agent": "local-tryon/1.0"})
    with urllib.request.urlopen(request, timeout=TIMEOUT_SECONDS) as response:
        return response.read()


def extract_image(payload: dict, fetch=_fetch) -> tuple[bytes, str] | None:
    """Return (bytes, mime) from a response, tolerating known shapes.

    Documented shape is `data[i].b64_json` + optional `media_type`. URL and
    flat variants are accepted defensively; bytes are sniffed when no
    media_type is given.
    """
    containers: list[dict] = []
    for key in ("data", "images", "output", "result"):
        value = payload.get(key)
        if isinstance(value, list):
            containers.extend(item for item in value if isinstance(item, dict))
        elif isinstance(value, dict):
            containers.append(value)
    containers.append(payload)

    for item in containers:
        media = item.get("media_type") or item.get("mime_type")
        if not isinstance(media, str) or not media.startswith("image/"):
            media = None

        for key in ("b64_json", "b64", "base64", "image_base64", "image"):
            value = item.get(key)
            if isinstance(value, str) and value:
                raw = value.split("base64,", 1)[-1]
                try:
                    data = base64.b64decode(raw, validate=True)
                except Exception:
                    continue
                return data, (media or sniff_mime(data))

        for key in ("url", "image_url"):
            value = item.get(key)
            if isinstance(value, dict):
                value = value.get("url")
            if isinstance(value, str) and value.startswith("http"):
                data = fetch(value)
                return data, (media or sniff_mime(data))
    return None


def discover(timeout: int = 30) -> list[dict]:
    """Fetch the public image-model catalog. No API key required."""
    request = urllib.request.Request(DISCOVERY_URL, headers={"User-Agent": "local-tryon/1.0"})
    with urllib.request.urlopen(request, timeout=timeout) as response:
        return json.loads(response.read()).get("data") or []


def _param_keys(record: dict) -> set[str]:
    """`supported_parameters` is a dict in current payloads, a list in older ones."""
    params = record.get("supported_parameters")
    if isinstance(params, dict):
        return set(params)
    if isinstance(params, list):
        return {str(item) for item in params}
    return set()


def check_model(model_id: str | None = None) -> dict:
    """Report whether a model exists and accepts reference images."""
    model_id = model_id or _env("OPENROUTER_MODEL", DEFAULT_MODEL)
    rows = discover()
    match = next((m for m in rows if m.get("id") == model_id), None)
    if not match:
        return {"model": model_id, "found": False, "catalog_size": len(rows)}
    arch = match.get("architecture") or {}
    return {
        "model": model_id,
        "found": True,
        "catalog_size": len(rows),
        "input_references": "input_references" in _param_keys(match),
        "input_modalities": arch.get("input_modalities"),
        "output_modalities": arch.get("output_modalities"),
    }


def generate(person_png: bytes, garment_png: bytes, category: str | None) -> tuple[bytes, str]:
    """One try-on request. Returns (image bytes, mime type)."""
    blocker = availability()
    if blocker:
        raise RuntimeError(blocker)

    payload = build_payload(_data_url(person_png), _data_url(garment_png), category)

    request = urllib.request.Request(
        API_URL,
        data=json.dumps(payload).encode("utf-8"),
        method="POST",
        headers={
            "Authorization": "Bearer " + (_env("OPENROUTER_API_KEY") or ""),
            "Content-Type": "application/json",
            "HTTP-Referer": _env("OPENROUTER_SITE_URL", "http://127.0.0.1:8765"),
            "X-Title": _env("OPENROUTER_APP_NAME", "Local Virtual Try-On"),
        },
    )

    try:
        with urllib.request.urlopen(request, timeout=TIMEOUT_SECONDS) as response:
            body = json.loads(response.read())
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", "replace")
        raise RuntimeError(explain_http_error(exc.code, body)) from exc
    except urllib.error.URLError as exc:
        raise RuntimeError(f"OpenRouter unreachable: {exc.reason}") from exc

    usage = body.get("usage") if isinstance(body, dict) else None
    if isinstance(usage, dict) and usage.get("cost") is not None:
        sys.stderr.write(f"[tryon] openrouter cost: ${usage['cost']}\n")

    result = extract_image(body)
    if not result:
        raise RuntimeError("OpenRouter returned no image: " + json.dumps(body)[:500])
    return result


def _solid_png(width: int, height: int, rgb: tuple[int, int, int]) -> bytes:
    """Minimal PNG encoder, so --live needs no imaging library."""
    raw = b"".join(b"\x00" + bytes(rgb) * width for _ in range(height))

    def chunk(tag: bytes, data: bytes) -> bytes:
        return (
            struct.pack(">I", len(data))
            + tag
            + data
            + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
        )

    header = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", header)
        + chunk(b"IDAT", zlib.compress(raw, 6))
        + chunk(b"IEND", b"")
    )


def live_check(write_to: str = "/tmp/openrouter-tryon.png") -> dict:
    """Perform one real generation and report the shape actually returned."""
    person = _solid_png(384, 512, (214, 172, 140))
    garment = _solid_png(384, 512, (34, 74, 190))
    started = __import__("time").monotonic()
    data, mime = generate(person, garment, "top")
    elapsed = round(__import__("time").monotonic() - started, 2)
    with open(write_to, "wb") as handle:
        handle.write(data)
    return {
        "model": _env("OPENROUTER_MODEL", DEFAULT_MODEL),
        "ok": True,
        "mime": mime,
        "bytes": len(data),
        "seconds": elapsed,
        "sniffed_mime": sniff_mime(data),
        "saved_to": write_to,
    }


if __name__ == "__main__":
    if "--check" in sys.argv[1:]:
        try:
            print(json.dumps(check_model(), indent=2))
        except Exception as exc:  # noqa: BLE001 - diagnostic entry point
            print(json.dumps({"error": str(exc)}))
            raise SystemExit(1)
    elif "--live" in sys.argv[1:]:
        if availability():
            print(json.dumps({"ok": False, "error": availability()}))
            raise SystemExit(2)
        try:
            print(json.dumps(live_check(), indent=2))
        except Exception as exc:  # noqa: BLE001 - diagnostic entry point
            print(json.dumps({"ok": False, "error": str(exc)}))
            raise SystemExit(1)
    else:
        print(__doc__)
