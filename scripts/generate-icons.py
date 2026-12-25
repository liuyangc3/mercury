#!/usr/bin/env python3
"""Generate simple PNG icons without third-party image libraries."""

from __future__ import annotations

import struct
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "icons"


def chunk(tag: bytes, data: bytes) -> bytes:
    return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)


def write_png(path: Path, size: int, pixels: list[list[tuple[int, int, int, int]]]) -> None:
    raw = bytearray()
    for y in range(size):
        raw.append(0)
        for x in range(size):
            raw.extend(pixels[y][x])
    ihdr = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(bytes(raw), 9)) + chunk(b"IEND", b"")
    path.write_bytes(png)


def lerp(a: int, b: int, t: float) -> int:
    return int(a + (b - a) * t)


def draw_icon(size: int) -> list[list[tuple[int, int, int, int]]]:
    pixels: list[list[tuple[int, int, int, int]]] = []
    radius = size * 0.22
    pad = size * 0.06
    for y in range(size):
        row: list[tuple[int, int, int, int]] = []
        for x in range(size):
            # Rounded square mask
            cx = min(max(x + 0.5, pad + radius), size - pad - radius)
            cy = min(max(y + 0.5, pad + radius), size - pad - radius)
            dx = (x + 0.5) - cx
            dy = (y + 0.5) - cy
            inside_box = pad <= x + 0.5 <= size - pad and pad <= y + 0.5 <= size - pad
            in_corner = (x + 0.5 < pad + radius or x + 0.5 > size - pad - radius) and (
                y + 0.5 < pad + radius or y + 0.5 > size - pad - radius
            )
            inside = inside_box and (not in_corner or dx * dx + dy * dy <= radius * radius)
            if not inside:
                row.append((0, 0, 0, 0))
                continue

            t = y / max(size - 1, 1)
            r = lerp(79, 55, t)
            g = lerp(70, 48, t)
            b = lerp(229, 163, t)

            # Stylized "n" mark
            nx = (x + 0.5) / size
            ny = (y + 0.5) / size
            stroke = 0.09 if size >= 48 else 0.12
            left = 0.30
            right = 0.70
            top = 0.30
            bottom = 0.74
            on_left = abs(nx - left) <= stroke / 2 and top <= ny <= bottom
            on_right = abs(nx - right) <= stroke / 2 and top + 0.08 <= ny <= bottom
            # diagonal arch
            arch_t = (nx - left) / (right - left) if right != left else 0
            arch_y = top + 0.02 + (0.18 * (1 - (2 * arch_t - 1) ** 2))
            on_arch = left <= nx <= right and abs(ny - arch_y) <= stroke / 1.7
            if on_left or on_right or on_arch:
                row.append((255, 255, 255, 255))
            else:
                row.append((r, g, b, 255))
        pixels.append(row)
    return pixels


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    for size in (16, 48, 128):
        write_png(OUT / f"icon{size}.png", size, draw_icon(size))


if __name__ == "__main__":
    main()
