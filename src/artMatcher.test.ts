import { describe, expect, it } from 'vitest';
import { closestArtwork, closestArtworkForName, fingerprintGray, parseArtworkRow } from './artMatcher';
import type { Card } from './types';

describe('artwork fingerprint parity', () => {
  it('loads a valid artwork hash from a Windows line ending', () => {
    const hash = 'a'.repeat(64);
    expect(parseArtworkRow(`card-id\tSpirit\ttvow\t2\t${hash}\r`)).toEqual({
      id: 'card-id', name: 'Spirit', set: 'tvow', collector: '2', hash,
    });
  });
  it('matches the index builder on a patterned 32 × 32 image', () => {
    const pixels = Float32Array.from({ length: 1024 }, (_, index) => {
      const x = index % 32, y = Math.floor(index / 32);
      return (x * 19 + y * 7 + x * y * 3) % 256;
    });
    const hex = Array.from(fingerprintGray(pixels), word => word.toString(16).padStart(8, '0')).join('');
    expect(hex).toBe('014f0000407f03fd53fa83c0d7a3470f379ff61c0738b63bd6634666daec7659');
  });
  it('selects the closest artwork and measures the next different card', () => {
    const cards = [{ id: 'a', name: 'First' }, { id: 'b', name: 'Second' }] as Card[];
    const hashes = new Uint32Array(16);
    hashes[8] = 0xffffffff;
    const query = new Uint32Array(8);
    query[0] = 0xfffffffe;
    const result = closestArtwork({ cards, hashes, ids: new Set(['a', 'b']) }, query);
    expect(result?.card.id).toBe('b');
    expect(result?.distance).toBe(1);
    expect(result?.margin).toBe(30);
  });
  it('limits printing suggestions to the title read from the card', () => {
    const cards = [{ id: 'other', name: 'Other card' }, { id: 'witness', name: 'Eternal Witness' }] as Card[];
    const hashes = new Uint32Array(16);
    hashes[8] = 0xff;
    const query = new Uint32Array(8);
    expect(closestArtwork({ cards, hashes, ids: new Set() }, query)?.card.id).toBe('other');
    expect(closestArtworkForName({ cards, hashes, ids: new Set() }, query, 'Eternal Witness')?.card.id).toBe('witness');
  });
});
