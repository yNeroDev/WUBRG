import { price } from './scryfall';
import type { Card, CollectionItem } from './types';

export const markets = {
  cardmarket: { name: 'Cardmarket', currency: 'EUR' },
  tcgplayer: { name: 'TCGplayer', currency: 'USD' },
} as const;
export type Market = keyof typeof markets;

export const currencies = ['EUR', 'USD', 'GBP', 'CAD', 'AUD', 'NZD', 'CHF', 'JPY', 'SEK', 'NOK', 'DKK',
  'PLN', 'CZK', 'HUF', 'CNY', 'HKD', 'SGD', 'KRW', 'INR', 'BRL', 'MXN', 'ZAR'] as const;
export type Currency = typeof currencies[number];
export type PricingPreferences = { market: Market; currency: Currency };
export type ExchangeRates = Partial<Record<Currency, number>>;

const defaults: PricingPreferences = { market: 'cardmarket', currency: 'EUR' };
const preferencesKey = 'wubrg-pricing';

export function isCurrency(value: unknown): value is Currency {
  return currencies.some(currency => currency === value);
}

export function readPricingPreferences(): PricingPreferences {
  try {
    const stored = JSON.parse(localStorage.getItem(preferencesKey) || 'null');
    return {
      market: stored?.market === 'tcgplayer' ? 'tcgplayer' : defaults.market,
      currency: isCurrency(stored?.currency) ? stored.currency : defaults.currency,
    };
  } catch {
    return defaults;
  }
}

export function savePricingPreferences(value: PricingPreferences) {
  try { localStorage.setItem(preferencesKey, JSON.stringify(value)); } catch { /* The active session can still use the setting. */ }
}

export function convertCurrency(amount: number, from: Currency, to: Currency, rates: ExchangeRates): number | undefined {
  if (from === to) return amount;
  const sourceRate = from === 'EUR' ? 1 : rates[from];
  const targetRate = to === 'EUR' ? 1 : rates[to];
  return sourceRate && targetRate ? amount * targetRate / sourceRate : undefined;
}

export function createPricing(preferences: PricingPreferences, rates: ExchangeRates) {
  const market = markets[preferences.market];
  const effectiveCurrency = convertCurrency(1, market.currency, preferences.currency, rates) === undefined
    ? market.currency : preferences.currency;
  const formatter = new Intl.NumberFormat(undefined, { style: 'currency', currency: effectiveCurrency });
  const marketPrice = (card?: Card, finish?: string) => price(card, finish, market.currency);
  const money = (value: number) => formatter.format(convertCurrency(value, market.currency, effectiveCurrency, rates) ?? value);
  const unitPrice = (card?: Card, finish?: string) => {
    const amount = marketPrice(card, finish);
    return amount > 0 ? money(amount) : 'Price n/a';
  };
  const changeFromPurchase = (card: Card, item: CollectionItem, paid = item.purchasePrice) => {
    const purchaseCurrency = item.purchaseCurrency ?? 'EUR';
    if (!isCurrency(purchaseCurrency) || paid === undefined || !Number.isFinite(paid) || paid <= 0 ||
        (item.purchasePriceSource === 'market' && purchaseCurrency !== market.currency)) return undefined;
    const baseline = convertCurrency(paid, purchaseCurrency, market.currency, rates);
    const current = marketPrice(card, item.finish);
    return baseline && current > 0 ? (current / baseline - 1) * 100 : undefined;
  };
  return { market, effectiveCurrency, price: marketPrice, money, unitPrice, changeFromPurchase };
}
