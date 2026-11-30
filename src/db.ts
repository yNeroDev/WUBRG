import Dexie, { type Table } from 'dexie';
import type { Board, Card, CollectionItem, Deck, DeckItem, Finish } from './types';
import { price } from './scryfall';
import { markets, readPricingPreferences } from './pricing';
import { isToken } from './pairedTokens';
import { compatibleAcquisitions, compareCollectionCopies, samePhysicalCopyGroup } from './collectionCopies';
import { unlinkedCopies } from './selection';

class WubrgDatabase extends Dexie {
  cards!: Table<Card, string>;
  collection!: Table<CollectionItem, string>;
  decks!: Table<Deck, string>;
  deckItems!: Table<DeckItem, string>;

  constructor() {
    super('wubrg-db');
    this.version(1).stores({
      cards: 'id, name, set, oracle_id',
      collection: 'id, cardId, location, addedAt',
      decks: 'id, name, updatedAt',
      deckItems: 'id, deckId, cardId, board',
    });
    this.version(2).stores({
      cards: 'id, name, set, oracle_id',
      collection: 'id, cardId, location, addedAt',
      decks: 'id, name, updatedAt',
      deckItems: 'id, deckId, cardId, board, linkedCollectionId',
    });
    this.version(3).stores({
      cards: 'id, name, set, oracle_id',
      collection: 'id, cardId, location, addedAt',
      decks: 'id, name, updatedAt',
      deckItems: 'id, deckId, cardId, board, linkedCollectionId',
    }).upgrade(async transaction => {
      const cards = await transaction.table<Card, string>('cards').toArray();
      const tokenIds = new Set(cards.filter(isToken).map(card => card.id));
      await transaction.table<DeckItem, string>('deckItems').toCollection()
        .modify(item => { if (tokenIds.has(item.cardId)) item.board = 'tokens'; });
    });
    this.version(4).stores({
      cards: 'id, name, set, oracle_id',
      collection: 'id, cardId, location, addedAt',
      decks: 'id, name, updatedAt',
      deckItems: 'id, deckId, cardId, board, linkedCollectionId',
    }).upgrade(async transaction => {
      const cards = await transaction.table<Card, string>('cards').toArray();
      const tokenIds = new Set(cards.filter(isToken).map(card => card.id));
      await transaction.table<DeckItem, string>('deckItems').toCollection()
        .modify(item => { if (tokenIds.has(item.cardId)) item.board = 'tokens'; });
    });
  }
}

export const db = new WubrgDatabase();

export function localToday() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

export async function migrateLegacyDatabase() {
  if (!await Dexie.exists('arcana-db')) return;
  const legacy = new Dexie('arcana-db');
  legacy.version(1).stores({
    cards: 'id, name, set, oracle_id',
    collection: 'id, cardId, location, addedAt',
    decks: 'id, name, updatedAt',
    deckItems: 'id, deckId, cardId, board',
  });
  try {
    await legacy.open();
    const [cards, collection, decks, deckItems] = await Promise.all([
      legacy.table<Card, string>('cards').toArray(),
      legacy.table<CollectionItem, string>('collection').toArray(),
      legacy.table<Deck, string>('decks').toArray(),
      legacy.table<DeckItem, string>('deckItems').toArray(),
    ]);
    await db.transaction('rw', db.cards, db.collection, db.decks, db.deckItems, async () => {
      for (const card of cards) if (!await db.cards.get(card.id)) await db.cards.add(card);
      for (const item of collection) if (!await db.collection.get(item.id)) await db.collection.add(item);
      for (const deck of decks) if (!await db.decks.get(deck.id)) await db.decks.add(deck);
      const tokenIds = new Set(cards.filter(isToken).map(card => card.id));
      for (const item of deckItems) if (!await db.deckItems.get(item.id)) await db.deckItems.add({ ...item,
        board: tokenIds.has(item.cardId) ? 'tokens' : item.board });
    });
  } finally { legacy.close(); }
  await legacy.delete();
}

export async function saveCard(card: Card) {
  await db.cards.put({ ...card, updatedAt: Date.now() });
}

