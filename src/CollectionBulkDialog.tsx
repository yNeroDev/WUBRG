import { useRef, useState } from 'react';
import { Check, Plus } from 'lucide-react';
import { db } from './db';
import { art } from './scryfall';
import type { Card, CollectionItem, Finish } from './types';

type Props = {
  items: CollectionItem[];
  initialSelectedIds?: string[];
  cardMap: Map<string, Card>;
  onClose: () => void;
  onSaved: (message: string) => void;
};

export default function CollectionBulkDialog({ items, initialSelectedIds = [], cardMap, onClose, onSaved }: Props) {
  const [selected, setSelected] = useState<Set<string>>(() => new Set(initialSelectedIds));
  const [location, setLocation] = useState('');
  const [finish, setFinish] = useState<Finish | ''>('');
  const [condition, setCondition] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const dismissTouch = useRef<number | null>(null);
  const selectedItems = items.filter(item => selected.has(item.id));

  function toggle(id: string) {
    setSelected(previous => { const next = new Set(previous); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  }

  async function update(kind: 'quantity' | 'details') {
    if (!selectedItems.length) return;
    if (kind === 'details' && !location.trim() && !finish && !condition) return;
    setSaving(true); setError('');
    try {
      await db.transaction('rw', db.collection, async () => {
        for (const item of selectedItems) {
          if (kind === 'quantity') await db.collection.update(item.id, { quantity: item.quantity + 1 });
          else await db.collection.update(item.id, {
            ...(location.trim() ? { location: location.trim() } : {}),
            ...(finish ? { finish } : {}),
            ...(condition ? { condition } : {}),
          });
        }
      });
      onSaved(kind === 'quantity' ? `Added one copy to ${selectedItems.length} cards` : `Updated ${selectedItems.length} cards`);
      onClose();
    } catch (issue) { setError(issue instanceof Error ? issue.message : 'Could not update cards'); }
    finally { setSaving(false); }
  }

  return <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="collection-bulk-modal" role="dialog" aria-modal="true" aria-label="Edit collection cards">
      <div className="sheet-dismiss-handle" onTouchStart={event => { dismissTouch.current = event.touches[0]?.clientY ?? null; }} onTouchEnd={event => { if (dismissTouch.current !== null && event.changedTouches[0].clientY - dismissTouch.current > 70) onClose(); dismissTouch.current = null; }}><span className="sheet-drag-indicator" /></div>
      <header><div><h2>Edit cards</h2></div></header>
      <div className="collection-bulk-controls"><strong>{selected.size} selected</strong><button onClick={() => setSelected(new Set(items.map(item => item.id)))}>Select visible</button><button onClick={() => setSelected(new Set())}>Clear</button></div>
      <div className="collection-bulk-list">{items.map(item => { const card = cardMap.get(item.cardId); if (!card) return null; return <label key={item.id} className={selected.has(item.id) ? 'selected' : ''}><input type="checkbox" checked={selected.has(item.id)} onChange={() => toggle(item.id)} />{art(card) ? <img src={art(card)} alt="" /> : <span className="collection-bulk-placeholder" />}<span className="collection-bulk-copy"><strong>{card.name}</strong><small>{card.set.toUpperCase()} #{card.collector_number} · {item.quantity} owned · {item.location}</small></span>{selected.has(item.id) && <Check size={16} />}</label>; })}</div>
      <div className="collection-bulk-edit"><div><label>Location<input value={location} onChange={event => setLocation(event.target.value)} placeholder="Keep current" /></label><label>Finish<select value={finish} onChange={event => setFinish(event.target.value as Finish | '')}><option value="">Keep current</option><option value="nonfoil">Nonfoil</option><option value="foil">Foil</option><option value="etched">Etched</option></select></label><label>Condition<select value={condition} onChange={event => setCondition(event.target.value)}><option value="">Keep current</option>{['Near Mint', 'Lightly Played', 'Moderately Played', 'Heavily Played', 'Damaged'].map(value => <option key={value}>{value}</option>)}</select></label></div>{error && <p className="notice error">{error}</p>}<footer><button className="button outline" disabled={!selected.size || saving} onClick={() => void update('quantity')}><Plus size={16} /> +1 copy each</button><button className="button primary" disabled={!selected.size || saving || !location.trim() && !finish && !condition} onClick={() => void update('details')}>Apply edits</button></footer></div>
    </section>
  </div>;
}
