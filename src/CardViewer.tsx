import SetSymbol from './SetSymbol';
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { App as AndroidApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { Archive, BookOpen, Check, ChevronDown, ChevronLeft, Layers3, Plus } from 'lucide-react';
import { addCollectionItem, addDeckItem, addOwnedCopyToDeck, setDeckCommander } from './db';
import { fetchPrintingPage, fetchPrintings, fullImage } from './scryfall';
import { ownedCount } from './logic';
import { usePricing } from './PricingProvider';
import { colorIdentityName, orderedColorIdentity } from './colorIdentity';
import type { Board, Card, CollectionItem, Deck, DeckItem, Finish } from './types';
import CollectionValueEditor from './CollectionValueEditor';
import { backImageCandidate, picturedCardFaces } from './cardFaces';
import TokenPairPicker from './TokenPairPicker';
import { isToken, tokenPrintingLabel } from './pairedTokens';

type ViewerPage = 'preview' | 'full' | 'printings' | 'deck';
type Props = {
  card: Card;
  cards: Card[];
  activeIndex: number;
  finishes?: (Finish | undefined)[];
  collection: CollectionItem[];
  collectionItem?: CollectionItem;
  cardMap: Map<string, Card>;
  decks: Deck[];
  deckItems: DeckItem[];
  onSelect: (index: number) => void;
  onChangePrinting: (card: Card) => Promise<void>;
  onClose: () => void;
  onAdvanced: () => void;
  onNotice: (message: string) => void;
};

type Swipe = {
  pointer: number;
  startX: number;
  startY: number;
  startPosition: number;
  step: number;
  interrupted: boolean;
  axis: 'horizontal' | 'vertical' | null;
  samples: { x: number; time: number }[];
};

const wrapIndex = (position: number, length: number) => (position % length + length) % length;

const SlideImage = memo(function SlideImage({ card, imageUrl, foil }: { card: Card; imageUrl?: string; foil?: boolean }) {
  const src = imageUrl || fullImage(card);
  const [loadedUrl, setLoadedUrl] = useState('');
  return <span className={`modern-card-surface ${foil ? 'foil-card' : ''}`}>
    <img className="modern-card-back" src="/card-back.svg" alt="" draggable={false} />
    {src && <img className={`modern-card-front ${loadedUrl === src ? 'is-ready' : ''}`} src={src} alt={card.name} draggable={false} decoding="async" onLoad={() => setLoadedUrl(src)} onError={() => setLoadedUrl('')} />}
    {foil && src && loadedUrl === src && <span className="foil-sheen" aria-hidden="true" />}
  </span>;
});

export default function CardViewer({ card, cards, activeIndex, finishes, collection, collectionItem, cardMap, decks, deckItems, onSelect, onChangePrinting, onClose, onAdvanced, onNotice }: Props) {
  const { unitPrice } = usePricing();
  const [page, setPage] = useState<ViewerPage>('preview');
  const [position, setPosition] = useState(activeIndex);
  const positionRef = useRef(activeIndex);
  const [dismissY, setDismissY] = useState(0);
  const [draggingDown, setDraggingDown] = useState(false);
  const [closing, setClosing] = useState(false);
  const [printings, setPrintings] = useState<Card[]>([]);
  const [printingOpen, setPrintingOpen] = useState(false);
  const [pairOpen, setPairOpen] = useState(false);
  const [printingQuery, setPrintingQuery] = useState('');
  const [printingLoading, setPrintingLoading] = useState(false);
  const [printingError, setPrintingError] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [deckId, setDeckId] = useState(() => {
    const saved = localStorage.getItem('wubrg-last-deck');
    return decks.find(deck => deck.id === saved)?.id || decks[0]?.id || '';
  });
  const [board, setBoard] = useState<Board>('main');
  const [face, setFace] = useState(0);
  useEffect(() => { if (deckId) localStorage.setItem('wubrg-last-deck', deckId); }, [deckId]);
  const [verifiedBack, setVerifiedBack] = useState<{ cardId: string; url: string } | null>(null);
  const gesture = useRef<Swipe | null>(null);
  const ignoreClick = useRef(false);
  const clickTimer = useRef<number | undefined>(undefined);
  const carousel = useRef<HTMLDivElement>(null);
  const animation = useRef<{ frame: number; target: number } | null>(null);
  const closeAnimation = useRef<number | null>(null);
  const preloaded = useRef(new Map<string, HTMLImageElement>());
  const printingRequest = useRef(0);
  const editionTouchY = useRef<number | null>(null);

  const index = Math.min(Math.max(0, activeIndex), Math.max(0, cards.length - 1));
  const defaultFinish = card.finishes.includes('nonfoil') ? 'nonfoil' : card.finishes.includes('foil') ? 'foil' : 'etched';
  const currentPrice = unitPrice(card, collectionItem?.finish ?? finishes?.[index] ?? defaultFinish);
  const picturedFaces = picturedCardFaces(card, verifiedBack?.cardId === card.id ? verifiedBack.url : undefined);
  const canBrowse = cards.length > 1;
  const center = Math.round(position);
  const visibleSlots = canBrowse ? [center - 1, center, center + 1] : [center];
  const { owned, exactOwned, colorName, deckNames } = useMemo(() => {
    const owned = ownedCount(card, collection, cardMap);
    const exactOwned = ownedCount(card, collection, cardMap, true);
    const matchingDeckIds = new Set(deckItems.filter(item => collectionItem
      ? item.linkedCollectionId === collectionItem.id
      : item.cardId === card.id).map(item => item.deckId));
    const deckNames = decks.filter(deck => matchingDeckIds.has(deck.id)).map(deck => deck.name);
    return { owned, exactOwned, colorName: colorIdentityName(card.color_identity), deckNames };
  }, [card, collection, collectionItem, cardMap, deckItems, decks]);
  useEffect(() => { setFace(0); }, [card.id]);
  useEffect(() => {
    const candidate = backImageCandidate(card);
    if (!candidate || picturedCardFaces(card).length > 1) return;
    const probe = new Image();
    probe.onload = () => setVerifiedBack({ cardId: card.id, url: candidate });
    probe.src = candidate;
    return () => { probe.onload = null; };
  }, [card]);
  useLayoutEffect(() => {
    if (wrapIndex(Math.round(positionRef.current), Math.max(1, cards.length)) === index) return;
    if (animation.current) window.cancelAnimationFrame(animation.current.frame);
    animation.current = null;
    positionRef.current = index;
    setPosition(index);
  }, [index, cards.length]);

  useEffect(() => {
    const seen = new Set<string>();
    for (let distance = 0; distance <= Math.min(2, Math.floor(cards.length / 2)); distance++) {
      for (const offset of distance ? [-distance, distance] : [0]) {
        const candidate = cards[wrapIndex(center + offset, Math.max(1, cards.length))];
        const urls = [fullImage(candidate), ...(offset === 0 ? candidate.card_faces?.map(face => face.image_uris?.normal) || [] : [])];
        for (const url of urls) {
          if (!url || seen.has(url) || preloaded.current.has(url)) continue;
          seen.add(url);
          const preload = new Image();
          preload.decoding = 'async';
          preload.fetchPriority = 'low';
          preload.src = url;
          preloaded.current.set(url, preload);
        }
      }
    }
    while (preloaded.current.size > 24) preloaded.current.delete(preloaded.current.keys().next().value!);
  }, [cards, center]);

  function dismiss() {
    if (closing) return;
    stopMotion();
    setClosing(true);
    setDraggingDown(false);
    setDismissY(window.innerHeight);
    closeAnimation.current = window.setTimeout(onClose, 260);
  }

  function back() {
    if (pairOpen) setPairOpen(false);
    else if (printingOpen) { setPrintingOpen(false); printingRequest.current++; }
    else if (page === 'preview') dismiss();
    else if (page === 'printings' || page === 'deck') setPage('full');
    else setPage('preview');
  }

  function updatePosition(value: number) {
    positionRef.current = value;
    setPosition(value);
  }

  function stopMotion() {
    if (animation.current) window.cancelAnimationFrame(animation.current.frame);
    animation.current = null;
  }

  function settleAt(target: number) {
    stopMotion();
    const from = positionRef.current;
    const distance = Math.abs(target - from);
    const finish = () => {
      animation.current = null;
      updatePosition(target);
      const next = wrapIndex(target, Math.max(1, cards.length));
      if (next === index) return;
      setFace(0);
      setPrintings([]);
      setError('');
      onSelect(next);
    };
    if (distance < .01 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      finish();
      return;
    }
    const duration = Math.min(465, 130 + distance * 90);
    const start = performance.now();
    function frame(now: number) {
      const progress = Math.max(0, (now - start) / duration);
      if (progress >= 1) {
        finish();
        return;
      }
      updatePosition(from + (target - from) * (1 - (1 - progress) ** 3));
      animation.current = { frame: window.requestAnimationFrame(frame), target };
    }
    animation.current = { frame: window.requestAnimationFrame(frame), target };
  }

  function move(direction: -1 | 1) {
    if (!canBrowse || closing || gesture.current) return;
    settleAt((animation.current?.target ?? Math.round(positionRef.current)) + direction);
  }

  function suppressSwipeClick() {
    window.clearTimeout(clickTimer.current);
    ignoreClick.current = true;
    clickTimer.current = window.setTimeout(() => { ignoreClick.current = false; }, 50);
  }

  function pointerDown(event: PointerEvent<HTMLElement>) {
    const target = event.target as Element;
    if (event.pointerType === 'mouse' && event.button !== 0 || gesture.current || closing || printingOpen || pairOpen || target.closest('.modern-printings, .modern-deck-form, .modern-edition-sheet, .token-pair-backdrop, input, select, textarea')) return;
    const button = target.closest('button');
    if (button && !button.matches('.modern-slide, .modern-full-image')) return;
    const interrupted = animation.current !== null;
    stopMotion();
    ignoreClick.current = false;
    const width = carousel.current?.querySelector<HTMLElement>('.modern-slide')?.clientWidth || Math.min(window.innerWidth * .72, 340);
    gesture.current = {
      pointer: event.pointerId, startX: event.clientX, startY: event.clientY,
      startPosition: positionRef.current, step: Math.max(1, width - 16), interrupted, axis: null,
      samples: [{ x: event.clientX, time: event.timeStamp }],
    };
  }
  function pointerMove(event: PointerEvent<HTMLElement>) {
    const active = gesture.current;
    if (!active || active.pointer !== event.pointerId) return;
    const distanceX = event.clientX - active.startX;
    const distanceY = event.clientY - active.startY;
    if (!active.axis && Math.max(Math.abs(distanceX), Math.abs(distanceY)) > 8) {
      active.axis = Math.abs(distanceY) > Math.abs(distanceX) ? 'vertical' : 'horizontal';
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    if (active.axis === 'vertical') {
      setDraggingDown(true);
      setDismissY(Math.max(0, distanceY));
    } else if (active.axis === 'horizontal' && canBrowse && page === 'preview') {
      active.samples = active.samples.filter(sample => event.timeStamp - sample.time <= 110);
      active.samples.push({ x: event.clientX, time: event.timeStamp });
      updatePosition(active.startPosition - distanceX / active.step);
    }
  }
  function pointerUp(event: PointerEvent<HTMLElement>) {
    const active = gesture.current;
    if (!active || active.pointer !== event.pointerId) return;
    gesture.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    const cancelled = event.type !== 'pointerup';
    if (active.axis === 'vertical') {
      setDraggingDown(false);
      suppressSwipeClick();
      if (!cancelled && event.clientY - active.startY > 100) dismiss();
      else {
        setDismissY(0);
        if (active.interrupted) settleAt(Math.round(positionRef.current));
      }
      return;
    }
    if (!active.axis && !active.interrupted) return;
    suppressSwipeClick();
    if (!canBrowse || page !== 'preview') return;
    const distance = event.clientX - active.startX;
    const nearest = Math.round(positionRef.current);
    if (cancelled || active.axis !== 'horizontal' || Math.abs(distance) < 42) {
      settleAt(nearest);
      return;
    }
    const direction = distance < 0 ? 1 : -1;
    const sample = active.samples.find(entry => event.timeStamp - entry.time <= 110);
    const speed = sample ? (sample.x - event.clientX) * direction / Math.max(1, event.timeStamp - sample.time) : 0;
    const extraCards = Math.abs(distance) >= 110 && speed >= 1.65
      ? Math.min(3, cards.length - 2, 1 + Math.floor((speed - 1.65) / 1.1))
      : 0;
    const target = Math.round(active.startPosition) + direction * (1 + extraCards);
    settleAt(target);
  }

  useEffect(() => {
    return () => {
      if (animation.current) window.cancelAnimationFrame(animation.current.frame);
      if (closeAnimation.current !== null) window.clearTimeout(closeAnimation.current);
      window.clearTimeout(clickTimer.current);
    };
  }, []);

  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); back(); }
      if (printingOpen) return;
      if (page === 'preview' && event.key === 'ArrowLeft') { event.preventDefault(); move(-1); }
      if (page === 'preview' && event.key === 'ArrowRight') { event.preventDefault(); move(1); }
    };
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  });

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    let active = true;
    let handle: { remove: () => Promise<void> } | undefined;
    void AndroidApp.addListener('backButton', back).then(value => { if (active) handle = value; else void value.remove(); });
    return () => { active = false; if (handle) void handle.remove(); };
  });

  async function quickAdd() {
    setSaving(true); setError('');
    try {
      await addCollectionItem(card, { quantity: 1, finish: defaultFinish, condition: 'Near Mint', language: 'English', location: 'Collection', note: '' });
      onNotice(`${card.name} added to collection`);
    } catch (issue) { setError(issue instanceof Error ? issue.message : 'Could not add card'); }
    finally { setSaving(false); }
  }

  async function addDeck() {
    if (!deckId) return;
    setSaving(true); setError('');
    try {
      if (collectionItem) await addOwnedCopyToDeck(collectionItem.id, deckId, board);
      else if (board === 'commander') await setDeckCommander(deckId, card);
      else await addDeckItem(card, deckId, board);
      onNotice(`${card.name} added to deck`);
      setPage('full');
    } catch (issue) { setError(issue instanceof Error ? issue.message : 'Could not add card to deck'); }
    finally { setSaving(false); }
  }

  async function showPrintings() {
    setPage('printings'); setLoading(true); setError('');
    try { setPrintings(await fetchPrintings(card)); }
    catch (issue) { setError(issue instanceof Error ? issue.message : 'Could not load printings'); }
    finally { setLoading(false); }
  }

  async function openPrintingPicker() {
    const request = ++printingRequest.current;
    setPrintingOpen(true);
    setPrintingQuery('');
    setPrintingError('');
    setPrintings([card]);
    setPrintingLoading(true);
    let nextPage: string | undefined;
    const found = new Map([[card.id, card]]);
    try {
      do {
        const page = await fetchPrintingPage(card, nextPage);
        if (request !== printingRequest.current) return;
        for (const printing of page.data) found.set(printing.id, printing);
        setPrintings([...found.values()]);
        nextPage = page.has_more ? page.next_page : undefined;
        if (nextPage) await new Promise(resolve => window.setTimeout(resolve, 120));
      } while (nextPage);
    } catch (issue) {
      if (request === printingRequest.current) setPrintingError(issue instanceof Error ? issue.message : 'Could not load editions');
    } finally {
      if (request === printingRequest.current) setPrintingLoading(false);
    }
  }

  async function choosePrinting(printing: Card) {
    if (saving) return;
    setSaving(true); setPrintingError('');
    try {
      await onChangePrinting(printing);
      setPrintingOpen(false);
      printingRequest.current++;
      setPage('preview');
    } catch (issue) {
      setPrintingError(issue instanceof Error ? issue.message : 'Could not change printing');
    } finally { setSaving(false); }
  }

  const matchingPrintings = printings.filter(printing => `${printing.set_name} ${printing.set} ${printing.collector_number} ${printing.artist || ''} ${printing.lang}`.toLowerCase().includes(printingQuery.trim().toLowerCase()));

  const image = fullImage(card);
  return <div className="modal-backdrop card-viewer-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) dismiss(); }}>
    <section className={`modern-viewer ${page === 'preview' ? 'is-preview' : 'is-full'} ${draggingDown ? 'is-dragging-down' : ''}`} style={{ '--dismiss-y': `${dismissY}px`, '--dismiss-opacity': Math.max(.25, 1 - dismissY / Math.max(window.innerHeight, 1)) } as CSSProperties} role="dialog" aria-modal="true" aria-label={card.name} tabIndex={-1} onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={pointerUp} onLostPointerCapture={event => { if (event.target === event.currentTarget) pointerUp(event); }}>
      <div className="sheet-drag-indicator" aria-hidden="true" /><header className="modern-viewer-header">
        {page === 'preview' ? <span className="modern-header-spacer" aria-hidden="true" /> : <button onClick={back} aria-label="Back to card"><ChevronLeft size={24} /></button>}
        <span>{page === 'preview' ? `${index + 1} / ${Math.max(cards.length, 1)}` : page === 'printings' ? 'Printings' : page === 'deck' ? 'Add to deck' : 'Card details'}</span>
        <span className="modern-header-spacer" aria-hidden="true" />
      </header>

      {page === 'preview' ? <>
        <div className="modern-carousel" ref={carousel}>
          {visibleSlots.map(slot => {
            const slotIndex = wrapIndex(slot, Math.max(1, cards.length));
            const slideCard = slotIndex === index ? card : cards[slotIndex];
            const offset = slot - position;
            const distance = Math.min(1, Math.abs(offset));
            const isCurrent = slot === center;
            const role = isCurrent ? 'current' : slot < center ? 'previous' : 'next';
            return <button key={slot} className={`modern-slide ${role}`} style={{
              '--slide-offset': offset,
              '--slide-scale': 1 - distance * .1,
              '--slide-opacity': 1 - distance * .48,
            } as CSSProperties} onClick={() => {
              if (ignoreClick.current) return;
              if (isCurrent && slotIndex === index && !animation.current) setPage('full');
              else settleAt(slot);
            }} aria-label={isCurrent ? `View ${slideCard.name} details` : `${role === 'previous' ? 'Previous' : 'Next'}: ${slideCard.name}`}>
              <SlideImage card={slideCard} imageUrl={slotIndex === index ? picturedFaces[face]?.image_uris?.normal : undefined} foil={finishes?.[slotIndex] === 'foil'} />
            </button>;
          })}
          {picturedFaces.length > 1 && wrapIndex(center, Math.max(1, cards.length)) === index && <button className="modern-face-float" onPointerDown={event => event.stopPropagation()} onClick={() => setFace(value => (value + 1) % picturedFaces.length)} aria-label={`Flip ${card.name} to ${picturedFaces[(face + 1) % picturedFaces.length]?.name || 'other face'}`}>↻ Flip card</button>}
        </div>
        <div className="modern-preview-info"><strong>{card.name}</strong><output className="card-unit-price" aria-label="Current price per card">{currentPrice}</output><button className="modern-edition-trigger" onClick={() => card.paired_token ? setPairOpen(true) : void openPrintingPicker()} aria-label={card.paired_token ? 'Change paired token reverse side' : `Change printing: ${card.set_name} ${card.set.toUpperCase()} number ${card.collector_number}`}><span>{card.paired_token ? 'Paired token' : 'Edition'}</span><b>{card.paired_token ? `${tokenPrintingLabel(card.paired_token.front)} // ${tokenPrintingLabel(card.paired_token.back)}` : <><SetSymbol set={card.set} rarity={card.rarity} /> {card.set_name} · {card.set.toUpperCase()} #{card.collector_number}</>}</b><ChevronDown size={15} /></button>{isToken(card) && <button className="modern-pair-trigger" onClick={() => setPairOpen(true)}>{card.paired_token ? 'Change reverse token' : 'Pair a reverse token'}</button>}</div>
        <div className="modern-preview-stats">
          <div title={colorName}><span className="modern-preview-stat-heading">Color</span><strong className="modern-preview-color"><span className="modern-preview-pips">{orderedColorIdentity(card.color_identity, card.mana_cost || card.card_faces?.[0]?.mana_cost).map(color => <img key={color} src={`/mana/${color}.svg`} alt="" />)}</span><span className="modern-preview-color-name">{colorName}</span></strong></div>
          <div title={`${exactOwned} owned of this printing`}><span className="modern-preview-stat-heading">This print</span><strong><Archive size={15} /> {exactOwned}</strong></div>
          <div title={`${owned} owned across all printings`}><span className="modern-preview-stat-heading">All versions</span><strong><Layers3 size={15} /> {owned}</strong></div>
          <div className="modern-preview-decks"><BookOpen size={15} /><span>{deckNames.length ? `${deckNames.length} ${deckNames.length === 1 ? 'deck' : 'decks'} · ${deckNames.join(' · ')}` : collectionItem ? 'Not linked to a deck' : 'No decks yet'}</span></div>
        </div>
        {collectionItem && <CollectionValueEditor key={collectionItem.id} item={collectionItem} card={card} onError={onNotice} />}
      </> : <>
        {page === 'full' && <>
          <button className="modern-full-image" onClick={() => setPage('preview')} aria-label="Back to card carousel">{image ? <span className="modern-full-card"><img src={picturedFaces[face]?.image_uris?.normal || image} alt={picturedFaces[face]?.name || card.name} />{finishes?.[activeIndex] === 'foil' && <span className="foil-sheen" aria-hidden="true" />}</span> : <span>Image unavailable</span>}</button>
          {picturedFaces.length > 1 && <button className="modern-face-trigger modern-full-flip" onClick={() => setFace(value => (value + 1) % picturedFaces.length)}>Flip · {picturedFaces[face]?.name || `Face ${face + 1}`} ↻</button>}
          <output className="card-unit-price" aria-label="Current price per card">{currentPrice}</output>
        </>}
        {page === 'printings' && <div className="modern-printings">{loading ? <p>Loading printings…</p> : printings.map(print => <button key={print.id} onClick={() => void choosePrinting(print)}><img src={fullImage(print)} alt="" /><span><strong>{print.set_name}</strong><small>{print.set.toUpperCase()} #{print.collector_number} · {print.lang}</small></span>{print.id === card.id && <Check size={18} />}</button>)}</div>}
        {page === 'deck' && <div className="modern-deck-form"><p>{collectionItem ? 'Assign one available owned copy to this deck.' : 'Add this card to a deck idea.'}</p><label>Deck<select value={deckId} onChange={event => setDeckId(event.target.value)}>{decks.map(deck => <option key={deck.id} value={deck.id}>{deck.name}</option>)}</select></label>{!isToken(card) && <label>Section<select value={board} onChange={event => setBoard(event.target.value as Board)}><option value="main">Main deck</option><option value="commander">Commander</option><option value="sideboard">Sideboard</option><option value="maybeboard">Maybeboard</option></select></label>}<button className="button primary wide" disabled={saving} onClick={() => void addDeck()}><Plus size={17} /> Add to deck</button></div>}
        {error && <div className="notice error modern-viewer-error">{error}</div>}
        <footer className="modern-viewer-actions"><button onClick={() => void quickAdd()} disabled={saving} title="Add one copy with default details"><Archive size={20} /><span>Add owned</span></button><button onClick={() => decks.length ? setPage('deck') : onAdvanced()}><Layers3 size={20} /><span>Deck</span></button><button onClick={() => isToken(card) ? setPairOpen(true) : void showPrintings()}><BookOpen size={20} /><span>{isToken(card) ? 'Pair sides' : 'Printings'}</span></button></footer>
      </>}
      {printingOpen && <div className="modern-edition-sheet" role="dialog" aria-modal="true" aria-label={`Choose edition for ${card.name}`}>
        <div className="modern-edition-head" onTouchStart={event => { editionTouchY.current = event.touches[0]?.clientY ?? null; }} onTouchEnd={event => { if (editionTouchY.current !== null && event.changedTouches[0].clientY - editionTouchY.current > 70) { setPrintingOpen(false); printingRequest.current++; } editionTouchY.current = null; }}><div className="sheet-drag-indicator" aria-hidden="true" /><span>CHANGE EDITION</span><strong>{card.name}</strong></div>
        <input className="modern-edition-search" value={printingQuery} onChange={event => setPrintingQuery(event.target.value)} placeholder="Filter by set, code, number, artist…" aria-label="Filter editions" />
        {printingError && <div className="notice error modern-edition-error">{printingError}</div>}
        <div className="modern-edition-list">{matchingPrintings.map(printing => <button key={printing.id} className={printing.id === card.id ? 'selected' : ''} disabled={saving} onClick={() => void choosePrinting(printing)}><img src={printing.image_uris?.small || printing.card_faces?.[0]?.image_uris?.small || fullImage(printing)} alt="" loading="lazy" /><span><strong><SetSymbol set={printing.set} rarity={printing.rarity} /> {printing.set_name}</strong><small>{printing.set.toUpperCase()} #{printing.collector_number} · {printing.lang}{printing.released_at ? ` · ${printing.released_at.slice(0, 4)}` : ''}</small></span>{printing.id === card.id && <Check size={18} />}</button>)}{!matchingPrintings.length && <p>{printingLoading ? 'Searching editions…' : 'No matching editions found.'}</p>}</div>
        {printingLoading && <div className="modern-edition-loading">Loading more editions…</div>}
      </div>}
      {pairOpen && <TokenPairPicker front={card} onPair={onChangePrinting} onClose={() => setPairOpen(false)} />}
    </section>
  </div>;
}
