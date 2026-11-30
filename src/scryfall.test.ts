import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseCardImport } from './import';
import { autocompleteCards, fetchPrintingPage, resolveRows, searchCommanders, searchTokenPrintings } from './scryfall';
import type { Card } from './types';

afterEach(() => vi.unstubAllGlobals());

describe('Scryfall import matching', () => {
  it('resolves a transform card listed by both face names', async () => {
    const parsed = parseCardImport('1 Thousand Moons Smithy // Barracks of the Thousand');
    const fetchedCard = {
      id: 'test-card',
      name: 'Thousand Moons Smithy // Barracks of the Thousand',
      set: 'lci',
      collector_number: '39',
    };
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      expect(JSON.parse(String(init?.body)).identifiers).toEqual([{ name: 'Thousand Moons Smithy' }]);
      return { ok: true, json: async () => ({ data: [fetchedCard] }) };
    });
    vi.stubGlobal('window', { setTimeout, clearTimeout });
    vi.stubGlobal('fetch', fetchMock);

    const resolved = await resolveRows(parsed.rows);

    expect(parsed.errors).toEqual([]);
    expect(resolved.errors).toEqual([]);
    expect(resolved.cards[0]?.name).toBe(fetchedCard.name);
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('rejects a printing number that belongs to a different card', async () => {
    const parsed = parseCardImport('1 Sol Ring (CMM) 396');
    vi.stubGlobal('window', { setTimeout, clearTimeout });
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => ({ data: [{ id: 'wrong-card', name: 'Jeweled Lotus', set: 'cmm', collector_number: '396' }] }),
    })));

    const resolved = await resolveRows(parsed.rows);

    expect(resolved.cards).toEqual([null]);
    expect(resolved.errors).toEqual(['Line 1: CMM #396 is Jeweled Lotus, not Sol Ring']);
  });

  it('matches padded printed numbers and repeated rows to one Scryfall printing', async () => {
    const parsed = parseCardImport("1x Y'shtola, Night's Blessed FIC 007 foil\n1x Y'shtola, Night's Blessed FIC 007 non-foil");
    const card = { id: 'fic-7', name: "Y'shtola, Night's Blessed", set: 'fic', collector_number: '7' };
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      expect(JSON.parse(String(init?.body)).identifiers).toEqual([
        { set: 'fic', collector_number: '7' }, { set: 'fic', collector_number: '7' },
      ]);
      return { ok: true, json: async () => ({ data: [card] }) };
    });
    vi.stubGlobal('window', { setTimeout, clearTimeout });
    vi.stubGlobal('fetch', fetchMock);

    const resolved = await resolveRows(parsed.rows);

    expect(parsed.errors).toEqual([]);
    expect(resolved.errors).toEqual([]);
    expect(resolved.cards).toEqual([card, card]);
  });
});

describe('live card suggestions', () => {
  it('resolves a partial name to a card without a full search', async () => {
    const card = { id: 'lightning-army', name: 'Lightning, Army of One' };
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('/autocomplete')) return { ok: true, json: async () => ({ data: [card.name], total_values: 1 }) };
      expect(JSON.parse(String(init?.body)).identifiers).toEqual([{ name: card.name }]);
      return { ok: true, json: async () => ({ data: [card] }) };
    });
    vi.stubGlobal('window', { setTimeout, clearTimeout });
    vi.stubGlobal('fetch', fetchMock);

    const result = await autocompleteCards('lightning, ar');

    expect(result.data).toEqual([card]);
    expect(result.has_more).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe('Commander artwork search', () => {
  it('accepts noncreature commanders and handles a no-match response without falling back to the offline catalog', async () => {
    const shorikai = { name: 'Shorikai, Genesis Engine', type_line: 'Legendary Artifact — Vehicle' };
    const fetchMock = vi.fn(async (url: string) => {
      const { origin, searchParams } = new URL(url);
      expect(origin).toBe('https://api.scryfall.com');
      const query = searchParams.get('q');
      if (query === '"Jace Beleren" is:commander legal:commander game:paper')
        return { ok: false, status: 404, json: async () => ({ details: 'Your query did not match any cards.' }) };
      expect(query).toBe('"Shorikai" is:commander legal:commander game:paper');
      return { ok: true, json: async () => ({ data: [shorikai], has_more: false }) };
    });
    vi.stubGlobal('window', { setTimeout, clearTimeout });
    vi.stubGlobal('fetch', fetchMock);

    expect((await searchCommanders('Jace Beleren')).data).toEqual([]);
    expect((await searchCommanders('Shorikai')).data).toEqual([shorikai]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe('token printing search', () => {
  it('finds token editions by name across sets instead of one oracle ID', async () => {
    const token: Card = { id: 'soldier-a', name: 'Soldier', set: 'tmoc', set_name: 'MOC Tokens',
      collector_number: '1', type_line: 'Token Creature — Soldier', oracle_id: 'one-token-variant',
      rarity: 'common', cmc: 0, color_identity: ['W'], lang: 'en', finishes: ['nonfoil'], prices: {} };
    const fetchMock = vi.fn(async (url: string) => {
      const query = new URL(url).searchParams.get('q');
      expect(query).toBe('!"Soldier" t:token');
      expect(url).toContain('unique=prints');
      return { ok: true, json: async () => ({ data: [token], has_more: true, next_page: 'https://api.scryfall.com/cards/search?page=2' }) };
    });
    vi.stubGlobal('window', { setTimeout, clearTimeout });
    vi.stubGlobal('fetch', fetchMock);

    const result = await fetchPrintingPage(token);

    expect(result.data).toEqual([token]);
    expect(result.next_page).toContain('page=2');
  });
  it('queries Scryfall even after another search entered offline cooldown', async () => {
    const token = { id: 'spirit-token', name: 'Spirit', set: 'tvow', collector_number: '2', type_line: 'Token Creature — Spirit' };
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes('/autocomplete')) throw new Error('Temporary autocomplete failure');
      if (url.includes('/offline-cards.json')) return { ok: true, json: async () => [] };
      expect(url).toContain('unique=prints');
      return { ok: true, json: async () => ({ data: [token], has_more: false }) };
    });
    vi.stubGlobal('window', { setTimeout, clearTimeout });
    vi.stubGlobal('fetch', fetchMock);

    await autocompleteCards('Spirit');
    const result = await searchTokenPrintings('name:"Spirit" t:token set:tvow cn:2');

    expect(result.data).toEqual([token]);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
