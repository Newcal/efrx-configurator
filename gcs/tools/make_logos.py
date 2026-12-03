#!/usr/bin/env python3
"""Builds every EFRX GCS logo asset from gcs/brand/efr_logo_1920x1080.png (the full Elk Fish Robotics logo).

  python3 gcs/tools/make_logos.py

Splash: full logo with the ELK FISH ROBOTICS text. Toolbar logo, launcher icons: the elk, fish and robot marks
(the text is unreadable at icon size).
"""
import base64
import io
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / 'brand' / 'efr_logo_1920x1080.png'
RES = ROOT / 'custom' / 'android' / 'res'
BG = (7, 8, 11)


def bbox(img: Image.Image, y_max: int | None = None) -> tuple[int, int, int, int]:
    a = np.asarray(img.convert('RGB')).astype(int).max(axis=2) > 60
    if y_max is not None:
        a[y_max:] = False
    ys, xs = np.where(a)
    return int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1


def pad(box, p, w, h):
    return max(0, box[0] - p), max(0, box[1] - p), min(w, box[2] + p), min(h, box[3] + p)


def with_alpha(img: Image.Image) -> Image.Image:
    """Black background becomes transparent, the coloured strokes stay opaque."""
    rgb = np.asarray(img.convert('RGB')).astype(np.float32)
    alpha = np.clip((rgb.max(axis=2) - 25) * 4, 0, 255).astype(np.uint8)
    out = np.dstack([rgb.astype(np.uint8), alpha])
    return Image.fromarray(out, 'RGBA')


def on_square(img: Image.Image, size: int, fill: float, bg) -> Image.Image:
    sq = Image.new('RGBA', (size, size), bg)
    w = int(size * fill)
    h = round(img.height * w / img.width)
    mark = img.resize((w, h), Image.LANCZOS)
    sq.alpha_composite(mark, ((size - w) // 2, (size - h) // 2))
    return sq


def save_png(img: Image.Image, path: Path):
    path.parent.mkdir(parents=True, exist_ok=True)
    img.save(path, optimize=True)
    print(path.relative_to(ROOT), img.size, path.stat().st_size // 1024, 'kB')


src = Image.open(SRC).convert('RGB')
W, H = src.size

# Splash: full logo on black, shown centred at a fixed dp size by splashscreen.xml
full = src.crop(pad(bbox(src), 40, W, H))
full = full.resize((1200, round(full.height * 1200 / full.width)), Image.LANCZOS)
save_png(full.quantize(256, dither=Image.Dither.NONE).convert('RGB'), RES / 'drawable-nodpi' / 'efrx_splash.png')

# Marks only (elk, fish, robot), transparent background
text_top = 780
marks = with_alpha(src.crop(pad(bbox(src, text_top), 12, W, text_top)))



def packed(img: Image.Image, gap_ratio: float = 0.08) -> Image.Image:
    """The three marks moved close together, so they stay readable at icon size."""
    a = np.asarray(img)[:, :, 3] > 40
    cols = a.any(axis=0)
    parts, x = [], 0
    while x < len(cols):
        if cols[x]:
            start = x
            while x < len(cols) and (cols[x] or cols[x:x + 40].any()):
                x += 1
            parts.append(img.crop((start, 0, x, img.height)))
        x += 1
    gap = int(img.height * gap_ratio)
    out = Image.new('RGBA', (sum(p.width for p in parts) + gap * (len(parts) - 1), img.height), (0, 0, 0, 0))
    x = 0
    for p in parts:
        out.alpha_composite(p, (x, 0))
        x += p.width + gap
    return out


compact = packed(marks)
print('marks', marks.size, 'compact', compact.size)

# Toolbar and map logo: QGCLogoFull.svg (the SVG wraps a PNG, the logo is a photo-like raster)
tb = compact.resize((400, round(compact.height * 400 / compact.width)), Image.LANCZOS)
buf = io.BytesIO()
tb.save(buf, 'PNG', optimize=True)
b64 = base64.b64encode(buf.getvalue()).decode()
svg = (f'<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" '
       f'width="{tb.width}" height="{tb.height}" viewBox="0 0 {tb.width} {tb.height}">\n'
       f'<image width="{tb.width}" height="{tb.height}" xlink:href="data:image/png;base64,{b64}"/>\n</svg>\n')
(ROOT / 'custom' / 'res' / 'Images' / 'EfrxLogo.svg').write_text(svg)
print('custom/res/Images/EfrxLogo.svg', tb.size)

# Launcher: adaptive foreground (432 px, 66 % safe zone) and legacy square icons
save_png(on_square(compact, 432, 0.66, (0, 0, 0, 0)), RES / 'drawable-xxxhdpi' / 'efrx_launcher_foreground.png')
for d, s in {'ldpi': 36, 'mdpi': 48, 'hdpi': 72, 'xhdpi': 96, 'xxhdpi': 144, 'xxxhdpi': 192}.items():
    icon = on_square(compact, s, 0.94, BG + (255,)).convert('RGB')
    save_png(icon, RES / f'mipmap-{d}' / 'ic_launcher.png')
    save_png(icon, RES / f'drawable-{d}' / 'icon.png')
