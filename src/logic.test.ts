import { describe, expect, it } from 'vitest';
import { availableCount, ownedCount, sameCardIdentity } from './logic';
import type { Card, CollectionItem, Deck, DeckItem } from './types';

const card = (id: string, oracle: string): Card => ({ id, oracle_id: oracle, name: 'Sol Ring', set: 'cmm', set_name: 'Commander Masters', collector_number: '396', rarity: 'uncommon', type_line: 'Artifact', cmc: 1, color_identity: [], lang: 'en', finishes: ['nonfoil'], prices: {} });

describe('physical card availability', () => {
  it('counts alternate printings and reserves assembled decks', () => {
    const exact = card('exact', 'oracle'); const alternate = card('alternate', 'oracle');
    const cards = new Map([[exact.id, exact], [alternate.id, alternate]]);
    const collection: CollectionItem[] = [{ id: 'copy', cardId: 'alternate', quantity: 3, finish: 'nonfoil', condition: 'Near Mint', language: 'English', location: 'Binder', note: '', addedAt: 1 }];
    const decks: Deck[] = [{ id: 'current', name: 'Current', format: 'Commander', description: '', assembled: false, createdAt: 1, updatedAt: 1 }, { id: 'other', name: 'Other', format: 'Commander', description: '', assembled: true, createdAt: 1, updatedAt: 1 }];
    const items: DeckItem[] = [{ id: 'used', deckId: 'other', cardId: 'alternate', quantity: 2, board: 'main' }];
    expect(ownedCount(exact, collection, cards)).toBe(3);
    expect(ownedCount(exact, collection, cards, true)).toBe(0);
    expect(availableCount(exact, 'current', collection, cards, decks, items)).toBe(1);
    expect(availableCount(exact, 'other', collection, cards, decks, items)).toBe(3);
  });
  it('does not offer a copy already linked to another deck idea', () => {
    const solRing = card('exact', 'oracle');
    const cards = new Map([[solRing.id, solRing]]);
    const collection: CollectionItem[] = [{ id: 'seven', cardId: solRing.id, quantity: 7, finish: 'nonfoil', condition: 'Near Mint', language: 'English', location: 'Collection', note: '', addedAt: 1 }];
    const decks: Deck[] = Array.from({ length: 8 }, (_, index) => ({ id: `deck-${index}`, name: `Deck ${index}`, format: 'Commander', description: '', assembled: false, createdAt: 1, updatedAt: 1 }));
    const items: DeckItem[] = decks.slice(0, 7).map((deck, index) => ({ id: `copy-${index}`, deckId: deck.id, cardId: solRing.id, quantity: 1, board: 'main', linkedCollectionId: 'seven' }));
    expect(availableCount(solRing, 'deck-7', collection, cards, decks, items)).toBe(0);
    expect(availableCount(solRing, 'deck-0', collection, cards, decks, items)).toBe(1);
    collection[0].quantity = 8;
    expect(availableCount(solRing, 'deck-7', collection, cards, decks, items)).toBe(1);
  });
  it('keeps tokens with the same name but different rules or backs separate', () => {
    const goblin = { ...card('goblin-a', ''), oracle_id: undefined, name: 'Goblin', type_line: 'Token Creature — Goblin', oracle_text: 'Haste' };
    const alternate = { ...goblin, id: 'goblin-b' };
    const different = { ...goblin, id: 'goblin-c', oracle_text: 'Menace' };
    expect(sameCardIdentity(goblin, alternate)).toBe(true);
    expect(sameCardIdentity(goblin, different)).toBe(false);
  });
});
