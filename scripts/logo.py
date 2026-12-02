"""Draws the Application Tracker logo and writes every icon the project uses.

Run from the project root:  python scripts/logo.py
Writes src-tauri/icons/icon.png + icon.ico (app, taskbar, tray, installer) and chrome-extension/icons/*.png.
The same shapes are drawn in src/logo.tsx for the in-app logo; keep the two in step.

Design (1024 grid): a blue-to-violet rounded square; a translucent card behind a white card; a checkmark on the
white card. Small sizes drop the back card and thicken the check so they stay readable.
"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
TOP, BOTTOM = (79, 125, 255), (122, 92, 255)   # #4f7dff → #7a5cff, matches the app accent
CHECK = (84, 96, 255)


def lerp(a, b, t):
    return tuple(round(x + (y - x) * t) for x, y in zip(a, b))


def draw(size: int) -> Image.Image:
    small = size <= 32
    s = 4  # supersample
    n = 1024 * s
    k = n / 1024
    img = Image.new('RGBA', (n, n), (0, 0, 0, 0))

    # Diagonal gradient tile with a rounded-square mask.
    tiny = Image.new('RGBA', (64, 64))
    for y in range(64):
        for x in range(64):
            tiny.putpixel((x, y), (*lerp(TOP, BOTTOM, (x + y) / 126), 255))
    grad = tiny.resize((n, n), Image.BILINEAR)
    margin = (16 if small else 40) * k
    mask = Image.new('L', (n, n), 0)
    ImageDraw.Draw(mask).rounded_rectangle((margin, margin, n - margin, n - margin), radius=230 * k, fill=255)
    img.paste(grad, (0, 0), mask)

    # Soft highlight in the top-left corner.
    shine = Image.new('RGBA', (n, n), (255, 255, 255, 0))
    ImageDraw.Draw(shine).ellipse((-300 * k, -360 * k, 700 * k, 520 * k), fill=(255, 255, 255, 60))
    shine = shine.filter(ImageFilter.GaussianBlur(120 * k))
    clipped = Image.new('RGBA', (n, n), (0, 0, 0, 0))
    clipped.paste(shine, (0, 0), mask)
    img.alpha_composite(clipped)

    d = ImageDraw.Draw(img)
    if small:
        d.rounded_rectangle((250 * k, 250 * k, 774 * k, 774 * k), radius=110 * k, fill=(255, 255, 255, 255))
        width = 120
        pts = [(372, 530), (470, 628), (660, 420)]
    else:
        back = Image.new('RGBA', (n, n), (255, 255, 255, 0))
        ImageDraw.Draw(back).rounded_rectangle((332 * k, 250 * k, 772 * k, 700 * k), radius=80 * k, fill=(255, 255, 255, 105))
        img.alpha_composite(back)  # blend, don't overwrite: the tile must stay opaque under the card
        shadow = Image.new('RGBA', (n, n), (40, 30, 120, 0))
        ImageDraw.Draw(shadow).rounded_rectangle((262 * k, 350 * k, 702 * k, 800 * k), radius=80 * k, fill=(40, 30, 120, 90))
        img.alpha_composite(shadow.filter(ImageFilter.GaussianBlur(28 * k)))
        d = ImageDraw.Draw(img)
        d.rounded_rectangle((262 * k, 330 * k, 702 * k, 780 * k), radius=80 * k, fill=(255, 255, 255, 255))
        width = 66
        pts = [(372, 560), (450, 638), (596, 476)]
    scaled = [(x * k, y * k) for x, y in pts]
    d.line(scaled, fill=(*CHECK, 255), width=round(width * k), joint='curve')
    r = width * k / 2
    for x, y in (scaled[0], scaled[-1]):
        d.ellipse((x - r, y - r, x + r, y + r), fill=(*CHECK, 255))
    return img.resize((size, size), Image.LANCZOS)


if __name__ == '__main__':
    icons = ROOT / 'src-tauri' / 'icons'
    draw(512).save(icons / 'icon.png')
    sizes = [16, 24, 32, 48, 64, 128, 256]
    frames = {size: draw(size) for size in sizes}
    frames[256].save(icons / 'icon.ico', sizes=[(s, s) for s in sizes], append_images=[frames[s] for s in sizes[:-1]])
    for size in (16, 32, 48, 128):
        draw(size).save(ROOT / 'chrome-extension' / 'icons' / f'{size}.png')
    draw(64).save(ROOT / 'public' / 'favicon.png') if (ROOT / 'public').exists() else None
    print('Icons written.')
