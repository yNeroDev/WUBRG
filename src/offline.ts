import type { Card, ParsedRow } from './types';

let catalogPromise: Promise<Card[]> | null = null;
export function loadOfflineCatalog(): Promise<Card[]> {
  if (!catalogPromise) catalogPromise = fetch('/offline-cards.json').then(response => {
    if (!response.ok) throw new Error('Bundled card catalog is unavailable');
    return response.json() as Promise<Card[]>;
  });
  return catalogPromise;
}

const showcase = ['Sol Ring', 'Lightning Bolt', 'Counterspell', 'Swords to Plowshares', 'Command Tower', 'Birds of Paradise', 'Rhystic Study', 'Smothering Tithe', 'Black Lotus', 'Cyclonic Rift', 'Demonic Tutor', 'The One Ring'];

export async function offlineSearch(query: string, offset = 0): Promise<{ data: Card[]; total_cards: number; has_more: boolean; next_page?: string; offline: true }> {
  const cards = await loadOfflineCatalog();
  const parts = query.match(/(?:[^\s"]+|"[^"]*")+/g) || [];
  const terms: string[] = []; let type = ''; let color = ''; let set = ''; let rarity = '';
  for (const part of parts) {
    const word = part.replace(/^"|"$/g, '').toLowerCase();
    if (word.startsWith('t:') || word.startsWith('type:')) type = word.split(':')[1];
    else if (word.startsWith('c:') || word.startsWith('id:')) color = word.split(':')[1];
    else if (word.startsWith('set:') || word.startsWith('s:')) set = word.split(':')[1];
    else if (word.startsWith('r:')) rarity = word.split(':')[1];
    else if (/^(game:|order:|unique:|is:)/.test(word)) continue;
    else terms.push(word);
  }
  const phrase = terms.join(' ');
  const found = cards.filter(card => {
    const name = card.name.toLowerCase();
    return (!phrase || name.includes(phrase) || (terms.length === 1 && card.type_line.toLowerCase().includes(phrase))) &&
      (!type || card.type_line.toLowerCase().includes(type)) &&
      (!color || color.split('').every(c => card.color_identity.map(v => v.toLowerCase()).includes(c))) &&
      (!set || card.set.includes(set) || card.set_name.toLowerCase().includes(set)) &&
      (!rarity || card.rarity.toLowerCase().startsWith(rarity));
  });
  if (!terms.length && !type && !color && !set && !rarity) found.sort((a, b) => {
    const ai = showcase.indexOf(a.name); const bi = showcase.indexOf(b.name);
    return (ai < 0 ? 999 : ai) - (bi < 0 ? 999 : bi) || a.name.localeCompare(b.name);
  });
  const data = found.slice(offset, offset + 72);
  return { data, total_cards: found.length, has_more: offset + 72 < found.length, next_page: offset + 72 < found.length ? `offline:${offset + 72}` : undefined, offline: true };
}

export async function offlineResolve(rows: ParsedRow[]): Promise<(Card | null)[]> {
  const cards = await loadOfflineCatalog();
  const byName = new Map(cards.map(card => [card.name.toLowerCase(), card]));
  const byId = new Map(cards.map(card => [card.id, card]));
  return rows.map(row => byId.get(row.scryfallId || '') || byName.get(row.name.toLowerCase()) || null);
}
