"""Quick offline check of artwork fingerprint distances under scan-like changes."""

from io import BytesIO
from pathlib import Path
import json
import random
import urllib.request

import numpy as np
from PIL import Image, ImageEnhance, ImageFilter

from build_art_index import CHECKPOINT, HEADERS, ROOT, fingerprint


def main() -> None:
    known = {}
    for line in CHECKPOINT.read_text(encoding="utf-8").splitlines():
        parts = line.split("\t")
        if len(parts) == 2 and len(parts[1]) == 64:
            known[parts[0]] = bytes.fromhex(parts[1])
    catalog = json.loads((ROOT / "public" / "offline-cards.json").read_text(encoding="utf-8"))
    eligible = [card for card in catalog if card["id"] in known and card.get("image_uris", {}).get("normal")]
    random.seed(42)
    samples = random.sample(eligible, min(20, len(eligible)))
    ids = list(known)
    bank = np.frombuffer(b"".join(known[id] for id in ids), dtype=np.uint8).reshape(-1, 32)
    for card in samples:
        uri = card["image_uris"]["normal"].replace("/normal/", "/small/")
        request = urllib.request.Request(uri, headers=HEADERS)
        try:
            with urllib.request.urlopen(request, timeout=15) as response:
                image = Image.open(BytesIO(response.read())).convert("RGB")
        except Exception:
            continue
        image = ImageEnhance.Brightness(image).enhance(.72).filter(ImageFilter.GaussianBlur(.65))
        image = image.rotate(2, resample=Image.Resampling.BICUBIC)
        query = np.frombuffer(bytes.fromhex(fingerprint(image)), dtype=np.uint8)
        distances = np.unpackbits(np.bitwise_xor(bank, query), axis=1).sum(axis=1)
        ranked = np.argsort(distances)[:3]
        print(card["name"], [(ids[index], int(distances[index])) for index in ranked], flush=True)


if __name__ == "__main__":
    main()
