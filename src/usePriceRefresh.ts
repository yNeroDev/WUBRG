import { useCallback, useEffect, useRef, useState } from 'react';
import { db } from './db';
import { fetchCardsById } from './scryfall';

const storageKey = 'wubrg-price-refresh-at';
const week = 7 * 24 * 60 * 60 * 1000;
const retryDelay = 60 * 60 * 1000;

export function usePriceRefresh(hasCards: boolean) {
  const [lastRefreshed, setLastRefreshed] = useState(() => Number(localStorage.getItem(storageKey)) || 0);
  const [refreshing, setRefreshing] = useState(false);
  const [status, setStatus] = useState('');
  const running = useRef(false);
  const lastAttempt = useRef(0);

  const refresh = useCallback(async (manual = false) => {
    if (!hasCards || running.current) return;
    if (!navigator.onLine) {
      if (manual) setStatus('Connect to the internet to refresh prices.');
      return;
    }
    const now = Date.now();
    if (!manual && (document.hidden || now - lastRefreshed < week || now - lastAttempt.current < retryDelay)) return;
    running.current = true;
    lastAttempt.current = now;
    setRefreshing(true);
    setStatus('');
    let updated = 0;
    try {
      const keys = await db.cards.toCollection().primaryKeys();
      const ids = keys.filter(id => /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id));
      for (let start = 0; start < ids.length; start += 50) {
        if (start) await new Promise(resolve => setTimeout(resolve, 130));
        const cards = await fetchCardsById(ids.slice(start, start + 50));
        await db.transaction('rw', db.cards, async () => {
          for (const card of cards) await db.cards.update(card.id, { prices: card.prices });
        });
        updated += cards.length;
      }
      if (updated) {
        const completed = Date.now();
        localStorage.setItem(storageKey, String(completed));
        setLastRefreshed(completed);
      }
      setStatus(updated ? `Updated ${updated} of ${ids.length} card prices.` : 'No matching Scryfall prices to refresh.');
    } catch {
      setStatus(updated ? `Updated ${updated} card prices before the refresh was interrupted. Try again later.` : 'Price refresh failed. Try again later.');
    } finally {
      running.current = false;
      setRefreshing(false);
    }
  }, [hasCards, lastRefreshed]);

  useEffect(() => {
    const check = () => void refresh();
    check();
    window.addEventListener('online', check);
    document.addEventListener('visibilitychange', check);
    const timer = window.setInterval(check, retryDelay);
    return () => {
      window.removeEventListener('online', check);
      document.removeEventListener('visibilitychange', check);
      window.clearInterval(timer);
    };
  }, [refresh]);

  return { lastRefreshed, refreshing, status, refresh };
}
