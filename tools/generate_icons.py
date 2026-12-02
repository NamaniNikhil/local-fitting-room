#!/usr/bin/env python3
"""Generate the original Local Fitting Room icon set.

No third-party imaging libraries: this writes RGBA PNGs with zlib and draws
a simple garment mark on a rounded teal tile at 4x supersampling. The SVG in
assets/ is the same geometry, kept for designers and store listings.

    python3 tools/generate_icons.py
"""

from __future__ import annotations

import math
import os
import struct
import zlib

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ICON_DIR = os.path.join(ROOT, "icons")
ASSET_DIR = os.path.join(ROOT, "assets")

BG = (15, 118, 110, 255)        # deep teal
FG = (248, 250, 252, 255)       # warm white
SHADE = (13, 148, 136, 255)     # subtle collar shade
SIZES = (16, 32, 48, 128)
SS = 4                          # supersampling factor

# Shirt silhouette in normalized coordinates. Points trace the left sleeve,
# body, then mirror across x=0.5 back up the right side.
SHIRT = (
    (0.50, 0.30),
    (0.72, 0.33),
    (0.90, 0.43),
    (0.83, 0.57),
    (0.70, 0.49),
    (0.70, 0.79),
    (0.30, 0.79),
    (0.30, 0.49),
    (0.17, 0.57),
    (0.10, 0.43),
    (0.28, 0.33),
)


def _rounded_rect(x: float, y: float, size: float, radius: float) -> bool:
    cx = min(max(x, radius), size - radius)
    cy = min(max(y, radius), size - radius)
    return (x - cx) ** 2 + (y - cy) ** 2 <= radius ** 2


def _point_in_poly(x: float, y: float, points) -> bool:
    inside = False
    j = len(points) - 1
    for i, (xi, yi) in enumerate(points):
        xj, yj = points[j]
        if (yi > y) != (yj > y):
            if x < (xj - xi) * (y - yi) / (yj - yi) + xi:
                inside = not inside
        j = i
    return inside


def _point_in_ellipse(x: float, y: float, cx: float, cy: float, rx: float, ry: float) -> bool:
    return ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1.0


def render(size: int) -> bytearray:
    hi = size * SS
    buf = bytearray(hi * hi * 4)

    for py in range(hi):
        y = (py + 0.5) / hi
        for px in range(hi):
            x = (px + 0.5) / hi
            color = (0, 0, 0, 0)
            if _rounded_rect(x * hi, y * hi, hi, hi * 0.22):
                color = BG
                if _point_in_poly(x, y, SHIRT):
                    color = FG
                # Crew neck: cut a filled ellipse back to the tile colour.
                if _point_in_ellipse(x, y, 0.50, 0.32, 0.095, 0.075):
                    color = BG
                # A thin shade under the neckline reads better at 16 px.
                if _point_in_ellipse(x, y, 0.50, 0.345, 0.115, 0.055) and not _point_in_ellipse(
                    x, y, 0.50, 0.32, 0.095, 0.075
                ):
                    color = SHADE
            offset = (py * hi + px) * 4
            buf[offset:offset + 4] = bytes(color)

    # Box-filter down to the target size using premultiplied alpha so the
    # transparent corners do not produce a dark fringe.
    out = bytearray(size * size * 4)
    area = SS * SS
    for oy in range(size):
        for ox in range(size):
            r = g = b = a = 0
            for dy in range(SS):
                for dx in range(SS):
                    i = (((oy * SS + dy) * hi) + (ox * SS + dx)) * 4
                    alpha = buf[i + 3]
                    r += buf[i] * alpha
                    g += buf[i + 1] * alpha
                    b += buf[i + 2] * alpha
                    a += alpha
            j = (oy * size + ox) * 4
            if a:
                out[j] = round(r / a)
                out[j + 1] = round(g / a)
                out[j + 2] = round(b / a)
                out[j + 3] = round(a / area)
    return out


def write_png(path: str, size: int, pixels: bytearray) -> None:
    def chunk(tag: bytes, data: bytes) -> bytes:
        return (
            struct.pack(">I", len(data))
            + tag
            + data
            + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
        )

    stride = size * 4
    raw = b"".join(b"\x00" + bytes(pixels[y * stride:(y + 1) * stride]) for y in range(size))
    header = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    with open(path, "wb") as handle:
        handle.write(
            b"\x89PNG\r\n\x1a\n"
            + chunk(b"IHDR", header)
            + chunk(b"IDAT", zlib.compress(raw, 9))
            + chunk(b"IEND", b"")
        )


def write_svg(path: str) -> None:
    points = " ".join(f"{x * 128:.2f},{y * 128:.2f}" for x, y in SHIRT)
    svg = f"""<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128" role="img" aria-label="Local Fitting Room">
  <rect width="128" height="128" rx="28" fill="#0f766e"/>
  <polygon points="{points}" fill="#f8fafc"/>
  <ellipse cx="64" cy="41" rx="12" ry="9.6" fill="#0f766e"/>
  <ellipse cx="64" cy="44.5" rx="14.7" ry="7" fill="#0d9488"/>
  <ellipse cx="64" cy="41" rx="12" ry="9.6" fill="#0f766e"/>
</svg>
"""
    with open(path, "w", encoding="utf-8") as handle:
        handle.write(svg)


def main() -> int:
    os.makedirs(ICON_DIR, exist_ok=True)
    os.makedirs(ASSET_DIR, exist_ok=True)
    for size in SIZES:
        path = os.path.join(ICON_DIR, f"icon{size}.png")
        write_png(path, size, render(size))
        print(f"{path} ({os.path.getsize(path)} bytes)")
    svg_path = os.path.join(ASSET_DIR, "icon-source.svg")
    write_svg(svg_path)
    print(f"{svg_path} ({os.path.getsize(svg_path)} bytes)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
