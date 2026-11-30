import { describe, expect, it } from 'vitest';
import { colorIdentityName, orderedColorIdentity } from './colorIdentity';

describe('color identity display', () => {
  it('uses modern card order regardless of source order', () => {
    expect(orderedColorIdentity(['B', 'W'])).toEqual(['W', 'B']);
    expect(colorIdentityName(['B', 'W'])).toBe('Orzhov');
    expect(orderedColorIdentity(['U', 'W'])).toEqual(['W', 'U']);
    expect(colorIdentityName(['U', 'W'])).toBe('Azorius');
    expect(orderedColorIdentity(['W', 'R'])).toEqual(['R', 'W']);
    expect(orderedColorIdentity(['G', 'U'])).toEqual(['G', 'U']);
    expect(orderedColorIdentity(['W', 'U', 'G'])).toEqual(['G', 'W', 'U']);
    expect(colorIdentityName(['G', 'W', 'U'])).toBe('Bant');
    expect(orderedColorIdentity(['G', 'R', 'U'])).toEqual(['G', 'U', 'R']);
    expect(orderedColorIdentity(['W', 'R', 'U'])).toEqual(['U', 'R', 'W']);
    expect(orderedColorIdentity(['W', 'U', 'B', 'G'])).toEqual(['G', 'W', 'U', 'B']);
    expect(colorIdentityName(['G'])).toBe('Green');
    expect(orderedColorIdentity([])).toEqual(['C']);
  });

  it('uses the printing order only when the mana cost shows the whole identity', () => {
    expect(orderedColorIdentity(['W', 'U', 'G'], '{G}{W}{U}')).toEqual(['G', 'W', 'U']);
    expect(orderedColorIdentity(['U', 'R', 'W'], '{R}{W}{U}')).toEqual(['R', 'W', 'U']);
    expect(orderedColorIdentity(['U', 'R', 'W'], '{2}{R}{R}{W}')).toEqual(['U', 'R', 'W']);
    expect(orderedColorIdentity(['U', 'R', 'W'], '{R}{W} // {U}')).toEqual(['U', 'R', 'W']);
  });
});