export async function setCollectionFinish(itemId: string, finish: Finish) {
  await db.transaction('rw', db.collection, db.deckItems, async () => {
    await db.collection.update(itemId, { finish });
    const linked = await db.deckItems.where('linkedCollectionId').equals(itemId).toArray();
    for (const item of linked) await db.deckItems.update(item.id, { finish });
  });
}

type CollectionDetails = Omit<CollectionItem, 'id' | 'cardId' | 'addedAt'>;

export async function addCollectionItems(entries: { card: Card; details: CollectionDetails }[], preferExistingCopy = true) {
  const quoteCurrency = markets[readPricingPreferences().market].currency;
  return db.transaction('rw', db.cards, db.collection, async () => {
    const ids: string[] = [];
    for (const { card, details } of entries) {
      await saveCard(card);
      const reference = price(card, details.finish, quoteCurrency);
      const datedDetails = { ...details, orderedAt: details.orderedAt || localToday() };
      const savedDetails = datedDetails.purchasePrice === undefined && reference > 0
        ? { ...datedDetails, purchasePrice: reference, purchaseCurrency: quoteCurrency, purchasePriceSource: 'market' as const }
        : { ...datedDetails, purchasePriceSource: datedDetails.purchasePrice === undefined ? undefined : datedDetails.purchasePriceSource || 'manual' as const };
      const samePrinting = await db.collection.where('cardId').equals(card.id).toArray();
      const incoming = { ...savedDetails, cardId: card.id };
      const compatible = samePrinting.filter(item => preferExistingCopy
        ? compatibleAcquisitions(item, incoming)
        : samePhysicalCopyGroup(item, incoming) && item.purchasePrice === incoming.purchasePrice &&
          (item.purchaseCurrency ?? 'EUR') === (incoming.purchaseCurrency ?? 'EUR') &&
          item.purchasePriceSource === incoming.purchasePriceSource && item.orderedAt === incoming.orderedAt);
      const match = compatible.sort(compareCollectionCopies)[0];
      if (match) { await db.collection.update(match.id, { quantity: match.quantity + savedDetails.quantity }); ids.push(match.id); }
      else { const id = crypto.randomUUID(); await db.collection.add({ ...savedDetails, id, cardId: card.id, addedAt: Date.now() }); ids.push(id); }
    }
    return ids;
  });
}

export async function addCollectionItem(card: Card, details: CollectionDetails) {
  await addCollectionItems([{ card, details }]);
}

/** Join legacy duplicate rows only when their physical details and purchase records are compatible. */
export async function repairDuplicateCollectionCopies(): Promise<number> {
  return db.transaction('rw', db.collection, db.deckItems, async () => {
    const items = await db.collection.toArray();
    items.sort(compareCollectionCopies);
    const kept: CollectionItem[] = [];
    let merged = 0;
    for (const item of items) {
      const target = kept.find(existing => compatibleAcquisitions(existing, item));
      if (!target) { kept.push(item); continue; }
      target.quantity += item.quantity;
      await db.collection.update(target.id, { quantity: target.quantity });
      await db.deckItems.where('linkedCollectionId').equals(item.id).modify({ linkedCollectionId: target.id });
      await db.collection.delete(item.id);
      merged++;
    }
    return merged;
  });
}

export async function replaceCollectionPrinting(itemId: string, card: Card) {
  return db.transaction('rw', db.cards, db.collection, db.deckItems, async () => {
    const source = await db.collection.get(itemId);
    if (!source) throw new Error('Collection entry no longer exists');
    await saveCard(card);
    if (source.cardId === card.id) return;
    const linked = await db.deckItems.where('linkedCollectionId').equals(itemId).toArray();
    // Older deck entries predate explicit links. Link only when this is the sole
    // owned entry for that exact printing, so no physical copy is guessed.
    const exactOwned = await db.collection.where('cardId').equals(source.cardId).toArray();
    if (exactOwned.length === 1) {
      const legacy = await db.deckItems.where('cardId').equals(source.cardId)
        .filter(item => !item.linkedCollectionId && item.quantity <= source.quantity).toArray();
      let used = linked.reduce((sum, item) => sum + item.quantity, 0);
      for (const item of legacy) {
        if (used + item.quantity > source.quantity) continue;
        await db.deckItems.update(item.id, { linkedCollectionId: itemId });
        linked.push(item);
        used += item.quantity;
      }
    }
    await db.collection.update(itemId, { cardId: card.id });
    for (const item of linked) await db.deckItems.update(item.id, { cardId: card.id });
    return undefined as string | undefined;
  });
}

