import type { Card, CollectionItem, Deck, DeckItem } from './types';
import { price } from './scryfall';

export function sameCardIdentity(left: Card, right: Card) {
  if (left.paired_token || right.paired_token) return left.id === right.id;
  if (left.oracle_id && right.oracle_id) return left.oracle_id === right.oracle_id;
  if (left.type_line.toLowerCase().includes('token') || right.type_line.toLowerCase().includes('token')) {
    const faces = (card: Card) => card.card_faces?.map(face => `${face.name}:${face.oracle_text || ''}`).join('|') || '';
    return left.type_line === right.type_line && left.name === right.name &&
      (left.oracle_text || '') === (right.oracle_text || '') && faces(left) === faces(right);
  }
  return left.name === right.name;
}

export function ownedCount(card: Card, collection: CollectionItem[], cards: Map<string, Card>, exact = false): number {
  return collection.reduce((sum, item) => {
    const owned = cards.get(item.cardId);
    if (!owned) return sum;
    return sum + ((exact ? owned.id === card.id : sameCardIdentity(owned, card)) ? item.quantity : 0);
  }, 0);
}

export function collectionValue(collection: CollectionItem[], cards: Map<string, Card>,
  quote: (card?: Card, finish?: string) => number = price): number {
  return collection.reduce((sum, item) => sum + item.quantity * quote(cards.get(item.cardId), item.finish), 0);
}

export function availableCount(card: Card, currentDeckId: string, collection: CollectionItem[], cards: Map<string, Card>, decks: Deck[], items: DeckItem[]): number {
  const owned = ownedCount(card, collection, cards);
  const activeDecks = new Set(decks.filter(deck => deck.assembled && deck.id !== currentDeckId).map(deck => deck.id));
  const reserved = items.reduce((sum, item) => {
    if (item.deckId === currentDeckId || item.board === 'maybeboard') return sum;
    // A linked copy belongs to that deck even when it is still a deck idea.
    // Unlinked deck ideas do not reserve physical cards until assembled.
    if (!item.linkedCollectionId && !activeDecks.has(item.deckId)) return sum;
    const used = cards.get(item.cardId);
    return sum + (used && sameCardIdentity(used, card) ? item.quantity : 0);
  }, 0);
  return Math.max(0, owned - reserved);
}

export function deckCount(items: DeckItem[]): number { return items.filter(item => item.board === 'main' || item.board === 'commander').reduce((sum, item) => sum + item.quantity, 0); }

export function drawHand(items: DeckItem[], cards: Map<string, Card>, size = 7): Card[] {
  const pool = items.filter(item => item.board === 'main').flatMap(item => Array(Math.min(item.quantity, 100)).fill(cards.get(item.cardId)).filter(Boolean) as Card[]);
  for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
  return pool.slice(0, size);
}
