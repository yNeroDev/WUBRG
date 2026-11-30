import { describe, expect, it } from 'vitest';
import { isToken, pairTokens, tokenPrintingLabel, tokenSearchQuery } from './pairedTokens';
import { sameCardIdentity } from './logic';
import type { Card } from './types';

const token = (id: string, set: string, number: string): Card => ({ id, name: 'Spirit', set, set_name: set.toUpperCase(), collector_number: number,
  rarity: 'common', type_line: 'Token Creature — Spirit', cmc: 0, color_identity: ['W'], lang: 'en', finishes: ['nonfoil'], prices: {},
  image_uris: { normal: `https://cards.scryfall.io/normal/front/${id}.jpg` } });

describe('paired physical tokens', () => {
  it('keeps both printings on one card with a stable identity', () => {
    const front = token('front', 'tvoc', '1'); const back = token('back', 'tvow', '2');
    const paired = pairTokens(front, back);
    expect(paired.card_faces?.map(face => face.image_uris?.normal)).toEqual([front.image_uris?.normal, back.image_uris?.normal]);
    expect(pairTokens(back, front).id).toBe(paired.id);
    expect(tokenPrintingLabel(front)).toBe('VOC #1');
    expect(paired.paired_token?.back.id).toBe('back');
    expect(sameCardIdentity(paired, pairTokens(front, token('another-back', 'tvow', '3')))).toBe(false);
  });
  it('accepts printed token set and collector notation', () => {
    expect(tokenSearchQuery('Spirit VOC 001')).toBe('name:"Spirit" t:token set:tvoc cn:1');
  });
  it('accepts printed token helpers such as Monarch and Foretell', () => {
    expect(isToken({ ...token('monarch', 'tfic', '11'), name: 'The Monarch', type_line: 'Card' })).toBe(true);
    expect(isToken({ ...token('foretell', 'tfic', '10'), name: 'Foretell', type_line: 'Card' })).toBe(true);
    expect(tokenSearchQuery('Monarch FIC 011')).toBe('name:"The Monarch" set:tfic cn:11');
    expect(tokenSearchQuery('Foretell')).toBe('name:"Foretell"');
  });
});
