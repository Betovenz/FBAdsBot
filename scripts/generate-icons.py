"""Generate crisp anti-aliased RGBA PNG icons for FB Ads Bot extension using stdlib only."""

from __future__ import annotations

import math
import struct
import zlib
from pathlib import Path


def _png_chunk(chunk_type: bytes, data: bytes) -> bytes:
    chunk = chunk_type + data
    crc = zlib.crc32(chunk) & 0xFFFFFFFF
    return struct.pack(">I", len(data)) + chunk + struct.pack(">I", crc)


def _encode_png(width: int, height: int, rgba_rows: list[bytearray]) -> bytes:
    raw = bytearray()
    for row in rgba_rows:
        raw.append(0)  # filter type 0 (None)
        raw.extend(row)

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    idat = zlib.compress(bytes(raw), level=9)
    return (
        b"\x89PNG\r\n\x1a\n"
        + _png_chunk(b"IHDR", ihdr)
        + _png_chunk(b"IDAT", idat)
        + _png_chunk(b"IEND", b"")
    )


def _sd_rounded_box(px: float, py: float, bx: float, by: float, r: float) -> float:
    qx = abs(px) - bx + r
    qy = abs(py) - by + r
    outside = math.hypot(max(qx, 0.0), max(qy, 0.0))
    inside = min(max(qx, qy), 0.0)
    return outside + inside - r


def _sd_segment(px: float, py: float, ax: float, ay: float, bx: float, by: float) -> float:
    pax, pay = px - ax, py - ay
    bax, bay = bx - ax, by - ay
    denom = bax * bax + bay * bay
    h = 0.0 if denom == 0.0 else max(0.0, min(1.0, (pax * bax + pay * bay) / denom))
    return math.hypot(pax - bax * h, pay - bay * h)


def _point_in_triangle(
    px: float, py: float, ax: float, ay: float, bx: float, by: float, cx: float, cy: float
) -> bool:
    def sign(x1: float, y1: float, x2: float, y2: float, x3: float, y3: float) -> float:
        return (x1 - x3) * (y2 - y3) - (x2 - x3) * (y1 - y3)

    d1 = sign(px, py, ax, ay, bx, by)
    d2 = sign(px, py, bx, by, cx, cy)
    d3 = sign(px, py, cx, cy, ax, ay)
    has_neg = (d1 < 0) or (d2 < 0) or (d3 < 0)
    has_pos = (d1 > 0) or (d2 > 0) or (d3 > 0)
    return not (has_neg and has_pos)


def _sd_triangle(
    px: float, py: float, ax: float, ay: float, bx: float, by: float, cx: float, cy: float
) -> float:
    d = min(
        _sd_segment(px, py, ax, ay, bx, by),
        _sd_segment(px, py, bx, by, cx, cy),
        _sd_segment(px, py, cx, cy, ax, ay),
    )
    return -d if _point_in_triangle(px, py, ax, ay, bx, by, cx, cy) else d


def _clamp01(v: float) -> float:
    return 0.0 if v < 0.0 else (1.0 if v > 1.0 else v)


def _mix(a: float, b: float, t: float) -> float:
    return a + (b - a) * t


def render_icon(size: int) -> bytes:
    """Render a rounded blue-to-indigo badge with a crisp white lightning emblem."""
    rows: list[bytearray] = []
    aa = 1.15 / size  # anti-alias band in normalized [-1, 1] coords
    # Lightning bolt formed from two crisp overlapping triangles (top-right to bottom-left)
    tri1 = (0.14, -0.58, -0.34, 0.08, 0.06, 0.08)
    tri2 = (-0.14, 0.58, 0.34, -0.08, -0.06, -0.08)

    for y in range(size):
        row = bytearray(size * 4)
        ny = ((y + 0.5) / size) * 2.0 - 1.0
        for x in range(size):
            nx = ((x + 0.5) / size) * 2.0 - 1.0

            # Outer rounded badge
            sd_bg = _sd_rounded_box(nx, ny, 0.90, 0.90, 0.42)
            bg_alpha = _clamp01(0.5 - sd_bg / aa)
            if bg_alpha <= 0.0:
                continue

            # Diagonal gradient: #1877F2 (24,119,242) -> #4F46E5 (79,70,229)
            t = _clamp01((nx + ny + 1.6) / 3.2)
            r = _mix(24.0, 79.0, t)
            g = _mix(119.0, 70.0, t)
            b = _mix(242.0, 229.0, t)

            # Subtle inner top-left highlight sheen
            sheen = _clamp01(1.0 - math.hypot(nx + 0.35, ny + 0.35) * 0.9) * 0.14
            r = _mix(r, 255.0, sheen)
            g = _mix(g, 255.0, sheen)
            b = _mix(b, 255.0, sheen)

            # Inner lightning bolt emblem
            d_bolt = min(_sd_triangle(nx, ny, *tri1), _sd_triangle(nx, ny, *tri2))
            bolt_cov = _clamp01(0.5 - d_bolt / (aa * 1.1))

            # Subtle cyan-blue glow around bolt
            glow = _clamp01(1.0 - max(0.0, d_bolt) / 0.16) * 0.18 * (1.0 - bolt_cov)
            r = _mix(r, 147.0, glow)
            g = _mix(g, 197.0, glow)
            b = _mix(b, 253.0, glow)

            # Composite white emblem over badge
            r = _mix(r, 255.0, bolt_cov)
            g = _mix(g, 255.0, bolt_cov)
            b = _mix(b, 255.0, bolt_cov)

            idx = x * 4
            row[idx] = int(round(r))
            row[idx + 1] = int(round(g))
            row[idx + 2] = int(round(b))
            row[idx + 3] = int(round(bg_alpha * 255.0))
        rows.append(row)

    return _encode_png(size, size, rows)


def main() -> None:
    out_dir = Path(__file__).resolve().parent.parent / "extension" / "icons"
    out_dir.mkdir(parents=True, exist_ok=True)
    for size in (16, 32, 48, 128):
        out_path = out_dir / f"icon{size}.png"
        out_path.write_bytes(render_icon(size))
        print(f"Generated {out_path} ({out_path.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
