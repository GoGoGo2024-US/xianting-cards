#!/usr/bin/env python3
"""Generate iPadOS/iOS Apple Touch icons and PWA icons from master artwork."""
import sys
from pathlib import Path
from PIL import Image, ImageOps

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "public" / "icons"
OUT.mkdir(parents=True, exist_ok=True)

src = Path(sys.argv[1]) if len(sys.argv) > 1 else OUT / "icon-1024.png"
img = ImageOps.fit(Image.open(src).convert("RGB"), (1024, 1024), method=Image.Resampling.LANCZOS)
if src.resolve() != (OUT / "icon-1024.png").resolve():
    img.save(OUT / "icon-1024.png", "PNG", optimize=True)

sizes = {
    "icon-512.png": 512,
    "icon-maskable-512.png": 512,
    "icon-192.png": 192,
    "apple-touch-icon.png": 180,
    "apple-touch-icon-167.png": 167,
    "apple-touch-icon-152.png": 152,
    "icon-96.png": 96,
    "favicon-32.png": 32,
}
for name, sz in sizes.items():
    img.resize((sz, sz), Image.Resampling.LANCZOS).save(OUT / name, "PNG", optimize=True)
    print(f"Wrote {name} ({sz}x{sz})")
