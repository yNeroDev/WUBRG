import type { Deck } from './types';

export function orderedDecks(decks: Deck[]): Deck[] {
  return [...decks].sort((a, b) => {
    if (a.sortOrder === undefined && b.sortOrder === undefined) return b.updatedAt - a.updatedAt;
    if (a.sortOrder === undefined) return -1;
    if (b.sortOrder === undefined) return 1;
    return a.sortOrder - b.sortOrder || b.updatedAt - a.updatedAt;
  });
}

export function moveDeck(ids: string[], sourceId: string, targetId: string): string[] {
  const from = ids.indexOf(sourceId);
  const to = ids.indexOf(targetId);
  if (from < 0 || to < 0 || from === to) return ids;
  const next = [...ids];
  next.splice(from, 1);
  next.splice(to, 0, sourceId);
  return next;
}
