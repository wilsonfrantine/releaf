#!/usr/bin/env python3
"""
Generate Releaf Reader app icons and per-format file-handler icons.

Produces:
- web/icons/icon.svg (transparent botanical-green leaf silhouette, 92% fill)
- web/icons/icon-{16,32,48,64,128,192,256,512}.png (transparent desktop/web icons)
- web/icons/icon-maskable-512.png (dark #15171c full-bleed background for Android)
- web/icons/apple-touch-icon.png (180x180 dark #15171c background for iOS)
- web/icons/file-{pdf,epub,md,txt}-{16,32,48,128,256,512}.png (Windows/desktop file icons)

Lighting convention:
- Upper-left half of the leaf is lighter/brighter botanical green (#4fd196).
- Lower-right half of the leaf is deeper/darker botanical emerald (#1d865a).
"""

from __future__ import annotations

import math
from pathlib import Path
from PIL import Image, ImageChops, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
ICONS_DIR = ROOT / "web" / "icons"

# Brand botanical green palette (top-lit: upper half lighter, lower half darker)
LEAF_UPPER = (0x4F, 0xD1, 0x96, 255)   # #4fd196
LEAF_LOWER = (0x1D, 0x86, 0x5A, 255)   # #1d865a
LEAF_VEIN_LIGHT_BG = (0x10, 0x4E, 0x35, 255)  # #104e35
LEAF_VEIN_DARK_BG = (0x15, 0x17, 0x1C, 255)   # #15171c
DARK_BG = (0x15, 0x17, 0x1C, 255)             # #15171c

# Editorial file-type badge palette
FILE_TYPES = {
    "pdf": {
        "label": "PDF",
        "badge": (0xD9, 0x3F, 0x4A, 255),        # #d93f4a coral-red
        "badge_border": (0xB8, 0x2D, 0x38, 255), # #b82d38
    },
    "epub": {
        "label": "EPUB",
        "badge": (0x63, 0x66, 0xF1, 255),        # #6366f1 editorial indigo
        "badge_border": (0x4F, 0x46, 0xE5, 255), # #4f46e5
    },
    "md": {
        "label": "MD",
        "badge": (0x02, 0x84, 0xC7, 255),        # #0284c7 technical sky blue
        "badge_border": (0x03, 0x69, 0xA1, 255), # #0369a1
    },
    "txt": {
        "label": "TXT",
        "badge": (0x47, 0x55, 0x69, 255),        # #475569 refined slate
        "badge_border": (0x33, 0x41, 0x55, 255), # #334155
    },
}

APP_SIZES = [16, 32, 48, 64, 128, 192, 256, 512]
FILE_SIZES = [16, 32, 48, 128, 256, 512]

FONT_CANDIDATES = [
    "/usr/share/fonts/opentype/urw-base35/NimbusSans-Bold.otf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    "/usr/share/fonts/truetype/freefont/FreeSansBold.ttf",
]


def _load_bold_font(px: int) -> ImageFont.FreeTypeFont:
    for path in FONT_CANDIDATES:
        if Path(path).exists():
            return ImageFont.truetype(path, px)
    return ImageFont.load_default()


def _cubic_bezier(p0, p1, p2, p3, steps: int = 48):
    pts = []
    for i in range(steps + 1):
        t = i / steps
        mt = 1.0 - t
        x = (mt**3) * p0[0] + 3 * (mt**2) * t * p1[0] + 3 * mt * (t**2) * p2[0] + (t**3) * p3[0]
        y = (mt**3) * p0[1] + 3 * (mt**2) * t * p1[1] + 3 * mt * (t**2) * p2[1] + (t**3) * p3[1]
        pts.append((x, y))
    return pts


