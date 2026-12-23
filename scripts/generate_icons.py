#!/usr/bin/env python3
"""
Generate Releaf Reader app icons, per-format file-handler icons, and Windows .ico bundles
using the unified manual quill/nib leaf logo from web/index.html (viewBox 24 82 143 143).

Produces:
- web/icons/icon.svg (transparent botanical-green quill/nib leaf silhouette)
- web/icons/icon-{16,32,48,64,128,192,256,512}.png (transparent desktop/web icons)
- web/icons/icon-maskable-512.png (dark #15171c full-bleed background for Android)
- web/icons/apple-touch-icon.png (180x180 dark #15171c background for iOS)
- web/icons/file-{pdf,epub,md,txt}-{16,32,48,128,256,512}.png (Windows/desktop file icons)
- web/icons/icon.ico & web/icons/file-{pdf,epub,md,txt}.ico (multi-size Windows ICO bundles)

Lighting convention:
- Upper-left half of the leaf is lighter/brighter botanical green (#4fd196).
- Lower-right half of the leaf is deeper/darker botanical emerald (#1d865a).
- Quill/nib vein uses deep botanical green (#0f3d29) on light/transparent surfaces and a
  mint-to-emerald gradient (#c6f2de tip -> #0e3d28 mid) on dark surfaces.
"""

from __future__ import annotations

import math
from pathlib import Path
from PIL import Image, ImageChops, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
ICONS_DIR = ROOT / "web" / "icons"

# Brand botanical green palette (matches web/css/tokens.css)
LEAF_UPPER = (0x4F, 0xD1, 0x96, 255)          # #4fd196
LEAF_LOWER = (0x1D, 0x86, 0x5A, 255)          # #1d865a
LEAF_VEIN_LIGHT = (0x0F, 0x3D, 0x29, 255)     # #0f3d29 (--brand-vein-tip/mid light)
LEAF_VEIN_DARK_TIP = (0xC6, 0xF2, 0xDE, 255)  # #c6f2de (--brand-vein-tip dark)
LEAF_VEIN_DARK_MID = (0x0E, 0x3D, 0x28, 255)  # #0e3d28 (--brand-vein-mid dark)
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
ICO_SIZES = [(16, 16), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)]

FONT_CANDIDATES = [
    "/usr/share/fonts/opentype/urw-base35/NimbusSans-Bold.otf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    "/usr/share/fonts/truetype/freefont/FreeSansBold.ttf",
]

# Exact SVG coordinate space from web/index.html: viewBox="24 82 143 143"
VB_X = 24.0
VB_Y = 82.0
VB_W = 143.0
VB_H = 143.0

# Exact quill/nib vein vertices in SVG space
NIB_PTS = [
    (145.38787, 104.14766),
    (56.68319, 184.92340),
    (43.79899, 202.76339),
    (32.400839, 209.20575),
    (28.932147, 220.60339),
    (40.329782, 217.13470),
    (46.772409, 205.73681),
    (64.612133, 192.85234),
]


def _load_bold_font(px: int) -> ImageFont.FreeTypeFont:
    for path in FONT_CANDIDATES:
        if Path(path).exists():
            return ImageFont.truetype(path, px)
    return ImageFont.load_default()


