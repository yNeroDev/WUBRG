import { loadOfflineCatalog } from './offline';
import type { Card } from './types';
import type { CardBounds } from './cardDetection';
import Dexie, { type Table } from 'dexie';

const SIZE = 32;
const FREQUENCIES = 16;
const basis = Array.from({ length: FREQUENCIES }, (_, frequency) => Float32Array.from(
  { length: SIZE }, (_, position) => Math.cos(Math.PI * (2 * position + 1) * frequency / (2 * SIZE)) *
    (frequency === 0 ? Math.sqrt(1 / SIZE) : Math.sqrt(2 / SIZE)),
));

export interface ArtIndex { cards: Card[]; hashes: Uint32Array; ids: Set<string> }
interface ArtRow { id: string; name: string; set: string; collector: string; hash: string }
export function parseArtworkRow(row: string): ArtRow | null {
  const [id, name, set, collector, rawHash] = row.split('\t');
  const hash = rawHash?.trim();
  return id && name && set && collector && hash && /^[0-9a-f]{64}$/i.test(hash)
    ? { id, name, set, collector, hash } : null;
}
class ArtDatabase extends Dexie {
  rows!: Table<ArtRow, string>;
  constructor() {
    super('wubrg-art-catalog');
    this.version(1).stores({ rows: 'id' });
  }
}
const artDatabase = new ArtDatabase();
let indexPromise: Promise<ArtIndex> | null = null;

function placeholder(row: ArtRow): Card {
  return { id: row.id, name: row.name, set: row.set, set_name: row.set.toUpperCase(),
    collector_number: row.collector, rarity: 'unknown', type_line: '', cmc: 0,
    color_identity: [], lang: 'en', finishes: ['nonfoil'], prices: {} };
}
export function loadArtIndex(): Promise<ArtIndex> {
  if (!indexPromise) indexPromise = (async () => {
    const [catalog, response] = await Promise.all([loadOfflineCatalog(), fetch('/art-index.tsv')]);
    if (!response.ok) throw new Error('Artwork index is unavailable');
    const byId = new Map(catalog.map(card => [card.id, card]));
    const cards: Card[] = [];
    const ids = new Set<string>();
    const words: number[] = [];
    for (const row of (await response.text()).split('\n')) {
      const parsed = parseArtworkRow(row);
      if (!parsed) continue;
      ids.add(parsed.id);
      cards.push(byId.get(parsed.id) || placeholder(parsed));
      for (let offset = 0; offset < 64; offset += 8) words.push(parseInt(parsed.hash.slice(offset, offset + 8), 16) >>> 0);
    }
    if (cards.length < 1000) throw new Error('Artwork index is incomplete');
    const index = { cards, hashes: Uint32Array.from(words), ids };
    const additions = await artDatabase.rows.toArray();
    if (additions.length) {
      const newWords: number[] = [];
      for (const row of additions) {
        if (ids.has(row.id) || row.hash.length !== 64) continue;
        ids.add(row.id);
        cards.push(byId.get(row.id) || placeholder(row));
        for (let offset = 0; offset < 64; offset += 8) newWords.push(parseInt(row.hash.slice(offset, offset + 8), 16) >>> 0);
      }
      const merged = new Uint32Array(index.hashes.length + newWords.length);
      merged.set(index.hashes); merged.set(newWords, index.hashes.length);
      index.hashes = merged;
    }
    return index;
  })().catch(error => { indexPromise = null; throw error; });
  return indexPromise;
}

async function hashRemoteArt(uri: string): Promise<string> {
  const response = await fetch(uri.replace('/normal/', '/small/'));
  if (!response.ok) throw new Error(`Image request failed: ${response.status}`);
  const image = await createImageBitmap(await response.blob());
  try {
    const hash = fingerprint(image, image.width, image.height, { x: 0, y: 0, width: 1, height: 1, score: 1 });
    return Array.from(hash, word => word.toString(16).padStart(8, '0')).join('');
  } finally { image.close(); }
}

