"""Encode a bounded build batch of floor maps for quick downloads on phones."""

import sys
from concurrent.futures import ThreadPoolExecutor

from PIL import Image


def pack(filename):
    with Image.open(filename) as source:
        # The floor map has an opaque background and a limited range of ink colors.
        indexed = source.convert("RGB").quantize(256, method=Image.Quantize.MEDIANCUT)
    indexed.save(filename, format="PNG", compress_level=6)


if __name__ == "__main__":
    with ThreadPoolExecutor(max_workers=3) as workers:
        list(workers.map(pack, sys.argv[1:]))