def _cubic_bezier(p0, p1, p2, p3, steps: int = 56):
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
    dark_surface: bool = False,
):
    """
    Draw the unified Releaf two-tone quill/nib leaf centered at (cx, cy) inside `size x size`.
    Matches web/index.html SVG paths in viewBox="24 82 143 143" exactly.
    """
    x0 = cx - size / 2.0
    y0 = cy - size / 2.0

    def pt(sx: float, sy: float):
        return (x0 + ((sx - VB_X) / VB_W) * size, y0 + ((sy - VB_Y) / VB_H) * size)

    # Upper-left half (lighter botanical green: .logo-plane-back)
    upper_curve = _cubic_bezier(
        pt(113.84057, 87.390724),
        pt(73.287448, 87.390739),
        pt(43.913001, 117.33676),
        pt(43.913021, 157.86655),
    )
    upper_poly = [pt(43.798728, 205.73722), pt(162.15192, 87.384024)] + upper_curve
    draw.polygon(upper_poly, fill=LEAF_UPPER)

    # Lower-right half (deeper botanical emerald: .logo-plane-front)
    lower_curve = _cubic_bezier(
        pt(92.109667, 205.73022),
        pt(132.66279, 205.73022),
        pt(162.03724, 175.78421),
        pt(162.03731, 135.2545),
    )
    lower_poly = [pt(162.15151, 87.384024), pt(43.798318, 205.73722)] + lower_curve
    draw.polygon(lower_poly, fill=LEAF_LOWER)

    # Quill/nib vein (.logo-vein-nib)
    nib_poly = [pt(x, y) for (x, y) in NIB_PTS]
    if not dark_surface:
        draw.polygon(nib_poly, fill=LEAF_VEIN_LIGHT)
        return

    # On dark surfaces, replicate #releafVeinGrad (17% tip -> 28% mid along bottom-left -> top-right)
    w_img, h_img = draw.im.size
    nib_mask = Image.new("L", (w_img, h_img), 0)
    ImageDraw.Draw(nib_mask).polygon(nib_poly, fill=255)

    bbox = nib_mask.getbbox()
    if not bbox:
        return
    bx0, by0, bx1, by1 = bbox
    grad = Image.new("RGBA", (w_img, h_img), (0, 0, 0, 0))
    px = grad.load()
    span_x = max(1.0, float(bx1 - bx0))
    span_y = max(1.0, float(by1 - by0))
    for yy in range(by0, by1):
        ny = 1.0 - (yy - by0) / span_y  # 0 at bottom, 1 at top
        for xx in range(bx0, bx1):
            nx = (xx - bx0) / span_x     # 0 at left, 1 at right
            t = 0.5 * (nx + ny)          # diagonal gradient from bottom-left (0) to top-right (1)
            if t <= 0.17:
                c = LEAF_VEIN_DARK_TIP
            elif t >= 0.28:
                c = LEAF_VEIN_DARK_MID
            else:
                k = (t - 0.17) / 0.11
                c = (
                    int(round(LEAF_VEIN_DARK_TIP[0] + (LEAF_VEIN_DARK_MID[0] - LEAF_VEIN_DARK_TIP[0]) * k)),
                    int(round(LEAF_VEIN_DARK_TIP[1] + (LEAF_VEIN_DARK_MID[1] - LEAF_VEIN_DARK_TIP[1]) * k)),
                    int(round(LEAF_VEIN_DARK_TIP[2] + (LEAF_VEIN_DARK_MID[2] - LEAF_VEIN_DARK_TIP[2]) * k)),
                    255,
                )
            px[xx, yy] = c

    grad.putalpha(ImageChops.multiply(grad.getchannel("A"), nib_mask))
    draw._image.alpha_composite(grad)


def write_app_svg():
    """Write web/icons/icon.svg matching the unified manual quill/nib logo."""
    svg = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="24 82 143 143">
  <path d="M 162.15151,87.384024 43.798318,205.73722 l 48.311349,-0.007 c 40.553123,0 69.927573,-29.94601 69.927643,-70.47572 z" fill="#1d865a"/>
  <path d="M 43.798728,205.73722 162.15192,87.384024 l -48.31135,0.0067 c -40.553122,1.5e-5 -69.927569,29.946036 -69.927549,70.475826 z" fill="#4fd196"/>
  <path d="m 145.38787,104.14766 -88.70468,80.77574 -12.8842,17.83999 -11.398151,6.44236 -3.468692,11.39764 c 0,0 7.974849,-2.35545 11.397635,-3.46869 l 6.442627,-11.39789 17.839724,-12.88447 z" fill="#0f3d29"/>
