import { describe, expect, it } from 'vitest';
import { moveDeck, orderedDecks } from './deckOrder';
import type { Deck } from './types';

const deck = (id: string, updatedAt: number, sortOrder?: number): Deck => ({ id, name: id, format: 'Commander', description: '', assembled: false, createdAt: updatedAt, updatedAt, sortOrder });

describe('deck ordering', () => {
  it('keeps the old recent-first order until the first manual sort', () => {
    expect(orderedDecks([deck('old', 1), deck('new', 2)]).map(item => item.id)).toEqual(['new', 'old']);
  });

  it('moves a deck to the hovered position and preserves manual order', () => {
    const ids = moveDeck(['a', 'b', 'c'], 'c', 'a');
    expect(ids).toEqual(['c', 'a', 'b']);
    expect(orderedDecks(ids.map((id, sortOrder) => deck(id, 100 - sortOrder, sortOrder))).map(item => item.id)).toEqual(ids);
  });
});
