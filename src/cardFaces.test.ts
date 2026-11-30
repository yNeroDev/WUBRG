import { describe, expect, it } from 'vitest';
import { backImageCandidate, picturedCardFaces } from './cardFaces';
import type { Card } from './types';

const card = { id: 'offline', name: 'Liliana, Heretical Healer // Liliana, Defiant Necromancer',
  image_uris: { normal: 'https://cards.scryfall.io/normal/front/d/8/printing.jpg?123' } } as Card;

describe('double sided card images', () => {
  it('finds a back image candidate for compact offline cards', () => {
    expect(backImageCandidate(card)).toBe('https://cards.scryfall.io/normal/back/d/8/printing.jpg?123');
    expect(picturedCardFaces(card, backImageCandidate(card))).toHaveLength(2);
  });

  it('does not offer a back for a single faced card', () => {
    expect(backImageCandidate({ ...card, name: 'Liliana of the Veil' })).toBeUndefined();
  });
});