export async function addDeckItems(entries: { card: Card; deckId: string; board: DeckItem['board']; quantity: number; finish?: Finish }[], newDeck?: Deck) {
  await db.transaction('rw', db.cards, db.deckItems, db.decks, async () => {
    if (newDeck) await db.decks.add(newDeck);
    const touched = new Set<string>();
    for (const { card, deckId, board, quantity, finish } of entries) {
      const targetBoard = isToken(card) ? 'tokens' : board;
      await saveCard(card);
      const match = await db.deckItems.where('deckId').equals(deckId).filter(item => item.cardId === card.id && item.board === targetBoard && (item.finish || 'nonfoil') === (finish || 'nonfoil') && !item.linkedCollectionId).first();
      if (match) await db.deckItems.update(match.id, { quantity: match.quantity + quantity });
      else await db.deckItems.add({ id: crypto.randomUUID(), deckId, cardId: card.id, board: targetBoard, quantity, finish, addedAt: Date.now() });
      touched.add(deckId);
    }
    for (const deckId of touched) await db.decks.update(deckId, { updatedAt: Date.now() });
  });
}

export async function addDeckItem(card: Card, deckId: string, board: DeckItem['board'], quantity = 1) {
  await addDeckItems([{ card, deckId, board, quantity }]);
}

/** Add exactly one owned copy to a deck, reserving it in the same transaction. */
export async function addOwnedCopyToDeck(collectionId: string, deckId: string, requestedBoard: Board) {
  await db.transaction('rw', db.cards, db.collection, db.deckItems, db.decks, async () => {
    const owned = await db.collection.get(collectionId);
    const deck = await db.decks.get(deckId);
    if (!owned || !deck) throw new Error('Card or deck is no longer available');
    const card = await db.cards.get(owned.cardId);
    if (!card) throw new Error('Card data is missing');
    const linked = await db.deckItems.where('linkedCollectionId').equals(collectionId).toArray();
    if (unlinkedCopies(owned, linked) < 1) throw new Error('All owned copies are already linked to decks');
    const board = isToken(card) ? 'tokens' : requestedBoard;
    if (board === 'commander') {
      await setDeckCommander(deckId, card);
      const commander = await db.deckItems.where('deckId').equals(deckId)
        .filter(item => item.board === 'commander' && item.cardId === card.id).first();
      if (!commander) throw new Error('Could not set commander');
      await linkDeckItem(commander.id, collectionId, 1);
    } else {
      const unlinked = await db.deckItems.where('deckId').equals(deckId).filter(item =>
        item.cardId === card.id && item.board === board && !item.linkedCollectionId).first();
      if (unlinked) await linkDeckItem(unlinked.id, collectionId, 1);
      else {
        const peer = await db.deckItems.where('deckId').equals(deckId).filter(item =>
          item.cardId === card.id && item.board === board && item.linkedCollectionId === collectionId).first();
        if (peer) await db.deckItems.update(peer.id, { quantity: peer.quantity + 1 });
        else await db.deckItems.add({ id: crypto.randomUUID(), deckId, cardId: card.id, board,
          finish: owned.finish, quantity: 1, linkedCollectionId: collectionId, addedAt: Date.now() });
      }
    }
    await db.decks.update(deckId, { updatedAt: Date.now() });
  });
}

