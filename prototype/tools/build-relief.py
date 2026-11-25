#!/usr/bin/env python3
"""Build js/relief.js: terrain relief as two images for the design lab.

    python3 tools/build-relief.py            # from prototype/, after build-geo.py

Source is Natural Earth's 50m raster relief (public domain), downloaded once
into tools/.cache/raster/:
  SR_50M      greyscale shaded relief  -> `shade`, light and shadow only
  NE1_50M_SR  natural colour + relief  -> `natural`

Both are reprojected from plain lon/lat to Web Mercator, which is what MapLibre
stretches an image source over, and cut to the land in js/geo.js so the ocean
keeps its depth bands. They are written as data URIs inside a script, like the
rest of the map data, so the page still opens from a file with no fetch().

`shade` carries no colour of its own: it is black where a slope is in shadow
and white where it is lit, with the strength in the alpha channel, so it can sit
over any theme's land colour.
"""
import base64
import io
import json
import math
import sys
import urllib.request
import zipfile
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
CACHE = Path(__file__).resolve().parent / '.cache' / 'raster'
BASE = 'https://naciscdn.org/naturalearth/50m/raster/'
SIZE = 4096                 # output is SIZE x SIZE; Web Mercator's world is square
MAX_LAT = 85.0511
Image.MAX_IMAGE_PIXELS = None


def source(name):
    CACHE.mkdir(parents=True, exist_ok=True)
    found = list(CACHE.rglob(name + '.tif'))
    if not found:
        print('  fetching', name)
        z = CACHE / (name + '.zip')
        urllib.request.urlretrieve(BASE + name + '.zip', z)
        zipfile.ZipFile(z).extractall(CACHE)
        found = list(CACHE.rglob(name + '.tif'))
    return Image.open(found[0])


def to_mercator(im):
    """Plain lon/lat image -> SIZE x SIZE Web Mercator array (float32)."""
    a = np.asarray(im.resize((SIZE, im.height), Image.LANCZOS), dtype=np.float32)
    y = (np.arange(SIZE) + 0.5) / SIZE
    lat = np.degrees(np.arctan(np.sinh(math.pi * (1 - 2 * y))))
    row = np.clip((90 - lat) / 180 * im.height - 0.5, 0, im.height - 1)
    lo = np.floor(row).astype(int)
    hi = np.minimum(lo + 1, im.height - 1)
    t = (row - lo).reshape((-1,) + (1,) * (a.ndim - 1))
    return a[lo] * (1 - t) + a[hi] * t


def land_mask():
    """The land drawn by the map, as an alpha mask in the same projection."""
    text = (ROOT / 'js' / 'geo.js').read_text(encoding='utf-8')
    geo = json.loads(text[text.index('window.PX_GEO = ') + 16:].rstrip().rstrip(';'))
    scale = 2                                    # draw large, shrink: soft coast
    n = SIZE * scale
    im = Image.new('L', (n, n), 0)
    draw = ImageDraw.Draw(im)

    def px(lon, lat):
        lat = max(-MAX_LAT, min(MAX_LAT, lat))
        x = (lon + 180) / 360 * n
        y = (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n
        return x, y

    for f in geo['countries']['features']:
        g = f['geometry']
        for poly in ([g['coordinates']] if g['type'] == 'Polygon' else g['coordinates']):
            for i, ring in enumerate(poly):
                if len(ring) > 2:
                    draw.polygon([px(*p[:2]) for p in ring], fill=0 if i else 255)
    im = im.resize((SIZE, SIZE), Image.LANCZOS).filter(ImageFilter.GaussianBlur(0.6))
    return np.asarray(im, dtype=np.float32) / 255


def data_uri(arr, alpha_quality=100):
    # WebP stores alpha losslessly unless told otherwise. `shade` is nearly all
    # alpha, and fine noise in it costs megabytes for nothing visible.
    buf = io.BytesIO()
    Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), 'RGBA').save(
        buf, 'WEBP', quality=80, method=6, alpha_quality=alpha_quality)
    return 'data:image/webp;base64,' + base64.b64encode(buf.getvalue()).decode('ascii'), len(buf.getvalue())


def main():
    print('land mask')
    mask = land_mask()

    print('shaded relief')
    grey = to_mercator(source('SR_50M').convert('L'))
    flat = float(np.median(grey[mask > 0.9]))    # the tone of level ground
    d = (grey - flat) / 255
    shade = np.zeros((SIZE, SIZE, 4), np.float32)
    shade[..., :3] = np.where(d > 0, 255, 0)[..., None]
    # shadows read stronger than highlights, as on a printed relief map
    shade[..., 3] = np.clip(np.where(d > 0, d * 2.2, -d * 3.0), 0, 1) * 255 * mask
    shade_uri, shade_bytes = data_uri(shade, alpha_quality=45)

    print('natural colour')
    rgb = to_mercator(source('NE1_50M_SR').convert('RGB'))
    natural = np.dstack([rgb, mask * 255])
    natural_uri, natural_bytes = data_uri(natural)

    out = {'coordinates': [[-180, MAX_LAT], [180, MAX_LAT], [180, -MAX_LAT], [-180, -MAX_LAT]],
           'shade': shade_uri, 'natural': natural_uri}
    path = ROOT / 'js' / 'relief.js'
    path.write_text(
        '// Terrain relief from Natural Earth 50m rasters (SR_50M, NE1_50M_SR), reprojected\n'
        '// to Web Mercator and cut to the land. `shade` is light and shadow only;\n'
        '// `natural` is land-cover colour. Design-lab options, off by default.\n'
        '// Generated by tools/build-relief.py — do not hand-edit.\n'
        'window.PX_RELIEF = ' + json.dumps(out, separators=(',', ':')) + ';\n')
    print('  shade %.2f MB, natural %.2f MB, js/relief.js %.2f MB' % (
        shade_bytes / 1e6, natural_bytes / 1e6, path.stat().st_size / 1e6))


if __name__ == '__main__':
    sys.exit(main())
