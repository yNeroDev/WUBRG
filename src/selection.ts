import type { CollectionItem, DeckItem } from './types';

/** A physical copy can be assigned to only one deck at a time. */
export function unlinkedCopies(item: CollectionItem, deckItems: DeckItem[]): number {
  const linked = deckItems.reduce((count, entry) => count + (entry.linkedCollectionId === item.id ? entry.quantity : 0), 0);
  return Math.max(0, item.quantity - linked);
}