export async function assignOwnedCardsToDeck(ownedIds: string[], target: { deckId?: string; newName?: string; format?: string; board: 'main' | 'sideboard' }) {
  if (!ownedIds.length) throw new Error('Select at least one card');
  return db.transaction('rw', db.collection, db.deckItems, db.decks, db.cards, async () => {
    const now = Date.now();
    const deckId = target.deckId || crypto.randomUUID();
    if (target.deckId) {
      if (!await db.decks.get(deckId)) throw new Error('Deck no longer exists');
    } else {
      const name = target.newName?.trim();
      if (!name) throw new Error('Enter a deck name');
      await db.decks.add({ id: deckId, name, format: target.format || 'Commander', description: '', assembled: false, createdAt: now, updatedAt: now });
    }
    let copies = 0;
    const ids = [...new Set(ownedIds)];
    for (const id of ids) {
      const owned = await db.collection.get(id);
      if (!owned) continue;
      const card = await db.cards.get(owned.cardId);
      if (!card) continue;
      const linked = await db.deckItems.where('linkedCollectionId').equals(id).toArray();
      let remaining = unlinkedCopies(owned, linked);
      if (!remaining) continue;
      const board = isToken(card) ? 'tokens' : target.board;
      const existing = await db.deckItems.where('deckId').equals(deckId).filter(item =>
        item.cardId === card.id && item.board === board && (item.finish || 'nonfoil') === owned.finish && !item.linkedCollectionId).first();
      if (existing) {
        const attach = Math.min(existing.quantity, remaining);
        await linkDeckItem(existing.id, id, attach);
        remaining -= attach;
        copies += attach;
      }
      if (remaining) {
        const same = await db.deckItems.where('deckId').equals(deckId).filter(item =>
          item.linkedCollectionId === id && item.board === board && (item.finish || 'nonfoil') === owned.finish).first();
        if (same) await db.deckItems.update(same.id, { quantity: same.quantity + remaining });
        else await db.deckItems.add({ id: crypto.randomUUID(), deckId, cardId: card.id, board, finish: owned.finish, quantity: remaining, linkedCollectionId: id, addedAt: now });
        copies += remaining;
      }
    }
    if (!copies) throw new Error('All selected copies are already linked to decks');
    await db.decks.update(deckId, { updatedAt: Date.now() });
    return { deckId, copies, created: !target.deckId };
  });
}

export async function deleteDeckItems(itemIds: string[]) {
  await db.transaction('rw', db.deckItems, db.decks, async () => {
    const ids = [...new Set(itemIds)];
    const rows = await db.deckItems.bulkGet(ids);
    await db.deckItems.bulkDelete(ids);
    for (const deckId of new Set(rows.flatMap(row => row ? [row.deckId] : [])))
      await db.decks.update(deckId, { updatedAt: Date.now() });
  });
}

export async function addScannedCard(card: Card, details: CollectionDetails, destination: { collection: boolean; deckId?: string; board: Board }) {
  if (!destination.collection && !destination.deckId) throw new Error('Choose collection, a deck, or both');
  if (destination.deckId && destination.board === 'commander' && !isToken(card) && details.quantity !== 1) throw new Error('Add one commander at a time');
  await db.transaction('rw', db.cards, db.collection, db.deckItems, db.decks, async () => {
    const ownedId = destination.collection
      ? (await addCollectionItems([{ card, details }], details.purchasePrice === undefined))[0]
      : undefined;
    if (!destination.deckId) return;
    if (!await db.decks.get(destination.deckId)) throw new Error('Selected deck no longer exists');
    const board = isToken(card) ? 'tokens' : destination.board;
    if (board === 'commander') {
      await setDeckCommander(destination.deckId, card);
      const commander = await db.deckItems.where('deckId').equals(destination.deckId)
        .filter(item => item.board === 'commander' && item.cardId === card.id).first();
      if (!commander) throw new Error('Could not set commander');
      await db.deckItems.update(commander.id, { finish: details.finish });
      if (ownedId) await linkDeckItem(commander.id, ownedId, 1);
    } else {
      await addDeckItems([{ card, deckId: destination.deckId, board, quantity: details.quantity, finish: details.finish }]);
      if (ownedId) {
        const unlinked = await db.deckItems.where('deckId').equals(destination.deckId)
          .filter(item => item.cardId === card.id && item.board === board &&
            (item.finish || 'nonfoil') === details.finish && !item.linkedCollectionId).first();
        if (!unlinked) throw new Error('Could not link the scanned card');
        await linkDeckItem(unlinked.id, ownedId, details.quantity);
      }
    }
  });
}

