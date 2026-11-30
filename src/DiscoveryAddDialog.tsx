import SetSymbol from './SetSymbol';
import { useEffect, useRef, useState, type CSSProperties, type FormEvent, type PointerEvent } from 'react';
import { Check, ChevronDown, Plus } from 'lucide-react';
import { addCollectionItem, addScannedCard, localToday } from './db';
import { fetchPrintingPage, fullImage } from './scryfall';
import { usePricing } from './PricingProvider';
import type { Board, Card, Deck, Finish } from './types';
import TokenPairPicker from './TokenPairPicker';
import { isToken, tokenPrintingLabel } from './pairedTokens';

const finishes: Finish[] = ['nonfoil', 'foil', 'etched'];
function defaultFinish(card: Card): Finish { return finishes.find(value => card.finishes.includes(value)) || 'nonfoil'; }

type ScanTargets = { collection: boolean; deckId: string; board: Board; onCollectionChange: (value: boolean) => void; onDeckChange: (value: string) => void; onBoardChange: (value: Board) => void };

export default function DiscoveryAddDialog({ card, onClose, onAdded, startWithPrintings = false, decks, scanTargets }: { card: Card; onClose: () => void; onAdded: (message: string) => void; startWithPrintings?: boolean; decks?: Deck[]; scanTargets?: ScanTargets }) {
  const { price, money, preferences } = usePricing();
  const [selected, setSelected] = useState(card);
  const [finish, setFinish] = useState<Finish>(defaultFinish(card));
  const [quantity, setQuantity] = useState(1);
  const [condition, setCondition] = useState('Near Mint');
  const [paid, setPaid] = useState('');
  const [orderedAt, setOrderedAt] = useState(localToday);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pairOpen, setPairOpen] = useState(false);
  const [printings, setPrintings] = useState<Card[]>([card]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [dismissY, setDismissY] = useState(0);
  const [draggingDown, setDraggingDown] = useState(false);
  const [closing, setClosing] = useState(false);
  const [error, setError] = useState('');
  const request = useRef(0);
  const gesture = useRef<{ startY: number; lastY: number } | null>(null);
  const closeTimer = useRef<number | null>(null);
  const openedInitially = useRef(false);

  function dismiss() {
    if (saving || closing) return;
    setClosing(true);
    setDraggingDown(false);
    setDismissY(window.innerHeight);
    closeTimer.current = window.setTimeout(onClose, 260);
  }

  function pointerDown(event: PointerEvent<HTMLElement>) {
    if (saving || closing || event.pointerType === 'mouse' && event.button !== 0) return;
    gesture.current = { startY: event.clientY, lastY: event.clientY };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function pointerMove(event: PointerEvent<HTMLElement>) {
    if (!gesture.current) return;
    gesture.current.lastY = event.clientY;
    const distance = event.clientY - gesture.current.startY;
    if (distance > 5) setDraggingDown(true);
    setDismissY(Math.max(0, distance));
  }

  function pointerUp(event: PointerEvent<HTMLElement>) {
    const active = gesture.current;
    gesture.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    if (!active) return;
    if (active.lastY - active.startY > 100) dismiss();
    else { setDraggingDown(false); setDismissY(0); }
  }

  useEffect(() => {
    return () => { request.current++; if (closeTimer.current !== null) window.clearTimeout(closeTimer.current); };
  }, []);

  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); if (pickerOpen) setPickerOpen(false); else dismiss(); }
    };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [pickerOpen, onClose]);

  async function openPrintings() {
    setPickerOpen(true);
    setQuery('');
    setError('');
    setLoading(true);
    const id = ++request.current;
    const found = new Map([[selected.id, selected]]);
    setPrintings([...found.values()]);
    try {
      let nextPage: string | undefined;
      do {
        const page = await fetchPrintingPage(selected, nextPage);
        if (request.current !== id) return;
        for (const printing of page.data) if (!isToken(selected) || isToken(printing)) found.set(printing.id, printing);
        setPrintings([...found.values()]);
        nextPage = page.has_more ? page.next_page : undefined;
        if (nextPage) await new Promise(resolve => window.setTimeout(resolve, 120));
      } while (nextPage);
    } catch (issue) {
      if (request.current === id) setError(issue instanceof Error ? issue.message : 'Could not load editions');
    } finally { if (request.current === id) setLoading(false); }
  }

  useEffect(() => {
    if (startWithPrintings && !openedInitially.current) {
      openedInitially.current = true;
      void openPrintings();
    }
  }, [startWithPrintings]);

  function choosePrinting(printing: Card) {
    setSelected(printing);
    setFinish(defaultFinish(printing));
    setPickerOpen(false);
    request.current++;
    setError('');
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const value = paid.trim() ? Number(paid.trim().replace(',', '.')) : undefined;
    if (value !== undefined && (!Number.isFinite(value) || value < 0)) { setError('Enter a valid paid price'); return; }
    if (!Number.isInteger(quantity) || quantity < 1) { setError('Quantity must be at least 1'); return; }
    if (scanTargets && !scanTargets.collection && !scanTargets.deckId) { setError('Choose collection, a deck, or both'); return; }
    setSaving(true);
    setError('');
    try {
      const details = {
        quantity, finish, condition, language: selected.lang === 'en' ? 'English' : selected.lang,
        location: 'Collection', note: '', purchasePrice: value, purchaseCurrency: value === undefined ? undefined : preferences.currency, orderedAt: orderedAt || undefined,
      };
      if (scanTargets) await addScannedCard(selected, details, { collection: scanTargets.collection, deckId: scanTargets.deckId || undefined, board: scanTargets.board });
      else await addCollectionItem(selected, details);
      const target = scanTargets?.deckId ? scanTargets.collection ? 'collection and deck' : 'deck' : 'collection';
      onAdded(`${quantity} ${quantity === 1 ? 'copy' : 'copies'} of ${selected.name} added to ${target}`);
    } catch (issue) { setError(issue instanceof Error ? issue.message : 'Could not add card'); }
    finally { setSaving(false); }
  }

  const reference = price(selected, finish);
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matching = printings.filter(printing => {
    const fields = [printing.set_name, printing.set, printing.set.replace(/^t(?=[a-z0-9]{3,})/i, ''),
      printing.collector_number, printing.collector_number.padStart(3, '0'), printing.artist || '']
      .map(value => value.toLowerCase());
    return terms.every(term => fields.some(value => value.includes(term)));
  });
  return <div className="modal-backdrop discovery-add-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) dismiss(); }}>
    <section className={`discovery-add-dialog ${draggingDown ? 'is-dragging-down' : ''}`} style={{ '--dialog-drag': `${dismissY}px`, '--dialog-opacity': Math.max(.25, 1 - dismissY / Math.max(window.innerHeight, 1)) } as CSSProperties} role="dialog" aria-modal="true" aria-label={`Add ${card.name}`}>
      <header onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={pointerUp}><span className="discovery-dismiss-grip" aria-hidden="true" /><div><small>{scanTargets ? 'SAVE SCANNED CARD' : 'ADD TO COLLECTION'}</small><h2>{selected.name}</h2></div></header>
      {pickerOpen ? <div className="discovery-editions">
        <input autoFocus value={query} onChange={event => setQuery(event.target.value)} placeholder="Search set or collector number" aria-label="Search editions" />
        <div className="discovery-edition-list">{matching.map(printing => <button key={printing.id} type="button" onClick={() => choosePrinting(printing)}><img src={printing.image_uris?.small || printing.card_faces?.[0]?.image_uris?.small || fullImage(printing)} loading="lazy" alt="" /><span><strong><SetSymbol set={printing.set} rarity={printing.rarity} /> {printing.set_name}</strong><small>{printing.set.toUpperCase()} #{printing.collector_number}</small></span>{printing.id === selected.id && <Check size={17} />}</button>)}{!matching.length && !loading && <p>No editions found.</p>}</div>
        <p className="discovery-edition-status">{loading ? `Loading more editions… ${printings.length} found` : `${matching.length} of ${printings.length} editions shown`}</p>
        <button className="discovery-back" type="button" onClick={() => { setPickerOpen(false); request.current++; }}>Back to card</button>
      </div> : <form onSubmit={event => void save(event)}>
        <div className="discovery-selected"><img src={fullImage(selected)} alt={selected.name} /><div><span>{selected.paired_token ? 'PAIRED TOKEN' : 'EDITION'}</span><strong><SetSymbol set={selected.set} rarity={selected.rarity} /> {selected.set_name}</strong><small>{selected.paired_token ? `${tokenPrintingLabel(selected.paired_token.front)} // ${tokenPrintingLabel(selected.paired_token.back)}` : `${selected.set.toUpperCase()} #${selected.collector_number}`}</small><button type="button" onClick={() => selected.paired_token ? setPairOpen(true) : void openPrintings()}><ChevronDown size={15} /> {selected.paired_token ? 'Change reverse side' : 'Change edition'}</button>{isToken(selected) && !selected.paired_token && <button type="button" onClick={() => setPairOpen(true)}>Pair reverse token</button>}</div></div>
        {scanTargets && <div className="scan-destinations"><span>Save scan to</span><label className="scan-collection-toggle"><input type="checkbox" checked={scanTargets.collection} onChange={event => scanTargets.onCollectionChange(event.target.checked)} /> Collection</label><label>Deck<select value={scanTargets.deckId} onChange={event => scanTargets.onDeckChange(event.target.value)}><option value="">No deck</option>{decks?.map(deck => <option key={deck.id} value={deck.id}>{deck.name}</option>)}</select></label>{scanTargets.deckId && !isToken(selected) && <label>Section<select value={scanTargets.board} onChange={event => scanTargets.onBoardChange(event.target.value as Board)}><option value="main">Main deck</option><option value="sideboard">Sideboard</option><option value="commander">Commander</option><option value="maybeboard">Maybeboard</option></select></label>}</div>}
        <div className="discovery-add-fields"><label>Quantity<input type="number" min="1" step="1" value={quantity} onChange={event => setQuantity(Number(event.target.value))} /></label><label>Finish<select value={finish} onChange={event => setFinish(event.target.value as Finish)}>{finishes.filter(value => selected.finishes.includes(value)).map(value => <option key={value} value={value}>{value}</option>)}</select></label><label>Condition<select value={condition} onChange={event => setCondition(event.target.value)}>{['Near Mint', 'Lightly Played', 'Moderately Played', 'Heavily Played', 'Damaged'].map(value => <option key={value}>{value}</option>)}</select></label><div className="discovery-reference"><span>Current reference</span><strong>{reference > 0 ? money(reference) : 'Unavailable'}</strong></div><label>Paid per copy ({preferences.currency})<input type="text" inputMode="decimal" value={paid} onChange={event => setPaid(event.target.value)} placeholder="Optional" /></label><label>Date ordered<input type="date" value={orderedAt} onChange={event => setOrderedAt(event.target.value)} /></label></div>
        {(!scanTargets || scanTargets.collection) && <p className="discovery-add-hint">Leave Paid blank to save today’s available reference as the starting value.</p>}
        {error && <div className="notice error">{error}</div>}
        <footer><button type="button" onClick={onClose}>Cancel</button><button className="discovery-add-confirm" type="submit" disabled={saving || Boolean(scanTargets && !scanTargets.collection && !scanTargets.deckId)}><Plus size={16} /> {saving ? 'Adding…' : `Add ${quantity > 0 ? quantity : 1}`}</button></footer>
      </form>}
      {pickerOpen && error && <div className="notice error">{error}</div>}
      {pairOpen && <TokenPairPicker front={selected} onPair={paired => { setSelected(paired); setFinish(defaultFinish(paired)); }} onClose={() => setPairOpen(false)} />}
    </section>
  </div>;
}
