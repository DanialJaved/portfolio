"""Re-encode the portfolio images to WebP at the size they are actually shown.

    python tools/optimize-images.py

Reads the originals from the repo root and writes assets/img/. Run this before
tools/unpack-dc-bundle.mjs, which reads the emitted files to stamp width/height
onto every <img>.
"""
import io
import os
import sys

from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'assets', 'img')

# Logos sit in a 46x46 contain box; 128px covers a 2x display with room to spare.
# Project stills fill a ~600x280 cover box, so 1200px wide is the 2x target.
# The hero portrait is smaller than its 2x target already, so it is left alone.
LOGO_MAX, PHOTO_MAX = 128, 1200
PLAN = {
    'uet.png':            LOGO_MAX,
    'pgc.png':            LOGO_MAX,
    'parco-logo.png':     LOGO_MAX,
    'sapphire-logo.webp': LOGO_MAX,
    'pac-kamra.png':      LOGO_MAX,
    'honda.png':          LOGO_MAX,
    'saba.png':           LOGO_MAX,
    'funding.jpg':        PHOTO_MAX,
    'piam.JPG':           PHOTO_MAX,
    'piam-me.JPG':        PHOTO_MAX,
    'project-bike.png':   PHOTO_MAX,
    'project-solar.png':  PHOTO_MAX,
    'hero-dp.jpg':        None,
}

os.makedirs(OUT, exist_ok=True)
before = after = 0
missing = []

for name, cap in sorted(PLAN.items()):
    src = os.path.join(ROOT, name)
    if not os.path.exists(src):
        # Originals live in the repo root only until the first conversion; after
        # that the unpack script keeps them in .cache/originals.
        src = os.path.join(ROOT, '.cache', 'originals', name)
    if not os.path.exists(src):
        missing.append(name)
        continue

    src_bytes = os.path.getsize(src)
    im = Image.open(src)
    im.load()
    w0, h0 = im.size

    # Never upscale: a cap only ever shrinks.
    if cap and max(im.size) > cap:
        scale = cap / float(max(im.size))
        im = im.resize((max(1, round(w0 * scale)), max(1, round(h0 * scale))), Image.LANCZOS)

    has_alpha = im.mode in ('RGBA', 'LA') or (im.mode == 'P' and 'transparency' in im.info)
    im = im.convert('RGBA' if has_alpha else 'RGB')

    # Small logos are cheap losslessly and stay crisp; photos go lossy.
    lossless = cap == LOGO_MAX
    opts = dict(lossless=True, quality=100, method=6) if lossless else dict(quality=82, method=6)

    dst = os.path.join(OUT, os.path.splitext(name)[0].lower() + '.webp')
    im.save(dst, 'WEBP', **opts)

    # If lossless lost that bet, keep whichever encoding is smaller.
    if lossless:
        buf = io.BytesIO()
        im.save(buf, 'WEBP', quality=88, method=6)
        if buf.tell() < os.path.getsize(dst):
            open(dst, 'wb').write(buf.getvalue())

    dst_bytes = os.path.getsize(dst)
    before += src_bytes
    after += dst_bytes
    print('%-20s %5dx%-5d %7.1fKB  ->  %-20s %4dx%-5d %6.1fKB' % (
        name, w0, h0, src_bytes / 1024.0,
        os.path.basename(dst), im.size[0], im.size[1], dst_bytes / 1024.0))

if missing:
    print('\nMISSING (already cleaned up?): ' + ', '.join(missing))
    sys.exit(1)

print('\ntotal %.2f MB -> %.2f MB  (%.0f%% smaller)' % (
    before / 1048576.0, after / 1048576.0, 100 * (1 - after / float(before))))