/** Attach a specific owned entry to only the selected number of deck copies. */
export async function linkDeckItem(itemId: string, collectionId: string, quantity = 1) {
  await db.transaction('rw', db.deckItems, db.collection, async () => {
    const [item, owned] = await Promise.all([db.deckItems.get(itemId), db.collection.get(collectionId)]);
    if (!item || !owned) throw new Error('Card is no longer available');
    const count = Math.min(item.quantity, Math.max(1, quantity));
    const peer = await db.deckItems.where('deckId').equals(item.deckId).filter(candidate =>
      candidate.id !== item.id && candidate.cardId === owned.cardId && candidate.board === item.board &&
      (candidate.finish || 'nonfoil') === owned.finish && candidate.linkedCollectionId === collectionId).first();
    if (item.linkedCollectionId === collectionId && count === item.quantity) {
      if (peer) { await db.deckItems.update(peer.id, { quantity: peer.quantity + item.quantity }); await db.deckItems.delete(item.id); }
      return;
    }
    const linked = await db.deckItems.where('linkedCollectionId').equals(collectionId).toArray();
    const used = linked.reduce((sum, entry) => sum + entry.quantity, 0);
    const additional = item.linkedCollectionId === collectionId ? 0 : count;
    if (used + additional > owned.quantity) throw new Error(`Only ${Math.max(0, owned.quantity - used)} unlinked ${owned.quantity - used === 1 ? 'copy' : 'copies'} available`);
    if (item.quantity > count) {
      await db.deckItems.update(item.id, { quantity: item.quantity - count });
      if (peer) await db.deckItems.update(peer.id, { quantity: peer.quantity + count });
      else await db.deckItems.add({ ...item, id: crypto.randomUUID(), quantity: count, cardId: owned.cardId, finish: owned.finish, linkedCollectionId: owned.id });
    } else if (peer) {
      await db.deckItems.update(peer.id, { quantity: peer.quantity + count });
      await db.deckItems.delete(item.id);
    } else await db.deckItems.update(item.id, { cardId: owned.cardId, finish: owned.finish, linkedCollectionId: owned.id });
  });
}

/** Coalesce older scanner/import rows that refer to the same deck copy group. */
export async function repairDuplicateDeckEntries(): Promise<number> {
  return db.transaction('rw', db.deckItems, async () => {
    const items = await db.deckItems.toArray();
    const kept = new Map<string, DeckItem>();
    let merged = 0;
    for (const item of items) {
      const key = JSON.stringify([item.deckId, item.cardId, item.board, item.finish || 'nonfoil', item.linkedCollectionId || null]);
      const target = kept.get(key);
      if (!target) { kept.set(key, item); continue; }
      target.quantity += item.quantity;
      await db.deckItems.update(target.id, { quantity: target.quantity });
      await db.deckItems.delete(item.id);
      merged++;
    }
    return merged;
  });
}

export async function setCollectionQuantity(itemId: string, quantity: number) {
  await db.transaction('rw', db.collection, db.deckItems, db.decks, async () => {
    const linked = await db.deckItems.where('linkedCollectionId').equals(itemId).toArray();
    const used = linked.reduce((sum, item) => sum + item.quantity, 0);
    if (quantity < used) {
      const ids = [...new Set(linked.map(item => item.deckId))];
      const decks = await db.decks.bulkGet(ids);
      const names = decks.flatMap(deck => deck ? [deck.name] : []);
      throw new Error(`Cannot remove ${used === 1 ? 'this copy' : 'these copies'}: linked to ${names.length ? names.join(', ') : 'a deck'}. Unlink ${used === 1 ? 'it' : 'them'} from the deck first.`);
    }
    if (quantity <= 0) await db.collection.delete(itemId);
    else await db.collection.update(itemId, { quantity });
  });
}

