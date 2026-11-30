"""Build the bundled scanner index from Scryfall's Unique Artwork bulk export.

Downloaded image hashes are checkpointed, so an interrupted run resumes.
The APK contains hashes and card identifiers, never the source images.
"""

from concurrent.futures import ThreadPoolExecutor, as_completed
from io import BytesIO
from pathlib import Path
import argparse
import gzip
import json
import urllib.request

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
CHECKPOINT = ROOT / "scripts" / "art-index-checkpoint.tsv"
OUTPUT = ROOT / "public" / "art-index.tsv"
CATALOG_CACHE = ROOT / "scripts" / "unique-artwork.jsonl.gz"
CATALOG_CACHE_META = ROOT / "scripts" / "unique-artwork-cache.json"
OUTPUT_META = ROOT / "public" / "art-index-meta.json"
HEADERS = {"User-Agent": "WUBRG/1.0 (personal artwork catalog)", "Accept": "application/json"}
POSITIONS = np.arange(32)
BASIS = np.array([
    np.cos(np.pi * (2 * POSITIONS + 1) * frequency / 64) * (np.sqrt(1 / 32) if frequency == 0 else np.sqrt(2 / 32))
    for frequency in range(16)
], dtype=np.float32)


def fingerprint(image: Image.Image) -> str:
    width, height = image.size
    image = image.crop((int(width * .07), int(height * .16), int(width * .93), int(height * .52)))
    gray = np.asarray(image.convert("L").resize((32, 32), Image.Resampling.LANCZOS), dtype=np.float32)
    coefficients = BASIS @ gray @ BASIS.T
    values = coefficients.reshape(-1)
    median = np.median(values[1:])
    bits = values > median
    bits[0] = False
    return np.packbits(bits).tobytes().hex()


def image_uri(card: dict) -> str | None:
    uri = card.get("image_uris", {}).get("normal")
    if not uri:
        uri = next((face.get("image_uris", {}).get("normal") for face in card.get("card_faces", []) if face.get("image_uris")), None)
    return uri.replace("/normal/", "/small/") if uri else None


def fetch_catalog() -> tuple[list[dict], str]:
    request = urllib.request.Request("https://api.scryfall.com/bulk-data/unique_artwork", headers=HEADERS)
    with urllib.request.urlopen(request, timeout=30) as response:
        metadata = json.load(response)
    url = metadata.get("jsonl_download_uri") or metadata.get("download_uri")
    if not url:
        raise RuntimeError("Scryfall did not provide a bulk-data download URL")
    cached_version = json.loads(CATALOG_CACHE_META.read_text(encoding="utf-8")).get("updated_at") if CATALOG_CACHE_META.exists() else None
    if not CATALOG_CACHE.exists() or cached_version != metadata["updated_at"]:
        print(f"Downloading Scryfall Unique Artwork ({metadata.get('compressed_size', 0) // 1048576} MiB)", flush=True)
        request = urllib.request.Request(url, headers=HEADERS)
        temporary = CATALOG_CACHE.with_suffix(".download")
        with urllib.request.urlopen(request, timeout=120) as response, temporary.open("wb") as output:
            while chunk := response.read(1024 * 1024):
                output.write(chunk)
        temporary.replace(CATALOG_CACHE)
        CATALOG_CACHE_META.write_text(json.dumps({"updated_at": metadata["updated_at"]}), encoding="utf-8")
    with gzip.open(CATALOG_CACHE, "rt", encoding="utf-8") as source:
        cards = [json.loads(line) for line in source if line.strip()]
    print(f"Bulk export {metadata['updated_at']}: {len(cards)} unique artworks", flush=True)
    return cards, metadata["updated_at"]


def process(card: dict) -> tuple[str, str] | None:
    uri = image_uri(card)
    if not uri:
        return None
    request = urllib.request.Request(uri, headers={**HEADERS, "Accept": "image/jpeg"})
    with urllib.request.urlopen(request, timeout=20) as response:
        image = Image.open(BytesIO(response.read()))
        return card["id"], fingerprint(image)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--workers", type=int, default=8)
    parser.add_argument("--limit", type=int, default=0)
    args = parser.parse_args()
    export, updated_at = fetch_catalog()
    cards = [card for card in export if "paper" in card.get("games", []) and image_uri(card)]
    if args.limit:
        cards = cards[:args.limit]
    completed = {}
    if CHECKPOINT.exists():
        for line in CHECKPOINT.read_text(encoding="utf-8").splitlines():
            parts = line.split("\t")
            if len(parts) == 2 and len(parts[1]) == 64:
                completed[parts[0]] = parts[1]
    pending = [card for card in cards if card["id"] not in completed]
    print(f"Indexing {len(pending)} new images; {len(completed)} cached", flush=True)
    failures = 0
    with CHECKPOINT.open("a", encoding="utf-8") as checkpoint, ThreadPoolExecutor(max_workers=args.workers) as pool:
        jobs = {pool.submit(process, card): card for card in pending}
        for count, job in enumerate(as_completed(jobs), 1):
            try:
                result = job.result()
                if result:
                    card_id, art_hash = result
                    completed[card_id] = art_hash
                    checkpoint.write(f"{card_id}\t{art_hash}\n")
            except Exception as error:
                failures += 1
                if failures <= 10:
                    print(f"Skipped {jobs[job]['name']}: {error}", flush=True)
            if count % 250 == 0:
                checkpoint.flush()
                print(f"{count}/{len(pending)} processed; {failures} failed", flush=True)
    rows = [f"{card['id']}\t{card['name']}\t{card['set']}\t{card['collector_number']}\t{completed[card['id']]}\n"
            for card in cards if card["id"] in completed]
    OUTPUT.write_text("".join(rows), encoding="utf-8")
    OUTPUT_META.write_text(json.dumps({"scryfallUpdatedAt": updated_at, "count": len(rows), "version": 2}), encoding="utf-8")
    print(f"Wrote {OUTPUT}: {len(rows)} artworks; {failures} failed", flush=True)


if __name__ == "__main__":
    main()
