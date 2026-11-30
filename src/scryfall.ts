import type { Card, ParsedRow } from './types';
import { offlineResolve, offlineSearch } from './offline';
import { isToken } from './pairedTokens';

export interface CardPage { data: Card[]; has_more: boolean; next_page?: string; total_cards?: number; offline?: boolean }
const headers = { Accept: 'application/json' };
let unavailableUntil = 0;
const normalizedName = (name: string) => name.trim().replace(/\s*\/\/\s*/g, ' // ').toLowerCase();
const frontFaceName = (name: string) => name.split(/\s*\/\/\s*/)[0].trim();
const collectorNumber = (number: string) => number.trim().toLowerCase().replace(/^0+(?=\d)/, '');
const matchesName = (requested: string, returned: string) => {
  const name = normalizedName(requested);
  const cardName = normalizedName(returned);
  return cardName === name || (!name.includes(' // ') && cardName.split(' // ')[0] === name);
};

async function request<T>(url: string, init?: RequestInit, timeoutMs = 3500): Promise<T> {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), timeoutMs);
  let response: Response;
  try { response = await fetch(url, { ...init, signal: controller.signal, headers: { ...headers, ...init?.headers } }); }
  finally { window.clearTimeout(timeout); }
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(body.details || `Scryfall returned ${response.status}`), { status: response.status });
  return body as T;
}

export async function searchCards(query: string, pageUrl?: string, unique: 'cards' | 'prints' = 'cards'): Promise<CardPage> {
  if (pageUrl?.startsWith('offline:')) return offlineSearch(query, Number(pageUrl.slice(8)) || 0);
  if (Date.now() < unavailableUntil) return offlineSearch(query);
  const url = pageUrl || `https://api.scryfall.com/cards/search?q=${encodeURIComponent(query)}&unique=${unique}&order=edhrec&include_extras=true`;
  try { return await request<CardPage>(url); }
  catch { unavailableUntil = Date.now() + 60_000; return offlineSearch(query); }
}

export async function searchCommanders(name: string): Promise<CardPage> {
  const query = `"${name}" is:commander legal:commander game:paper`;
  const url = `https://api.scryfall.com/cards/search?q=${encodeURIComponent(query)}&order=edhrec`;
  try { return await request<CardPage>(url, undefined, 12000); }
  catch (error) {
    if (error instanceof Error && 'status' in error && error.status === 404)
      return { data: [], has_more: false, total_cards: 0 };
    throw error;
  }
}

/** Token pairing needs exact printings even when an unrelated search is using the offline fallback. */
export async function searchTokenPrintings(query: string, pageUrl?: string): Promise<CardPage> {
  const url = pageUrl || `https://api.scryfall.com/cards/search?q=${encodeURIComponent(query)}&unique=prints&order=edhrec&include_extras=true`;
  try { return await request<CardPage>(url, undefined, 12000); }
  catch (error) {
    if (error instanceof Error && /no results|returned 404/i.test(error.message))
      return { data: [], has_more: false, total_cards: 0 };
    throw error;
  }
}

export async function autocompleteCards(query: string): Promise<CardPage> {
  const name = query.trim();
  if (name.length < 2) return { data: [], has_more: false, total_cards: 0 };
  if (Date.now() < unavailableUntil) return offlineSearch(name);
  try {
    const suggestions = await request<{ data: string[]; total_values: number }>(
      `https://api.scryfall.com/cards/autocomplete?q=${encodeURIComponent(name)}&include_extras=true`,
    );
    const names = suggestions.data.slice(0, 20);
    if (!names.length) return { data: [], has_more: false, total_cards: 0 };
    const found = await request<{ data: Card[] }>('https://api.scryfall.com/cards/collection', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifiers: names.map(value => ({ name: frontFaceName(value) })) }),
    });
    const cards = names.flatMap(value => {
      const card = found.data.find(candidate => matchesName(value, candidate.name));
      return card ? [card] : [];
    });
    return { data: cards, has_more: false, total_cards: cards.length };
  } catch {
    unavailableUntil = Date.now() + 60_000;
    return offlineSearch(name);
  }
}

export async function fetchCardsById(ids: string[]): Promise<Card[]> {
  const result = await request<{ data: Card[] }>('https://api.scryfall.com/cards/collection', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifiers: ids.map(id => ({ id })) }),
  }, 12000);
  return result.data;
}

