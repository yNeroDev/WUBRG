import { describe, expect, it } from 'vitest';
import { compatibleAcquisitions, preferredCollectionCopy } from './collectionCopies';
import type { CollectionItem } from './types';

const copy = (id: string, source: 'market' | 'manual', price: number, date: string): CollectionItem => ({
  id, cardId: 'same-print', quantity: 1, finish: 'nonfoil', condition: 'Near Mint', language: 'English',
  location: 'Collection', note: '', purchasePrice: price, purchasePriceSource: source, orderedAt: date, addedAt: id === 'old' ? 1 : 2,
});

describe('owned copy consolidation', () => {
  it('combines automatic starting values but keeps different explicit purchases separate', () => {
    expect(compatibleAcquisitions(copy('old', 'market', 2, '2026-10-20'), copy('new', 'market', 3, '2026-10-21'))).toBe(true);
    expect(compatibleAcquisitions(copy('old', 'manual', 2, '2026-10-20'), copy('new', 'manual', 3, '2026-10-21'))).toBe(false);
  });

  it('preserves the manually entered price when joining an automatic copy', () => {
    expect(preferredCollectionCopy(copy('old', 'market', 2, '2026-10-20'), copy('new', 'manual', 3, '2026-10-21')).id).toBe('new');
  });
});