def draw_leaf(
    draw: ImageDraw.ImageDraw,
    cx: float,
    cy: float,
    size: float,
    vein_color=LEAF_VEIN_LIGHT_BG,
    vein_ratio: float = 0.088,
):
    """
    Draw the Releaf two-tone leaf centered at (cx, cy) with bounding box `size x size`.
    Matches SVG geometry normalized from original [7.5..24.5] (17x17):
      Upper-left half: M 0 1 L 0 0.5059 C 0 0.2118 0.2235 0 0.5176 0 L 1 0 Z
      Lower-right half: M 1 0 L 1 0.4941 C 1 0.7882 0.7765 1 0.4824 1 L 0 1 Z
      Vein: M 0 1 L 0.7176 0.2824
    """
    x0 = cx - size / 2.0
    y0 = cy - size / 2.0

    def pt(nx: float, ny: float):
        return (x0 + nx * size, y0 + ny * size)

    # Upper-left half (lighter botanical green)
    upper_curve = _cubic_bezier(
        pt(0.0, 8.6 / 17.0),
        pt(0.0, 3.6 / 17.0),
        pt(3.8 / 17.0, 0.0),
        pt(8.8 / 17.0, 0.0),
    )
    upper_poly = [pt(0.0, 1.0)] + upper_curve + [pt(1.0, 0.0)]
    draw.polygon(upper_poly, fill=LEAF_UPPER)

    # Lower-right half (darker botanical emerald)
    lower_curve = _cubic_bezier(
        pt(1.0, 8.4 / 17.0),
        pt(1.0, 13.4 / 17.0),
        pt(13.2 / 17.0, 1.0),
        pt(8.2 / 17.0, 1.0),
    )
    lower_poly = [pt(1.0, 0.0)] + lower_curve + [pt(0.0, 1.0)]
    draw.polygon(lower_poly, fill=LEAF_LOWER)

    # Central diagonal vein clipped cleanly to the leaf silhouette
    leaf_mask = Image.new("L", draw.im.size, 0)
    mask_draw = ImageDraw.Draw(leaf_mask)
    mask_draw.polygon(upper_poly, fill=255)
    mask_draw.polygon(lower_poly, fill=255)

    vein_layer = Image.new("RGBA", draw.im.size, (0, 0, 0, 0))
    vdraw = ImageDraw.Draw(vein_layer)
    vx0, vy0 = pt(0.0, 1.0)
    vx1, vy1 = pt(12.2 / 17.0, 4.8 / 17.0)
    w = max(1.0, size * vein_ratio)
    vdraw.line([(vx0, vy0), (vx1, vy1)], fill=vein_color, width=int(round(w)))
    r = w / 2.0
    vdraw.ellipse((vx1 - r, vy1 - r, vx1 + r, vy1 + r), fill=vein_color)
    clipped_alpha = ImageChops.multiply(vein_layer.getchannel("A"), leaf_mask)
    vein_layer.putalpha(clipped_alpha)
    draw._image.alpha_composite(vein_layer)


def write_app_svg():
    """Write web/icons/icon.svg (transparent background, 92% fill, darker lower half)."""
    # Original leaf spans 7.5..24.5 (17 units). Scale to 29.44 / 17 = 1.7318 inside 32x32.
    svg = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
  <defs>
    <clipPath id="releaf-clip">
      <path d="M7.5 24.5v-8.4c0-5 3.8-8.6 8.8-8.6H24.5v8.4c0 5-3.8 8.6-8.8 8.6H7.5z"/>
    </clipPath>
  </defs>
  <g transform="translate(16 16) scale(1.73) translate(-16 -16)" clip-path="url(#releaf-clip)">
    <path d="M7.5 24.5v-8.4c0-5 3.8-8.6 8.8-8.6H24.5L7.5 24.5z" fill="#4fd196"/>
    <path d="M24.5 7.5v8.4c0 5-3.8 8.6-8.8 8.6H7.5L24.5 7.5z" fill="#1d865a"/>
    <path d="M7.5 24.5l12.2-12.2" stroke="#104e35" stroke-width="1.5" stroke-linecap="round" fill="none"/>
  </g>
