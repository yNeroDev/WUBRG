import { useState } from 'react';
import { Layers3, Plus } from 'lucide-react';
import { assignOwnedCardsToDeck } from './db';
import { unlinkedCopies } from './selection';
import type { Card, CollectionItem, Deck, DeckItem } from './types';

type Props = {
  items: CollectionItem[];
  cardMap: Map<string, Card>;
  deckItems: DeckItem[];
  decks: Deck[];
  onClose: () => void;
  onAssigned: (result: { deckId: string; copies: number; created: boolean }) => void;
};

export default function CollectionAssignDialog({ items, cardMap, deckItems, decks, onClose, onAssigned }: Props) {
  const [target, setTarget] = useState('new');
  const [name, setName] = useState('');
  const [format, setFormat] = useState('Commander');
  const [board, setBoard] = useState<'main' | 'sideboard'>('main');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const available = items.reduce((sum, item) => sum + unlinkedCopies(item, deckItems), 0);

  async function save() {
    if (saving) return;
    setSaving(true); setError('');
    try {
      onAssigned(await assignOwnedCardsToDeck(items.map(item => item.id), target === 'new'
        ? { newName: name, format, board }
        : { deckId: target, board }));
    } catch (issue) { setError(issue instanceof Error ? issue.message : 'Could not assign cards'); }
    finally { setSaving(false); }
  }

  return <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !saving) onClose(); }}>
    <section className="collection-assign-dialog" role="dialog" aria-modal="true" aria-label="Add selected cards to a deck">
      <span className="sheet-drag-indicator" aria-hidden="true" />
      <h2>Put selected cards in a deck</h2>
      <p>{items.length} {items.length === 1 ? 'entry' : 'entries'} selected · {available} unlinked {available === 1 ? 'copy' : 'copies'}</p>
      <div className="collection-assign-list">{items.map(item => <div key={item.id}><span>{cardMap.get(item.cardId)?.name || 'Unknown card'}</span><b>{unlinkedCopies(item, deckItems)} free</b></div>)}</div>
      <label>Destination<select value={target} onChange={event => setTarget(event.target.value)}><option value="new">Create a new deck</option>{decks.map(deck => <option key={deck.id} value={deck.id}>{deck.name}</option>)}</select></label>
      {target === 'new' && <div className="collection-assign-new"><label>Deck name<input autoFocus value={name} onChange={event => setName(event.target.value)} placeholder="My new deck" /></label><label>Format<select value={format} onChange={event => setFormat(event.target.value)}>{['Commander', 'Standard', 'Modern', 'Pioneer', 'Legacy', 'Vintage', 'Pauper', 'Brawl', 'Casual'].map(value => <option key={value}>{value}</option>)}</select></label></div>}
      <label>Section<select value={board} onChange={event => setBoard(event.target.value as 'main' | 'sideboard')}><option value="main">Main deck</option><option value="sideboard">Sideboard</option></select></label>
      <small>Tokens are placed in the Tokens section. Only unlinked copies are assigned; your collection quantity stays the same.</small>
      {error && <div className="notice error">{error}</div>}
      <footer><button type="button" onClick={onClose} disabled={saving}>Cancel</button><button type="button" className="assign-confirm" disabled={saving || !available || target === 'new' && !name.trim()} onClick={() => void save()}>{target === 'new' ? <Plus size={16} /> : <Layers3 size={16} />}{saving ? 'Adding…' : target === 'new' ? 'Create & add' : 'Add to deck'}</button></footer>
    </section>
  </div>;
}