/** Check Scryfall's artwork bulk export weekly, adding only unknown images locally. */
export async function refreshArtIndex(onProgress?: (message: string) => void, force = false): Promise<number> {
  const lastCheck = Number(localStorage.getItem('wubrg-art-checked') || 0);
  if (!force && Date.now() - lastCheck < 7 * 86400_000) return 0;
  const index = await loadArtIndex();
  const metadataResponse = await fetch('https://api.scryfall.com/bulk-data/unique_artwork', {
    headers: { Accept: 'application/json' },
  });
  if (!metadataResponse.ok) throw new Error('Scryfall artwork update is unavailable');
  const metadata = await metadataResponse.json() as { updated_at: string; jsonl_download_uri?: string };
  if (!metadata.jsonl_download_uri) throw new Error('Scryfall artwork export is unavailable');
  const bundled = await fetch('/art-index-meta.json').then(response => response.ok ? response.json() : null)
    .catch(() => null) as { scryfallUpdatedAt?: string } | null;
  const installedVersion = localStorage.getItem('wubrg-art-updated') || bundled?.scryfallUpdatedAt;
  if (installedVersion === metadata.updated_at) {
    localStorage.setItem('wubrg-art-checked', String(Date.now()));
    localStorage.setItem('wubrg-art-updated', metadata.updated_at);
    onProgress?.('Artwork catalog is current');
    return 0;
  }
  const response = await fetch(metadata.jsonl_download_uri);
  if (!response.ok || !response.body) throw new Error('Could not download Scryfall artwork export');
  if (typeof DecompressionStream === 'undefined') throw new Error('This Android WebView cannot decompress the artwork export');
  onProgress?.('Checking Scryfall artwork…');
  const stream = response.body.pipeThrough(new DecompressionStream('gzip')).pipeThrough(new TextDecoderStream());
  const reader = stream.getReader();
  const additions: ArtRow[] = [];
  const known = new Set(index.ids);
  let failures = 0;
  let buffer = '';
  while (true) {
    const { value, done } = await reader.read();
    buffer += value || '';
    let end: number;
    while ((end = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, end); buffer = buffer.slice(end + 1);
      if (!line) continue;
      const card = JSON.parse(line) as { id: string; name: string; set: string; collector_number: string;
        games?: string[]; image_uris?: { normal?: string }; card_faces?: { image_uris?: { normal?: string } }[] };
      const uri = card.image_uris?.normal || card.card_faces?.find(face => face.image_uris?.normal)?.image_uris?.normal;
      if (!card.games?.includes('paper') || !uri || known.has(card.id)) continue;
      known.add(card.id);
      try {
        const row = { id: card.id, name: card.name, set: card.set, collector: card.collector_number, hash: await hashRemoteArt(uri) };
        additions.push(row);
        if (additions.length % 25 === 0) await artDatabase.rows.bulkPut(additions.slice(-25));
        if (additions.length % 10 === 0) onProgress?.(`Adding new artwork… ${additions.length}`);
      } catch { known.delete(card.id); failures++; }
    }
    if (done) break;
  }
  if (additions.length) {
    await artDatabase.rows.bulkPut(additions);
    const catalog = await loadOfflineCatalog();
    const byId = new Map(catalog.map(card => [card.id, card]));
    // Appending in one allocation keeps the in-memory index quick to scan.
    const oldLength = index.hashes.length;
    const merged = new Uint32Array(oldLength + additions.length * 8);
    merged.set(index.hashes);
    for (let i = 0; i < additions.length; i++) {
      const row = additions[i];
      index.ids.add(row.id);
      index.cards.push(byId.get(row.id) || placeholder(row));
      for (let offset = 0; offset < 64; offset += 8)
        merged[oldLength + i * 8 + offset / 8] = parseInt(row.hash.slice(offset, offset + 8), 16) >>> 0;
    }
    index.hashes = merged;
  }
  localStorage.setItem('wubrg-art-checked', String(Date.now() - (failures ? 6 : 0) * 86400_000));
  if (!failures) localStorage.setItem('wubrg-art-updated', metadata.updated_at);
  onProgress?.(failures ? `Added ${additions.length} artworks; ${failures} images need retry`
    : additions.length ? `Added ${additions.length} artworks` : 'Artwork catalog is current');
  return additions.length;
}