export async function fetchCard(id: string): Promise<Card> {
  if (Date.now() < unavailableUntil) throw new Error('Scryfall is currently unavailable');
  return request<Card>(`https://api.scryfall.com/cards/${encodeURIComponent(id)}`);
}

export async function fetchPrintingPage(card: Card, pageUrl?: string): Promise<CardPage> {
  if (card.paired_token) return { data: [card], has_more: false, total_cards: 1 };
  if (isToken(card)) {
    const name = frontFaceName(card.name).replace(/["\\]/g, '');
    const helper = /^(?:the )?monarch$|^foretell$/i.test(name);
    return searchTokenPrintings(`!"${name}"${helper ? '' : ' t:token'}`, pageUrl);
  }
  const query = card.oracle_id ? `oracleid:${card.oracle_id}` : `!"${card.name.replace(/"/g, '')}"`;
  return searchCards(query, pageUrl, 'prints');
}

export async function fetchPrintings(card: Card): Promise<Card[]> {
  const page = await fetchPrintingPage(card);
  return page.offline ? [card] : page.data;
}

export async function resolveRows(rows: ParsedRow[], onProgress?: (done: number, total: number) => void): Promise<{ cards: (Card | null)[]; errors: string[] }> {
  const cards: (Card | null)[] = Array(rows.length).fill(null);
  const errors: string[] = [];
  for (let start = 0; start < rows.length; start += 50) {
    const batch = rows.slice(start, start + 50);
    const identifiers = batch.map(row => row.scryfallId ? { id: row.scryfallId } : row.set && row.collectorNumber
      ? { set: row.set.toLowerCase(), collector_number: collectorNumber(row.collectorNumber) }
      : row.set ? { name: frontFaceName(row.name), set: row.set.toLowerCase() } : { name: frontFaceName(row.name) });
    try {
      const result = await request<{ data: Card[]; not_found?: unknown[] }>('https://api.scryfall.com/cards/collection', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifiers }),
      }, 12000);
      // Scryfall can return one card for repeated identifiers; multiple rows may need that same result.
      batch.forEach((row, index) => {
        const found = result.data.find(card => row.scryfallId ? card.id === row.scryfallId
          : row.set && row.collectorNumber ? card.set.toLowerCase() === row.set.toLowerCase() && collectorNumber(card.collector_number) === collectorNumber(row.collectorNumber) && matchesName(row.name, card.name)
          : matchesName(row.name, card.name) && (!row.set || card.set.toLowerCase() === row.set.toLowerCase()));
        if (!found) {
          const wrongPrinting = row.set && row.collectorNumber && result.data.find(card => card.set.toLowerCase() === row.set!.toLowerCase() && collectorNumber(card.collector_number) === collectorNumber(row.collectorNumber!));
          errors.push(wrongPrinting ? `Line ${row.line}: ${row.set!.toUpperCase()} #${row.collectorNumber} is ${wrongPrinting.name}, not ${row.name}` : `Line ${row.line}: ${row.name} could not be matched`);
        }
        else cards[start + index] = found;
      });
    } catch (error) {
      errors.push(`Scryfall lookup failed: ${error instanceof Error ? error.message : 'connection unavailable'}`);
      const local = await offlineResolve(batch);
      local.forEach((card, index) => {
        cards[start + index] = card;
        if (!card) errors.push(`Line ${batch[index].line}: ${batch[index].name} could not be matched`);
      });
    }
    onProgress?.(Math.min(start + 50, rows.length), rows.length);
    if (start + 50 < rows.length) await new Promise(resolve => setTimeout(resolve, 130));
  }
  return { cards, errors };
}

export function art(card?: Card): string | undefined { return card?.image_uris?.art_crop || card?.card_faces?.[0]?.image_uris?.art_crop; }
export function fullImage(card?: Card): string | undefined { return card?.image_uris?.normal || card?.card_faces?.[0]?.image_uris?.normal; }
export function price(card?: Card, finish: string = 'nonfoil', currency: 'EUR' | 'USD' = 'EUR'): number {
  const key = currency === 'EUR' ? 'eur' : 'usd';
  const prices = card?.prices;
  const value = (finish === 'etched' ? prices?.[`${key}_etched`] : undefined)
    || (finish === 'foil' || finish === 'etched' ? prices?.[`${key}_foil`] : undefined)
    || prices?.[key];
  return Number(value || 0);
}
