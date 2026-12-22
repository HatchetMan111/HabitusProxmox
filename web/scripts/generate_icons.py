#!/usr/bin/env python3
"""Erzeugt die Habitus-PWA-Icons (192, 512, maskable 512, Apple 180, Favicon 32)."""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

OUT = Path(__file__).resolve().parent.parent / "public" / "icons"
OUT.mkdir(parents=True, exist_ok=True)
SERIF = "/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf"
SANS = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
GREEN = (30, 107, 82, 255)
CREAM = (247, 244, 236, 255)
AMBER = (233, 180, 76, 255)


def render(size: int, *, maskable: bool = False, rounded: bool = True) -> Image.Image:
    scale = 4
    s = size * scale
    if maskable:
        img = Image.new("RGBA", (s, s), GREEN)
    elif rounded:
        img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
        d = ImageDraw.Draw(img)
        d.rounded_rectangle([0, 0, s - 1, s - 1], radius=int(s * 0.23), fill=GREEN)
    else:
        img = Image.new("RGBA", (s, s), GREEN)
    d = ImageDraw.Draw(img)

    # Safe-Zone: bei maskable Motiv etwas kleiner (zentrale ~72 %)
    shrink = 0.78 if maskable else 1.0
    fs = int(s * 0.56 * shrink)
    font = ImageFont.truetype(SERIF, fs)
    cx = s * (0.46 if not maskable else 0.47)
    cy = s * (0.54 if not maskable else 0.54)
    d.text((cx, cy), "H", font=font, fill=CREAM, anchor="mm")

    # Akzentpunkt oben rechts, klar getrennt vom H
    r = max(2, int(s * 0.058 * shrink))
    px = s * (0.70 if maskable else 0.72)
    py = s * (0.28 if maskable else 0.25)
    d.ellipse([px - r, py - r, px + r, py + r], fill=AMBER)

    # dezenter heller Innenring
    if not maskable:
        margin = s * 0.085
        d.rounded_rectangle(
            [margin, margin, s - margin, s - margin],
            radius=int(s * 0.16),
            outline=(247, 244, 236, 36),
            width=max(1, int(s * 0.012)),
        )
    return img.resize((size, size), Image.LANCZOS)


def main() -> None:
    render(192).save(OUT / "icon-192.png")
    render(512).save(OUT / "icon-512.png")
    render(512, maskable=True).save(OUT / "icon-maskable-512.png")
    render(180, rounded=False).convert("RGB").save(OUT / "apple-touch-icon.png")
    render(32).save(OUT / "favicon-32.png")
    print("Icons erzeugt in", OUT)


if __name__ == "__main__":
    main()