export function fingerprint(source: CanvasImageSource, width: number, height: number, bounds: CardBounds): Uint32Array {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('Could not read artwork');
  const x = (bounds.x + bounds.width * .07) * width;
  const y = (bounds.y + bounds.height * .16) * height;
  const w = bounds.width * .86 * width;
  const h = bounds.height * .36 * height;
  context.drawImage(source, x, y, w, h, 0, 0, SIZE, SIZE);
  const pixels = context.getImageData(0, 0, SIZE, SIZE).data;
  const gray = new Float32Array(SIZE * SIZE);
  for (let i = 0; i < gray.length; i++) gray[i] = pixels[i * 4] * .299 + pixels[i * 4 + 1] * .587 + pixels[i * 4 + 2] * .114;
  return fingerprintGray(gray);
}

export function fingerprintGray(gray: Float32Array): Uint32Array {
  const horizontal = new Float32Array(FREQUENCIES * SIZE);
  for (let fy = 0; fy < FREQUENCIES; fy++) for (let x = 0; x < SIZE; x++) {
    let value = 0;
    for (let y = 0; y < SIZE; y++) value += basis[fy][y] * gray[y * SIZE + x];
    horizontal[fy * SIZE + x] = value;
  }
  const coefficients = new Float32Array(256);
  for (let fy = 0; fy < FREQUENCIES; fy++) for (let fx = 0; fx < FREQUENCIES; fx++) {
    let value = 0;
    for (let x = 0; x < SIZE; x++) value += horizontal[fy * SIZE + x] * basis[fx][x];
    coefficients[fy * FREQUENCIES + fx] = value;
  }
  const sorted = Array.from(coefficients.slice(1)).sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  const words = new Uint32Array(8);
  for (let bit = 1; bit < 256; bit++) if (coefficients[bit] > median) words[bit >>> 5] |= (1 << (31 - (bit & 31))) >>> 0;
  return words;
}

function popcount(value: number) {
  value -= (value >>> 1) & 0x55555555;
  value = (value & 0x33333333) + ((value >>> 2) & 0x33333333);
  return (((value + (value >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

export function closestArtwork(index: ArtIndex, query: Uint32Array, includeMargin = true): { card: Card; distance: number; margin: number } | null {
  let best = 257, winner = -1;
  for (let i = 0; i < index.cards.length; i++) {
    let distance = 0;
    const offset = i * 8;
    for (let word = 0; word < 8; word++) distance += popcount(index.hashes[offset + word] ^ query[word]);
    if (distance < best) { best = distance; winner = i; }
  }
  if (winner < 0) return null;
  if (!includeMargin) return { card: index.cards[winner], distance: best, margin: 0 };
  let second = 257;
  for (let i = 0; i < index.cards.length; i++) {
    if (index.cards[i].name === index.cards[winner].name) continue;
    let distance = 0;
    const offset = i * 8;
    for (let word = 0; word < 8; word++) distance += popcount(index.hashes[offset + word] ^ query[word]);
    second = Math.min(second, distance);
  }
  return { card: index.cards[winner], distance: best, margin: second - best };
}

/** Artwork is useful for suggesting a printing only after the card name is known. */
export function closestArtworkForName(index: ArtIndex, query: Uint32Array, name: string): { card: Card; distance: number } | null {
  let winner = -1;
  let best = 257;
  for (let i = 0; i < index.cards.length; i++) {
    if (index.cards[i].name !== name) continue;
    let distance = 0;
    for (let word = 0; word < 8; word++) distance += popcount(index.hashes[i * 8 + word] ^ query[word]);
    if (distance < best) { best = distance; winner = i; }
  }
  return winner < 0 ? null : { card: index.cards[winner], distance: best };
}
