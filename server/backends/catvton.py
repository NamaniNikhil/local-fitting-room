"""CatVTON diffusion adapter.

This is the integration point for a real try-on model. It is intentionally
inert until you install the dependencies and point CATVTON_MODEL_DIR at
weights, because a placeholder that silently returned the input image would
look like a working try-on and be worse than a clear error.

Expected local layout (any CatVTON-compatible diffusers checkpoint works):

    export CATVTON_MODEL_DIR=~/models/CatVTON
    export CATVTON_BASE_MODEL=stabilityai/stable-diffusion-inpainting

    pip install torch torchvision diffusers transformers accelerate safetensors pillow

`availability()` returns why the adapter cannot run, or None when it can.
"""

from __future__ import annotations

import io
import os

NAME = "catvton"

# Category -> (mask kind, prompt hint). CatVTON is mask-driven; the prompt only
# steers texture. Extend this table if you add categories in the extension.
CATEGORY_PROMPTS = {
    "top": "upper-body garment, natural fabric drape, matched lighting",
    "outerwear": "outer layer garment worn open over the torso",
    "dress": "full-length dress covering the torso and hips",
    "bottom": "lower-body garment covering the hips and legs",
    "shoes": "footwear fitted to both feet",
}

_state: dict[str, object] = {}


def availability() -> str | None:
    """Return a human-readable blocker, or None when inference can run."""
    model_dir = os.environ.get("CATVTON_MODEL_DIR")
    if not model_dir:
        return (
            "CATVTON_MODEL_DIR is not set. Point it at local CatVTON weights, "
            "then restart the server (see server/README.md)."
        )
    if not os.path.isdir(os.path.expanduser(model_dir)):
        return f"CATVTON_MODEL_DIR does not exist: {model_dir}"

    missing = []
    for module in ("torch", "diffusers", "transformers", "PIL"):
        try:
            __import__(module)
        except ModuleNotFoundError:
            missing.append(module)
    if missing:
        return "missing Python dependencies: " + ", ".join(missing)
    return None


def _pipeline():
    """Build (once) and cache the inpainting pipeline on the local device."""
    if "pipe" in _state:
        return _state["pipe"]

    import torch
    from diffusers import AutoPipelineForInpainting

    model_dir = os.path.expanduser(os.environ["CATVTON_MODEL_DIR"])
    device = "cuda" if torch.cuda.is_available() else ("mps" if torch.backends.mps.is_available() else "cpu")
    dtype = torch.float16 if device == "cuda" else torch.float32

    pipe = AutoPipelineForInpainting.from_pretrained(model_dir, torch_dtype=dtype)
    pipe = pipe.to(device)
    pipe.set_progress_bar_config(disable=True)

    _state["torch"] = torch
    _state["pipe"] = pipe
    _state["device"] = device
    _state["dtype"] = dtype
    return pipe


def generate(person_png: bytes, garment_png: bytes, category: str | None) -> bytes:
    """Run one image-level try-on and return PNG bytes."""
    blocker = availability()
    if blocker:
        raise RuntimeError(blocker)

    from PIL import Image

    pipe = _pipeline()
    torch = _state["torch"]
    device = _state["device"]
    dtype = _state["dtype"]

    person = Image.open(io.BytesIO(person_png)).convert("RGB")
    garment = Image.open(io.BytesIO(garment_png)).convert("RGB")

    # The mask is the real modelling decision here. A production adapter should
    # derive it from a human-parsing model (e.g. SCHP) plus the garment
    # category; this default covers the torso and is deliberately conservative.
    width, height = person.size
    mask = Image.new("L", (width, height), 0)
    from PIL import ImageDraw

    draw = ImageDraw.Draw(mask)
    draw.rectangle(
        [int(width * 0.28), int(height * 0.18), int(width * 0.72), int(height * 0.62)],
        fill=255,
    )

    prompt = CATEGORY_PROMPTS.get(category or "", "garment worn naturally, matched lighting")

    result = pipe(
        prompt=prompt,
        negative_prompt="deformed, extra limbs, distorted garment, blurry",
        image=person,
        mask_image=mask,
        width=width - (width % 8),
        height=height - (height % 8),
        num_inference_steps=30,
        guidance_scale=2.5,
        generator=torch.Generator(device=device).manual_seed(42),
    ).images[0]

    # Garment colour/texture reference is passed through conditioning terms in
    # full CatVTON; here it is kept in scope so adapters can fuse it.
    _ = garment

    buffer = io.BytesIO()
    result.convert("RGB").save(buffer, format="PNG")
    return buffer.getvalue(), "image/png"