export async function removeUnlinkedCollectionCopies(itemIds: string[]) {
  await db.transaction('rw', db.collection, db.deckItems, db.decks, async () => {
    for (const id of new Set(itemIds)) {
      const item = await db.collection.get(id);
      if (item) await setCollectionQuantity(id, item.quantity - 1);
    }
  });
}

export async function setDeckItemQuantity(itemId: string, quantity: number) {
  await db.transaction('rw', db.deckItems, db.collection, async () => {
    const item = await db.deckItems.get(itemId);
    if (!item) return;
    if (quantity > item.quantity && item.linkedCollectionId) {
      const owned = await db.collection.get(item.linkedCollectionId);
      const linked = await db.deckItems.where('linkedCollectionId').equals(item.linkedCollectionId).toArray();
      const used = linked.reduce((sum, entry) => sum + entry.quantity, 0);
      if (!owned || used - item.quantity + quantity > owned.quantity)
        throw new Error('No unlinked owned copy is available. Add one to your collection first.');
    }
    if (quantity <= 0) await db.deckItems.delete(itemId);
    else await db.deckItems.update(itemId, { quantity });
  });
}

/** Repair links saved by older versions that allowed more deck copies than owned. */
export async function repairOverlinkedCards() {
  await db.transaction('rw', db.collection, db.deckItems, db.decks, async () => {
    const [owned, items, decks] = await Promise.all([db.collection.toArray(), db.deckItems.toArray(), db.decks.toArray()]);
    const ownedById = new Map(owned.map(item => [item.id, item]));
    const deckById = new Map(decks.map(deck => [deck.id, deck]));
    const linked = items.filter(item => item.linkedCollectionId).sort((a, b) => {
      const da = deckById.get(a.deckId), db = deckById.get(b.deckId);
      return Number(Boolean(db?.assembled)) - Number(Boolean(da?.assembled)) || (da?.createdAt || 0) - (db?.createdAt || 0);
    });
    const used = new Map<string, number>();
    for (const item of linked) {
      const id = item.linkedCollectionId!;
      const remaining = Math.max(0, (ownedById.get(id)?.quantity || 0) - (used.get(id) || 0));
      if (remaining >= item.quantity) { used.set(id, (used.get(id) || 0) + item.quantity); continue; }
      if (remaining > 0) {
        await db.deckItems.update(item.id, { quantity: remaining });
        await db.deckItems.add({ ...item, id: crypto.randomUUID(), quantity: item.quantity - remaining, linkedCollectionId: undefined });
        used.set(id, (used.get(id) || 0) + remaining);
      } else await db.deckItems.update(item.id, { linkedCollectionId: undefined });
    }
  });
}

export async function replaceDeckPrinting(itemId: string, card: Card) {
  return db.transaction('rw', db.cards, db.deckItems, db.decks, db.collection, async () => {
    const source = await db.deckItems.get(itemId);
    if (!source) throw new Error('Deck entry no longer exists');
    await saveCard(card);
    const exactOwned = source.linkedCollectionId
      ? await db.collection.get(source.linkedCollectionId)
      : (await db.collection.where('cardId').equals(source.cardId).toArray()).length === 1
        ? (await db.collection.where('cardId').equals(source.cardId).first()) : undefined;
    if (exactOwned) {
      const linked = await db.deckItems.where('linkedCollectionId').equals(exactOwned.id).toArray();
      const legacy = await db.deckItems.where('cardId').equals(source.cardId)
        .filter(item => !item.linkedCollectionId && item.quantity <= exactOwned.quantity).toArray();
      legacy.sort((a, b) => Number(b.id === itemId) - Number(a.id === itemId));
      let used = linked.reduce((sum, item) => sum + item.quantity, 0);
      for (const item of legacy) {
        if (used + item.quantity > exactOwned.quantity) continue;
        await db.deckItems.update(item.id, { cardId: card.id, linkedCollectionId: exactOwned.id });
        linked.push(item);
        used += item.quantity;
      }
      if (linked.some(item => item.id === itemId)) {
        for (const item of linked.filter(item => item.linkedCollectionId)) await db.deckItems.update(item.id, { cardId: card.id });
        await db.collection.update(exactOwned.id, { cardId: card.id });
        await db.decks.update(source.deckId, { updatedAt: Date.now() });
        return;
      }
    }
    let mergedId: string | undefined;
    if (source.cardId !== card.id) {
      const match = await db.deckItems.where('deckId').equals(source.deckId).filter(item =>
        item.id !== itemId && item.cardId === card.id && item.board === source.board && (item.finish || 'nonfoil') === (source.finish || 'nonfoil') && !item.linkedCollectionId,
      ).first();
      await db.deckItems.update(itemId, { cardId: card.id, quantity: source.quantity + (match?.quantity || 0) });
      if (match) { await db.deckItems.delete(match.id); mergedId = match.id; }
    }
    await db.decks.update(source.deckId, { updatedAt: Date.now() });
    return mergedId;
  });
}

