"""Draws the Windows installer artwork (NSIS sidebar and header bitmaps).

Run from the project root:  python scripts/installer-art.py [version]
Writes src-tauri/windows/installer-sidebar.bmp (164x314) and installer-header.bmp (150x57).
Needs Pillow and the Segoe UI fonts that ship with Windows.
"""
import sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / 'src-tauri' / 'windows'
ICON = ROOT / 'src-tauri' / 'icons' / 'icon.png'
FONTS = Path('C:/Windows/Fonts')
SCALE = 4  # draw large, then downsample for smooth edges
INK = (24, 24, 48)
MUTED = (98, 98, 120)


def font(name: str, size: float) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(str(FONTS / name), int(size * SCALE))


def glow(canvas: Image.Image, center, radius, color, alpha=150):
    layer = Image.new('RGBA', canvas.size, (*color, 0))  # same hue when transparent, so the blur doesn't grey it
    x, y = center[0] * SCALE, center[1] * SCALE
    r = radius * SCALE
    ImageDraw.Draw(layer).ellipse((x - r, y - r, x + r, y + r), fill=(*color, alpha))
    canvas.alpha_composite(layer.filter(ImageFilter.GaussianBlur(r * .55)))


def dots(canvas: Image.Image, box, step=7, color=(255, 255, 255, 170)):
    layer = Image.new('RGBA', canvas.size, (0, 0, 0, 0))
    draw = ImageDraw.Draw(layer)
    x0, y0, x1, y1 = box
    for y in range(y0, y1, step):
        for x in range(x0, x1, step):
            fade = max(0.0, 1 - ((x - x1) ** 2 + (y - y0) ** 2) ** .5 / ((x1 - x0) * .95))
            if fade <= 0:
                continue
            r = .9 * SCALE
            draw.ellipse((x * SCALE - r, y * SCALE - r, x * SCALE + r, y * SCALE + r), fill=(*color[:3], int(color[3] * fade)))
    canvas.alpha_composite(layer)


def paste_icon(canvas: Image.Image, at, size):
    icon = Image.open(ICON).convert('RGBA').resize((size * SCALE, size * SCALE), Image.LANCZOS)
    shadow = Image.new('RGBA', canvas.size, (0, 0, 0, 0))
    x, y = at[0] * SCALE, at[1] * SCALE
    ImageDraw.Draw(shadow).rounded_rectangle((x, y + 3 * SCALE, x + size * SCALE, y + (size + 3) * SCALE), radius=size * SCALE * .24, fill=(60, 50, 160, 70))
    canvas.alpha_composite(shadow.filter(ImageFilter.GaussianBlur(5 * SCALE)))
    canvas.alpha_composite(icon, (x, y))


def save(canvas: Image.Image, name: str):
    w, h = canvas.size
    canvas.convert('RGB').resize((w // SCALE, h // SCALE), Image.LANCZOS).save(OUT / name, 'BMP')


def sidebar(version: str):
    w, h = 164, 314
    canvas = Image.new('RGBA', (w * SCALE, h * SCALE), (247, 244, 238, 255))
    glow(canvas, (20, 30), 90, (255, 170, 214))
    glow(canvas, (150, 10), 90, (150, 186, 255))
    glow(canvas, (160, 120), 70, (255, 205, 140), 130)
    glow(canvas, (40, 200), 90, (182, 160, 255), 90)
    glow(canvas, (120, 300), 90, (160, 225, 196), 150)
    dots(canvas, (70, 4, 164, 90))
    paste_icon(canvas, (18, 30), 52)
    draw = ImageDraw.Draw(canvas)
    draw.text((18 * SCALE, 100 * SCALE), 'Application', font=font('seguisb.ttf', 19), fill=INK)
    draw.text((18 * SCALE, 124 * SCALE), 'Tracker', font=font('seguisb.ttf', 19), fill=INK)
    draw.text((18 * SCALE, 158 * SCALE), 'Every deadline, capture\nand document in one\nplace on your PC.',
              font=font('segoeui.ttf', 10.5), fill=MUTED, spacing=3 * SCALE)
    pill = font('seguisb.ttf', 9)
    label = 'Version ' + version
    tw = draw.textlength(label, font=pill)
    x, y = 18 * SCALE, 276 * SCALE
    draw.rounded_rectangle((x, y, x + tw + 16 * SCALE, y + 18 * SCALE), radius=9 * SCALE, fill=(255, 255, 255, 200))
    draw.text((x + 8 * SCALE, y + 2.5 * SCALE), label, font=pill, fill=INK)
    save(canvas, 'installer-sidebar.bmp')


def header():
    w, h = 150, 57
    canvas = Image.new('RGBA', (w * SCALE, h * SCALE), (255, 255, 255, 255))
    glow(canvas, (10, 10), 46, (255, 170, 214), 90)
    glow(canvas, (60, 50), 46, (150, 186, 255), 80)
    paste_icon(canvas, (14, 11), 34)
    save(canvas, 'installer-header.bmp')


if __name__ == '__main__':
    sidebar(sys.argv[1] if len(sys.argv) > 1 else '0.5.0')
    header()
    print('Wrote', OUT / 'installer-sidebar.bmp', 'and', OUT / 'installer-header.bmp')
