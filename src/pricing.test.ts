import { describe, expect, it } from 'vitest';
import { parseCardImport } from './import';
import { compatibleAcquisitions } from './collectionCopies';
import { createPricing, type Currency } from './pricing';
import type { Card, CollectionItem } from './types';

const card = { prices: { eur: '12', usd: '25', usd_foil: '30', usd_etched: '35' } } as Card;
const purchase = {
  id: 'copy', cardId: 'card', quantity: 1, finish: 'nonfoil', condition: 'Near Mint',
  language: 'English', location: 'Collection', note: '', addedAt: 0,
  purchasePrice: 10, purchasePriceSource: 'manual',
} satisfies CollectionItem;
const rates = { USD: 1.25, GBP: .8 };
const format = (value: number, currency: Currency) => new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(value);

describe('market and currency preferences', () => {
  it('selects the market quote before converting it to the display currency', () => {
    const pricing = createPricing({ market: 'tcgplayer', currency: 'GBP' }, rates);
    expect(pricing.unitPrice(card)).toBe(format(16, 'GBP'));
    expect(pricing.price(card, 'foil')).toBe(30);
    expect(pricing.price(card, 'etched')).toBe(35);
    expect(createPricing({ market: 'cardmarket', currency: 'USD' }, rates).unitPrice(card)).toBe(format(15, 'USD'));
    expect(pricing.unitPrice({ prices: { eur: '12' } } as Card)).toBe('Price n/a');
  });

  it('uses native quotes when the requested exchange rate is unavailable', () => {
    const pricing = createPricing({ market: 'tcgplayer', currency: 'GBP' }, {});
    expect(pricing.effectiveCurrency).toBe('USD');
    expect(pricing.unitPrice(card)).toBe(format(25, 'USD'));
    expect(pricing.changeFromPurchase(card, purchase)).toBeUndefined();
  });

  it('treats older purchases as EUR and only compares automatic baselines within their original market', () => {
    const pricing = createPricing({ market: 'tcgplayer', currency: 'GBP' }, rates);
    expect(pricing.changeFromPurchase(card, purchase)).toBe(100);
    expect(pricing.changeFromPurchase(card, { ...purchase, purchasePriceSource: 'market' })).toBeUndefined();
    expect(pricing.changeFromPurchase(card, { ...purchase, purchaseCurrency: 'USD', purchasePriceSource: 'market' })).toBe(150);
  });

  it('reads purchase currency from CSV and keeps equal amounts in different currencies separate', () => {
    const { rows } = parseCardImport('Name,Quantity,Purchase Price,Purchase Currency\nSol Ring,1,10,GBP');
    expect(rows[0]).toMatchObject({ purchasePrice: 10, purchaseCurrency: 'GBP', purchasePriceSource: 'manual' });
    expect(compatibleAcquisitions(purchase, { ...purchase, purchaseCurrency: 'GBP' })).toBe(false);
    expect(compatibleAcquisitions(purchase, { ...purchase, purchaseCurrency: 'EUR' })).toBe(true);
  });
});