export async function setDeckCommander(deckId: string, card: Card, sourceItemId?: string) {
  await db.transaction('rw', db.cards, db.deckItems, db.decks, async () => {
    if (!await db.decks.get(deckId)) throw new Error('Deck no longer exists');
    await saveCard(card);
    const items = await db.deckItems.where('deckId').equals(deckId).toArray();
    const target = sourceItemId
      ? items.find(item => item.id === sourceItemId && item.cardId === card.id)
      : items.find(item => item.cardId === card.id && item.board === 'commander')
        || items.find(item => item.cardId === card.id && item.board === 'main')
        || items.find(item => item.cardId === card.id);
    if (sourceItemId && !target) throw new Error('Card is no longer in this deck');

    async function addToMain(cardId: string, quantity: number, linkedCollectionId?: string, finish?: Finish) {
      const main = await db.deckItems.where('deckId').equals(deckId).filter(item => item.cardId === cardId && item.board === 'main' && item.linkedCollectionId === linkedCollectionId && (item.finish || 'nonfoil') === (finish || 'nonfoil')).first();
      if (main) await db.deckItems.update(main.id, { quantity: main.quantity + quantity });
      else await db.deckItems.add({ id: crypto.randomUUID(), deckId, cardId, board: 'main', quantity, finish, linkedCollectionId, addedAt: Date.now() });
    }

    let commanderId: string;
    if (!target) {
      commanderId = crypto.randomUUID();
      await db.deckItems.add({ id: commanderId, deckId, cardId: card.id, board: 'commander', quantity: 1, addedAt: Date.now() });
    } else if (target.board === 'commander') {
      commanderId = target.id;
      if (target.quantity > 1) {
        await db.deckItems.update(target.id, { quantity: 1 });
        await addToMain(target.cardId, target.quantity - 1, target.linkedCollectionId, target.finish);
      }
    } else if (target.quantity > 1) {
      commanderId = crypto.randomUUID();
      await db.deckItems.update(target.id, { quantity: target.quantity - 1 });
      await db.deckItems.add({ id: commanderId, deckId, cardId: card.id, board: 'commander', quantity: 1, finish: target.finish, linkedCollectionId: target.linkedCollectionId, addedAt: Date.now() });
    } else {
      commanderId = target.id;
      await db.deckItems.update(target.id, { board: 'commander' });
    }

    for (const previous of items.filter(item => item.board === 'commander' && item.id !== commanderId)) {
      const main = await db.deckItems.where('deckId').equals(deckId).filter(item => item.cardId === previous.cardId && item.board === 'main' && item.linkedCollectionId === previous.linkedCollectionId && (item.finish || 'nonfoil') === (previous.finish || 'nonfoil')).first();
      if (main) {
        await db.deckItems.update(main.id, { quantity: main.quantity + previous.quantity });
        await db.deckItems.delete(previous.id);
      } else await db.deckItems.update(previous.id, { board: 'main' });
    }
    await db.decks.update(deckId, { updatedAt: Date.now() });
  });
}
