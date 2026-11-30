import { usePriceRefresh } from './usePriceRefresh';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { App as AndroidApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import {
  Archive, ArrowDownToLine, ArrowLeft, ArrowRight, BarChart3, BookOpen, Check, ChevronDown,
  CircleHelp, Copy, Download, Filter, Grid2X2, GripVertical, Heart, Layers3, LayoutDashboard,
  List, Minus, MoreHorizontal, Plus, Rows3, ScanLine, Search, Settings2, ShieldCheck, Shuffle, SlidersHorizontal,
  Sparkles, Trash2, Upload, X,
} from 'lucide-react';
import { db, addCollectionItem, addDeckItem, addOwnedCopyToDeck, deleteDeckItems, removeUnlinkedCollectionCopies, replaceCollectionPrinting, replaceDeckPrinting, saveCard, setDeckCommander, setCollectionQuantity, setDeckItemQuantity, repairDuplicateCollectionCopies, repairDuplicateDeckEntries, repairOverlinkedCards } from './db';
import { art, autocompleteCards, fetchPrintings, fullImage, searchCards, searchTokenPrintings, type CardPage } from './scryfall';
import { csvCell } from './import';
import { availableCount, collectionValue, deckCount, drawHand, ownedCount } from './logic';
import { colorIdentityName, orderedColorIdentity } from './colorIdentity';
import type { Board, Card, CollectionItem, Deck, DeckItem, Finish } from './types';
import DeckCollectionDialog from './DeckCollectionDialog';
import ImportDialog from './ImportDialog';
import CardViewer from './CardViewer';
import DiscoveryAddDialog from './DiscoveryAddDialog';
import CollectionBulkDialog from './CollectionBulkDialog';
import CollectionAssignDialog from './CollectionAssignDialog';
import { unlinkedCopies } from './selection';
import SetSymbol from './SetSymbol';
import Scanner from './Scanner';
import { refreshArtIndex } from './artMatcher';
import TokenPairPicker from './TokenPairPicker';
import { isToken, tokenPrintingLabel, tokenSearchQuery } from './pairedTokens';
import { moveDeck, orderedDecks } from './deckOrder';
import LifeCounter from './LifeCounter';
import { usePricing } from './PricingProvider';
import { currencies, markets, type Market } from './pricing';

type View = 'home' | 'collection' | 'search' | 'decks' | 'insights' | 'settings';
type ViewerSource = { kind: 'collection' | 'deck'; id: string } | null;
type Accent = 'mint' | 'gold' | 'rose';
const accentChoices: { id: Accent; name: string; description: string }[] = [
  { id: 'mint', name: 'Mint', description: 'Fresh and verdant' },
  { id: 'gold', name: 'Gold', description: 'Warm and luminous' },
  { id: 'rose', name: 'Pale rose', description: 'Soft and elegant' },
];
const setLabel = (card: Card) => card.paired_token ? `${tokenPrintingLabel(card.paired_token.front)} // ${tokenPrintingLabel(card.paired_token.back)}` : card.collector_number === '—' ? 'Offline catalog' : `${card.set.toUpperCase()} #${card.collector_number}`;
const labelBoard: Record<Board, string> = { main: 'Main deck', commander: 'Commander', sideboard: 'Sideboard', maybeboard: 'Maybeboard', tokens: 'Tokens' };
const deckCategories = ['Commander', 'Creatures', 'Planeswalkers', 'Artifacts', 'Enchantments', 'Instants', 'Sorceries', 'Battles', 'Lands', 'Tokens', 'Other', 'Maybeboard'] as const;
function deckCategory(item: DeckItem, card: Card) {
  if (item.board === 'commander') return 'Commander';
  if (item.board === 'maybeboard') return 'Maybeboard';
  const types = card.type_line.toLowerCase();
  if (item.board === 'tokens' || isToken(card)) return 'Tokens';
  if (types.includes('land')) return 'Lands';
  if (types.includes('creature')) return 'Creatures';
  if (types.includes('planeswalker')) return 'Planeswalkers';
  if (types.includes('artifact')) return 'Artifacts';
  if (types.includes('enchantment')) return 'Enchantments';
  if (types.includes('instant')) return 'Instants';
  if (types.includes('sorcery')) return 'Sorceries';
  if (types.includes('battle')) return 'Battles';
  return 'Other';
}
const nav: { id: View; label: string; icon: typeof Search }[] = [
  { id: 'home', label: 'Overview', icon: LayoutDashboard }, { id: 'collection', label: 'Collection', icon: Archive },
  { id: 'search', label: 'Discover', icon: Search }, { id: 'decks', label: 'Decks', icon: Layers3 },
  { id: 'insights', label: 'Insights', icon: BarChart3 }, { id: 'settings', label: 'Settings', icon: Settings2 },
];

function download(name: string, content: string, type = 'text/plain') {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement('a'); a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function ManaPips({ card }: { card: Card }) {
  const identity = orderedColorIdentity(card.color_identity, card.mana_cost || card.card_faces?.[0]?.mana_cost);
  return <span className="mana-pips">{identity.map(color => <img className="mana-symbol" src={`/mana/${color}.svg`} alt={color} key={color} />)}</span>;
}

function ManaCostSymbol({ symbol }: { symbol: string }) {
  const [failed, setFailed] = useState(false);
  const local = /^[WUBRGC]$/.test(symbol);
  const filename = symbol.replaceAll('/', '');
  return failed
    ? <span className="mana-cost-fallback">{symbol}</span>
    : <img className="mana-symbol" src={local ? `/mana/${symbol}.svg` : `https://svgs.scryfall.io/card-symbols/${encodeURIComponent(filename)}.svg`} alt={symbol} title={`{${symbol}}`} onError={() => setFailed(true)} />;
}

function ManaCost({ card }: { card: Card }) {
  const cost = card.mana_cost?.trim() || card.card_faces?.map(face => face.mana_cost).filter(Boolean).join(' // ') || '';
  if (!cost) return <span className="mana-cost empty" aria-label="No mana cost">—</span>;
  const parts = cost.match(/\{[^}]+\}|\/\//g) || [];
  return <span className="mana-cost" aria-label={`Mana cost ${cost}`}>{parts.map((part, index) => part === '//'
    ? <span className="mana-cost-divider" key={index}>//</span>
    : <ManaCostSymbol key={index} symbol={part.slice(1, -1)} />)}</span>;
}

const insightColorNames: Record<string, string> = {
  W: 'White', U: 'Blue', B: 'Black', R: 'Red', G: 'Green',
  Colorless: 'Colorless', Multicolor: 'Multicolor',
};

function InsightIdentity({ color }: { color: string }) {
  const symbols = color === 'Multicolor' ? ['W', 'U', 'B', 'R', 'G'] : [color === 'Colorless' ? 'C' : color];
  return <span className="insight-identity">
    <span className={`insight-mana-group ${color === 'Multicolor' ? 'multicolor' : ''}`} aria-hidden="true">
      {symbols.map(symbol => <img className="insight-mana" src={`/mana/${symbol}.svg`} alt="" key={symbol} />)}
    </span>
    <span>{insightColorNames[color] || color}</span>
  </span>;
}

function Artwork({ card, className = '', plain = false, finish }: { card?: Card; className?: string; plain?: boolean; finish?: Finish }) {
  const hue: Record<string, string> = { W: '#c9bb8c', U: '#577f99', B: '#625568', R: '#a75d52', G: '#577e62' };
  const tint = hue[card?.color_identity?.[0] || ''] || '#70947a';
  const image = art(card);
  const backgroundImage = plain
    ? image ? `url("${image}")` : 'none'
    : image ? `linear-gradient(135deg,${tint}88,#14251a22),url("${image}")` : `linear-gradient(135deg,${tint},#16271e)`;
  return <div className={`artwork ${className} ${finish === 'foil' && image ? 'foil-artwork' : ''}`} style={{ backgroundColor: tint, backgroundImage }}>
    {!image && <span className="art-fallback"><img src="/favicon.svg" alt="" /></span>}
    {finish === 'foil' && image && <span className="foil-sheen" aria-hidden="true" />}
  </div>;
}

type DisplayMode = 'art' | 'pure' | 'grid';

function DisplayModeSwitch({ mode, onChange, showGrid = true }: { mode: DisplayMode; onChange: (value: DisplayMode) => void; showGrid?: boolean }) {
  return <div className="view-switch" aria-label="Card display mode">
    <button className={mode === 'art' ? 'chosen' : ''} aria-label="Artwork list" title="Artwork list" aria-pressed={mode === 'art'} onClick={() => onChange('art')}><List size={18} /></button>
    <button className={mode === 'pure' ? 'chosen' : ''} aria-label="Pure list" title="Pure list" aria-pressed={mode === 'pure'} onClick={() => onChange('pure')}><Rows3 size={18} /></button>
    {showGrid && <button className={mode === 'grid' ? 'chosen' : ''} aria-label="Artwork grid" title="Artwork grid" aria-pressed={mode === 'grid'} onClick={() => onChange('grid')}><Grid2X2 size={17} /></button>}
  </div>;
}

function Empty({ icon: Icon, title, text, action }: { icon: typeof Search; title: string; text: string; action?: React.ReactNode }) {
  return <div className="empty-state"><div className="empty-icon"><Icon size={28} strokeWidth={1.5} /></div><h3>{title}</h3><p>{text}</p>{action}</div>;
}

const currencyNames = new Intl.DisplayNames('en', { type: 'currency' });

function PricingSettings() {
  const { preferences, setPreferences, market, effectiveCurrency } = usePricing();
  const [picker, setPicker] = useState<'market' | 'currency'>('market');
  const dialog = useRef<HTMLDialogElement>(null);
  const title = picker === 'market' ? 'Price source' : 'Display currency';
  const selected = preferences[picker];
  const options = picker === 'market'
    ? (Object.keys(markets) as Market[]).map(value => ({
      value, label: markets[value].name, detail: markets[value].currency,
      choose: () => setPreferences({ ...preferences, market: value }),
    }))
    : currencies.map(value => ({
      value, label: value, detail: currencyNames.of(value),
      choose: () => setPreferences({ ...preferences, currency: value }),
    }));
  function openPicker(field: typeof picker) {
    setPicker(field);
    dialog.current?.showModal();
  }
  return <section className="settings-card pricing-settings">
    <h3>Market and currency</h3>
    <div className="pricing-settings-fields">
      <div><span id="price-source-label">Price source</span><button type="button" id="price-source" aria-haspopup="dialog" aria-labelledby="price-source-label price-source" onClick={() => openPicker('market')}>{market.name} ({market.currency}) <ChevronDown size={15} /></button></div>
      <div><span id="display-currency-label">Display currency</span><button type="button" id="display-currency" aria-haspopup="dialog" aria-labelledby="display-currency-label display-currency" onClick={() => openPicker('currency')}>{preferences.currency} <ChevronDown size={15} /></button></div>
    </div>
    <dialog ref={dialog} className="pricing-picker" aria-labelledby="pricing-picker-title" onClick={event => {
      if (event.target === event.currentTarget) event.currentTarget.close();
    }}>
      <div className="pricing-picker-panel">
        <h3 id="pricing-picker-title">{title}</h3>
        <div className="pricing-picker-options" key={picker}>
          {options.map(option => <button type="button" key={option.value} aria-pressed={option.value === selected} onClick={() => {
            option.choose();
            dialog.current?.close();
          }}>
            <strong>{option.label}</strong><span>{option.detail}</span>{option.value === selected && <Check size={16} />}
          </button>)}
        </div>
        <button type="button" className="button outline" onClick={() => dialog.current?.close()}>Cancel</button>
      </div>
    </dialog>
    <p role="status">{effectiveCurrency !== preferences.currency
      ? `Exchange rate unavailable. Showing ${market.name} prices in ${market.currency}.`
      : effectiveCurrency === market.currency
        ? `${market.name} reference prices via Scryfall.`
        : `Converted from ${market.currency} using reference exchange rates from Frankfurter.`}</p>
  </section>;
}

function useScannerIndex() {
  const [running, setRunning] = useState(false);
  const [message, setMessage] = useState('');
  const [updated, setUpdated] = useState(() => localStorage.getItem('wubrg-art-updated') || '');
  const inFlight = useRef(false);

  const update = useCallback(async (force = false) => {
    if (inFlight.current || !navigator.onLine) return;
    const checked = Number(localStorage.getItem('wubrg-art-checked') || 0);
    if (!force && Date.now() - checked < 7 * 86400_000) return;
    inFlight.current = true;
    setRunning(true);
    setMessage('Checking Scryfall for new artwork…');
    try {
      await refreshArtIndex(setMessage, force);
      const version = localStorage.getItem('wubrg-art-updated');
      if (version) setUpdated(version);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Scanner update failed. Try again.');
    } finally {
      inFlight.current = false;
      setRunning(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    void fetch('/art-index-meta.json').then(response => response.json()).then(metadata => {
      if (active && typeof metadata.scryfallUpdatedAt === 'string')
        setUpdated(previous => previous || metadata.scryfallUpdatedAt);
    }).catch(() => {});
    const check = () => { if (!document.hidden) void update(); };
    check();
    const timer = window.setInterval(check, 3600_000);
    window.addEventListener('online', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener('online', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [update]);

  return { running, message, updated, update: () => {
    if (!navigator.onLine) setMessage('Connect to the internet to update the scanner index.');
    else void update(true);
  } };
}

export default function App() {
  const scannerIndex = useScannerIndex();
  const { price, money, unitPrice, changeFromPurchase, market, effectiveCurrency } = usePricing();
  const priceReference = `${market.name} · ${effectiveCurrency}`;
  const collection = useLiveQuery(() => db.collection.toArray(), [], []) ?? [];
  const cards = useLiveQuery(() => db.cards.toArray(), [], []) ?? [];
  const deckRecords = useLiveQuery(() => db.decks.toArray(), [], []) ?? [];
  const decks = useMemo(() => orderedDecks(deckRecords), [deckRecords]);
  const deckItems = useLiveQuery(() => db.deckItems.toArray(), [], []) ?? [];
  const cardMap = useMemo(() => new Map(cards.map(card => [card.id, card])), [cards]);
  const [view, setView] = useState<View>('home');
  const [accent, setAccent] = useState<Accent>(() => {
    const saved = localStorage.getItem('wubrg-accent');
    return saved === 'gold' || saved === 'rose' ? saved : 'mint';
  });
  const [selectedDeckId, setSelectedDeckId] = useState<string | null>(null);
  const [detailCard, setDetailCard] = useState<Card | null>(null);
  const [viewerCards, setViewerCards] = useState<Card[]>([]);
  const [viewerSources, setViewerSources] = useState<ViewerSource[]>([]);
  const viewerFinishes = useMemo(() => {
    const collectionFinishes = new Map(collection.map(item => [item.id, item.finish]));
    const deckFinishes = new Map(deckItems.map(item => [item.id, item.finish]));
    return viewerSources.map(source => {
      if (!source) return undefined;
      return (source.kind === 'collection' ? collectionFinishes : deckFinishes).get(source.id);
    });
  }, [viewerSources, collection, deckItems]);
  const [viewerIndex, setViewerIndex] = useState(0);
  const [viewerAdvanced, setViewerAdvanced] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [assignOpen, setAssignOpen] = useState(false);
  const [collectionUnlinkedOnly, setCollectionUnlinkedOnly] = useState(false);
  const [collectionSelecting, setCollectionSelecting] = useState(false);
  const [deckSelecting, setDeckSelecting] = useState(false);
  const [markedCollection, setMarkedCollection] = useState<Set<string>>(() => new Set());
  const [markedDeck, setMarkedDeck] = useState<Set<string>>(() => new Set());
  const holdSelection = useRef<{ key: string; x: number; y: number; timer: ReturnType<typeof setTimeout> } | null>(null);
  const ignoreSelectionClick = useRef<string | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const [lifeOpen, setLifeOpen] = useState(false);
  const [editItem, setEditItem] = useState<CollectionItem | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importDestination, setImportDestination] = useState('collection');
  const [collectionPicker, setCollectionPicker] = useState<{ deckId: string; itemId?: string } | null>(null);
  const [deckCreateOpen, setDeckCreateOpen] = useState(false);
  const [deckEditOpen, setDeckEditOpen] = useState(false);
  const [pickerDeckId, setPickerDeckId] = useState<string | null>(null);
  const [pickerBoard, setPickerBoard] = useState<Board>('main');
  const [toast, setToast] = useState('');
  const [searchText, setSearchText] = useState('');
  const viewportBaseline = useRef(window.innerHeight);
  const [searchQuery, setSearchQuery] = useState('game:paper');
  const [searchPage, setSearchPage] = useState<CardPage | null>(null);
  const [searchResults, setSearchResults] = useState<Card[]>([]);
  const [nextPage, setNextPage] = useState<string | undefined>();
  const [searchLoading, setSearchLoading] = useState(false);
  const [discoveryAddCard, setDiscoveryAddCard] = useState<Card | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scanAdd, setScanAdd] = useState(false);
  const [scanToCollection, setScanToCollection] = useState(() => localStorage.getItem('wubrg-scan-collection') !== 'false');
  const [scanDeckId, setScanDeckId] = useState(() => localStorage.getItem('wubrg-last-deck') || localStorage.getItem('wubrg-scan-deck') || '');
  const [scanBoard, setScanBoard] = useState<Board>(() => {
    const saved = localStorage.getItem('wubrg-scan-board');
    return saved === 'sideboard' || saved === 'commander' || saved === 'maybeboard' ? saved : 'main';
  });
  useEffect(() => { localStorage.setItem('wubrg-scan-collection', String(scanToCollection)); }, [scanToCollection]);
  useEffect(() => { if (scanDeckId) localStorage.setItem('wubrg-last-deck', scanDeckId); }, [scanDeckId]);
  useEffect(() => { localStorage.setItem('wubrg-scan-board', scanBoard); }, [scanBoard]);
  const [searchError, setSearchError] = useState('');
  const [printsMode, setPrintsMode] = useState(false);
  const [typeFilter, setTypeFilter] = useState('');
  const [searchColor, setSearchColor] = useState('');
  const [searchRarity, setSearchRarity] = useState('');
  const [searchSet, setSearchSet] = useState('');
  const [collectionQuery, setCollectionQuery] = useState('');
  const [deckQuery, setDeckQuery] = useState('');
  const [deckListOrder, setDeckListOrder] = useState<'categories' | 'alphabetical'>(() => localStorage.getItem('wubrg-deck-list-order') === 'alphabetical' ? 'alphabetical' : 'categories');
  const [deckSort, setDeckSort] = useState<'name' | 'recent' | 'value' | 'set'>(() => { const saved = localStorage.getItem('wubrg-deck-sort'); return saved === 'recent' || saved === 'value' || saved === 'set' ? saved : 'name'; });
  const [chooseCommanderMode, setChooseCommanderMode] = useState(false);
  const [colorFilter, setColorFilter] = useState('All colors');
  const [finishFilter, setFinishFilter] = useState('All finishes');
  const [conditionFilter, setConditionFilter] = useState('All conditions');
  const [collectionRarity, setCollectionRarity] = useState('All rarities');
  const [sort, setSort] = useState('name');
  const [displayMode, setDisplayMode] = useState<DisplayMode>(() => {
    const saved = localStorage.getItem('wubrg-display-mode');
    return saved === 'pure' || saved === 'grid' ? saved : 'art';
  });
  const [deckTab, setDeckTab] = useState<'cards' | 'analysis' | 'test'>('cards');
  const [deckBoard, setDeckBoard] = useState<'main' | 'sideboard' | 'tokens'>('main');
  const [missingOnly, setMissingOnly] = useState(false);
  const [hand, setHand] = useState<Card[]>([]);
  const priceRefresh = usePriceRefresh(cards.length > 0);
  const searchVersion = useRef(0);
  const scrollPositions = useRef<Partial<Record<View, number>>>({});
  const [deckOrderIds, setDeckOrderIds] = useState<string[] | null>(null);
  const [draggingDeckId, setDraggingDeckId] = useState<string | null>(null);
  const deckDrag = useRef<{ deckId: string; pointerId: number | null; touchId: number | null; startX: number; startY: number; x: number; y: number; offsetX: number; offsetY: number; width: number; height: number; active: boolean; order: string[]; preview: HTMLElement | null; scrollFrame: number | null; timer: ReturnType<typeof setTimeout>; touchMove?: (event: TouchEvent) => void; touchEnd?: (event: TouchEvent) => void; touchCancel?: (event: TouchEvent) => void } | null>(null);
  const suppressDeckClick = useRef<{ id: string; until: number } | null>(null);
  const shownDecks = deckOrderIds ? deckOrderIds.map(id => decks.find(deck => deck.id === id)).filter((deck): deck is Deck => Boolean(deck)) : decks;
  const modalOpen = Boolean(detailCard || scannerOpen || discoveryAddCard || deckCreateOpen || deckEditOpen || pickerDeckId || importOpen || collectionPicker || bulkOpen || assignOpen);

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const update = () => {
      const measuredInset = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop);
      const active = document.activeElement;
      const editing = active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement;
      if (!editing) viewportBaseline.current = window.innerHeight;
      else viewportBaseline.current = Math.max(viewportBaseline.current, window.innerHeight);
      const keyboardOpen = editing && (measuredInset > 120 || viewportBaseline.current - viewport.height > 120);
      const keyboardInset = measuredInset > 120 ? measuredInset : 0;
      document.documentElement.style.setProperty('--wubrg-visible-height', `${viewport.height}px`);
      document.documentElement.style.setProperty('--wubrg-visible-top', `${viewport.offsetTop}px`);
      document.documentElement.style.setProperty('--wubrg-keyboard-inset', `${keyboardInset}px`);
      document.documentElement.classList.toggle('wubrg-keyboard-open', keyboardOpen);
    };
    update();
    viewport.addEventListener('resize', update);
    viewport.addEventListener('scroll', update);
    window.addEventListener('resize', update);
    document.addEventListener('focusin', update);
    document.addEventListener('focusout', update);
    return () => {
      viewport.removeEventListener('resize', update);
      viewport.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
      document.removeEventListener('focusin', update);
      document.removeEventListener('focusout', update);
      document.documentElement.classList.remove('wubrg-keyboard-open');
    };
  }, []);

  useEffect(() => {
    if (!modalOpen) return;
    document.documentElement.classList.add('wubrg-modal-open');
    document.body.classList.add('wubrg-modal-open');
    const focusFrame = window.requestAnimationFrame(() => {
      const dialogs = [...document.querySelectorAll<HTMLElement>('.modal-backdrop [role="dialog"]')];
      const dialog = dialogs.at(-1);
      if (dialog && !dialog.contains(document.activeElement)) {
        if (!dialog.hasAttribute('tabindex')) dialog.setAttribute('tabindex', '-1');
        dialog.focus({ preventScroll: true });
      }
    });
    return () => {
      window.cancelAnimationFrame(focusFrame);
      document.documentElement.classList.remove('wubrg-modal-open');
      document.body.classList.remove('wubrg-modal-open');
    };
  }, [modalOpen]);

  function startDeckDrag(tile: HTMLElement, deckId: string, x: number, y: number, pointerId: number | null, touchId: number | null) {
    if (deckDrag.current) return;
    const rect = tile.getBoundingClientRect();
    const drag = { deckId, pointerId, touchId, startX: x, startY: y, x, y,
      offsetX: x - rect.left, offsetY: y - rect.top, width: rect.width, height: rect.height, active: false, order: shownDecks.map(deck => deck.id),
      preview: null as HTMLElement | null, scrollFrame: null as number | null,
      timer: 0 as unknown as ReturnType<typeof setTimeout>,
      touchMove: undefined as ((event: TouchEvent) => void) | undefined,
      touchEnd: undefined as ((event: TouchEvent) => void) | undefined,
      touchCancel: undefined as ((event: TouchEvent) => void) | undefined };
    drag.timer = setTimeout(() => {
      if (deckDrag.current !== drag) return;
      drag.active = true;
      suppressDeckClick.current = { id: deckId, until: Date.now() + 600 };
      const preview = tile.cloneNode(true) as HTMLElement;
      preview.classList.add('deck-drag-preview');
      preview.setAttribute('aria-hidden', 'true');
      preview.style.width = `${rect.width}px`;
      preview.style.height = `${rect.height}px`;
      drag.preview = preview;
      document.body.appendChild(preview);
      positionDeckPreview(drag);
      setDeckOrderIds(drag.order);
      setDraggingDeckId(deckId);
      deckAutoScroll(drag);
    }, 280);
    deckDrag.current = drag;
    if (touchId !== null) {
      drag.touchMove = event => {
        const touch = [...event.changedTouches].find(value => value.identifier === touchId);
        if (!touch || deckDrag.current !== drag) return;
        if (drag.active) event.preventDefault();
        updateDeckDrag(drag, touch.clientX, touch.clientY);
      };
      drag.touchEnd = event => { if ([...event.changedTouches].some(value => value.identifier === touchId)) finishDeckDrag(drag); };
      drag.touchCancel = event => { if ([...event.changedTouches].some(value => value.identifier === touchId)) finishDeckDrag(drag, true); };
      document.addEventListener('touchmove', drag.touchMove, { passive: false });
      document.addEventListener('touchend', drag.touchEnd);
      document.addEventListener('touchcancel', drag.touchCancel);
    }
  }

  function positionDeckPreview(drag: NonNullable<typeof deckDrag.current>) {
    if (!drag.preview) return;
    drag.preview.style.left = `${drag.x - drag.offsetX}px`;
    drag.preview.style.top = `${drag.y - drag.offsetY}px`;
  }

  function reorderDeckAtPointer(drag: NonNullable<typeof deckDrag.current>) {
    const slots = [...document.querySelectorAll<HTMLElement>('.deck-reorder-item')];
    const grid = document.querySelector<HTMLElement>('.deck-grid');
    if (!grid || !slots.length) return;
    const gridRect = grid.getBoundingClientRect();
    const gridStyle = getComputedStyle(grid);
    const columns = gridStyle.gridTemplateColumns.split(' ').filter(Boolean).length || 1;
    const columnGap = parseFloat(gridStyle.columnGap) || 0;
    const rowGap = parseFloat(gridStyle.rowGap) || 0;
    const slotWidth = slots[0].offsetWidth;
    const slotHeight = slots[0].offsetHeight;
    const centerX = drag.x - drag.offsetX + drag.width / 2;
    const centerY = drag.y - drag.offsetY + drag.height / 2;
    const target = slots.reduce<{ index: number; distance: number } | null>((best, _slot, index) => {
      const column = index % columns;
      const row = Math.floor(index / columns);
      const slotX = gridRect.left + column * (slotWidth + columnGap) + slotWidth / 2;
      const slotY = gridRect.top + row * (slotHeight + rowGap) + slotHeight / 2;
      const distance = Math.hypot(centerX - slotX, centerY - slotY);
      return !best || distance < best.distance ? { index, distance } : best;
    }, null);
    const targetId = target ? slots[target.index].dataset.deckId : undefined;
    if (!targetId) return;
    const next = moveDeck(drag.order, drag.deckId, targetId);
    if (next === drag.order) return;
    const before = new Map(slots.map(item => [item.dataset.deckId, item.getBoundingClientRect()]));
    slots.forEach(item => item.getAnimations().forEach(animation => animation.cancel()));
    drag.order = next;
    flushSync(() => setDeckOrderIds(next));
    document.querySelectorAll<HTMLElement>('.deck-reorder-item').forEach(item => {
      if (item.dataset.deckId === drag.deckId) return;
      const old = before.get(item.dataset.deckId);
      if (!old) return;
      const rect = item.getBoundingClientRect();
      const dx = old.left - rect.left;
      const dy = old.top - rect.top;
      if (dx || dy) item.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'translate(0, 0)' }], { duration: 190, easing: 'cubic-bezier(.2,.8,.2,1)' });
    });
  }

  function deckAutoScroll(drag: NonNullable<typeof deckDrag.current>) {
    if (deckDrag.current !== drag || !drag.active) return;
    const edge = 115;
    const top = Math.max(0, edge - drag.y) / edge;
    const bottom = Math.max(0, drag.y - (window.innerHeight - edge)) / edge;
    const speed = Math.round(17 * (bottom - top));
    if (speed) {
      window.scrollBy(0, speed);
      reorderDeckAtPointer(drag);
    }
    drag.scrollFrame = window.requestAnimationFrame(() => deckAutoScroll(drag));
  }

  function updateDeckDrag(drag: NonNullable<typeof deckDrag.current>, x: number, y: number) {
    if (!drag.active) {
      if (Math.hypot(x - drag.startX, y - drag.startY) > 10) finishDeckDrag(drag, true);
      return;
    }
    drag.x = x;
    drag.y = y;
    positionDeckPreview(drag);
    reorderDeckAtPointer(drag);
  }

  function finishDeckDrag(drag: NonNullable<typeof deckDrag.current>, cancelled = false) {
    if (deckDrag.current !== drag) return;
    clearTimeout(drag.timer);
    if (drag.scrollFrame !== null) window.cancelAnimationFrame(drag.scrollFrame);
    if (drag.touchMove) document.removeEventListener('touchmove', drag.touchMove);
    if (drag.touchEnd) document.removeEventListener('touchend', drag.touchEnd);
    if (drag.touchCancel) document.removeEventListener('touchcancel', drag.touchCancel);
    deckDrag.current = null;
    if (cancelled || !drag.active) { drag.preview?.remove(); setDraggingDeckId(null); setDeckOrderIds(null); return; }
    suppressDeckClick.current = { id: drag.deckId, until: Date.now() + 500 };
    const preview = drag.preview;
    const destination = document.querySelector<HTMLElement>(`.deck-reorder-item[data-deck-id="${drag.deckId}"]`)?.getBoundingClientRect();
    if (preview && destination) {
      const animation = preview.animate([
        { left: preview.style.left, top: preview.style.top, transform: 'scale(1.035)', opacity: .97 },
        { left: `${destination.left}px`, top: `${destination.top}px`, transform: 'scale(1)', opacity: 1 },
      ], { duration: 170, easing: 'cubic-bezier(.2,.8,.2,1)' });
      void animation.finished.catch(() => undefined).then(() => { preview.remove(); setDraggingDeckId(null); });
    } else { preview?.remove(); setDraggingDeckId(null); }
    const byId = new Map(decks.map(deck => [deck.id, deck]));
    void db.decks.bulkPut(drag.order.flatMap((id, sortOrder) => {
      const deck = byId.get(id);
      return deck ? [{ ...deck, sortOrder }] : [];
    })).then(() => setDeckOrderIds(null)).catch(() => { setDeckOrderIds(null); flash('Could not save deck order'); });
  }

  function startDeckPointer(event: React.PointerEvent<HTMLButtonElement>, deckId: string) {
    if (event.pointerType === 'touch' || event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    startDeckDrag(event.currentTarget, deckId, event.clientX, event.clientY, event.pointerId, null);
  }

  function moveDeckPointer(event: React.PointerEvent<HTMLButtonElement>) {
    const drag = deckDrag.current;
    if (drag?.pointerId === event.pointerId) updateDeckDrag(drag, event.clientX, event.clientY);
  }

  function endDeckPointer(event: React.PointerEvent<HTMLButtonElement>, cancelled = false) {
    const drag = deckDrag.current;
    if (drag?.pointerId === event.pointerId) finishDeckDrag(drag, cancelled);
  }

  function startDeckTouch(event: React.TouchEvent<HTMLButtonElement>, deckId: string) {
    const touch = event.changedTouches[0];
    if (touch) startDeckDrag(event.currentTarget, deckId, touch.clientX, touch.clientY, null, touch.identifier);
  }

  useEffect(() => { localStorage.setItem('wubrg-accent', accent); }, [accent]);
  useEffect(() => { localStorage.setItem('wubrg-display-mode', displayMode); }, [displayMode]);
  useEffect(() => { localStorage.setItem('wubrg-deck-list-order', deckListOrder); }, [deckListOrder]);
  useEffect(() => { localStorage.setItem('wubrg-deck-sort', deckSort); }, [deckSort]);

  useEffect(() => {
    if (!Capacitor.isNativePlatform() || lifeOpen || detailCard && !editItem && !viewerAdvanced) return;
    let active = true;
    let handle: { remove: () => Promise<void> } | undefined;
    void AndroidApp.addListener('backButton', () => {
      if (detailCard) { setDetailCard(null); setEditItem(null); setViewerAdvanced(false); }
      else if (discoveryAddCard) { setDiscoveryAddCard(null); setScanAdd(false); }
      else if (scannerOpen) setScannerOpen(false);
      else if (collectionPicker) setCollectionPicker(null);
      else if (bulkOpen) setBulkOpen(false);
      else if (importOpen) setImportOpen(false);
      else if (pickerDeckId) setPickerDeckId(null);
      else if (deckCreateOpen) setDeckCreateOpen(false);
      else if (deckEditOpen) setDeckEditOpen(false);
      else if (moreOpen) setMoreOpen(false);
      else if (selectedDeckId) setSelectedDeckId(null);
      else if (view !== 'home') go('home');
    }).then(value => { if (active) handle = value; else void value.remove(); });
    return () => { active = false; if (handle) void handle.remove(); };
  }, [lifeOpen, detailCard, editItem, viewerAdvanced, discoveryAddCard, scannerOpen, collectionPicker, bulkOpen, importOpen, pickerDeckId, deckCreateOpen, deckEditOpen, moreOpen, selectedDeckId, view]);

  function flash(message: string) { setToast(message); window.setTimeout(() => setToast(''), 3500); }

  function openDeckPicker(deckId: string, board: Board = 'main') { setPickerBoard(board); setPickerDeckId(deckId); }

  async function chooseCommander(item: DeckItem) {
    const card = cardMap.get(item.cardId);
    if (!card) return;
    try { await setDeckCommander(item.deckId, card, item.id); setChooseCommanderMode(false); flash(`${card.name} is now the commander`); }
    catch (issue) { flash(issue instanceof Error ? issue.message : 'Could not set commander'); }
  }

  async function runSearch(query = searchText, append = false, page?: string, live = false) {
    const version = ++searchVersion.current;
    const tokenQuery = typeFilter === 'token' && query.trim() ? tokenSearchQuery(query) : '';
    const actual = page ? query : [tokenQuery || query.trim() || 'game:paper', typeFilter && !(typeFilter === 'token' && tokenQuery) && `t:${typeFilter}`, searchColor && `id:${searchColor}`, searchRarity && `r:${searchRarity}`, searchSet && `set:${searchSet.trim()}`].filter(Boolean).join(' ');
    setSearchLoading(true); setSearchError('');
    try {
      const suggest = live && !page && !printsMode && !typeFilter && !searchColor && !searchRarity && !searchSet && !/(^|\s)[a-z]+:|[!<>]/i.test(query);
      const result = suggest ? await autocompleteCards(query) : await searchCards(actual, page, printsMode ? 'prints' : 'cards');
      if (version !== searchVersion.current) return;
      setSearchPage(result); setSearchResults(previous => append ? [...previous, ...result.data] : result.data);
      setNextPage(result.next_page); setSearchQuery(actual);
    } catch (error) { if (version === searchVersion.current) { setSearchError(error instanceof Error ? error.message : 'Search failed'); if (!append) setSearchResults([]); } }
    finally { if (version === searchVersion.current) setSearchLoading(false); }
  }

  useEffect(() => {
    if (view !== 'search') return;
    const version = ++searchVersion.current;
    const query = searchText.trim();
    if (query.length === 1) { setSearchResults([]); setSearchPage(null); setNextPage(undefined); setSearchLoading(false); return; }
    setSearchResults([]); setSearchPage(null); setNextPage(undefined); setSearchLoading(true); setSearchError('');
    const timer = window.setTimeout(() => { if (version === searchVersion.current) void runSearch(query || 'game:paper', false, undefined, query.length >= 2); }, query ? 400 : 0);
    return () => window.clearTimeout(timer);
  }, [view, searchText, printsMode]);

  const totalCopies = collection.reduce((sum, item) => sum + item.quantity, 0);
  const totalValue = collectionValue(collection, cardMap, price);
  const filteredCollection = useMemo(() => {
    const q = collectionQuery.toLowerCase().trim();
    const filtered = collection.filter(item => {
      const card = cardMap.get(item.cardId);
      if (!card) return false;
      return (!q || `${card.name} ${card.set_name} ${card.set} ${card.type_line} ${item.location}`.toLowerCase().includes(q)) &&
        (!collectionUnlinkedOnly || unlinkedCopies(item, deckItems) > 0) &&
        (colorFilter === 'All colors' || (colorFilter === 'C' ? card.color_identity.length === 0 : card.color_identity.includes(colorFilter))) &&
        (finishFilter === 'All finishes' || item.finish === finishFilter) &&
        (conditionFilter === 'All conditions' || item.condition === conditionFilter) &&
        (collectionRarity === 'All rarities' || card.rarity === collectionRarity);
    });
    return filtered.sort((a, b) => {
      const ca = cardMap.get(a.cardId)!; const cb = cardMap.get(b.cardId)!;
      if (sort === 'value') return price(cb, b.finish) - price(ca, a.finish);
      if (sort === 'recent') return b.addedAt - a.addedAt;
      if (sort === 'set') return ca.set.localeCompare(cb.set) || ca.name.localeCompare(cb.name);
      return ca.name.localeCompare(cb.name);
    });
  }, [collection, deckItems, cardMap, collectionQuery, collectionUnlinkedOnly, colorFilter, finishFilter, conditionFilter, collectionRarity, sort, price]);
  const bulkCollectionItems = useMemo(() => {
    const visibleIds = new Set(filteredCollection.map(item => item.id));
    return collection.filter(item => visibleIds.has(item.id) || markedCollection.has(item.id));
  }, [collection, filteredCollection, markedCollection]);

  function openCard(card: Card, source: ViewerSource = null) {
    const fromCollection = (items: CollectionItem[]) => items.flatMap(item => {
      const entry = cardMap.get(item.cardId);
      return entry ? [{ card: entry, source: { kind: 'collection' as const, id: item.id } }] : [];
    });
    const fromDeck = (items: DeckItem[]) => items.flatMap(item => {
      const entry = cardMap.get(item.cardId);
      return entry ? [{ card: entry, source: { kind: 'deck' as const, id: item.id } }] : [];
    });
    const entries: { card: Card; source: ViewerSource }[] = view === 'collection' ? fromCollection(filteredCollection)
      : view === 'search' ? searchResults.map(entry => ({ card: entry, source: null }))
      : view === 'decks' && deckTab === 'test' ? hand.map(entry => ({ card: entry, source: null }))
      : view === 'decks' ? fromDeck(visibleBoardItems)
      : view === 'home' ? fromCollection([...collection].sort((a, b) => b.addedAt - a.addedAt).slice(0, 4))
      : [{ card, source }];
    const found = entries.findIndex(entry => source ? entry.source?.kind === source.kind && entry.source.id === source.id : entry.card.id === card.id);
    const group = found >= 0 ? entries : [{ card, source }];
    setViewerCards(group.map(entry => entry.card));
    setViewerSources(group.map(entry => entry.source));
    setViewerIndex(Math.max(0, found));
    setDetailCard(card); setEditItem(null); setViewerAdvanced(false);
  }
  async function changeViewerPrinting(print: Card) {
    const source = viewerSources[viewerIndex];
    let mergedId: string | undefined;
    if (source?.kind === 'deck') mergedId = await replaceDeckPrinting(source.id, print);
    else if (source?.kind === 'collection') mergedId = await replaceCollectionPrinting(source.id, print);
    else await saveCard(print);
    const mergedIndex = mergedId ? viewerSources.findIndex(entry => entry !== null && entry.kind === source?.kind && entry.id === mergedId) : -1;
    setViewerCards(previous => previous.map((entry, index) => index === viewerIndex ? print : entry).filter((_, index) => index !== mergedIndex));
    if (mergedIndex >= 0) {
      setViewerSources(previous => previous.filter((_, index) => index !== mergedIndex));
      if (mergedIndex < viewerIndex) setViewerIndex(viewerIndex - 1);
    }
    setDetailCard(print);
    flash(source ? 'Printing updated' : 'Printing selected');
  }
  function openImport(destination = 'collection') { setImportDestination(destination); setImportOpen(true); }
  function closeOverlays() {
    setDetailCard(null); setEditItem(null); setViewerAdvanced(false);
    setCollectionPicker(null); setBulkOpen(false); setAssignOpen(false); setImportOpen(false);
    setPickerDeckId(null); setDeckCreateOpen(false); setDeckEditOpen(false);
    setDiscoveryAddCard(null); setScannerOpen(false); setScanAdd(false);
  }
  function go(viewId: View) {
    scrollPositions.current[view] = window.scrollY;
    closeOverlays();
    setCollectionSelecting(false); setDeckSelecting(false);
    setMarkedCollection(new Set()); setMarkedDeck(new Set());
    setView(viewId); setMoreOpen(false);
    window.requestAnimationFrame(() => window.scrollTo({ top: scrollPositions.current[viewId] || 0, behavior: 'instant' }));
  }
  function openMobileMore() { closeOverlays(); setMoreOpen(value => !value); }
  function openLifeCounter() { closeOverlays(); setMoreOpen(false); setLifeOpen(true); }
  function openDeck(id: string) { setSelectedDeckId(id); setDeckTab('cards'); setDeckBoard('main'); setDeckSelecting(false); setMarkedDeck(new Set()); setView('decks'); window.scrollTo({ top: 0, behavior: 'instant' }); }

  function toggleMarked(scope: 'collection' | 'deck', id: string) {
    const update = (previous: Set<string>) => { const next = new Set(previous); if (next.has(id)) next.delete(id); else next.add(id); return next; };
    if (scope === 'collection') setMarkedCollection(update);
    else setMarkedDeck(update);
  }

  function startCardHold(scope: 'collection' | 'deck', id: string, event: React.PointerEvent<HTMLElement>) {
    if (scope === 'deck' && chooseCommanderMode || event.pointerType === 'mouse' && event.button !== 0) return;
    if (holdSelection.current) clearTimeout(holdSelection.current.timer);
    const key = `${scope}:${id}`;
    const timer = setTimeout(() => {
      ignoreSelectionClick.current = key;
      setTimeout(() => { if (ignoreSelectionClick.current === key) ignoreSelectionClick.current = null; }, 1200);
      if (scope === 'collection') { setCollectionSelecting(true); setMarkedCollection(previous => new Set(previous).add(id)); }
      else { setDeckSelecting(true); setMarkedDeck(previous => new Set(previous).add(id)); }
      holdSelection.current = null;
      if (navigator.vibrate) navigator.vibrate(20);
    }, 480);
    holdSelection.current = { key, x: event.clientX, y: event.clientY, timer };
  }

  function moveCardHold(event: React.PointerEvent<HTMLElement>) {
    const hold = holdSelection.current;
    if (hold && Math.hypot(event.clientX - hold.x, event.clientY - hold.y) > 10) {
      clearTimeout(hold.timer); holdSelection.current = null;
    }
  }

  function endCardHold() {
    if (holdSelection.current) clearTimeout(holdSelection.current.timer);
    holdSelection.current = null;
  }

  function captureCardClick(scope: 'collection' | 'deck', id: string, event: React.MouseEvent<HTMLElement>) {
    const key = `${scope}:${id}`;
    if (ignoreSelectionClick.current === key) {
      ignoreSelectionClick.current = null;
      event.preventDefault(); event.stopPropagation(); return;
    }
    if (scope === 'collection' ? collectionSelecting : deckSelecting) {
      event.preventDefault(); event.stopPropagation(); toggleMarked(scope, id);
    }
  }

  async function removeMarkedDeckCards() {
    const ids = [...markedDeck].filter(id => deckItems.some(item => item.id === id && item.deckId === selectedDeckId));
    if (!ids.length || !confirm(`Remove ${ids.length} selected deck ${ids.length === 1 ? 'entry' : 'entries'}? Your collection cards will remain.`)) return;
    try { await deleteDeckItems(ids); setMarkedDeck(new Set()); setDeckSelecting(false); flash(`${ids.length} deck ${ids.length === 1 ? 'entry' : 'entries'} removed`); }
    catch (issue) { flash(issue instanceof Error ? issue.message : 'Could not remove selected cards'); }
  }
  async function updateQty(item: CollectionItem, delta: number) {
    if (delta < 0 && item.quantity + delta >= 0) {
      const linked = deckItems.filter(entry => entry.linkedCollectionId === item.id);
      const used = linked.reduce((sum, entry) => sum + entry.quantity, 0);
      if (item.quantity + delta >= used) {
        const names = [...new Set(linked.map(entry => decks.find(deck => deck.id === entry.deckId)?.name).filter((name): name is string => Boolean(name)))];
        const message = item.quantity + delta === 0 ? 'Remove this card from your collection?'
          : `Remove one unlinked copy of ${cardMap.get(item.cardId)?.name || 'this card'}?${names.length ? ` ${used} assigned to ${names.join(', ')} will stay.` : ''}`;
        if (!confirm(message)) return;
      }
    }
    try { await setCollectionQuantity(item.id, item.quantity + delta); }
    catch (error) { flash(error instanceof Error ? error.message : 'Could not change quantity'); }
  }

  async function removeMarkedCollectionCopies() {
    const ids = [...markedCollection].filter(id => collection.some(item => item.id === id));
    if (!ids.length || !confirm(`Remove one unlinked copy from each of ${ids.length} selected ${ids.length === 1 ? 'entry' : 'entries'}? Copies assigned to decks will stay.`)) return;
    try { await removeUnlinkedCollectionCopies(ids); setMarkedCollection(new Set()); setCollectionSelecting(false); flash(`${ids.length} unlinked ${ids.length === 1 ? 'copy' : 'copies'} removed`); }
    catch (issue) { flash(issue instanceof Error ? issue.message : 'Could not remove selected copies'); }
  }
  async function updateDeckQty(item: DeckItem, delta: number) {
    try { await setDeckItemQuantity(item.id, item.quantity + delta); }
    catch (error) { flash(error instanceof Error ? error.message : 'Could not change quantity'); }
  }
  async function duplicateDeck(deck: Deck) {
    const id = crypto.randomUUID();
    await db.transaction('rw', db.decks, db.deckItems, async () => {
      await db.decks.add({ ...deck, id, name: `${deck.name} copy`, assembled: false, createdAt: Date.now(), updatedAt: Date.now() });
      await db.deckItems.bulkAdd(deckItems.filter(item => item.deckId === deck.id).map(item => ({ ...item, id: crypto.randomUUID(), deckId: id, linkedCollectionId: undefined })));
    });
    flash('Deck duplicated');
  }
  async function exportBackup() {
    download(`wubrg-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify({ version: 1, exportedAt: new Date().toISOString(), cards, collection, decks, deckItems }, null, 2), 'application/json');
  }
  async function restoreBackup(file: File) {
    try {
      const backup = JSON.parse(await file.text());
      if (!Array.isArray(backup.cards) || !Array.isArray(backup.collection) || !Array.isArray(backup.decks) || !Array.isArray(backup.deckItems)) throw new Error('Invalid WUBRG backup');
      await db.transaction('rw', db.cards, db.collection, db.decks, db.deckItems, async () => {
        await db.cards.bulkPut(backup.cards); await db.collection.bulkPut(backup.collection);
        const tokenIds = new Set((backup.cards as Card[]).filter(isToken).map(card => card.id));
        await db.decks.bulkPut(backup.decks); await db.deckItems.bulkPut((backup.deckItems as DeckItem[]).map(item => tokenIds.has(item.cardId) ? { ...item, board: 'tokens' as Board } : item));
      }); await repairOverlinkedCards(); await repairDuplicateCollectionCopies(); await repairDuplicateDeckEntries(); flash('Backup restored');
    } catch (error) { flash(error instanceof Error ? error.message : 'Restore failed'); }
  }
  function exportCollectionCsv() {
    const header = ['Name', 'Set Code', 'Collector Number', 'Scryfall ID', 'Quantity', 'Finish', 'Condition', 'Language', 'Location', 'Purchase Price', 'Purchase Currency', 'Purchase Price Source', 'Date Ordered', 'Note'];
    const rows = collection.map(item => { const card = cardMap.get(item.cardId); return [card?.name, card?.set, card?.collector_number, card?.id, item.quantity, item.finish, item.condition, item.language, item.location, item.purchasePrice, item.purchasePrice === undefined ? undefined : item.purchaseCurrency ?? 'EUR', item.purchasePriceSource, item.orderedAt, item.note].map(csvCell).join(','); });
    download('wubrg-collection.csv', [header.join(','), ...rows].join('\r\n'), 'text/csv');
  }
  function exportDeck(deck: Deck) {
    const lines = (['commander', 'main', 'sideboard', 'maybeboard', 'tokens'] as Board[]).flatMap(board => {
      const entries = deckItems.filter(item => item.deckId === deck.id && item.board === board);
      return entries.length ? [labelBoard[board], ...entries.map(item => { const card = cardMap.get(item.cardId); return card?.collector_number === '—' ? `${item.quantity} ${card.name}` : `${item.quantity} ${card?.name || 'Unknown'} (${card?.set?.toUpperCase() || '?'}) ${card?.collector_number || ''}`.trim(); }), ''] : [];
    });
    download(`${deck.name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.txt`, lines.join('\n'));
  }
  function exportMissing(deck: Deck) {
    const lines = deckItems.filter(item => item.deckId === deck.id && item.board !== 'maybeboard').flatMap(item => {
      const card = cardMap.get(item.cardId); if (!card) return [];
      const missing = Math.max(0, item.quantity - availableCount(card, deck.id, collection, cardMap, decks, deckItems));
      return missing ? [`${missing} ${card.name}`] : [];
    });
    download(`${deck.name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-missing.txt`, lines.join('\n') || 'No missing cards.');
  }


  const selectedDeck = decks.find(deck => deck.id === selectedDeckId);
  const selectedItems = deckItems.filter(item => item.deckId === selectedDeckId);
  const commanderItem = selectedItems.find(item => item.board === 'commander' && cardMap.has(item.cardId));
  const commanderCard = commanderItem ? cardMap.get(commanderItem.cardId) : undefined;
  const boardItems = selectedItems.filter(item => deckBoard === 'main' ? item.board === 'main' || item.board === 'commander' : deckBoard === 'tokens' ? item.board === 'tokens' : item.board === 'sideboard' || item.board === 'maybeboard');
  const visibleBoardItems = boardItems.filter(item => {
    const card = cardMap.get(item.cardId);
    return card && (!deckQuery.trim() || `${card.name} ${card.set_name} ${card.set}`.toLowerCase().includes(deckQuery.trim().toLowerCase())) &&
      (!missingOnly || availableCount(card, selectedDeckId || '', collection, cardMap, decks, deckItems) < item.quantity);
  });
  const compareDeckItems = (a: DeckItem, b: DeckItem) => {
    const ca = cardMap.get(a.cardId)!; const cb = cardMap.get(b.cardId)!;
    const byName = ca.name.localeCompare(cb.name) || ca.set.localeCompare(cb.set);
    if (deckSort === 'recent') return (b.addedAt || 0) - (a.addedAt || 0) || byName;
    if (deckSort === 'value') return price(cb, b.finish) - price(ca, a.finish) || byName;
    if (deckSort === 'set') return ca.set.localeCompare(cb.set) || byName;
    return byName;
  };
  const groupedBoardItems = deckCategories.map(category => ({
    category,
    items: visibleBoardItems.filter(item => deckCategory(item, cardMap.get(item.cardId)!) === category).sort(compareDeckItems),
  })).filter(group => group.items.length);
  const alphabeticalBoardItems = [...visibleBoardItems].sort(compareDeckItems);
  function renderDeckRow(item: DeckItem) {
    const card = cardMap.get(item.cardId);
    if (!card || !selectedDeck) return null;
    const available = availableCount(card, selectedDeck.id, collection, cardMap, decks, deckItems);
    const exact = ownedCount(card, collection, cardMap, true);
    const linkedCopy = item.linkedCollectionId ? collection.find(copy => copy.id === item.linkedCollectionId) : undefined;
    const change = linkedCopy ? changeFromPurchase(card, linkedCopy) : undefined;
    const valueChange = change === undefined ? undefined : Math.round(change);
    return <div key={item.id} className={`collection-card ${chooseCommanderMode ? 'commander-choice' : ''} ${deckSelecting ? 'is-selectable' : ''} ${markedDeck.has(item.id) ? 'is-marked' : ''}`} onPointerDown={event => startCardHold('deck', item.id, event)} onPointerMove={moveCardHold} onPointerUp={endCardHold} onPointerCancel={endCardHold} onPointerLeave={endCardHold} onClickCapture={event => captureCardClick('deck', item.id, event)} onContextMenu={event => event.preventDefault()}>
      <button className="card-image-button" onClick={() => chooseCommanderMode ? void chooseCommander(item) : openCard(card, { kind: 'deck', id: item.id })}><Artwork card={card} finish={item.finish} />{markedDeck.has(item.id) && <span className="selection-mark" aria-hidden="true"><img src="/favicon.svg" alt="" /></span>}</button>
      <div className="card-copy" onClick={() => chooseCommanderMode ? void chooseCommander(item) : openCard(card, { kind: 'deck', id: item.id })} role="button" tabIndex={0} onKeyDown={event => event.key === 'Enter' && openCard(card, { kind: 'deck', id: item.id })}>
        <strong title={card.name}>{card.name}</strong>
        <div className="deck-card-metadata">
          <span className="deck-card-edition" title={card.type_line}><SetSymbol set={card.set} rarity={card.rarity} /> {setLabel(card)}</span>
          <b className="deck-card-price">{unitPrice(card, item.finish)}</b>
          <div className="tag-line"><span className="small-tag">{labelBoard[item.board]}</span>{item.finish && item.finish !== 'nonfoil' && <span className="small-tag">{item.finish === 'foil' ? 'Foil' : 'Etched'}</span>}<span className={`ownership ${available >= item.quantity ? 'owned' : 'missing'}`} title={`${available}/${item.quantity} available · ${exact} of this printing owned`}>{available >= item.quantity ? 'Owned' : 'Not owned'}</span></div>
          {valueChange !== undefined && <span className={`deck-card-change ${valueChange > 0 ? 'up' : valueChange < 0 ? 'down' : ''}`}>{valueChange > 0 ? '+' : ''}{valueChange}%</span>}
        </div>
      </div>
      <div className="collection-card-end"><div className="deck-quantity-actions"><div className="quantity"><button onClick={() => void updateDeckQty(item, -1)} aria-label="Decrease quantity"><Minus size={14} /></button><b>{item.quantity}</b><button onClick={() => void updateDeckQty(item, 1)} aria-label={`Increase quantity`}><Plus size={14} /></button></div><button className="button outline collect-card-button" title="Add a copy to collection" aria-label={`Add ${card.name} to collection`} onClick={() => setCollectionPicker({ deckId: selectedDeck.id, itemId: item.id })}><Archive size={14} /> Add owned</button>{!isToken(card) && <select className="board-select" value={item.board} onChange={event => { const nextBoard = event.target.value as Board; if (nextBoard === 'commander') void chooseCommander(item); else void db.deckItems.update(item.id, { board: nextBoard }); }}>{(Object.keys(labelBoard) as Board[]).filter(board => board !== 'tokens').map(board => <option key={board} value={board}>{labelBoard[board]}</option>)}</select>}</div></div>
    </div>;
  }
  const grid = displayMode === 'grid';

  if (lifeOpen) return <LifeCounter accent={accent} onClose={() => setLifeOpen(false)} />;

  return <div className="app-shell" data-accent={accent} data-display-mode={displayMode} data-deck-missing={missingOnly}>
    <aside className="sidebar" inert={modalOpen}>
      <button className="brand" onClick={() => go('home')} aria-label="WUBRG home"><span className="brand-mark"><img src="/favicon.svg" alt="" /></span><span><strong>WUBRG</strong><small>COLLECTION & DECKS</small></span></button>
      <div className="side-heading">WORKSPACE</div>
      <nav>{nav.map(item => <button key={item.id} className={`nav-link ${view === item.id ? 'active' : ''}`} onClick={() => go(item.id)}><item.icon size={19} strokeWidth={1.8} /><span>{item.label}</span>{item.id === 'collection' && totalCopies > 0 && <em>{totalCopies}</em>}</button>)}<button className="nav-link" onClick={openLifeCounter}><Heart size={19} strokeWidth={1.8} /><span>Life counter</span></button></nav>
      <div className="sidebar-bottom"><div className="side-divider" /><div className="sidebar-stat"><span>YOUR VAULT</span><strong>{money(totalValue)}</strong><small>{totalCopies} cards · {decks.length} decks</small></div><button className="sidebar-help" onClick={() => go('settings')}><CircleHelp size={17} /> Data stays on this device</button></div>
    </aside>
    <div className="main-shell" inert={modalOpen}>
      <header className="topbar"><div className="breadcrumb"><span>WUBRG</span><span className="crumb-separator">/</span><strong role={view === "home" || (view === "decks" && selectedDeck) ? undefined : "heading"} aria-level={view === "home" || (view === "decks" && selectedDeck) ? undefined : 1}>{selectedDeck && view === 'decks' ? selectedDeck.name : nav.find(item => item.id === view)?.label}</strong></div><div className="top-actions"><button className="icon-button" title="Scan a card" aria-label="Scan a card" onClick={() => { setScanDeckId(localStorage.getItem('wubrg-last-deck') || ''); setScannerOpen(true); }}><ScanLine size={19} /></button><button className="icon-button" title="Settings" onClick={() => go('settings')}><Settings2 size={18} /></button></div></header>
      <main className="content">
        {view === 'home' && <>
          <section className="hero"><div className="hero-content"><h1>Your Vault</h1><div className="hero-actions"><button className="button primary" onClick={() => go('search')}><Search size={17} /> Search cards</button><button className="button ghost-light" onClick={() => openImport()}><Upload size={17} /> Import cards</button></div></div><img className="hero-mark" src="/favicon.svg" alt="" /></section>
          <section className="summary-grid"><div className="metric"><div className="metric-icon sage"><Archive size={19} /></div><span>Total cards</span><strong>{totalCopies.toLocaleString()}</strong><small>Across {collection.length} printings</small></div><div className="metric"><div className="metric-icon gold"><Sparkles size={19} /></div><span>Collection value</span><strong>{money(totalValue)}</strong><small>{priceReference}</small></div><div className="metric"><div className="metric-icon violet"><Layers3 size={19} /></div><span>Your decks</span><strong>{decks.length}</strong><small>{decks.filter(deck => deck.assembled).length} assembled</small></div></section>
          <div className="section-row"><h2>Recently added</h2><button className="text-button" onClick={() => go('collection')}>View collection <ArrowRight size={16} /></button></div>
          {collection.length ? <div className="recent-grid">{[...collection].sort((a, b) => b.addedAt - a.addedAt).slice(0, 4).map(item => { const card = cardMap.get(item.cardId); return card && <button className="recent-card" key={item.id} onClick={() => openCard(card, { kind: 'collection', id: item.id })}><Artwork card={card} finish={item.finish} /><div className="recent-info"><strong>{card.name}</strong><span>{card.set_name} · {item.quantity} owned</span></div></button>; })}</div> : <div className="welcome-panel"><div><h3>No cards yet</h3><p>Search for a card, choose its printing, and add your first copy. Or import a list you already have.</p></div><button className="button secondary" onClick={() => go('search')}>Explore cards <ArrowRight size={16} /></button></div>}
          <div className="workshop-banner"><h2>Decks</h2><button className="button outline" onClick={() => { go('decks'); setDeckCreateOpen(true); }}>Create a deck <Plus size={17} /></button></div>
        </>}

        {view === 'collection' && <>
          <div className="page-intro workspace-actions"><div className="page-actions"><button className="button outline" onClick={() => openImport()}><Upload size={17} /> Import</button><button className="button primary" onClick={() => go('search')}><Plus size={18} /> Add cards</button></div></div>
          <div className="collection-overview"><div><span>Collection value</span><strong>{money(totalValue)}</strong><small>{priceReference}</small></div><div><span>Cards owned</span><strong>{totalCopies.toLocaleString()}</strong><small>{collection.length} unique entries</small></div></div>
          <div className="toolbar"><div className="search-field"><Search size={17} /><input value={collectionQuery} onChange={event => setCollectionQuery(event.target.value)} placeholder="Search your collection..." /></div><details className="workspace-disclosure collection-filters"><summary><Filter size={15} /> Filters &amp; sort {[colorFilter !== 'All colors', finishFilter !== 'All finishes', conditionFilter !== 'All conditions', collectionRarity !== 'All rarities'].filter(Boolean).length || ''} <ChevronDown size={14} /></summary><div className="toolbar-filters"><select value={colorFilter} onChange={event => setColorFilter(event.target.value)}><option value="All colors">All colors</option>{['W', 'U', 'B', 'R', 'G', 'C'].map(value => <option key={value} value={value}>{value === 'C' ? 'Colorless' : value}</option>)}</select><select value={finishFilter} onChange={event => setFinishFilter(event.target.value)}>{['All finishes', 'nonfoil', 'foil', 'etched'].map(value => <option key={value} value={value}>{value}</option>)}</select><select value={conditionFilter} onChange={event => setConditionFilter(event.target.value)}>{['All conditions', 'Near Mint', 'Lightly Played', 'Moderately Played', 'Heavily Played', 'Damaged'].map(value => <option key={value}>{value}</option>)}</select><select value={collectionRarity} onChange={event => setCollectionRarity(event.target.value)}>{['All rarities', 'common', 'uncommon', 'rare', 'mythic'].map(value => <option key={value}>{value}</option>)}</select><select value={sort} onChange={event => setSort(event.target.value)}><option value="name">Name A–Z</option><option value="recent">Recently added</option><option value="value">Highest value</option><option value="set">Set</option></select></div></details></div>
          <div className="display-mode-row"><button className={`bulk-open-button ${collectionUnlinkedOnly ? 'active' : ''}`} aria-pressed={collectionUnlinkedOnly} onClick={() => { setCollectionUnlinkedOnly(value => !value); setMarkedCollection(new Set()); }}>Unlinked only</button><button className={`bulk-open-button ${collectionSelecting ? 'active' : ''}`} disabled={!filteredCollection.length} onClick={() => { setCollectionSelecting(value => !value); setMarkedCollection(new Set()); }}>Select cards</button><DisplayModeSwitch mode={displayMode} onChange={setDisplayMode} /></div>
          {collectionSelecting && <div className="selection-actions"><strong>{markedCollection.size} selected</strong><button onClick={() => setMarkedCollection(new Set(filteredCollection.map(item => item.id)))}>Select visible</button><button onClick={() => setMarkedCollection(new Set())}>Clear</button><button className="selection-primary" disabled={!markedCollection.size} onClick={() => setAssignOpen(true)}><Layers3 size={15} /> Add to deck</button><button disabled={!markedCollection.size} onClick={() => setBulkOpen(true)}>Edit</button><button className="selection-danger" disabled={!markedCollection.size} onClick={() => void removeMarkedCollectionCopies()}><Trash2 size={15} /> Remove 1 free copy each</button><button onClick={() => { setCollectionSelecting(false); setMarkedCollection(new Set()); }}>Done</button></div>}
          <div className="list-heading"><span>{filteredCollection.length} {filteredCollection.length === 1 ? 'entry' : 'entries'}</span><span>{money(collectionValue(filteredCollection, cardMap, price))} in view</span></div>
          {filteredCollection.length ? <div className={grid ? 'art-grid' : 'card-list'}>{filteredCollection.map(item => {
            const card = cardMap.get(item.cardId);
            const change = card ? changeFromPurchase(card, item) : undefined;
            const valueChange = change === undefined ? undefined : Math.round(change);
            return card && <div key={item.id} className={`collection-card collection-entry ${grid ? 'grid-card' : ''} ${collectionSelecting ? 'is-selectable' : ''} ${markedCollection.has(item.id) ? 'is-marked' : ''}`} onPointerDown={event => startCardHold('collection', item.id, event)} onPointerMove={moveCardHold} onPointerUp={endCardHold} onPointerCancel={endCardHold} onPointerLeave={endCardHold} onClickCapture={event => captureCardClick('collection', item.id, event)} onContextMenu={event => event.preventDefault()}>
              <button className="card-image-button" onClick={() => openCard(card, { kind: 'collection', id: item.id })}><Artwork card={card} finish={item.finish} />{markedCollection.has(item.id) && <span className="selection-mark" aria-hidden="true"><img src="/favicon.svg" alt="" /></span>}</button>
              <div className="collection-card-info">
                <div className="card-copy" onClick={() => openCard(card, { kind: 'collection', id: item.id })} role="button" tabIndex={0} onKeyDown={event => event.key === 'Enter' && openCard(card, { kind: 'collection', id: item.id })}><strong>{card.name}</strong><span><SetSymbol set={card.set} rarity={card.rarity} /> {card.set_name} <i>·</i> {setLabel(card)}</span><div className="tag-line"><span className="small-tag">{item.finish}</span><span className="small-tag">{item.condition}</span><span className="collection-inline-price">{unitPrice(card, item.finish)}</span>{valueChange !== undefined && <span className={`collection-change-tag ${valueChange > 0 ? 'up' : valueChange < 0 ? 'down' : 'flat'}`} title={item.purchasePriceSource === 'market' ? 'Change since this card was added' : 'Change from the price you paid'}>{valueChange > 0 ? '+' : ''}{valueChange}%</span>}<span className="small-tag location-tag">{item.location}</span></div></div>
              </div>
              <div className="collection-card-end"><div className="quantity"><button onClick={() => void updateQty(item, -1)} aria-label="Decrease quantity"><Minus size={14} /></button><b>{item.quantity}</b><button onClick={() => void updateQty(item, 1)} aria-label="Increase quantity"><Plus size={14} /></button></div></div>
            </div>;
          })}</div> : <Empty icon={Archive} title={collection.length ? 'No cards match' : 'No cards yet'} text={collection.length ? 'Try a different search or filter.' : 'Find a card and add the exact printing to start your collection.'} action={<button className="button primary" onClick={() => go('search')}><Plus size={16} /> Find cards</button>} />}
        </>}

        {view === 'search' && <>
          <form className="discover-search" onSubmit={event => { event.preventDefault(); void runSearch(); }}><Search size={22} /><input value={searchText} onChange={event => setSearchText(event.target.value)} placeholder="Search a card name or use Scryfall syntax..." /><button type="submit">Search <ArrowRight size={17} /></button></form>
          <details className="workspace-disclosure discover-filters"><summary><SlidersHorizontal size={15} /> Search options {[typeFilter, searchColor, searchRarity, searchSet, printsMode].filter(Boolean).length || ''} <ChevronDown size={14} /></summary><div className="discovery-tools"><div className="quick-searches"><span>Try</span>{['Sol Ring', 't:dragon', 't:token', 'c:ub draw', 'set:mh3'].map(query => <button key={query} onClick={() => setSearchText(query)}>{query}</button>)}</div><label className="switch-label"><input type="checkbox" checked={printsMode} onChange={event => setPrintsMode(event.target.checked)} /><span className="switch-track" /> Show all printings</label></div>
          <div className="advanced-search"><select value={typeFilter} onChange={event => setTypeFilter(event.target.value)}><option value="">Any type</option>{['creature', 'instant', 'sorcery', 'artifact', 'enchantment', 'planeswalker', 'land', 'token'].map(value => <option key={value}>{value}</option>)}</select><select value={searchColor} onChange={event => setSearchColor(event.target.value)}><option value="">Any color</option>{['w', 'u', 'b', 'r', 'g'].map(value => <option key={value} value={value}>{value.toUpperCase()}</option>)}</select><select value={searchRarity} onChange={event => setSearchRarity(event.target.value)}><option value="">Any rarity</option>{['common', 'uncommon', 'rare', 'mythic'].map(value => <option key={value}>{value}</option>)}</select><input value={searchSet} onChange={event => setSearchSet(event.target.value)} placeholder="Set name or code" /><button onClick={event => { event.currentTarget.closest('details')?.removeAttribute('open'); void runSearch(); }}>Apply filters</button></div></details>
          <div className="display-mode-row"><DisplayModeSwitch mode={displayMode} onChange={setDisplayMode} /></div>
          <div className="list-heading"><span>{searchLoading && !searchResults.length ? 'Searching...' : searchPage?.total_cards ? `${searchPage.total_cards.toLocaleString()} matches` : searchResults.length ? `${searchResults.length} cards` : 'Search results'}</span><span>{searchPage?.offline ? 'Bundled card catalog · one printing per card' : 'Results from Scryfall'}</span></div>
          {searchError && <div className="notice error">{searchError}</div>}
          {searchResults.length ? <div className="discovery-grid">{searchResults.map(card => <div className="discovery-card" key={card.id}>
            <button className="discovery-card-art" onClick={() => openCard(card)} aria-label={`View ${card.name}`}><Artwork card={card} /></button>
            <div className="discovery-card-body"><div className="discovery-card-title"><button onClick={() => openCard(card)}>{card.name}</button><ManaCost card={card} /></div><span>{card.set_name} · {card.rarity}</span><div className="discovery-card-bottom"><div className="discovery-card-actions"><button onClick={() => openCard(card)}>View card</button><button className="discovery-add" onClick={() => setDiscoveryAddCard(card)}><Plus size={15} /> Add card</button></div><b>{unitPrice(card)}</b></div></div>
          </div>)}</div> : !searchLoading && !searchError && <Empty icon={Search} title={searchText.trim() ? "No matching cards" : "Search cards"} text={searchText.trim() ? "Try more of the name or press Search for a full catalog search." : "Start typing a card name or Scryfall query."} />}
          {nextPage && <div className="load-more"><button className="button outline" disabled={searchLoading} onClick={() => void runSearch(searchQuery, true, nextPage)}>{searchLoading ? 'Loading...' : 'Load more cards'} <ChevronDown size={17} /></button></div>}
        </>}

        {view === 'decks' && (!selectedDeck ? <>
          <div className="page-intro workspace-actions"><div className="page-actions"><button className="button outline" onClick={() => openImport('new-deck')}><Upload size={17} /> Import list</button><button className="button primary" onClick={() => setDeckCreateOpen(true)}><Plus size={18} /> New deck</button></div></div>
          {decks.length ? <div className="deck-grid">{shownDecks.map(deck => { const commander = cardMap.get(deckItems.find(item => item.deckId === deck.id && item.board === 'commander')?.cardId || ''); return <div key={deck.id} data-deck-id={deck.id} className={`deck-reorder-item ${draggingDeckId === deck.id ? 'is-dragging' : ''}`}><button className="deck-tile deck-summary-tile" onClick={() => { if (suppressDeckClick.current?.id === deck.id && Date.now() < suppressDeckClick.current.until) { suppressDeckClick.current = null; return; } openDeck(deck.id); }} onPointerDown={event => startDeckPointer(event, deck.id)} onPointerMove={moveDeckPointer} onPointerUp={event => endDeckPointer(event)} onPointerCancel={event => endDeckPointer(event, true)} onTouchStart={event => startDeckTouch(event, deck.id)} onContextMenu={event => event.preventDefault()}>{commander && <Artwork card={commander} plain />}<div className="deck-tile-content">{commander && <span className="deck-tile-identity"><span>{colorIdentityName(commander.color_identity)}</span><span className="deck-tile-pips">{orderedColorIdentity(commander.color_identity, commander.mana_cost || commander.card_faces?.[0]?.mana_cost).map(color => <img key={color} src={`/mana/${color}.svg`} alt={color} />)}</span></span>}<div><h3>{deck.name}</h3>{deck.description && <p>{deck.description}</p>}</div><ArrowRight size={20} /></div></button><span className="deck-drag-handle" aria-hidden="true"><GripVertical size={20} /></span></div>; })}</div> : <Empty icon={Layers3} title="No decks yet" text="Create a deck or import a decklist." />}
        </> : <>
          <div className="deck-back"><button onClick={() => setSelectedDeckId(null)}><ArrowLeft size={16} /> All decks</button></div>
          <div className="deck-hero">
            <Artwork card={commanderCard || cardMap.get(selectedItems[0]?.cardId || '')} plain />
            <button className="deck-hero-settings" aria-label="Edit deck settings" title="Edit deck settings" onClick={() => setDeckEditOpen(true)}><Settings2 size={20} /></button>
            <div className="deck-hero-content">
              <div className="deck-format">{selectedDeck.format} · {selectedDeck.assembled ? 'Assembled' : 'Deck idea'}</div>
              <h1>{selectedDeck.name}</h1>
              {selectedDeck.description && <p>{selectedDeck.description}</p>}
              <div className="deck-meta"><span>{deckCount(selectedItems)} cards</span><span>{money(selectedItems.reduce((sum, item) => sum + item.quantity * price(cardMap.get(item.cardId), item.finish), 0))} estimated</span><span>{Math.round(selectedItems.filter(item => item.board === 'main' || item.board === 'commander').reduce((sum, item) => { const card = cardMap.get(item.cardId); return card ? sum + Math.min(item.quantity, availableCount(card, selectedDeck.id, collection, cardMap, decks, deckItems)) : sum; }, 0) / Math.max(1, deckCount(selectedItems)) * 100)}% available</span></div>
              <details className="workspace-disclosure deck-hero-commander" key={selectedDeck.id}><summary><span>{commanderCard?.name || 'Set commander'}</span><ChevronDown size={14} /></summary><div className="deck-hero-commander-controls"><button className="button ghost-light" onClick={event => { event.currentTarget.closest('details')?.removeAttribute('open'); setChooseCommanderMode(value => !value); setDeckSelecting(false); setMarkedDeck(new Set()); setDeckTab('cards'); setDeckBoard('main'); setMissingOnly(false); }}><Sparkles size={15} /> {chooseCommanderMode ? 'Cancel selection' : 'Choose from list'}</button><button className="button ghost-light" onClick={() => openDeckPicker(selectedDeck.id, 'commander')}><Plus size={15} /> Find commander</button></div></details>
            </div>
            <div className="deck-hero-actions"><button className="button ghost-light" onClick={() => openImport(selectedDeck.id)}><Upload size={16} /> Import</button><button className="button primary" onClick={() => openDeckPicker(selectedDeck.id)}><Plus size={16} /> Add cards</button></div>
          </div>
          <div className="deck-action-bar"><button className="button outline" disabled={!selectedItems.length} onClick={() => setCollectionPicker({ deckId: selectedDeck.id })}><Archive size={16} /> Add owned cards</button><details className="workspace-disclosure deck-exports"><summary><Download size={15} /> Export <ChevronDown size={14} /></summary><div><button className="button outline" onClick={() => exportDeck(selectedDeck)}>Decklist</button><button className="button outline" onClick={() => exportMissing(selectedDeck)}>Missing cards</button></div></details></div>
          {deckTab === 'cards' && <>
            {chooseCommanderMode && <div className="commander-choice-note">Tap a card in the list to make it your commander. <button className="text-button" onClick={() => setChooseCommanderMode(false)}>Cancel</button></div>}<div className="deck-search-field"><Search size={16} /><input value={deckQuery} onChange={event => setDeckQuery(event.target.value)} placeholder="Search this deck by name or set…" /></div><div className="display-mode-row deck-display-mode-row"><select className="deck-sort-select" aria-label="Sort deck cards" value={deckSort} onChange={event => setDeckSort(event.target.value as typeof deckSort)}><option value="name">Name A–Z</option><option value="recent">Recently added</option><option value="value">Highest value</option><option value="set">Set</option></select><button className={`bulk-open-button ${missingOnly ? 'active' : ''}`} aria-pressed={missingOnly} onClick={() => setMissingOnly(value => !value)}>Missing only</button><button className={`bulk-open-button ${deckSelecting ? 'active' : ''}`} aria-pressed={deckSelecting} onClick={() => { setDeckSelecting(value => !value); setMarkedDeck(new Set()); setChooseCommanderMode(false); }}>Select cards</button><button className={`bulk-open-button ${deckListOrder === 'alphabetical' ? 'active' : ''}`} aria-pressed={deckListOrder === 'alphabetical'} onClick={() => setDeckListOrder(value => value === 'categories' ? 'alphabetical' : 'categories')}>{deckListOrder === 'categories' ? 'A–Z list' : 'Categories'}</button><DisplayModeSwitch mode={displayMode === 'grid' ? 'art' : displayMode} onChange={setDisplayMode} showGrid={false} /></div>
            {deckSelecting && <div className="selection-actions"><strong>{markedDeck.size} selected</strong><button onClick={() => setMarkedDeck(new Set(visibleBoardItems.map(item => item.id)))}>Select visible</button><button onClick={() => setMarkedDeck(new Set())}>Clear</button><button className="selection-danger" disabled={!markedDeck.size} onClick={() => void removeMarkedDeckCards()}><Trash2 size={15} /> Remove from deck</button><button onClick={() => { setDeckSelecting(false); setMarkedDeck(new Set()); }}>Done</button></div>}
            <div className="board-tabs">{(['main', 'sideboard', 'tokens'] as const).map(board => <button className={deckBoard === board ? 'active' : ''} key={board} onClick={() => setDeckBoard(board)}>{board === 'main' ? 'Main deck' : board === 'sideboard' ? 'Sideboard' : 'Tokens'}<span>{selectedItems.filter(item => board === 'main' ? item.board === 'main' || item.board === 'commander' : board === 'tokens' ? item.board === 'tokens' : item.board === 'sideboard' || item.board === 'maybeboard').reduce((sum, item) => sum + item.quantity, 0)}</span></button>)}</div>
            {groupedBoardItems.length ? deckListOrder === 'alphabetical' ? <div className="card-list deck-card-list">{alphabeticalBoardItems.map(renderDeckRow)}</div> : <div className="deck-sections">{groupedBoardItems.map(group => <section className="deck-category" key={group.category}><div className="deck-category-heading"><h3>{group.category}</h3><span>{group.items.reduce((sum, item) => sum + item.quantity, 0)}</span></div><div className="card-list deck-card-list">{group.items.map(renderDeckRow)}</div></section>)}</div> : <Empty icon={BookOpen} title={missingOnly && boardItems.length ? 'All cards available' : 'No cards in this section'} text={missingOnly && boardItems.length ? 'Turn off Missing only to see every card.' : 'Add cards to begin building your deck.'} action={!boardItems.length ? <button className="button primary" onClick={() => openDeckPicker(selectedDeck.id, deckBoard)}><Plus size={16} /> Add cards</button> : undefined} />}
          </>}
          {deckTab === 'analysis' && <DeckAnalysis items={selectedItems} cardMap={cardMap} collection={collection} />}
          {deckTab === 'test' && <div className="playtest"><div className="playtest-head"><div><h2>Opening hand</h2><p>Shuffle your main deck and draw seven cards.</p></div><button className="button primary" onClick={() => setHand(drawHand(selectedItems, cardMap))}><Shuffle size={17} /> {hand.length ? 'Draw again' : 'Draw hand'}</button></div>{hand.length ? <div className="hand-grid">{hand.map((card, index) => <button key={`${card.id}-${index}`} onClick={() => openCard(card)}><img src={fullImage(card)} alt={card.name} /><span>{card.name}</span></button>)}</div> : <Empty icon={Shuffle} title="The next hand is yours" text="Draw a sample opening hand from your main deck." />}</div>}
          <div className="deck-management"><span>Deck actions</span><div><button onClick={() => void duplicateDeck(selectedDeck)}><Copy size={15} /> Duplicate</button><button className="danger-text" onClick={() => { if (confirm(`Delete ${selectedDeck.name}?`)) { void db.transaction('rw', db.decks, db.deckItems, async () => { await db.deckItems.where('deckId').equals(selectedDeck.id).delete(); await db.decks.delete(selectedDeck.id); }); setSelectedDeckId(null); } }}><Trash2 size={15} /> Delete</button></div></div>
        </>)}

        {view === 'insights' && <Insights collection={collection} cardMap={cardMap} decks={decks} />}

        {view === 'settings' && <>
          
          <div className="settings-grid"><PricingSettings /><section className="settings-card scanner-index-settings">
            <h3>Scanner index</h3>
            <p>Checks Scryfall weekly when WUBRG is open and online.</p>
            <p>Last updated: {scannerIndex.updated ? new Date(scannerIndex.updated).toLocaleDateString() : 'Unavailable'}</p>
            <button className="button outline" disabled={scannerIndex.running} onClick={scannerIndex.update}>Update now</button>
            {scannerIndex.running && <progress aria-label="Scanner index update progress" />}
            {scannerIndex.message && <p role="status">{scannerIndex.message}</p>}
          </section><section className="settings-card accent-settings"><div className="settings-icon"><Sparkles size={21} /></div><h3>Choose your accent</h3><p>Give WUBRG the finishing touch you like. Your choice stays on this device.</p><div className="accent-options">{accentChoices.map(choice => <button key={choice.id} type="button" className={`accent-option ${accent === choice.id ? 'selected' : ''}`} aria-pressed={accent === choice.id} onClick={() => setAccent(choice.id)}><span className={`accent-swatch ${choice.id}`} /><span><strong>{choice.name}</strong><small>{choice.description}</small></span>{accent === choice.id && <Check size={16} />}</button>)}</div></section><section className="settings-card"><div className="settings-icon"><Download size={21} /></div><h3>Export your data</h3><p>Take a complete JSON backup or a spreadsheet-ready collection CSV.</p><div className="settings-actions"><button className="button outline" onClick={() => void exportBackup()}>Download backup</button><button className="button outline" onClick={exportCollectionCsv}>Export CSV</button></div></section><section className="settings-card"><div className="settings-icon"><Upload size={21} /></div><h3>Bring data in</h3><p>Import card lists, collection CSVs, or restore a WUBRG backup.</p><div className="settings-actions"><button className="button outline" onClick={() => openImport()}>Import cards</button><label className="button outline file-button">Restore backup<input type="file" accept=".json,application/json" onChange={event => { const file = event.target.files?.[0]; if (file) void restoreBackup(file); event.target.value = ''; }} /></label></div></section><section className="settings-card"><div className="settings-icon"><ArrowDownToLine size={21} /></div><h3>Refresh card prices</h3><p>Saved prices refresh weekly when WUBRG is open and online.</p><div className="settings-actions"><button className="button outline" disabled={priceRefresh.refreshing || !cards.length} onClick={() => void priceRefresh.refresh(true)}>{priceRefresh.refreshing ? 'Refreshing...' : 'Refresh prices'}</button></div><p>Last refreshed {priceRefresh.lastRefreshed ? new Date(priceRefresh.lastRefreshed).toLocaleString() : '—'}</p><p role="status">{priceRefresh.status}</p></section><section className="settings-card"><div className="settings-icon"><ShieldCheck size={21} /></div><h3>Private by design</h3><p>Your collection and decks live in this browser’s local database. Export a backup before clearing browser data or moving computers.</p><div className="data-note"><span className="status-dot" /> Local IndexedDB · {cards.length} cached cards</div></section></div>

          <div className="attribution">Card data, imagery, and mana symbols from <a href="https://scryfall.com" target="_blank" rel="noreferrer">Scryfall</a>. Magic: The Gathering belongs to Wizards of the Coast. WUBRG is an unofficial fan application.</div>
        </>}
      </main>
    </div>
    {detailCard && (editItem || viewerAdvanced
      ? <CardDetail card={detailCard} browseCards={viewerCards} collection={collection} cardMap={cardMap} decks={decks} editItem={editItem} onClose={() => { setDetailCard(null); setEditItem(null); setViewerAdvanced(false); }} onSaved={() => flash('Collection updated')} onDeckAdded={() => flash('Added to deck')} />
      : <CardViewer card={detailCard} cards={viewerCards} activeIndex={viewerIndex} finishes={viewerFinishes} collection={collection} collectionItem={viewerSources[viewerIndex]?.kind === 'collection' ? collection.find(item => item.id === viewerSources[viewerIndex]?.id) : undefined} cardMap={cardMap} decks={decks} deckItems={deckItems} onSelect={index => { setViewerIndex(index); setDetailCard(viewerCards[index]); }} onChangePrinting={changeViewerPrinting} onClose={() => setDetailCard(null)} onAdvanced={() => setViewerAdvanced(true)} onNotice={flash} />)}
    {scannerOpen && <div className="scanner-overlay"><Scanner paused={Boolean(discoveryAddCard)} onExit={() => { setScannerOpen(false); setScanAdd(false); }} onCard={card => { setScanAdd(true); setDiscoveryAddCard(card); }} /></div>}
    {discoveryAddCard && <DiscoveryAddDialog card={discoveryAddCard} startWithPrintings={scanAdd} decks={scanAdd ? decks : undefined} scanTargets={scanAdd ? { collection: scanToCollection, deckId: decks.some(deck => deck.id === scanDeckId) ? scanDeckId : '', board: scanBoard, onCollectionChange: setScanToCollection, onDeckChange: setScanDeckId, onBoardChange: setScanBoard } : undefined} onClose={() => { setDiscoveryAddCard(null); setScanAdd(false); }} onAdded={message => { setDiscoveryAddCard(null); setScanAdd(false); flash(message); }} />}
    {deckCreateOpen && <DeckEditor onClose={() => setDeckCreateOpen(false)} onSaved={id => { setDeckCreateOpen(false); openDeck(id); flash('Deck created'); }} />}
    {deckEditOpen && selectedDeck && <DeckEditor key={selectedDeck.id} deck={selectedDeck} onClose={() => setDeckEditOpen(false)} onSaved={() => { setDeckEditOpen(false); flash('Deck settings saved'); }} />}
    {pickerDeckId && <CardPicker deckId={pickerDeckId} initialBoard={pickerBoard} onClose={() => setPickerDeckId(null)} onAdded={() => flash(pickerBoard === 'commander' ? 'Commander chosen' : 'Card added to deck')} />}
    {importOpen && <ImportDialog decks={decks} initialDestination={importDestination} onClose={() => setImportOpen(false)} onImported={(message, createdDeckId) => { setImportOpen(false); if (createdDeckId) openDeck(createdDeckId); flash(message); }} />}
    {collectionPicker && decks.find(deck => deck.id === collectionPicker.deckId) && <DeckCollectionDialog deck={decks.find(deck => deck.id === collectionPicker.deckId)!} items={deckItems.filter(item => item.deckId === collectionPicker.deckId)} allItems={deckItems} decks={decks} collection={collection} cardMap={cardMap} initialItemId={collectionPicker.itemId} onClose={() => setCollectionPicker(null)} onAdded={copies => { setCollectionPicker(null); flash(`${copies} ${copies === 1 ? 'copy' : 'copies'} added to collection`); }} onLinked={() => { setCollectionPicker(null); flash('Owned copy linked to deck'); }} />}
    {bulkOpen && <CollectionBulkDialog items={bulkCollectionItems} initialSelectedIds={[...markedCollection]} cardMap={cardMap} onClose={() => setBulkOpen(false)} onSaved={flash} />}
    {assignOpen && <CollectionAssignDialog items={collection.filter(item => markedCollection.has(item.id))} cardMap={cardMap} deckItems={deckItems} decks={decks} onClose={() => setAssignOpen(false)} onAssigned={result => { setAssignOpen(false); setMarkedCollection(new Set()); setCollectionSelecting(false); flash(`${result.copies} ${result.copies === 1 ? 'copy' : 'copies'} assigned to deck`); if (result.created) openDeck(result.deckId); }} />}
    {toast && <div className="toast"><Check size={17} />{toast}</div>}
    {moreOpen && <div className="mobile-more-sheet"><button onClick={openLifeCounter}><Heart size={19} /> Life counter</button><button onClick={() => go('insights')}><BarChart3 size={19} /> Insights</button><button onClick={() => go('settings')}><Settings2 size={19} /> Settings</button></div>}
    <nav className="mobile-nav">{nav.slice(0, 4).map(item => <button key={item.id} className={view === item.id ? 'active' : ''} onClick={() => go(item.id)}><item.icon size={20} /><span>{item.label}</span></button>)}<button className={view === 'insights' || view === 'settings' ? 'active' : ''} aria-expanded={moreOpen} onClick={openMobileMore}><MoreHorizontal size={20} /><span>More</span></button></nav>
  </div>;
}

function CardDetail({ card, browseCards, collection, cardMap, decks, editItem, onClose, onSaved, onDeckAdded }: { card: Card; browseCards: Card[]; collection: CollectionItem[]; cardMap: Map<string, Card>; decks: Deck[]; editItem: CollectionItem | null; onClose: () => void; onSaved: () => void; onDeckAdded: () => void }) {
  const { unitPrice, preferences } = usePricing();
  const purchaseCurrency = editItem?.purchasePrice === undefined ? preferences.currency : editItem.purchaseCurrency ?? 'EUR';
  const [tab, setTab] = useState<'details' | 'printings'>('details');
  const [printings, setPrintings] = useState<Card[]>([]);
  const [loadingPrints, setLoadingPrints] = useState(false);
  const [selected, setSelected] = useState<Card>(card);
  const [expanded, setExpanded] = useState(Boolean(editItem));
  const touchStart = useRef<number | null>(null);
  const dismissTouch = useRef<number | null>(null);
  const [imageFailed, setImageFailed] = useState(false);
  useEffect(() => setImageFailed(false), [selected.id]);
  const [quantity, setQuantity] = useState(editItem?.quantity || 1);
  const [finish, setFinish] = useState<Finish>(editItem?.finish || 'nonfoil');
  const [condition, setCondition] = useState(editItem?.condition || 'Near Mint');
  const [language, setLanguage] = useState(editItem?.language || 'English');
  const [location, setLocation] = useState(editItem?.location || 'Collection');
  const [note, setNote] = useState(editItem?.note || '');
  const [purchasePrice, setPurchasePrice] = useState(editItem?.purchasePrice?.toString() || '');
  const [deckId, setDeckId] = useState(() => decks.find(deck => deck.id === localStorage.getItem('wubrg-last-deck'))?.id || decks[0]?.id || '');
  const [board, setBoard] = useState<Board>('main');
  useEffect(() => { if (deckId) localStorage.setItem('wubrg-last-deck', deckId); }, [deckId]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const owned = ownedCount(selected, collection, cardMap);
  const browseIndex = Math.max(0, browseCards.findIndex(item => item.id === selected.id));
  const adjacent = (offset: number) => browseCards.length > 1 ? browseCards[(browseIndex + offset + browseCards.length) % browseCards.length] : undefined;
  function browse(offset: number) {
    const next = adjacent(offset); if (!next) return;
    setSelected(next); setTab('details'); setPrintings([]); setImageFailed(false);
  }
  async function showPrintings() {
    setTab('printings'); if (printings.length) return;
    setLoadingPrints(true); setError('');
    try { setPrintings(await fetchPrintings(selected)); } catch (issue) { setError(issue instanceof Error ? issue.message : 'Could not load printings'); }
    finally { setLoadingPrints(false); }
  }
  async function save() {
    if (quantity < 1) { setError('Quantity must be at least 1'); return; }
    setSaving(true); setError('');
    try {
      const details = { quantity, finish, condition, language, location: location.trim() || 'Collection', note, purchasePrice: purchasePrice ? Number(purchasePrice) : undefined, purchaseCurrency: purchasePrice ? purchaseCurrency : undefined, purchasePriceSource: purchasePrice ? (editItem?.purchasePrice === Number(purchasePrice) ? editItem.purchasePriceSource : 'manual') : undefined };
      if (editItem) { await setCollectionQuantity(editItem.id, quantity); await replaceCollectionPrinting(editItem.id, selected); await db.collection.update(editItem.id, details); }
      else await addCollectionItem(selected, details);
      onSaved(); onClose();
    } catch (issue) { setError(issue instanceof Error ? issue.message : 'Could not save card'); }
    finally { setSaving(false); }
  }
  async function addToDeck() {
    if (!deckId) return;
    setSaving(true);
    try { if (editItem) await addOwnedCopyToDeck(editItem.id, deckId, board); else if (board === 'commander') await setDeckCommander(deckId, selected); else await addDeckItem(selected, deckId, board, quantity); onDeckAdded(); onClose(); }
    catch (issue) { setError(issue instanceof Error ? issue.message : 'Could not add card'); }
    finally { setSaving(false); }
  }
  return <div className="modal-backdrop card-viewer-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}><div className={`detail-modal card-viewer ${expanded ? 'viewer-expanded' : 'viewer-compact'}`} role="dialog" aria-modal="true" aria-label={selected.name}><div className="detail-dismiss-handle" onTouchStart={event => { dismissTouch.current = event.touches[0]?.clientY ?? null; }} onTouchEnd={event => { if (dismissTouch.current !== null && event.changedTouches[0].clientY - dismissTouch.current > 70) onClose(); dismissTouch.current = null; }}><span className="sheet-drag-indicator" /></div><div className="detail-art" onTouchStart={event => { touchStart.current = event.touches[0]?.clientX ?? null; }} onTouchEnd={event => { if (touchStart.current === null) return; const delta = event.changedTouches[0].clientX - touchStart.current; if (Math.abs(delta) > 45) browse(delta < 0 ? 1 : -1); touchStart.current = null; }}>{adjacent(-1) && <button className="card-peek card-peek-left" onClick={() => browse(-1)} aria-label="Previous card"><img src={fullImage(adjacent(-1))} alt="" /></button>}<div className="viewer-current">{fullImage(selected) && !imageFailed ? <img src={fullImage(selected)} alt={selected.name} onError={() => setImageFailed(true)} /> : <Artwork card={selected} className="detail-fallback" />}</div>{adjacent(1) && <button className="card-peek card-peek-right" onClick={() => browse(1)} aria-label="Next card"><img src={fullImage(adjacent(1))} alt="" /></button>}<button className="viewer-arrow viewer-arrow-left" onClick={() => browse(-1)} aria-label="Previous card"><ArrowLeft size={20} /></button><button className="viewer-arrow viewer-arrow-right" onClick={() => browse(1)} aria-label="Next card"><ArrowRight size={20} /></button><div className="viewer-caption"><strong>{selected.name}</strong><span>{selected.set_name}</span><b className="card-unit-price">{unitPrice(selected, finish)}</b><button onClick={() => setExpanded(value => !value)}>{expanded ? 'Back to card' : 'Details & actions'}</button></div></div><div className="detail-panel"><div className="eyebrow muted">{selected.set_name} · {setLabel(selected)}</div><h2>{selected.name}</h2><div className="detail-sub"><span className="detail-type">{selected.type_line}</span><div className="detail-identity"><span>{colorIdentityName(selected.color_identity)}</span><ManaPips card={selected} /></div></div><div className="detail-tabs"><button className={tab === 'details' ? 'active' : ''} onClick={() => setTab('details')}>Details</button><button className={tab === 'printings' ? 'active' : ''} onClick={() => void showPrintings()}>Printings</button></div>{tab === 'details' ? <><p className="oracle-text">{selected.oracle_text || selected.card_faces?.map(face => `${face.name}\n${face.oracle_text || ''}`).join('\n\n') || 'Rules text needs live Scryfall data.'}</p><div className="detail-data"><div><span>Rarity</span><strong>{selected.rarity}</strong></div><div><span>Set</span><strong>{selected.set_name}</strong></div><div><span>Owned</span><strong>{owned}</strong></div></div></> : <div className="printing-list">{loadingPrints ? <p>Loading printings...</p> : printings.map(print => <button className={print.id === selected.id ? 'selected' : ''} key={print.id} onClick={() => { setSelected(print); setTab('details'); }}><Artwork card={print} /><span><strong>{print.set_name}</strong><small>{setLabel(print)} · {print.lang}</small></span><b>{unitPrice(print)}</b></button>)}</div>}
          <div className="detail-form"><div className="detail-form-title">{editItem ? 'Edit your copy' : 'Add to collection'}</div><div className="form-grid"><label>Quantity<input type="number" min="1" value={quantity} onChange={event => setQuantity(Number(event.target.value))} /></label><label>Finish<select value={finish} onChange={event => setFinish(event.target.value as Finish)}><option value="nonfoil">Nonfoil</option><option value="foil">Foil</option><option value="etched">Etched</option></select></label><label>Condition<select value={condition} onChange={event => setCondition(event.target.value)}>{['Near Mint', 'Lightly Played', 'Moderately Played', 'Heavily Played', 'Damaged'].map(value => <option key={value}>{value}</option>)}</select></label><label>Language<input value={language} onChange={event => setLanguage(event.target.value)} /></label><label>Location<input value={location} onChange={event => setLocation(event.target.value)} placeholder="Binder, box, shelf..." /></label><label>Paid per copy ({purchaseCurrency})<input type="number" min="0" step="0.01" value={purchasePrice} onChange={event => setPurchasePrice(event.target.value)} placeholder="Optional" /></label></div><label className="wide-label">Note<input value={note} onChange={event => setNote(event.target.value)} placeholder="Optional note" /></label>{error && <div className="notice error">{error}</div>}<button className="button primary wide" disabled={saving} onClick={() => void save()}><Plus size={17} /> {editItem ? 'Save changes' : `Add ${quantity} to collection`}</button>{!editItem && decks.length > 0 && <div className="add-deck-line"><select value={deckId} onChange={event => setDeckId(event.target.value)}>{decks.map(deck => <option key={deck.id} value={deck.id}>{deck.name}</option>)}</select><select value={board} onChange={event => setBoard(event.target.value as Board)}>{(Object.keys(labelBoard) as Board[]).map(value => <option key={value} value={value}>{labelBoard[value]}</option>)}</select><button onClick={() => void addToDeck()} disabled={saving}>Add to deck</button></div>}</div></div></div></div>;
}

function DeckEditor({ deck, onClose, onSaved }: { deck?: Deck; onClose: () => void; onSaved: (id: string) => void }) {
  const [name, setName] = useState(deck?.name || '');
  const [format, setFormat] = useState(deck?.format || 'Commander');
  const [description, setDescription] = useState(deck?.description || '');
  const [assembled, setAssembled] = useState(deck?.assembled || false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  async function save() {
    if (!name.trim() || saving) return;
    setSaving(true); setError('');
    try {
      const updatedAt = Date.now();
      if (deck) {
        await db.decks.update(deck.id, { name: name.trim(), format, description: description.trim(), assembled, updatedAt });
        onSaved(deck.id);
      } else {
        const id = crypto.randomUUID();
        await db.decks.add({ id, name: name.trim(), format, description: description.trim(), assembled: false, createdAt: updatedAt, updatedAt });
        onSaved(id);
      }
    } catch (issue) { setError(issue instanceof Error ? issue.message : 'Could not save deck'); }
    finally { setSaving(false); }
  }
  return <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !saving) onClose(); }}><div className="small-modal deck-editor" role="dialog" aria-modal="true" aria-label={deck ? 'Edit deck settings' : 'Create a deck'}><button className="modal-close" aria-label="Close" disabled={saving} onClick={onClose}><X size={20} /></button><div className="modal-icon">{deck ? <Settings2 size={24} /> : <Layers3 size={24} />}</div><h2>{deck ? 'Edit deck' : 'Create a deck'}</h2><p>{deck ? 'Update how this deck is named and tracked.' : 'Give your idea a name. You can build it card by card.'}</p><label>Deck name<input autoFocus value={name} onChange={event => setName(event.target.value)} onKeyDown={event => event.key === 'Enter' && void save()} placeholder="e.g. Five-color legends" /></label><label>Format<select value={format} onChange={event => setFormat(event.target.value)}>{[...new Set([format, 'Commander', 'Standard', 'Modern', 'Pioneer', 'Legacy', 'Vintage', 'Pauper', 'Brawl', 'Limited', 'Casual'])].map(value => <option key={value}>{value}</option>)}</select></label><label>Description<textarea value={description} onChange={event => setDescription(event.target.value)} placeholder="What is this deck about?" rows={3} /></label>{deck && <label className="deck-editor-assembled"><input type="checkbox" checked={assembled} onChange={event => setAssembled(event.target.checked)} /><span><strong>Physically assembled</strong><small>Reserve these cards when checking other decks.</small></span></label>}{error && <div className="notice error">{error}</div>}<button className="button primary wide" disabled={!name.trim() || saving} onClick={() => void save()}>{deck ? 'Save deck' : 'Create deck'} <ArrowRight size={16} /></button></div></div>;
}

function CardPicker({ deckId, initialBoard, onClose, onAdded }: { deckId: string; initialBoard: Board; onClose: () => void; onAdded: () => void }) {
  const [text, setText] = useState(''); const [results, setResults] = useState<Card[]>([]); const [loading, setLoading] = useState(false); const [error, setError] = useState(''); const [board, setBoard] = useState<Board>(initialBoard);
  const [tokensOnly, setTokensOnly] = useState(initialBoard === 'tokens');
  const [nextPage, setNextPage] = useState<string>();
  const [quantity, setQuantity] = useState(1);
  const [pairFront, setPairFront] = useState<Card | null>(null);
  const searchVersion = useRef(0);
  async function search(pageUrl?: string) {
    if (!text.trim()) return;
    const version = ++searchVersion.current;
    setLoading(true); setError('');
    try {
      const page = tokensOnly
        ? await searchTokenPrintings(tokenSearchQuery(text), pageUrl)
        : await searchCards(text.trim(), pageUrl, 'cards');
      if (version === searchVersion.current) {
        const cards = tokensOnly ? page.data.filter(isToken) : page.data;
        setResults(previous => pageUrl ? [...previous, ...cards.filter(card => !previous.some(existing => existing.id === card.id))] : cards);
        setNextPage(page.next_page);
      }
    }
    catch (issue) { if (version === searchVersion.current) setError(issue instanceof Error ? issue.message : 'Search failed'); }
    finally { if (version === searchVersion.current) setLoading(false); }
  }
  useEffect(() => {
    const version = ++searchVersion.current;
    const query = text.trim();
    if (query.length < 2) { setResults([]); setNextPage(undefined); setLoading(false); setError(''); return; }
    setResults([]); setNextPage(undefined); setLoading(true); setError('');
    const timer = window.setTimeout(async () => {
      if (version !== searchVersion.current) return;
      try {
        const page = tokensOnly ? await searchTokenPrintings(tokenSearchQuery(query)) : /(^|\s)[a-z]+:|[!<>]/i.test(query) ? await searchCards(query) : await autocompleteCards(query);
        if (version === searchVersion.current) { setResults(tokensOnly ? page.data.filter(isToken) : page.data); setNextPage(page.next_page); }
      } catch (issue) { if (version === searchVersion.current) setError(issue instanceof Error ? issue.message : 'Search failed'); }
      finally { if (version === searchVersion.current) setLoading(false); }
    }, 400);
    return () => window.clearTimeout(timer);
  }, [text, tokensOnly]);
  async function add(card: Card) { try { if (board === 'commander' && !isToken(card)) await setDeckCommander(deckId, card); else await addDeckItem(card, deckId, isToken(card) ? 'tokens' : board === 'tokens' ? 'main' : board, Number.isFinite(quantity) ? Math.max(1, Math.min(99, Math.floor(quantity))) : 1); onAdded(); if (board === 'commander' && !isToken(card)) onClose(); return true; } catch (issue) { setError(issue instanceof Error ? issue.message : 'Could not add card'); return false; } }
  return <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}><div className="picker-modal"><div className="picker-head"><div><h2>{initialBoard === 'commander' ? 'Find commander' : 'Add cards'}</h2></div><button className="modal-close-inline" onClick={onClose}><X size={21} /></button></div><form className="picker-search" onSubmit={event => { event.preventDefault(); void search(); }}><Search size={18} /><input autoFocus value={text} onChange={event => setText(event.target.value)} placeholder="Search cards or tokens..." /><button type="submit">Search</button></form><div className="picker-board">Add to <select value={board} onChange={event => setBoard(event.target.value as Board)}>{(Object.keys(labelBoard) as Board[]).map(value => <option key={value} value={value}>{labelBoard[value]}</option>)}</select><label className="picker-quantity">Qty <input aria-label="Quantity to add" type="number" min="1" max="99" value={quantity} onChange={event => setQuantity(Number(event.target.value))} /></label><button type="button" className={`bulk-open-button ${tokensOnly ? 'active' : ''}`} aria-pressed={tokensOnly} onClick={() => setTokensOnly(value => !value)}>Tokens</button></div>{error && <div className="notice error">{error} <button type="button" onClick={() => void search()}>Retry</button></div>}<div className="picker-results">{results.length ? results.map(card => <div key={card.id} className="picker-row"><Artwork card={card} /><span><strong>{card.name}</strong><small>{card.set_name} · {card.type_line}</small></span>{isToken(card) && <button className="token-pair-row-button" onClick={() => setPairFront(card)}>Pair</button>}<button onClick={() => void add(card)} aria-label={`Add ${card.name}`}><Plus size={17} /></button></div>) : <Empty icon={Search} title={loading ? 'Searching…' : text.trim().length >= 2 ? 'No matching cards' : 'Find a card'} text={loading ? 'Checking token printings' : text.trim().length >= 2 ? 'Try a shorter name, set code, or collector number.' : 'Start typing a card name or Scryfall syntax.'} />}{nextPage && <button type="button" className="picker-more-results" disabled={loading} onClick={() => void search(nextPage)}>{loading ? 'Loading…' : 'More token printings'}</button>}</div></div>{pairFront && <TokenPairPicker front={pairFront} onPair={add} onClose={() => setPairFront(null)} />}</div>;
}

function DeckAnalysis({ items, cardMap, collection }: { items: DeckItem[]; cardMap: Map<string, Card>; collection: CollectionItem[] }) {
  const main = items.filter(item => item.board === 'main' || item.board === 'commander');
  const { price, money } = usePricing();
  const curve = Array(8).fill(0) as number[]; const colors = { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 }; const types = new Map<string, number>();
  let owned = 0; let value = 0;
  for (const item of main) { const card = cardMap.get(item.cardId); if (!card) continue; curve[Math.min(7, Math.floor(card.cmc || 0))] += item.quantity; (card.color_identity.length ? card.color_identity : ['C']).forEach(color => { if (color in colors) colors[color as keyof typeof colors] += item.quantity; }); const type = ['Creature', 'Instant', 'Sorcery', 'Artifact', 'Enchantment', 'Planeswalker', 'Land'].find(word => card.type_line.includes(word)) || 'Other'; types.set(type, (types.get(type) || 0) + item.quantity); owned += Math.min(item.quantity, ownedCount(card, collection, cardMap)); value += item.quantity * price(card, item.finish); }
  const max = Math.max(...curve, 1); const total = deckCount(items);
  return <div className="analysis-grid"><div className="analysis-card"><h3>Mana curve</h3><div className="curve-chart">{curve.map((count, index) => <div key={index} className="curve-col"><span>{count || ''}</span><div style={{ height: `${Math.max(5, count / max * 130)}px` }} /><small>{index === 7 ? '7+' : index}</small></div>)}</div></div><div className="analysis-card"><h3>Color profile</h3><div className="color-profile">{Object.entries(colors).filter(([, count]) => count).map(([color, count]) => <div key={color}><img className="mana-symbol" src={`/mana/${color}.svg`} alt={color} /><div><i style={{ width: `${count / Math.max(total, 1) * 100}%` }} /></div><b>{count}</b></div>)}</div></div><div className="analysis-card"><h3>Type breakdown</h3><div className="type-breakdown">{[...types.entries()].sort((a, b) => b[1] - a[1]).map(([type, count]) => <div key={type}><span>{type}</span><div><i style={{ width: `${count / Math.max(total, 1) * 100}%` }} /></div><b>{count}</b></div>)}</div></div><div className="analysis-card analysis-highlight"><h3>{owned} of {total} cards owned</h3><div className="progress-track"><i style={{ width: `${owned / Math.max(total, 1) * 100}%` }} /></div><p>{total - owned} copies still needed · {money(value)} estimated deck value</p></div></div>;
}

function Insights({ collection, cardMap, decks }: { collection: CollectionItem[]; cardMap: Map<string, Card>; decks: Deck[] }) {
  const { price, money, market, effectiveCurrency } = usePricing();
  const bySet = new Map<string, { count: number; value: number }>(); const byColor = new Map<string, number>(); const byRarity = new Map<string, number>();
  for (const item of collection) { const card = cardMap.get(item.cardId); if (!card) continue; const set = bySet.get(card.set_name) || { count: 0, value: 0 }; set.count += item.quantity; set.value += item.quantity * price(card, item.finish); bySet.set(card.set_name, set); const color = card.color_identity.length === 0 ? 'Colorless' : card.color_identity.length > 1 ? 'Multicolor' : card.color_identity[0]; byColor.set(color, (byColor.get(color) || 0) + item.quantity); byRarity.set(card.rarity, (byRarity.get(card.rarity) || 0) + item.quantity); }
  const topSets = [...bySet.entries()].sort((a, b) => b[1].count - a[1].count).slice(0, 7);
  const total = collection.reduce((sum, item) => sum + item.quantity, 0);
  return <><div className="summary-grid"><div className="metric"><div className="metric-icon sage"><Archive size={19} /></div><span>Cards owned</span><strong>{total}</strong><small>{collection.length} printings</small></div><div className="metric"><div className="metric-icon gold"><Sparkles size={19} /></div><span>Reference value</span><strong>{money(collectionValue(collection, cardMap, price))}</strong><small>{market.name} · {effectiveCurrency}</small></div><div className="metric"><div className="metric-icon violet"><Layers3 size={19} /></div><span>Decks</span><strong>{decks.length}</strong><small>{decks.filter(deck => deck.assembled).length} assembled</small></div></div>{total ? <div className="insights-grid"><div className="insight-panel"><h3>Top sets</h3><div className="insight-bars">{topSets.map(([name, data]) => <div key={name}><div><span>{name}</span><strong>{data.count}</strong></div><div className="bar-track"><i style={{ width: `${data.count / topSets[0][1].count * 100}%` }} /></div></div>)}</div></div><div className="insight-panel"><h3>Color identity</h3><div className="color-stats">{[...byColor.entries()].sort((a, b) => b[1] - a[1]).map(([color, count]) => <div key={color}><InsightIdentity color={color} /><strong>{count}</strong></div>)}</div></div><div className="insight-panel"><h3>Rarity mix</h3><div className="color-stats">{[...byRarity.entries()].sort((a, b) => b[1] - a[1]).map(([rarity, count]) => <div key={rarity}><span><span className={`rarity-dot ${rarity}`} />{rarity}</span><strong>{count}</strong></div>)}</div></div></div> : <Empty icon={BarChart3} title="Insights grow with your collection" text="Add a few cards to see your colors, sets, and collection value come to life." />}</>;
}
