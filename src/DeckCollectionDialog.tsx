import { useRef, useState } from 'react';
import { Archive, Check } from 'lucide-react';
import { addCollectionItems, linkDeckItem } from './db';
import { availableCount, ownedCount, sameCardIdentity } from './logic';
import { art } from './scryfall';
import type { Card, CollectionItem, Deck, DeckItem, Finish } from './types';

const boardNames: Record<DeckItem['board'], string> = {
  commander: 'Commander', main: 'Main deck', sideboard: 'Sideboard', maybeboard: 'Maybeboard', tokens: 'Tokens',
};

interface Props {
  deck: Deck;
  items: DeckItem[];
  allItems: DeckItem[];
  decks: Deck[];
  collection: CollectionItem[];
  cardMap: Map<string, Card>;
  initialItemId?: string;
  onClose: () => void;
  onAdded: (copies: number) => void;
  onLinked: () => void;
}

export default function DeckCollectionDialog({ deck, items, allItems, decks, collection, cardMap, initialItemId, onClose, onAdded, onLinked }: Props) {
  const [mode, setMode] = useState<'add' | 'link'>('add');
  const [linkItemId, setLinkItemId] = useState(initialItemId || '');
  const [linkCount, setLinkCount] = useState(1);
  const [selected, setSelected] = useState<Record<string, number>>(() => initialItemId ? { [initialItemId]: 1 } : {});
  const [finish, setFinish] = useState<Finish>('nonfoil');
  const [condition, setCondition] = useState('Near Mint');
  const [location, setLocation] = useState('Collection');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const dismissTouch = useRef<number | null>(null);
  const rows = items.filter(item => cardMap.has(item.cardId)).sort((a, b) =>
    Object.keys(boardNames).indexOf(a.board) - Object.keys(boardNames).indexOf(b.board) ||
    cardMap.get(a.cardId)!.name.localeCompare(cardMap.get(b.cardId)!.name));
  const selectedCopies = rows.reduce((sum, item) => sum + (selected[item.id] || 0), 0);
  const selectedRows = rows.filter(item => (selected[item.id] || 0) > 0).length;
  const linkItem = rows.find(item => item.id === linkItemId) || rows[0];
  const linkCard = cardMap.get(linkItem?.cardId || '');
  const linkCandidates = collection.filter(item => {
    const owned = cardMap.get(item.cardId);
    return owned && linkCard && sameCardIdentity(owned, linkCard);
  });

  function setQuantity(item: DeckItem, value: number) {
    setSelected(previous => ({ ...previous, [item.id]: Math.min(item.quantity, Math.max(0, Number.isFinite(value) ? value : 0)) }));
  }

  function selectMissing() {
    setSelected(Object.fromEntries(rows.map(item => {
      const card = cardMap.get(item.cardId)!;
      const missing = item.board === 'maybeboard' ? 0 : Math.max(0, item.quantity - availableCount(card, deck.id, collection, cardMap, decks, allItems));
      return [item.id, missing];
    })));
  }

  async function addSelected() {
    if (!selectedCopies || saving) return;
    setSaving(true); setError('');
    try {
      const chosen = rows.filter(item => (selected[item.id] || 0) > 0);
      const ids = await addCollectionItems(chosen.map(item => ({
        card: cardMap.get(item.cardId)!,
        details: { quantity: selected[item.id], finish: item.finish || finish, condition, language: 'English', location: location.trim() || 'Collection', note: '' },
      })), true);
      for (let index = 0; index < chosen.length; index++)
        if (!chosen[index].linkedCollectionId) await linkDeckItem(chosen[index].id, ids[index], selected[chosen[index].id]);
      onAdded(selectedCopies);
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : 'Could not add the selected cards');
    } finally {
      setSaving(false);
    }
  }

  async function linkSelected(collectionId: string) {
    if (!linkItem || saving) return;
    setSaving(true); setError('');
    try { await linkDeckItem(linkItem.id, collectionId, linkCount); onLinked(); }
    catch (issue) { setError(issue instanceof Error ? issue.message : 'Could not link the owned card'); }
    finally { setSaving(false); }
  }

  return <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !saving) onClose(); }}>
    <div className="deck-collection-modal" role="dialog" aria-modal="true" aria-label={`Add ${deck.name} cards to collection`} onTouchStart={event => { dismissTouch.current = (event.target as Element).closest('.deck-collection-list, button, input, select, textarea') ? null : event.touches[0]?.clientY ?? null; }} onTouchEnd={event => { if (dismissTouch.current !== null && event.changedTouches[0].clientY - dismissTouch.current > 70 && !saving) onClose(); dismissTouch.current = null; }}>
      <div className="sheet-dismiss-handle"><span className="sheet-drag-indicator" /></div>
      <div className="deck-collection-head"><div><h2>Owned cards</h2><p>Add new copies or link copies you already own.</p></div></div>
      <div className="deck-collection-modes"><button className={mode === 'add' ? 'active' : ''} onClick={() => setMode('add')}>Add new copies</button><button className={mode === 'link' ? 'active' : ''} onClick={() => setMode('link')}>Link existing</button></div>
      {mode === 'add' ? <>
        <div className="deck-collection-tools"><span>{selectedRows} {selectedRows === 1 ? 'card' : 'cards'} · {selectedCopies} {selectedCopies === 1 ? 'copy' : 'copies'} selected</span><div><button type="button" onClick={selectMissing}>Select missing</button><button type="button" onClick={() => setSelected(Object.fromEntries(rows.map(item => [item.id, item.quantity])))}>Select all</button><button type="button" onClick={() => setSelected({})}>Clear</button></div></div>
      <div className="deck-collection-list">{rows.map(item => {
        const card = cardMap.get(item.cardId)!;
        const available = availableCount(card, deck.id, collection, cardMap, decks, allItems);
        const exact = ownedCount(card, collection, cardMap, true);
        const count = selected[item.id] || 0;
        return <div className={`deck-collection-row ${count ? 'selected' : ''}`} key={item.id}>
          <input type="checkbox" aria-label={`Select ${card.name}`} checked={count > 0} onChange={event => setQuantity(item, event.target.checked ? Math.max(1, item.quantity - available) : 0)} />
          {art(card) ? <img src={art(card)} alt="" /> : <div className="deck-collection-art"><Archive size={18} /></div>}
          <div className="deck-collection-card"><strong>{card.name}</strong><small>{boardNames[item.board]} · {card.collector_number === '—' ? 'Printing unverified' : `${card.set.toUpperCase()} #${card.collector_number}`}</small><span>{available}/{item.quantity} available{exact ? ` · ${exact} exact printing` : ''}</span></div>
          <label className="deck-collection-quantity">Copies<input type="number" min="0" max={item.quantity} value={count} aria-label={`${card.name} copies to add`} onChange={event => setQuantity(item, Number(event.target.value))} /></label>
        </div>;
      })}</div>
      <div className="deck-collection-details"><label>Finish<select value={finish} onChange={event => setFinish(event.target.value as Finish)}><option value="nonfoil">Nonfoil</option><option value="foil">Foil</option><option value="etched">Etched</option></select></label><label>Condition<select value={condition} onChange={event => setCondition(event.target.value)}>{['Near Mint', 'Lightly Played', 'Moderately Played', 'Heavily Played', 'Damaged'].map(value => <option key={value}>{value}</option>)}</select></label><label>Location<input value={location} onChange={event => setLocation(event.target.value)} placeholder="Binder, box, shelf..." /></label></div>
      <p className="deck-collection-note">New copies use the printing shown in the deck. Select missing ignores maybeboard cards; Select all includes them.</p>
      {error && <div className="notice error">{error}</div>}
      <div className="deck-collection-footer"><button className="button outline" onClick={onClose} disabled={saving}>Cancel</button><button className="button primary" disabled={!selectedCopies || saving} onClick={() => void addSelected()}><Check size={16} /> {saving ? 'Adding...' : `Add ${selectedCopies} to collection`}</button></div>
      </> : <>
        <div className="deck-link-choices"><span>Choose a deck card</span><div>{rows.map(item => <button key={item.id} className={linkItem?.id === item.id ? 'active' : ''} onClick={() => { setLinkItemId(item.id); setLinkCount(1); }}>{cardMap.get(item.cardId)?.name} <small>· {item.quantity} in deck{item.linkedCollectionId ? ' · linked' : ''}</small></button>)}</div></div>
        <label className="deck-link-count">Copies to link<input type="number" min="1" max={linkItem?.quantity || 1} value={linkCount} onChange={event => setLinkCount(Math.min(linkItem?.quantity || 1, Math.max(1, Number(event.target.value) || 1)))} /></label>
        <div className="deck-collection-list deck-link-list">{linkCandidates.map(item => { const owned = cardMap.get(item.cardId)!; const used = allItems.filter(entry => entry.linkedCollectionId === item.id).reduce((sum, entry) => sum + entry.quantity, 0); const free = Math.max(0, item.quantity - used); const alreadyLinked = linkItem?.linkedCollectionId === item.id; return <div className="deck-link-owned-row" key={item.id}>{art(owned) ? <img src={art(owned)} alt="" /> : <div className="deck-collection-art"><Archive size={18} /></div>}<span><strong>{owned.set_name}</strong><small>{owned.set.toUpperCase()} #{owned.collector_number} · {item.finish} · {item.condition}</small><small>{used}/{item.quantity} linked · {free} free</small></span><button disabled={saving || (!alreadyLinked && free < linkCount)} onClick={() => void linkSelected(item.id)}>{alreadyLinked ? 'Linked' : `Link ${linkCount}`}</button></div>; })}{!linkCandidates.length && <p className="deck-link-empty">No matching owned card. Add a new copy first.</p>}</div>
        <p className="deck-collection-note">A physical copy can be linked to one deck at a time. Linking keeps the exact edition in sync.</p>
        {error && <div className="notice error">{error}</div>}
        <div className="deck-collection-footer"><button className="button outline" onClick={onClose}>Done</button></div>
      </>}
    </div>
  </div>;
}