</svg>
"""
    (ICONS_DIR / "icon.svg").write_text(svg, encoding="utf-8")


def render_app_icon(size: int, bg_color=None, fill_ratio: float = 0.92, vein_color=LEAF_VEIN_LIGHT_BG) -> Image.Image:
    ss = 4 if size <= 256 else 2
    s = size * ss
    im = Image.new("RGBA", (s, s), bg_color if bg_color is not None else (0, 0, 0, 0))
    draw = ImageDraw.Draw(im)
    draw_leaf(
        draw,
        cx=s / 2.0,
        cy=s / 2.0,
        size=s * fill_ratio,
        vein_color=vein_color,
        vein_ratio=0.088 if size >= 32 else 0.105,
    )
    return im.resize((size, size), Image.Resampling.LANCZOS)


def render_file_icon(fmt: str, size: int) -> Image.Image:
    """
    Render a Windows 11-native style document icon:
    - Crisp vertical warm-white sheet (~94% height) with folded top-right corner
    - Botanical green Releaf leaf emblem on the upper page
    - Bold color-coded format banner (Word-like presence) on the lower-left/bottom
    - Simplified iconographic version at 16x16 for sharp List/Details readability
    """
    spec = FILE_TYPES[fmt]
    badge_color = spec["badge"]
    badge_border = spec["badge_border"]
    label = spec["label"]

    ss = 8 if size <= 32 else (4 if size <= 256 else 2)
    s = size * ss
    im = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    draw = ImageDraw.Draw(im)

    # Document sheet geometry (tall, full-bleed vertical presence like .docx)
    page_x0 = s * 0.15
    page_x1 = s * 0.93
    page_y0 = s * 0.03
    page_y1 = s * 0.97
    fold = s * 0.21
    corner_r = s * 0.065

    # Page body polygon with folded top-right corner
    page_fill = (0xF9, 0xFA, 0xFB, 255)
    page_stroke = (0xC5, 0xCE, 0xD8, 255)
    fold_fill = (0xDF, 0xE5, 0xEC, 255)

    def _arc_pts(cx, cy, r, start_deg, end_deg, steps=12):
        return [
            (
                cx + r * math.cos(math.radians(start_deg + (end_deg - start_deg) * i / steps)),
                cy + r * math.sin(math.radians(start_deg + (end_deg - start_deg) * i / steps)),
            )
            for i in range(steps + 1)
        ]

    page_poly = (
        _arc_pts(page_x0 + corner_r, page_y0 + corner_r, corner_r, 180, 270)
        + [(page_x1 - fold, page_y0), (page_x1, page_y0 + fold)]
        + _arc_pts(page_x1 - corner_r, page_y1 - corner_r, corner_r, 0, 90)
        + _arc_pts(page_x0 + corner_r, page_y1 - corner_r, corner_r, 90, 180)
    )

    # Soft shadow matching exact folded-corner polygon (no corner bleed)
    if size >= 48:
        shadow_offset = s * 0.014
        shadow_poly = [(x + shadow_offset, y + shadow_offset) for (x, y) in page_poly]
        draw.polygon(shadow_poly, fill=(0, 0, 0, 32))

    draw.polygon(page_poly, fill=page_fill)

    # Subtle page border
    border_w = max(1, int(round(s * (0.022 if size >= 48 else 0.045))))
    draw.line(page_poly + [page_poly[0]], fill=page_stroke, width=border_w, joint="curve")

    # Folded dog-ear triangle at top-right
    fold_r = s * 0.028
    fold_poly = [
        (page_x1 - fold, page_y0),
        (page_x1, page_y0 + fold),
        (page_x1 - fold + fold_r, page_y0 + fold),
        (page_x1 - fold, page_y0 + fold - fold_r),
    ]
    draw.polygon(fold_poly, fill=fold_fill)
    draw.line(
        [(page_x1 - fold, page_y0), (page_x1 - fold, page_y0 + fold), (page_x1, page_y0 + fold)],
        fill=page_stroke,
        width=max(1, int(round(border_w * 0.8))),
    )

    if size <= 16:
        # Crisp iconographic 16x16: mini green leaf in upper area + bold color band at bottom
        draw_leaf(
            draw,
            cx=(page_x0 + page_x1 - fold * 0.35) / 2.0,
            cy=s * 0.34,
            size=s * 0.34,
            vein_color=LEAF_VEIN_LIGHT_BG,
            vein_ratio=0.11,
        )
        band_x0 = s * 0.05
        band_x1 = s * 0.87
        band_y0 = s * 0.56
        band_y1 = s * 0.90
        draw.rounded_rectangle(
            (band_x0, band_y0, band_x1, band_y1),
            radius=s * 0.08,
            fill=badge_color,
        )
        return im.resize((size, size), Image.Resampling.LANCZOS)

    # Releaf botanical leaf emblem on upper half of the document
    leaf_cx = (page_x0 + page_x1 - fold * 0.25) / 2.0
    leaf_cy = s * 0.33
    leaf_sz = s * 0.36
    draw_leaf(draw, cx=leaf_cx, cy=leaf_cy, size=leaf_sz, vein_color=LEAF_VEIN_LIGHT_BG, vein_ratio=0.088)

    # Bold Word-inspired overlapping format badge across lower-left / bottom
    badge_x0 = s * 0.04
    badge_x1 = s * 0.85
    badge_y0 = s * 0.58
    badge_y1 = s * 0.89
    badge_r = s * 0.075

    # Subtle drop shadow behind badge
    if size >= 48:
        sh = s * 0.015
        draw.rounded_rectangle(
            (badge_x0 + sh, badge_y0 + sh, badge_x1 + sh, badge_y1 + sh),
            radius=badge_r,
            fill=(0, 0, 0, 48),
        )

    draw.rounded_rectangle(
        (badge_x0, badge_y0, badge_x1, badge_y1),
        radius=badge_r,
        fill=badge_color,
        outline=badge_border,
        width=max(1, int(round(s * 0.012))),
    )

    if size == 32:
        # At 32x32, slightly larger font for crisp readability
        target_h = (badge_y1 - badge_y0) * (0.64 if len(label) <= 3 else 0.56)
    else:
        target_h = (badge_y1 - badge_y0) * (0.66 if len(label) <= 3 else 0.58)

    # Fit text neatly inside badge width
    max_w = (badge_x1 - badge_x0) * 0.82
    font_px = int(round(target_h * 1.15))
    font = _load_bold_font(font_px)
    bbox = draw.textbbox((0, 0), label, font=font)
    tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
    while tw > max_w and font_px > 8:
        font_px -= 2
        font = _load_bold_font(font_px)
        bbox = draw.textbbox((0, 0), label, font=font)
        tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]

    tx = (badge_x0 + badge_x1 - tw) / 2.0 - bbox[0]
    ty = (badge_y0 + badge_y1 - th) / 2.0 - bbox[1]
    draw.text((tx, ty), label, font=font, fill=(255, 255, 255, 255))

    return im.resize((size, size), Image.Resampling.LANCZOS)


def main():
    ICONS_DIR.mkdir(parents=True, exist_ok=True)

    # 1. App icons (transparent desktop/web + dark Android/iOS)
    write_app_svg()
    for sz in APP_SIZES:
        im = render_app_icon(sz, bg_color=None, fill_ratio=0.92, vein_color=LEAF_VEIN_LIGHT_BG)
        im.save(ICONS_DIR / f"icon-{sz}.png", optimize=True)

    maskable = render_app_icon(512, bg_color=DARK_BG, fill_ratio=0.60, vein_color=LEAF_VEIN_DARK_BG)
    maskable.save(ICONS_DIR / "icon-maskable-512.png", optimize=True)

    apple = render_app_icon(180, bg_color=DARK_BG, fill_ratio=0.74, vein_color=LEAF_VEIN_DARK_BG)
    apple.save(ICONS_DIR / "apple-touch-icon.png", optimize=True)

    # 2. Per-format file handler icons
    for fmt in FILE_TYPES:
        for sz in FILE_SIZES:
            im = render_file_icon(fmt, sz)
            im.save(ICONS_DIR / f"file-{fmt}-{sz}.png", optimize=True)

    total_files = len(list(ICONS_DIR.glob("*")))
    total_bytes = sum(p.stat().st_size for p in ICONS_DIR.glob("*"))
    print(f"Generated {total_files} icon assets in {ICONS_DIR} ({total_bytes / 1024:.1f} KB total)")


if __name__ == "__main__":
    main()