</svg>
"""
    (ICONS_DIR / "icon.svg").write_text(svg, encoding="utf-8")


def render_app_icon(
    size: int,
    bg_color=None,
    fill_ratio: float = 0.96,
    dark_surface: bool = False,
) -> Image.Image:
    ss = 4 if size <= 256 else 2
    s = size * ss
    im = Image.new("RGBA", (s, s), bg_color if bg_color is not None else (0, 0, 0, 0))
    draw = ImageDraw.Draw(im)
    draw_leaf(
        draw,
        cx=s / 2.0,
        cy=s / 2.0,
        size=s * fill_ratio,
        dark_surface=dark_surface,
    )
    return im.resize((size, size), Image.Resampling.LANCZOS)


def render_file_icon(fmt: str, size: int) -> Image.Image:
    """
    Render a Windows 11-native style document icon:
    - Crisp vertical warm-white sheet (~94% height) with folded top-right corner
    - Botanical green Releaf quill/nib leaf emblem on the upper page
    - Bold color-coded format banner on the lower-left/bottom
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

    page_x0 = s * 0.15
    page_x1 = s * 0.93
    page_y0 = s * 0.03
    page_y1 = s * 0.97
    fold = s * 0.21
    corner_r = s * 0.065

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

    if size >= 48:
        shadow_offset = s * 0.014
        shadow_poly = [(x + shadow_offset, y + shadow_offset) for (x, y) in page_poly]
        draw.polygon(shadow_poly, fill=(0, 0, 0, 32))

    draw.polygon(page_poly, fill=page_fill)

    border_w = max(1, int(round(s * (0.022 if size >= 48 else 0.045))))
    draw.line(page_poly + [page_poly[0]], fill=page_stroke, width=border_w, joint="curve")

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
        draw_leaf(
            draw,
            cx=(page_x0 + page_x1 - fold * 0.35) / 2.0,
            cy=s * 0.34,
            size=s * 0.38,
            dark_surface=False,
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

    leaf_cx = (page_x0 + page_x1 - fold * 0.25) / 2.0
    leaf_cy = s * 0.33
    leaf_sz = s * 0.40
    draw_leaf(draw, cx=leaf_cx, cy=leaf_cy, size=leaf_sz, dark_surface=False)

    badge_x0 = s * 0.04
    badge_x1 = s * 0.85
    badge_y0 = s * 0.58
    badge_y1 = s * 0.89
    badge_r = s * 0.075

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

    target_h = (badge_y1 - badge_y0) * (
        (0.64 if len(label) <= 3 else 0.56) if size == 32 else (0.66 if len(label) <= 3 else 0.58)
    )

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

    # 1. App icons (transparent desktop/web + dark Android/iOS + Windows .ico)
    write_app_svg()
    app_imgs = {}
    for sz in APP_SIZES:
        im = render_app_icon(sz, bg_color=None, fill_ratio=0.96, dark_surface=False)
        im.save(ICONS_DIR / f"icon-{sz}.png", optimize=True)
        app_imgs[sz] = im

    app_imgs[256].save(ICONS_DIR / "icon.ico", format="ICO", sizes=ICO_SIZES)

    maskable = render_app_icon(512, bg_color=DARK_BG, fill_ratio=0.66, dark_surface=True)
    maskable.save(ICONS_DIR / "icon-maskable-512.png", optimize=True)

    apple = render_app_icon(180, bg_color=DARK_BG, fill_ratio=0.78, dark_surface=True)
    apple.save(ICONS_DIR / "apple-touch-icon.png", optimize=True)

    # 2. Per-format file handler icons (PNG + Windows .ico)
    for fmt in FILE_TYPES:
        fmt_imgs = {}
        for sz in FILE_SIZES:
            im = render_file_icon(fmt, sz)
            im.save(ICONS_DIR / f"file-{fmt}-{sz}.png", optimize=True)
            fmt_imgs[sz] = im
        fmt_imgs[256].save(ICONS_DIR / f"file-{fmt}.ico", format="ICO", sizes=ICO_SIZES)

    total_files = len(list(ICONS_DIR.glob("*")))
    total_bytes = sum(p.stat().st_size for p in ICONS_DIR.glob("*"))
    print(f"Generated {total_files} icon assets in {ICONS_DIR} ({total_bytes / 1024:.1f} KB total)")


if __name__ == "__main__":
    main()
