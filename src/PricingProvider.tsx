import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { createPricing, currencies, isCurrency, readPricingPreferences, savePricingPreferences,
  type ExchangeRates, type PricingPreferences } from './pricing';

type RateCache = { rates: ExchangeRates; fetchedAt: number };
const ratesKey = 'wubrg-exchange-rates';
const refreshInterval = 12 * 60 * 60 * 1000;
const exchangeUrl = `https://api.frankfurter.dev/v2/rates?base=EUR&quotes=${currencies.slice(1).join(',')}&providers=ecb`;
const PricingContext = createContext<(ReturnType<typeof createPricing> & {
  preferences: PricingPreferences;
  setPreferences: (value: PricingPreferences) => void;
}) | null>(null);

function readRates(): RateCache {
  try {
    const stored = JSON.parse(localStorage.getItem(ratesKey) || 'null');
    const rates = Object.fromEntries(Object.entries(stored?.rates ?? {}).filter(([code, rate]) =>
      isCurrency(code) && typeof rate === 'number' && Number.isFinite(rate) && rate > 0));
    return { rates, fetchedAt: Number(stored?.fetchedAt) || 0 };
  } catch {
    return { rates: {}, fetchedAt: 0 };
  }
}

export default function PricingProvider({ children }: { children: ReactNode }) {
  const [preferences, setPreferences] = useState(readPricingPreferences);
  const [cache, setCache] = useState(readRates);

  useEffect(() => {
    let request: AbortController | undefined;
    async function refresh() {
      if (request || Date.now() - cache.fetchedAt < refreshInterval || document.hidden) return;
      const active = new AbortController();
      request = active;
      const timeout = window.setTimeout(() => active.abort(), 6000);
      try {
        const response = await fetch(exchangeUrl, { signal: active.signal });
        if (!response.ok) return;
        const data: { quote: string; rate: number }[] = await response.json();
        const rates = Object.fromEntries(data
          .filter(row => isCurrency(row.quote) && Number.isFinite(row.rate) && row.rate > 0)
          .map(row => [row.quote, row.rate]));
        if (active.signal.aborted || !Object.keys(rates).length) return;
        const next = { rates: { ...cache.rates, ...rates }, fetchedAt: Date.now() };
        setCache(next);
        try { localStorage.setItem(ratesKey, JSON.stringify(next)); } catch { /* Use the rates for this session. */ }
      } catch { /* Cached rates and native market quotes remain usable offline. */ }
      finally {
        window.clearTimeout(timeout);
        request = undefined;
      }
    }
    void refresh();
    window.addEventListener('online', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      request?.abort();
      window.removeEventListener('online', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [cache]);

  const pricing = useMemo(() => createPricing(preferences, cache.rates), [preferences, cache.rates]);
  return <PricingContext.Provider value={{ ...pricing, preferences, setPreferences: value => {
    savePricingPreferences(value);
    setPreferences(value);
  } }}>{children}</PricingContext.Provider>;
}

export function usePricing() {
  const pricing = useContext(PricingContext);
  if (!pricing) throw new Error('PricingProvider is required');
  return pricing;
}
