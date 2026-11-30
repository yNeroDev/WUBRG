import { describe, expect, it } from 'vitest';
import { unlinkedCopies } from './selection';
import type { CollectionItem, DeckItem } from './types';

const owned: CollectionItem = { id: 'owned', cardId: 'printing', quantity: 3, finish: 'foil', condition: 'Near Mint', language: 'English', location: 'Collection', note: '', addedAt: 1 };
const link = (id: string, deckId: string, quantity: number): DeckItem => ({ id, deckId, cardId: 'printing', board: 'main', quantity, linkedCollectionId: 'owned' });

describe('physical copy selection', () => {
  it('shows only copies not already assigned across decks', () => {
    expect(unlinkedCopies(owned, [link('a', 'deck-a', 1), link('b', 'deck-b', 1)])).toBe(1);
    expect(unlinkedCopies(owned, [link('a', 'deck-a', 2), link('b', 'deck-b', 1)])).toBe(0);
  });
});
