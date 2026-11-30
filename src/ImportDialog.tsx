import { useMemo, useState } from 'react';
import { ArrowRight, Upload, X } from 'lucide-react';
import { addCollectionItems, addDeckItems } from './db';
import { parseCardImport } from './import';
import { resolveRows } from './scryfall';
import type { Deck } from './types';

interface Props {
  decks: Deck[];
  initialDestination: string;
  onClose: () => void;
  onImported: (message: string, createdDeckId?: string) => void;
}

function downloadErrors(errors: string[]) {
  const url = URL.createObjectURL(new Blob([errors.join('\n')], { type: 'text/plain' }));
  const link = document.createElement('a');
  link.href = url; link.download = 'wubrg-import-errors.txt'; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export default function ImportDialog({ decks, initialDestination, onClose, onImported }: Props) {
  const [text, setText] = useState('');
  const [destination, setDestination] = useState(initialDestination);
  const [newDeckName, setNewDeckName] = useState('');
  const [newDeckFormat, setNewDeckFormat] = useState('Commander');
  const [createdDeck, setCreatedDeck] = useState<Deck | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [resultErrors, setResultErrors] = useState<string[]>([]);
  const parsed = useMemo(() => parseCardImport(text), [text]);
  const availableDecks = createdDeck && !decks.some(deck => deck.id === createdDeck.id) ? [...decks, createdDeck] : decks;
  const isDeck = destination !== 'collection';

  function changeText(value: string) {
    setText(value); setResultErrors([]); setProgress('');
  }

  async function importRows() {
    if (!parsed.rows.length || busy || (destination === 'new-deck' && !newDeckName.trim())) return;
    setBusy(true); setResultErrors([]); setProgress('Matching printings with Scryfall...');
    try {
      const resolved = await resolveRows(parsed.rows, (done, total) => setProgress(`Matched ${done} / ${total}`));
      const errors = [...parsed.errors, ...resolved.errors];
      const matches = parsed.rows.flatMap((row, index) => resolved.cards[index] ? [{ row, card: resolved.cards[index]! }] : []);
      if (!matches.length) {
        setResultErrors(errors);
        setProgress('No cards were matched');
        return;
      }

      let newDeck: Deck | undefined;
      if (destination === 'collection') {
        await addCollectionItems(matches.map(({ row, card }) => ({
          card,
          details: { quantity: row.quantity, finish: row.finish, condition: row.condition, language: row.language, location: row.location, note: '', purchasePrice: row.purchasePrice, purchaseCurrency: row.purchaseCurrency, purchasePriceSource: row.purchasePriceSource, orderedAt: row.orderedAt },
        })));
      } else {
        const deckId = destination === 'new-deck' ? crypto.randomUUID() : destination;
        if (destination === 'new-deck') {
          newDeck = { id: deckId, name: newDeckName.trim(), format: newDeckFormat, description: '', assembled: false, createdAt: Date.now(), updatedAt: Date.now() };
        } else if (!availableDecks.some(deck => deck.id === deckId)) {
          throw new Error('Choose an existing deck or create a new one');
        }
        await addDeckItems(matches.map(({ row, card }) => ({ card, deckId, board: row.board, quantity: row.quantity, finish: row.finish })), newDeck);
      }

      if (newDeck) { setCreatedDeck(newDeck); setDestination(newDeck.id); }
      setResultErrors(errors);
      setProgress(`${matches.length} rows imported${errors.length ? ` · ${errors.length} ${errors.length === 1 ? 'issue' : 'issues'}` : ''}`);
      if (!errors.length) onImported(`${matches.length} ${matches.length === 1 ? 'row' : 'rows'} imported to ${destination === 'collection' ? 'collection' : 'deck'}`, newDeck?.id);
    } catch (issue) {
      setResultErrors([issue instanceof Error ? issue.message : 'Import failed']);
      setProgress('Import failed');
    } finally {
      setBusy(false);
    }
  }

  return <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !busy) onClose(); }}>
    <div className="import-modal" role="dialog" aria-modal="true" aria-label="Import cards">
      <div className="picker-head"><div><h2>{isDeck ? 'Import decklist' : 'Import cards'}</h2><p>{isDeck ? 'Import a text list or CSV. Deck cards stay separate from your collection.' : 'Paste an Arena-style list or upload a collection CSV.'}</p></div><button className="modal-close-inline" aria-label="Close" disabled={busy} onClick={onClose}><X size={21} /></button></div>
      <div className="import-controls"><label className="button outline file-button"><Upload size={16} /> Choose .csv or .txt<input type="file" accept=".csv,.txt,text/plain,text/csv" onChange={event => { const file = event.target.files?.[0]; if (file) void file.text().then(changeText); }} /></label><select aria-label="Import destination" value={destination} onChange={event => setDestination(event.target.value)}><option value="collection">My collection</option><option value="new-deck">New deck</option>{availableDecks.map(deck => <option value={deck.id} key={deck.id}>Deck: {deck.name}</option>)}</select></div>
      {destination === 'new-deck' && <div className="import-new-deck"><label>Deck name<input autoFocus value={newDeckName} onChange={event => setNewDeckName(event.target.value)} placeholder="e.g. Five-color legends" /></label><label>Format<select value={newDeckFormat} onChange={event => setNewDeckFormat(event.target.value)}>{['Commander', 'Standard', 'Modern', 'Pioneer', 'Legacy', 'Vintage', 'Pauper', 'Brawl', 'Limited', 'Casual'].map(value => <option key={value}>{value}</option>)}</select></label></div>}
      <textarea className="import-textarea" value={text} onChange={event => changeText(event.target.value)} placeholder={'1x Sol Ring RFA 089 non-foil\n1 Sol Ring (CMM) 410 foil\n\nOr paste a CSV with Name, Set Code, Collector Number, Quantity...'} />
      <div className="import-preview"><div><strong>Preview</strong><span>{parsed.rows.length} valid rows · {parsed.errors.length} parse issues</span></div>{parsed.rows.slice(0, 5).map(row => <div key={row.line}><span>{row.quantity}× {row.name}</span><small>{row.set?.toUpperCase() || 'Any printing'} {row.collectorNumber || ''}</small></div>)}{parsed.rows.length > 5 && <small>+ {parsed.rows.length - 5} more rows</small>}</div>
      {progress && <div className="notice">{progress}</div>}
      {(parsed.errors.length > 0 || resultErrors.length > 0) && <div className="import-errors"><strong>Issues</strong>{[...parsed.errors, ...resultErrors].slice(0, 8).map((error, index) => <span key={index}>{error}</span>)}{resultErrors.length > 0 && <button onClick={() => downloadErrors(resultErrors)}>Download all errors</button>}</div>}
      <div className="import-footer"><button className="button outline" disabled={busy} onClick={onClose}>Close</button><button className="button primary" disabled={!parsed.rows.length || busy || (destination === 'new-deck' && !newDeckName.trim())} onClick={() => void importRows()}>{busy ? 'Importing...' : `Import ${parsed.rows.length} rows`} <ArrowRight size={16} /></button></div>
    </div>
  </div>;
}
