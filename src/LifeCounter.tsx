import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { App as AndroidApp } from '@capacitor/app';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { ArrowLeft, Check, ChevronDown, Heart, Minus, Plus, Search, Settings2, Swords, UserRound, X, Zap } from 'lucide-react';
import { art, fullImage, searchCommanders } from './scryfall';
import type { Card } from './types';
import './life-counter.css';

const tableScreen = registerPlugin<{ setKeepScreenOn(options: { enabled: boolean }): Promise<void> }>('TableScreen');

const storageKey = 'wubrg-life-counter';
const recentCommandersKey = 'wubrg-life-recent-commanders';
const counts = [2, 3, 4, 5];
const startingTotals = [20, 30, 40];
const hitTimeout = 5000;
const effectDuration = 470;
const effectOffsets = [0, 34, -34, 46, -46];
const lifeSparks = [[-43, -14], [-29, -37], [6, -45], [37, -28], [45, 6], [26, 36], [-6, 42], [-37, 28]];
const lifeImpacts = {
  normal: { sparks: 8, reach: 1, extraTime: 0, haptic: ImpactStyle.Light },
  heavy: { sparks: 15, reach: 1.5, extraTime: 80, haptic: ImpactStyle.Medium },
  commander: { sparks: 22, reach: 1.8, extraTime: 120, haptic: ImpactStyle.Heavy },
  'commander-heavy': { sparks: 28, reach: 2, extraTime: 150, haptic: ImpactStyle.Heavy },
};
type LifeImpact = keyof typeof lifeImpacts;
type LifeFeedback = { id: number; impact: LifeImpact; sparks: { x: number; y: number; duration: number }[]; duration: number; delay: number };
type LifeChange = { commander: boolean; delay: number };
const screenTitles = { setup: 'Table setup', reset: 'Start a new game?', quick: 'Quick Effect', player: 'Seat appearance', damage: 'Adjust Commander damage' };
const setupLabels = { players: 'Players', life: 'Starting life' };
const commanderLimit = 21;
const epitaphInterval = 60_000;
const epitaphs = [
  'Graveyard with better board presence.',
  'No Lands.',
  'Only lands.',
  'Kept a two-lander.',
  'No blocks. No regrets.',
  'Won the die roll, though.',
  'Mana open. Coffin closed.',
  'In response, yeet!',
  'Finally, no upkeep.',
  'Great hand. Wrong game.',
  'Tapped out. Permanently.',
  'Here lies my mana curve.',
  'Priority passed.',
  'Sacrificed for value.',
  'Scry 1. See the light.',
  'Wincon was theoretical.',
  'I paid the one.',
  'The stack won.',
  'Combat math is hard.',
  'On Archidekt it went well.',
  'Exile Target Player.',
  'Cardboard too Expensive.',
  'Better play Yu-Gi-Oh.',
  'Lowest Life Total Wins.',
  'Ward, Pay Life Total.',
  'It resolved. I didn’t.',
  'I had it next turn.',
  'Mulligan to Eternity.',
  'I thought it said “may.”',
  'Lethal is a strong word.',
  'My deck has great sleeves.',
  'Shuffled my Commander.',
];
const colors = [
  { name: 'White', value: '#fff4de' },
  { name: 'Blue', value: '#6598ff' },
  { name: 'Black', value: '#464050' },
  { name: 'Red', value: '#ff5574' },
  { name: 'Green', value: '#62db72' },
  { name: 'Rosewater', value: '#f6c6b8' },
  { name: 'Mauve', value: '#ba75f5' },
  { name: 'Pink', value: '#f977d0' },
  { name: 'Yellow', value: '#ffca51' },
  { name: 'Flamingo', value: '#f78a83' },
  { name: 'Maroon', value: '#e16a88' },
  { name: 'Peach', value: '#ff9c57' },
  { name: 'Teal', value: '#40d7b5' },
  { name: 'Sky', value: '#4bd9f5' },
  { name: 'Sapphire', value: '#408fdb' },
  { name: 'Lavender', value: '#979aff' },
];
const defaultColors = [[1], [3], [4], [8], [6]];
const playerName = (index: number) => `Player ${index + 1}`;
const seatFacing = (index: number, count: number) => index === 4 ? 'right' : index < (count < 4 ? 1 : 2) ? 'top' : 'bottom';

function swordEdge(index: number, count: number) {
  if (count === 2 || (count === 3 && index === 0) || index === 4) return 'center';
  const leftColumn = count === 3 ? index === 1 : index % 2 === 0;
  return leftColumn === (seatFacing(index, count) === 'top') ? 'left' : 'right';
}

type Artwork = { name: string; url: string; fallbackUrl?: string };
const commanderSlots = [0, 1] as const;
type CommanderSlot = typeof commanderSlots[number];
type Appearance = { colors: number[]; artworks: [Artwork | null, Artwork | null] };
type SetupOption = 'players' | 'life';
type CommanderSource = { source: number; slot: CommanderSlot };
type Hit = CommanderSource & { receiver: number };
type CounterScreen = { kind: 'setup' | 'reset' } | { kind: 'player' | 'quick'; player: number }
  | { kind: 'options'; option: SetupOption } | ({ kind: 'damage' } & Hit);
type Point = { x: number; y: number };
type Drag = CommanderSource & { pointer: number; start: Point; end: Point; target: number | null };
type QuickEffect = { label: string; description: string; opponents: number; self: number; gainPerOpponent?: boolean };
const quickEffects = {
  drain: { label: 'Drain', description: 'Each opponent −1 · You +1', opponents: -1, self: 1 },
  ping: { label: 'Ping', description: 'Each opponent −1', opponents: -1, self: 0 },
  tableLoss: { label: 'Hit all', description: 'Everyone −1', opponents: -1, self: -1 },
  tableGain: { label: 'Heal all', description: 'Everyone +1', opponents: 1, self: 1 },
  siphon: { label: 'Siphon', description: 'Each opponent −1 · You +1 per opponent', opponents: -1, self: 1, gainPerOpponent: true },
} satisfies Record<string, QuickEffect>;
type QuickEffectId = keyof typeof quickEffects;
type EffectPulse = { id: number; preset: QuickEffectId; source: number; deltas: number[]; seats: Point[]; center: Point };
type CommanderFlight = { id: number; from: Point; to: Point; color: string; duration: number; heavy: boolean };

function centerOf(element: Element): Point {
  const rect = element.getBoundingClientRect();
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

type Game = {
  startingLife: number;
  life: number[];
  appearances: Appearance[];
  commanderHits: [number, number][][];
  quickSlots: (QuickEffectId | null)[];
  eliminatedAt: (number | null)[];
};
type SavedGame = Omit<Game, 'appearances' | 'commanderHits'> & { commanderHits?: (number | [number, number])[][] };

// Seat appearance survives navigation within WUBRG, and starts fresh on relaunch.
let sessionAppearances: Appearance[] | undefined;

function defaultAppearances(): Appearance[] {
  return defaultColors.map(colors => ({ colors, artworks: [null, null] }));
}

function displayColors(appearance: Appearance, player: number) {
  return appearance.artworks.some(Boolean) ? defaultColors[player] : appearance.colors;
}

function commanderLabel(appearance: Appearance, source: number, slot: CommanderSlot, paired: boolean) {
  return appearance.artworks[slot]?.name ?? (paired ? `${playerName(source)}, Commander ${slot + 1}` : playerName(source));
}

function loadRecentCommanders(): Artwork[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(recentCommandersKey) ?? '[]');
    if (Array.isArray(saved)) return saved.filter((item): item is Artwork =>
      typeof item?.name === 'string' && typeof item.url === 'string' && item.url.startsWith('https://')
      && (item.fallbackUrl === undefined || typeof item.fallbackUrl === 'string' && item.fallbackUrl.startsWith('https://')));
  } catch { /* The picker still works if local storage is unavailable. */ }
  return [];
}

function tapHaptic(style = ImpactStyle.Light) {
  const duration = style === ImpactStyle.Heavy ? 36 : style === ImpactStyle.Medium ? 22 : 10;
  if (Capacitor.isNativePlatform()) {
    void Haptics.impact({ style }).catch(() => navigator.vibrate?.(duration));
  } else {
    navigator.vibrate?.(duration);
  }
}

function newGame(count: number, startingLife: number, appearances = defaultAppearances()): Game {
  return {
    startingLife,
    life: Array.from({ length: count }, () => startingLife),
    appearances,
    commanderHits: Array.from({ length: count }, () => Array.from({ length: count }, (): [number, number] => [0, 0])),
    quickSlots: defaultColors.map(() => null),
    eliminatedAt: Array.from({ length: count }, () => null),
  };
}

function recordEliminations(game: Game, now: number): Game {
  const eliminatedAt = game.life.map((life, index) => {
    const lost = life < 1 || game.commanderHits[index].some(totals => totals.some(damage => damage >= commanderLimit));
    return lost ? game.eliminatedAt[index] ?? now : null;
  });
  return { ...game, eliminatedAt };
}

function loadGame(): Game {
  try {
    const game: SavedGame | null = JSON.parse(localStorage.getItem(storageKey) ?? 'null');
    if (game && startingTotals.includes(game.startingLife) && Array.isArray(game.life)
      && counts.includes(game.life.length) && game.life.every(Number.isSafeInteger)) {
      const initial = newGame(game.life.length, game.startingLife, sessionAppearances);
      const commanderHits = initial.commanderHits.map((row, receiver) => row.map((_, source): [number, number] => {
        const value = game.commanderHits?.[receiver]?.[source];
        const [primary, partner] = Array.isArray(value) ? value : [value, 0];
        return [
          typeof primary === 'number' && Number.isSafeInteger(primary) && primary >= 0 ? primary : 0,
          typeof partner === 'number' && Number.isSafeInteger(partner) && partner >= 0 ? partner : 0,
        ];
      }));
      const quickSlots = initial.quickSlots.map((_, player) => {
        const preset = game.quickSlots?.[player];
        return typeof preset === 'string' && Object.hasOwn(quickEffects, preset) ? preset : null;
      });
      const now = Date.now();
      const eliminatedAt = initial.eliminatedAt.map((_, index) => {
        const time = game.eliminatedAt?.[index];
        return typeof time === 'number' && Number.isSafeInteger(time) && time > 0 && time <= now ? time : null;
      });
      return recordEliminations({ ...initial, life: game.life, commanderHits, quickSlots, eliminatedAt }, now);
    }
  } catch { /* Start a fresh game if local storage is unavailable. */ }
  return newGame(4, 40, sessionAppearances);
}

function shuffleEpitaphs(player: number, since: number) {
  const order = [...epitaphs];
  // The saved knockout time and seat keep the shuffle stable across app relaunches.
  let seed = (since ^ Math.imul(player + 1, 0x9e3779b9)) || 1;
  for (let index = order.length - 1; index > 0; index--) {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    const swapIndex = (seed >>> 0) % (index + 1);
    [order[index], order[swapIndex]] = [order[swapIndex], order[index]];
  }
  return order;
}

function epitaphLines(text: string): [string, string?] {
  if (text.length <= 18) return [text];
  const middle = Math.floor(text.length / 2);
  const before = text.lastIndexOf(' ', middle);
  const after = text.indexOf(' ', middle);
  const split = before < 0 || (after >= 0 && after - middle < middle - before) ? after : before;
  return split < 0 ? [text] : [text.slice(0, split), text.slice(split + 1)];
}

function EliminatedSeat({ player, since }: { player: number; since: number }) {
  const [now, setNow] = useState(Date.now);
  const order = useMemo(() => shuffleEpitaphs(player, since), [player, since]);
  const minute = Math.floor(Math.max(0, now - since) / epitaphInterval);
  const [first, second] = epitaphLines(order[minute % order.length]);

  useEffect(() => {
    let timer = 0;
    function refresh() {
      window.clearTimeout(timer);
      const time = Date.now();
      setNow(time);
      const elapsed = Math.max(0, time - since);
      timer = window.setTimeout(refresh, epitaphInterval - elapsed % epitaphInterval);
    }
    refresh();
    document.addEventListener('visibilitychange', refresh);
    return () => {
      document.removeEventListener('visibilitychange', refresh);
      window.clearTimeout(timer);
    };
  }, [since]);

  return <p className="life-eliminated-caption"
    style={{ '--epitaph-length': Math.max(first.length, second?.length ?? 0) } as CSSProperties}>
    <span>{first}{second && <> <br />{second}</>}</span>
  </p>;
}

function quickEffectDeltas(game: Game, player: number, effect: QuickEffect) {
  const self = effect.self * (effect.gainPerOpponent ? game.life.length - 1 : 1);
  return game.life.map((_, index) => index === player ? self : effect.opponents);
}

function seatBackground(picks: number[]) {
  const base = `color-mix(in srgb, ${colors[picks[0]].value} 48%, #14151e)`;
  if (picks.length === 1) return base;

  const sector = 360 / picks.length;
  const fade = sector * .22;
  const start = picks.length === 3 ? -90 : -45;
  const tones = picks.map(pick => `color-mix(in srgb, ${colors[pick].value} 62%, #14151e)`);
  const stops = tones.map((tone, index) => {
    const center = index * sector;
    return `${tone} ${Math.max(0, center - sector / 2 + fade)}deg ${center + sector / 2 - fade}deg`;
  });
  stops.push(`${tones[0]} ${360 - sector / 2 + fade}deg 360deg`);
  return `radial-gradient(ellipse at center, #14151e45, transparent 60%), conic-gradient(from ${start}deg, ${stops.join(', ')})`;
}

function cardArtwork(card: Card): Artwork | null {
  const fallbackUrl = fullImage(card);
  const url = art(card) || fallbackUrl;
  return url ? { name: card.name, url, fallbackUrl } : null;
}

function CommanderArtwork({ artwork, className, showError = false }: { artwork: Artwork; className?: string; showError?: boolean }) {
  const [failed, setFailed] = useState(0);
  const fallback = artwork.fallbackUrl === artwork.url ? undefined : artwork.fallbackUrl;
  const url = [artwork.url, fallback][failed];
  if (!url) return showError ? <small className="life-art-error" role="status">Artwork unavailable. Using seat colors.</small> : null;
  return <img className={className} src={url} alt="" onError={() => setFailed(index => index + 1)} />;
}

function DamageBadge({ value, source, slot, paired, active, appearance, onEdit }: {
  value: number; source: number; slot: CommanderSlot; paired: boolean; active: boolean; appearance: Appearance; onEdit: () => void;
}) {
  const picks = displayColors(appearance, source);
  const artwork = appearance.artworks[slot];
  const name = commanderLabel(appearance, source, slot, paired);
  const label = active
    ? `Commander damage from ${name}. Minus to deal, plus to undo. ${value} recorded.`
    : `${value} Commander damage from ${name}`;
  const badge = {
    className: 'life-hit-badge',
    'data-active': active || undefined,
    'data-wide': value >= 100 || undefined,
    style: { '--badge-color': colors[picks[0]].value, background: seatBackground(picks) } as CSSProperties,
  };
  const contents = <>
    {artwork && <CommanderArtwork key={artwork.url} artwork={artwork} />}
    {paired && <small className="life-hit-slot" aria-hidden="true">{slot + 1}</small>}
    {value > 0 ? value : <Swords aria-hidden="true" />}
  </>;
  return value > 0
    ? <button {...badge} type="button" aria-label={label} title="Adjust Commander damage" onClick={onEdit}>{contents}</button>
    : <span {...badge} role="status" aria-label={label}>{contents}</span>;
}

function CommanderArrow({ drag, game }: { drag: Drag; game: Game }) {
  const { start, end, source, slot, target } = drag;
  if (start.x === end.x && start.y === end.y) return null;

  const midX = (start.x + end.x) / 2;
  const midY = (start.y + end.y) / 2;
  const bendX = (end.y - start.y) * .17;
  const bendY = (start.x - end.x) * .17;
  const total = target === null ? null : game.commanderHits[target][source][slot];
  const caption = total === null ? '' : `${total} dealt`;
  const width = caption.length * 8 + 16;

  return <svg className="life-arrow" aria-hidden="true" style={{ color: colors[displayColors(game.appearances[source], source)[0]].value }}>
    <defs><marker id="life-arrow-tip" markerWidth="5" markerHeight="5" refX="4" refY="2.5" orient="auto">
      <path d="M0 0 L5 2.5 L0 5 L1.2 2.5Z" fill="currentColor" />
    </marker></defs>
    <path d={`M ${start.x} ${start.y} Q ${midX + bendX} ${midY + bendY} ${end.x} ${end.y}`}
      fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" markerEnd="url(#life-arrow-tip)" />
    <circle cx={start.x} cy={start.y} r="5" fill="currentColor" />
    {target !== null && <g transform={`translate(${midX + bendX / 2}, ${midY + bendY / 2})`}>
      <g className="life-arrow-caption" data-facing={seatFacing(target, game.life.length)}>
        <rect x={-width / 2} y="-13" width={width} height="26" rx="8" />
        <text textAnchor="middle" dominantBaseline="central">{caption}</text>
      </g>
    </g>}
  </svg>;
}

function CommanderStrike({ flight }: { flight: CommanderFlight }) {
  const { from, to, color, duration, heavy } = flight;
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const distance = Math.hypot(dx, dy) || 1;
  const spread = Math.min(distance * .25, 70);
  const trails = heavy ? [0, -1, 1, -.4, .4, -1.5, 1.5, -.75, .75] : [0, -1, 1, -.4, .4, -1.5, 1.5];

  return <div className="life-commander-strike" aria-hidden="true" style={{ color }}>
    {trails.map((arc, index) => {
      const bend = spread * (.45 + arc * .65);
      const x = Math.max(8, Math.min(window.innerWidth - 8, (from.x + to.x) / 2 + dy / distance * bend));
      const y = Math.max(8, Math.min(window.innerHeight - 8, (from.y + to.y) / 2 - dx / distance * bend));
      const delay = index * 9;
      return <span className="life-commander-streak" key={arc} style={{
        '--strike-path': `path("M ${from.x} ${from.y} Q ${x} ${y} ${to.x} ${to.y}")`,
        '--strike-delay': `${delay}ms`,
        '--strike-duration': `${duration - delay}ms`,
        '--strike-length': `${index === 0 ? (heavy ? 54 : 42) : 12 + index % 3 * 5}px`,
      } as CSSProperties} />;
    })}
  </div>;
}

function QuickEffectMotion({ pulse }: { pulse: EffectPulse }) {
  const { preset, source, seats, center } = pulse;
  if (preset === 'tableGain') return null;
  if (preset === 'tableLoss') {
    const radius = Math.max(...seats.map(seat => Math.hypot(seat.x - center.x, seat.y - center.y))) + 65;
    return <svg className="life-effect-motion" data-preset={preset} aria-hidden="true">
      <g transform={`translate(${center.x},${center.y})`}>
        <circle className="life-effect-wave" r={radius} />
        <circle className="life-effect-wave life-effect-wave-echo" r={radius * .86} />
      </g>
    </svg>;
  }

  return <svg className="life-effect-motion" data-preset={preset} aria-hidden="true">
    {seats.map((seat, index) => {
      if (index === source || pulse.deltas[index] === 0) return null;
      const outbound = preset === 'ping';
      const [from, to] = outbound ? [seats[source], seat] : [seat, seats[source]];
      const bend = (preset === 'drain' ? .13 : .035) * (pulse.id % 2 ? 1 : -1);
      const controlX = (from.x + to.x) / 2 + (to.y - from.y) * bend;
      const controlY = (from.y + to.y) / 2 - (to.x - from.x) * bend;
      const path = `M ${from.x} ${from.y} Q ${controlX} ${controlY} ${to.x} ${to.y}`;
      const delay = preset === 'siphon' ? (index < source ? index : index - 1) * .035 : 0;
      return <g key={index} style={{ '--flight-delay': `${delay}s` } as CSSProperties}>
        <path className="life-effect-trail" d={path} pathLength="1" />
        {preset !== 'drain' && <circle className="life-effect-spark" r={outbound ? 3 : 5}>
          <animateMotion path={path} begin={`${delay}s`} dur={outbound ? '0.24s' : '0.30s'} fill="freeze" />
        </circle>}
      </g>;
    })}
  </svg>;
}

function CommanderOptions({ artworks, onChoose, keepSearchFocus = false }: {
  artworks: Artwork[];
  onChoose: (artwork: Artwork) => void;
  keepSearchFocus?: boolean;
}) {
  return <div className="life-art-results">
    {artworks.map(artwork => <button type="button" key={artwork.name}
      onPointerDown={event => { if (keepSearchFocus && event.button === 0) event.preventDefault(); }}
      onClick={() => onChoose(artwork)}>
      <CommanderArtwork key={artwork.url} artwork={artwork} /><span>{artwork.name}</span>
    </button>)}
  </div>;
}

function CommanderSearch({ searching, recent, excludedName, onFocus, onChoose }: {
  searching: boolean;
  recent: Artwork[];
  excludedName?: string;
  onFocus: () => void;
  onChoose: (artwork: Artwork) => void;
}) {
  const [query, setQuery] = useState('');
  const [artworks, setArtworks] = useState<Artwork[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const name = query.replace(/["\\]/g, '').trim();

  useEffect(() => {
    if (!searching) { setQuery(''); return; }
    if (name.length < 2) return;
    let active = true;
    setLoading(true);
    setArtworks([]);
    setError(false);
    const timer = window.setTimeout(async () => {
      try {
        const result = await searchCommanders(name);
        if (!active) return;
        setArtworks(result.data.filter(card => card.name !== excludedName)
          .map(cardArtwork).filter((artwork): artwork is Artwork => artwork !== null).slice(0, 16));
      } catch {
        if (active) setError(true);
      } finally {
        if (active) setLoading(false);
      }
    }, 350);
    return () => { active = false; window.clearTimeout(timer); };
  }, [name, searching, excludedName]);

  return <>
    <label className="life-search"><Search size={17} /><input type="search" value={query}
      onFocus={onFocus} onChange={event => setQuery(event.target.value)}
      placeholder="Search commanders" aria-label="Search commanders" /></label>
    {!searching && <details className="life-recent-commanders">
      <summary>Recent commanders <ChevronDown size={15} /></summary>
      {recent.length > 0 ? <CommanderOptions artworks={recent} onChoose={onChoose} /> : <p>No recent commanders yet.</p>}
    </details>}
    {searching && name.length >= 2 && (loading ? <p role="status">Searching for commanders…</p>
      : artworks.length ? <CommanderOptions artworks={artworks} onChoose={onChoose} keepSearchFocus />
      : <p role="status">{error ? 'Commander search is unavailable.' : 'No commander artwork found.'}</p>)}
  </>;
}

function LifeButton({ direction, player, commanderSource, onChange }: {
  direction: -1 | 1; player: number; commanderSource?: string; onChange: (delta: number, mark: HTMLElement | null) => LifeChange | null;
}) {
  const [bursts, setBursts] = useState<LifeFeedback[]>([]);
  const mark = useRef<HTMLSpanElement>(null);
  const feedbackId = useRef(0);
  const timer = useRef<number | undefined>(undefined);
  const press = useRef<{ id: number; repeated: boolean } | undefined>(undefined);

  function cancel() {
    window.clearInterval(timer.current);
    press.current = undefined;
  }

  useEffect(() => {
    window.addEventListener('blur', cancel);
    return () => { window.removeEventListener('blur', cancel); cancel(); };
  }, []);

  function applyDelta(delta: number) {
    const change = onChange(delta, mark.current);
    if (!change) return;
    const { commander, delay } = change;
    const heavy = delta <= -10;
    const impact: LifeImpact = commander ? (heavy ? 'commander-heavy' : 'commander') : heavy ? 'heavy' : 'normal';
    const profile = lifeImpacts[impact];
    tapHaptic(profile.haptic);
    const sparks = Array.from({ length: profile.sparks }, (_, index) => {
      const angle = index / profile.sparks * Math.PI * 2;
      const [x, y] = impact === 'normal' ? lifeSparks[index] : [43 * Math.cos(angle), 43 * Math.sin(angle)];
      return {
        x: Math.round((x + (Math.random() - .5) * 18) * profile.reach),
        y: Math.round((y + (Math.random() - .5) * 18) * profile.reach),
        duration: 390 + profile.extraTime + Math.round(Math.random() * 120),
      };
    });
    const feedback = { id: ++feedbackId.current, impact, sparks, delay, duration: Math.max(...sparks.map(spark => spark.duration)) + 10 };
    setBursts(current => [...current.filter(burst => burst.delay > 0), feedback]);
  }

  return <button type="button" className="life-adjust"
    data-life-adjust={player}
    data-commander-hit={direction < 0 && commanderSource !== undefined || undefined}
    aria-label={commanderSource !== undefined
      ? `${direction < 0 ? 'Take' : 'Undo'} one Commander damage from ${commanderSource} on ${playerName(player)}`
      : `${direction < 0 ? 'Subtract' : 'Add'} one life ${direction < 0 ? 'from' : 'to'} ${playerName(player)}`}
    onPointerDown={event => {
      if (event.button !== 0 || press.current) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      const active = { id: event.pointerId, repeated: false };
      press.current = active;
      timer.current = window.setInterval(() => {
        active.repeated = true;
        applyDelta(direction * 10);
      }, 800);
    }}
    onPointerUp={event => {
      const active = press.current;
      if (active?.id !== event.pointerId) return;
      const bounds = event.currentTarget.getBoundingClientRect();
      const inside = event.clientX >= bounds.left && event.clientX <= bounds.right
        && event.clientY >= bounds.top && event.clientY <= bounds.bottom;
      cancel();
      if (!active.repeated && inside) applyDelta(direction);
    }}
    onPointerCancel={event => { if (press.current?.id === event.pointerId) cancel(); }}
    onLostPointerCapture={event => { if (press.current?.id === event.pointerId) cancel(); }}
    onClick={event => { if (event.detail === 0) applyDelta(direction); }}
    onContextMenu={event => event.preventDefault()}>
    {bursts.map(feedback => <span key={feedback.id} className="life-adjust-blink"
      data-loss={direction < 0} data-impact={feedback.impact} aria-hidden="true"
      style={{ '--impact-delay': `${feedback.delay}ms` } as CSSProperties}>
      {feedback.impact !== 'normal' && <span className="life-adjust-shock" />}
    </span>)}
    <span ref={mark} className="life-adjust-mark" aria-hidden="true">
      {direction === 1 ? <Plus /> : <Minus />}
      {bursts.map(feedback => <span key={feedback.id} className="life-adjust-burst" data-loss={direction < 0} data-impact={feedback.impact}
        style={{ '--burst-duration': `${feedback.duration}ms`, '--impact-delay': `${feedback.delay}ms` } as CSSProperties}
        onAnimationEnd={event => {
          if (event.target === event.currentTarget) setBursts(current => current.filter(burst => burst.id !== feedback.id));
        }}>
        <span className="life-adjust-pulse" />
        {feedback.impact !== 'normal' && <span className="life-adjust-echo" />}
        {feedback.sparks.map(({ x, y, duration }, index) => <span key={index} className="life-adjust-particle"
          style={{ '--spark-x': `${x}px`, '--spark-y': `${y}px`, '--spark-duration': `${duration}ms` } as CSSProperties} />)}
      </span>)}
    </span>
  </button>;
}

function QuickSlot({ player, preset, onUse, onEdit }: { player: number; preset: QuickEffectId | null; onUse: () => void; onEdit: (held: boolean) => void }) {
  const press = useRef<{ id: number; x: number; y: number; timer: number } | null>(null);
  const suppressClick = useRef(false);
  const effect = preset ? quickEffects[preset] : null;

  function cancel() {
    if (press.current) window.clearTimeout(press.current.timer);
    press.current = null;
  }

  useEffect(() => {
    window.addEventListener('blur', cancel);
    return () => { window.removeEventListener('blur', cancel); cancel(); };
  }, []);

  function activate() {
    if (effect) onUse();
    else onEdit(false);
  }

  return <button type="button" className="life-quick-slot" data-configured={!!effect}
    aria-label={effect ? `${effect.label} for ${playerName(player)}` : `Set Quick Effect for ${playerName(player)}`}
    onPointerDown={event => {
      if (event.button !== 0 || press.current) return;
      suppressClick.current = false;
      if (!effect) return;
      const timer = window.setTimeout(() => {
        cancel();
        suppressClick.current = true;
        onEdit(true);
      }, 480);
      press.current = { id: event.pointerId, x: event.clientX, y: event.clientY, timer };
    }}
    onPointerMove={event => {
      const active = press.current;
      if (active?.id === event.pointerId && Math.hypot(event.clientX - active.x, event.clientY - active.y) > 12) {
        suppressClick.current = true;
        cancel();
      }
    }}
    onPointerUp={event => { if (press.current?.id === event.pointerId) cancel(); }}
    onPointerCancel={event => { if (press.current?.id === event.pointerId) cancel(); }}
    onPointerLeave={event => { if (press.current?.id === event.pointerId) cancel(); }}
    onClick={event => { if (event.detail === 0 || !suppressClick.current) activate(); }}
    onContextMenu={event => event.preventDefault()}
    onKeyDown={event => {
      if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'Enter')) return;
      event.preventDefault();
      onEdit(false);
    }}>
    <Zap size={17} aria-hidden="true" />
    {effect && <span>{effect.label}</span>}
  </button>;
}

export default function LifeCounter({ accent, onClose }: { accent: string; onClose: () => void }) {
  const [game, setGame] = useState(loadGame);
  const [screen, setScreen] = useState<CounterScreen | null>(null);
  const [searching, setSearching] = useState(false);
  const [editingSlot, setEditingSlot] = useState<CommanderSlot>(0);
  const [recentCommanders, setRecentCommanders] = useState(loadRecentCommanders);
  const [count, setCount] = useState(game.life.length);
  const [startingLife, setStartingLife] = useState(game.startingLife);
  const [armed, setArmed] = useState<Hit | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [pulses, setPulses] = useState<EffectPulse[]>([]);
  const [flights, setFlights] = useState<CommanderFlight[]>([]);
  const table = useRef<HTMLDivElement>(null);
  const suppressNextClick = useRef(false);
  const armedRef = useRef<Hit | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const hitTimer = useRef<number | undefined>(undefined);
  const effectTimers = useRef(new Set<number>());
  const pulseId = useRef(0);
  const editingPlayer = screen?.kind === 'player' ? screen.player : null;
  const appearance = editingPlayer === null ? null : game.appearances[editingPlayer];
  const pairedSeats = game.life.map((_, player) => Boolean(game.appearances[player].artworks[1])
    || (armed?.source === player && armed.slot === 1) || (drag?.source === player && drag.slot === 1)
    || game.commanderHits.some(row => row[player][1] > 0));
  const customAppearance = game.appearances.some((value, index) =>
    value.artworks.some(Boolean) || value.colors.length !== 1 || value.colors[0] !== defaultColors[index][0]);
  const gameChanged = game.life.some(life => life !== game.startingLife)
    || game.commanderHits.some(row => row.some(totals => totals.some(value => value > 0)))
    || game.quickSlots.some(slot => slot !== null);

  useEffect(() => {
    if (Capacitor.getPlatform() !== 'android') return;
    const keepScreenOn = (enabled: boolean) => {
      void tableScreen.setKeepScreenOn({ enabled }).catch(error => console.warn('Could not set the Life Counter screen timeout', error));
    };
    keepScreenOn(true);
    return () => keepScreenOn(false);
  }, []);

  useEffect(() => {
    const { appearances, ...savedGame } = game;
    sessionAppearances = appearances;
    try { localStorage.setItem(storageKey, JSON.stringify(savedGame)); } catch { /* Keep the current game in memory. */ }
  }, [game]);

  useEffect(() => {
    try { localStorage.setItem(recentCommandersKey, JSON.stringify(recentCommanders)); } catch { /* Keep this session's history. */ }
  }, [recentCommanders]);

  function back() {
    if (dragRef.current) updateDrag(null);
    else if (armedRef.current) setHit(null);
    else if (screen?.kind === 'reset' || screen?.kind === 'options') setScreen({ kind: 'setup' });
    else if (screen?.kind === 'player' && searching) closeCommanderSearch();
    else if (screen) setScreen(null);
    else onClose();
  }

  useEffect(() => {
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape') back();
    }
    window.addEventListener('keydown', escape);
    const nativeBack = Capacitor.isNativePlatform() ? AndroidApp.addListener('backButton', back) : undefined;
    return () => {
      window.removeEventListener('keydown', escape);
      void nativeBack?.then(handle => handle.remove());
    };
  }, [screen, searching, onClose]);

  useEffect(() => {
    function clearInteraction() {
      updateDrag(null);
      setHit(null);
    }
    window.addEventListener('blur', clearInteraction);
    return () => {
      window.removeEventListener('blur', clearInteraction);
      window.clearTimeout(hitTimer.current);
      for (const timer of effectTimers.current) window.clearTimeout(timer);
      effectTimers.current.clear();
    };
  }, []);

  function setHit(hit: Hit | null) {
    window.clearTimeout(hitTimer.current);
    armedRef.current = hit;
    setArmed(hit);
    if (hit) hitTimer.current = window.setTimeout(() => setHit(null), hitTimeout);
  }

  function dismissHitOutsideReceiver(target: EventTarget | null) {
    const hit = armedRef.current;
    if (!hit || target instanceof Element && target.closest(`[data-life-adjust="${hit.receiver}"], .life-sword`)) return false;
    setHit(null);
    return true;
  }

  function updateDrag(value: Drag | null) {
    dragRef.current = value;
    setDrag(value);
  }

  function targetAt(event: PointerEvent, source: number) {
    const seat = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-life-seat]');
    if (!seat) return null;
    const receiver = Number(seat.dataset.lifeSeat);
    return receiver === source ? null : receiver;
  }

  function startDrag(event: PointerEvent<HTMLButtonElement>, source: number, slot: CommanderSlot) {
    if (event.button !== 0 || dragRef.current) return;
    setHit(null);
    event.currentTarget.setPointerCapture(event.pointerId);
    const handle = event.currentTarget.getBoundingClientRect();
    const start = { x: handle.left + handle.width / 2, y: handle.top + handle.height / 2 };
    updateDrag({ pointer: event.pointerId, source, slot, start, end: start, target: null });
  }

  function moveDrag(event: PointerEvent<HTMLButtonElement>) {
    const current = dragRef.current;
    if (!current || current.pointer !== event.pointerId) return;
    updateDrag({ ...current, end: { x: event.clientX, y: event.clientY }, target: targetAt(event, current.source) });
  }

  function endDrag(event: PointerEvent<HTMLButtonElement>, drop: boolean) {
    const current = dragRef.current;
    if (!current || current.pointer !== event.pointerId) return;
    updateDrag(null);
    if (!drop) return;
    const receiver = targetAt(event, current.source);
    if (receiver !== null) setHit({ source: current.source, slot: current.slot, receiver });
  }

  function expireEffect(duration: number, remove: () => void) {
    const timer = window.setTimeout(() => {
      effectTimers.current.delete(timer);
      remove();
    }, duration);
    effectTimers.current.add(timer);
  }

  function launchCommanderStrike({ source, slot }: CommanderSource, mark: HTMLElement, heavy: boolean) {
    const sword = table.current?.querySelector(`[data-life-seat="${source}"] [data-commander-slot="${slot}"]`);
    if (!sword || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return 0;
    const from = centerOf(sword);
    const to = centerOf(mark);
    const duration = Math.round(Math.min(355, 215 + Math.hypot(to.x - from.x, to.y - from.y) * .28));
    const color = colors[displayColors(game.appearances[source], source)[0]].value;
    const id = ++pulseId.current;
    setFlights(current => [...current, { id, from, to, color, duration, heavy }]);
    expireEffect(duration + 80, () => setFlights(current => current.filter(flight => flight.id !== id)));
    return duration;
  }

  function changeLife(index: number, delta: number, mark: HTMLElement | null): LifeChange | null {
    const hit = armedRef.current;
    const commanderHit = hit?.receiver === index ? hit : null;
    if (hit) setHit(commanderHit);
    if (commanderHit && delta > 0) {
      undoCommanderDamage(commanderHit, delta);
      return null;
    }
    const now = Date.now();
    setGame(current => recordEliminations({
      ...current,
      life: current.life.map((life, player) => player === index ? life + delta : life),
      commanderHits: commanderHit ? current.commanderHits.map((row, receiver) => receiver === index
        ? row.map((totals, source): [number, number] => {
          if (source !== commanderHit.source) return totals;
          const updated: [number, number] = [...totals];
          updated[commanderHit.slot] -= delta;
          return updated;
        }) : row) : current.commanderHits,
    }, now));
    const delay = commanderHit && mark ? launchCommanderStrike(commanderHit, mark, delta <= -10) : 0;
    return { commander: commanderHit !== null, delay };
  }

  function undoCommanderDamage({ receiver, source, slot }: Hit, amount = 1) {
    if (game.commanderHits[receiver][source][slot] > 0) tapHaptic();
    const now = Date.now();
    setGame(current => {
      const totals = current.commanderHits[receiver][source];
      const restored = Math.min(amount, totals[slot]);
      if (restored === 0) return current;
      const updated: [number, number] = [...totals];
      updated[slot] -= restored;
      return recordEliminations({
        ...current,
        life: current.life.map((life, index) => index === receiver ? life + restored : life),
        commanderHits: current.commanderHits.map((row, index) => index === receiver
          ? row.map((damage, attacker) => attacker === source ? updated : damage) : row),
      }, now);
    });
  }

  function startGame() {
    setGame(newGame(count, startingLife, game.appearances));
    for (const timer of effectTimers.current) window.clearTimeout(timer);
    effectTimers.current.clear();
    setPulses([]);
    setFlights([]);
    setScreen(null);
  }

  function useQuickEffect(player: number, preset: QuickEffectId) {
    tapHaptic();
    const effect: QuickEffect = quickEffects[preset];
    const deltas = quickEffectDeltas(game, player, effect);
    const now = Date.now();
    setHit(null);
    setGame(current => recordEliminations({ ...current, life: current.life.map((life, index) => life + deltas[index]) }, now));
    const board = table.current;
    if (!board) return;
    const id = ++pulseId.current;
    const seats = Array.from(board.querySelectorAll('[data-life-seat]'), centerOf);
    const pulse = { id, preset, source: player, deltas, seats, center: centerOf(board) };
    setPulses(current => [...current, pulse]);
    expireEffect(effectDuration, () => setPulses(current => current.filter(effect => effect.id !== id)));
  }

  function setQuickEffect(player: number, preset: QuickEffectId | null) {
    setGame(current => ({ ...current, quickSlots: current.quickSlots.map((value, index) => index === player ? preset : value) }));
    setScreen(null);
  }

  function changeAppearance(player: number, update: (value: Appearance) => Appearance) {
    setGame(current => ({ ...current, appearances: current.appearances.map((value, index) => index === player ? update(value) : value) }));
  }

  function closeCommanderSearch() {
    if (document.activeElement instanceof HTMLInputElement && document.activeElement.closest('.life-search')) {
      document.activeElement.blur();
    }
    setSearching(false);
  }

  function setCommanderArtwork(player: number, slot: CommanderSlot, artwork: Artwork | null) {
    changeAppearance(player, current => {
      const artworks: Appearance['artworks'] = [...current.artworks];
      artworks[slot] = artwork;
      return { ...current, artworks };
    });
  }

  function chooseCommander(player: number, artwork: Artwork) {
    setCommanderArtwork(player, editingSlot, artwork);
    setRecentCommanders(current => [artwork, ...current.filter(previous => previous.name !== artwork.name)]);
    closeCommanderSearch();
    setScreen(null);
  }

  return <main className="life-counter" data-accent={accent} aria-label="Life counter" onPointerDownCapture={event => {
    // A fresh press clears any pending click guard from the previous gesture.
    suppressNextClick.current = dismissHitOutsideReceiver(event.target);
    if (!suppressNextClick.current) return;
    event.preventDefault();
    event.stopPropagation();
  }} onClickCapture={event => {
    const suppressed = suppressNextClick.current;
    suppressNextClick.current = false;
    if (!suppressed && !dismissHitOutsideReceiver(event.target)) return;
    event.preventDefault();
    event.stopPropagation();
  }} onKeyDownCapture={event => {
    suppressNextClick.current = false;
    if (!['Enter', ' ', 'ContextMenu'].includes(event.key) || !dismissHitOutsideReceiver(event.target)) return;
    event.preventDefault();
    event.stopPropagation();
  }}>
    <div className="life-viewport"><div className="life-stage">
    <div className="life-table" ref={table} data-players={game.life.length} inert={!!screen}>
      {game.life.map((life, index) => {
        const facing = seatFacing(index, game.life.length);
        const eliminated = game.eliminatedAt[index];
        const seatAppearance = game.appearances[index];
        const { artworks } = seatAppearance;
        const paired = pairedSeats[index];
        const picks = displayColors(seatAppearance, index);
        const hit = armed?.receiver === index ? armed : null;
        const hitLabel = hit ? commanderLabel(game.appearances[hit.source], hit.source, hit.slot, pairedSeats[hit.source]) : undefined;
        const highlight = drag?.target === index ? drag.source : hit?.source;
        const focus = drag?.target ?? armed?.receiver;
        const attacker = drag?.source ?? armed?.source;
        const dimmed = focus !== undefined && index !== focus && index !== attacker;
        const preset = game.quickSlots[index];
        return <section key={index} className="life-seat" data-life-seat={index}
          data-facing={facing} data-drop-target={drag?.target === index || undefined}
          data-dimmed={dimmed || undefined} data-sword-edge={swordEdge(index, game.life.length)}
          data-eliminated={eliminated !== null || undefined}
          aria-label={eliminated !== null ? `${playerName(index)} eliminated` : playerName(index)} style={{ '--seat-color': colors[picks[0]].value,
            '--hit-color': highlight === undefined ? undefined : colors[displayColors(game.appearances[highlight], highlight)[0]].value } as CSSProperties}>
          <div className="life-seat-face" style={{ background: seatBackground(picks) }}>
            {artworks.map((artwork, slot) => artwork && <CommanderArtwork key={`${slot}-${artwork.url}`} artwork={artwork}
              className={slot === 1 ? 'life-seat-art life-seat-partner-art' : 'life-seat-art'} />)}
            <div className="life-zones">
              <LifeButton direction={1} player={index} commanderSource={hitLabel} onChange={(delta, mark) => changeLife(index, delta, mark)} />
              <LifeButton direction={-1} player={index} commanderSource={hitLabel} onChange={(delta, mark) => changeLife(index, delta, mark)} />
            </div>
            <button type="button" className="life-player life-chip" aria-label={`Customize ${playerName(index)}`}
              title="Seat appearance" onClick={() => { setEditingSlot(0); setScreen({ kind: 'player', player: index }); }}><UserRound size={17} /></button>
            <div className="life-score-stack" style={{ '--life-digits': String(life).length } as CSSProperties}>
              <output className="life-score" aria-label={`${playerName(index)} life`}>{life}</output>
              <QuickSlot player={index} preset={preset}
                onEdit={held => {
                  suppressNextClick.current = held;
                  setScreen({ kind: 'quick', player: index });
                }}
                onUse={() => { if (preset) useQuickEffect(index, preset); }} />
            </div>
            {pulses.map(pulse => {
              const flash = pulse.deltas[index];
              if (!flash) return null;
              return <div key={pulse.id} className="life-effect-flash" data-loss={flash < 0}
                data-preset={pulse.preset} data-source={pulse.source === index} aria-hidden="true"
                style={{ '--effect-offset': `${effectOffsets[(pulse.id - 1) % effectOffsets.length]}px` } as CSSProperties}>
                <span>{flash > 0 ? `+${flash}` : `−${Math.abs(flash)}`}</span>
              </div>;
            })}
            <div className="life-swords" data-paired={paired || undefined}>
              {commanderSlots.map(slot => (slot === 0 || paired) &&
                <button key={slot} type="button" className="life-sword" data-commander-slot={slot}
                  aria-label={`Drag Commander damage from ${commanderLabel(seatAppearance, index, slot, paired)}`}
                  title="Drag to the seat taking Commander damage"
                  onPointerDown={event => startDrag(event, index, slot)} onPointerMove={moveDrag}
                  onPointerUp={event => endDrag(event, true)} onPointerCancel={event => endDrag(event, false)}
                  onLostPointerCapture={event => endDrag(event, false)} onContextMenu={event => event.preventDefault()}>
                  {paired && artworks[slot] && <CommanderArtwork key={artworks[slot].url} artwork={artworks[slot]} />}
                  <Swords size={paired ? 16 : 21} />
                  {paired && <small aria-hidden="true">{slot + 1}</small>}
                </button>)}
            </div>
            <div className="life-commander-strip">
              <div className="life-hit-info">
                {game.commanderHits[index].flatMap((totals, player) => commanderSlots.map(slot => {
                  const active = hit?.source === player && hit.slot === slot;
                  return (totals[slot] > 0 || active) &&
                    <DamageBadge key={`${player}-${slot}`} value={totals[slot]} source={player} slot={slot} active={active}
                      paired={pairedSeats[player]} appearance={game.appearances[player]}
                      onEdit={() => setScreen({ kind: 'damage', source: player, slot, receiver: index })} />;
                }))}
              </div>
            </div>
          </div>
          {eliminated !== null && <EliminatedSeat player={index} since={eliminated} />}
        </section>;
      })}
      <button type="button" className="life-hub" aria-label="Table setup" onClick={() => {
        setCount(game.life.length);
        setStartingLife(game.startingLife);
        setScreen({ kind: 'setup' });
      }}><Settings2 size={20} /></button>
    </div>
    {screen && <div className="life-overlay">
    <section className="life-dialog" data-screen={screen.kind} role={screen.kind === 'reset' ? 'alertdialog' : 'dialog'}
      aria-modal="true" aria-labelledby="life-dialog-title" aria-describedby={screen.kind === 'reset' ? 'life-reset-summary' : undefined}>
    <header className="life-toolbar">
      <button type="button" className="life-icon" onClick={back} aria-label={screen.kind === 'reset' || screen.kind === 'options'
        ? 'Back to setup' : screen.kind === 'player' && searching ? 'Back to seat appearance' : 'Back to table'}><ArrowLeft size={21} /></button>
      <h1 id="life-dialog-title">{screen.kind === 'options' ? setupLabels[screen.option]
        : screen.kind === 'player' && searching ? 'Commander search' : screenTitles[screen.kind]}</h1>
    </header>
    {screen.kind === 'setup' && <div className="life-panel">
      <button type="button" className="life-setting life-setting-trigger" onClick={() => setScreen({ kind: 'options', option: 'players' })}>
        Players <span>{count} <ChevronDown size={15} /></span>
      </button>
      <button type="button" className="life-setting life-setting-trigger" onClick={() => setScreen({ kind: 'options', option: 'life' })}>
        Starting life <span>{startingLife} <ChevronDown size={15} /></span>
      </button>
      <button type="button" className="life-setting life-setting-trigger" disabled={!customAppearance}
        onClick={() => setGame(current => ({ ...current, appearances: defaultAppearances() }))}>Reset appearance</button>
      <p>From your seat, tap left for +1 or right for −1. Hold to change life by 10 every 0.8 seconds.</p>
      <p>Drag the swords from the attacker to the receiver. Tap the receiver’s highlighted minus within five seconds. Tap elsewhere to finish the hit.</p>
      <div className="life-actions">
        <button type="button" className="life-secondary" onClick={onClose}>Exit life counter</button>
        <button type="button" className="life-start" onClick={() => {
          if (gameChanged) setScreen({ kind: 'reset' });
          else startGame();
        }}><Heart size={17} /> New game</button>
      </div>
    </div>}
    {screen.kind === 'options' && <div className="life-panel">
      <div className="life-presets life-setup-options">
        {(screen.option === 'players' ? counts : startingTotals).map(value => {
          const selected = value === (screen.option === 'players' ? count : startingLife);
          return <button type="button" key={value} aria-pressed={selected} onClick={() => {
            if (screen.option === 'players') setCount(value);
            else setStartingLife(value);
            setScreen({ kind: 'setup' });
          }}>{value}{selected && <Check size={16} />}</button>;
        })}
      </div>
    </div>}
    {screen.kind === 'reset' && <div className="life-panel">
      <p id="life-reset-summary">Life totals, Commander damage, and Quick Effects will reset.</p>
      <div className="life-actions">
        <button type="button" className="life-secondary" autoFocus onClick={back}>Cancel</button>
        <button type="button" className="life-start" onClick={startGame}>Start new game</button>
      </div>
    </div>}
    {screen.kind === 'damage' && <div className="life-panel">
      <h2>{commanderLabel(game.appearances[screen.source], screen.source, screen.slot, pairedSeats[screen.source])}</h2>
      <p>Undoing one Commander damage restores one life to this seat.</p>
      <div className="life-actions">
        <output className="life-damage-count" aria-label="Commander damage recorded">{game.commanderHits[screen.receiver][screen.source][screen.slot]}</output>
        <button type="button" className="life-secondary" disabled={game.commanderHits[screen.receiver][screen.source][screen.slot] === 0}
          onClick={() => undoCommanderDamage(screen)}><Minus size={17} /> Undo 1 damage</button>
      </div>
    </div>}
    {screen.kind === 'quick' && <div className="life-panel">
      <div className="life-presets">
        {(Object.keys(quickEffects) as QuickEffectId[]).map(id => {
          const effect = quickEffects[id];
          const selected = game.quickSlots[screen.player] === id;
          return <button type="button" key={id} aria-pressed={selected} onClick={() => setQuickEffect(screen.player, id)}>
            <span><strong>{effect.label}</strong><small>{effect.description}</small></span>
            {selected && <Check size={16} />}
          </button>;
        })}
      </div>
      {game.quickSlots[screen.player] && <button type="button" className="life-secondary life-clear-slot"
        onClick={() => setQuickEffect(screen.player, null)}>Clear slot</button>}
    </div>}
    {editingPlayer !== null && appearance && <div className="life-panel life-appearance" data-searching={searching}>
      {!searching && <div className="life-palette">
        <h2>Seat colors</h2>
        <div className="life-swatches">
          {colors.map((color, index) => {
            const selected = appearance.colors.includes(index);
            const mana = 'WUBRG'[index];
            return <button type="button" key={color.name} aria-label={color.name} title={color.name} aria-pressed={selected} data-mana={mana}
              style={{ background: color.value }} onClick={() => changeAppearance(editingPlayer, current => {
                if (!current.colors.includes(index)) return { ...current, colors: [...current.colors, index] };
                return current.colors.length === 1 ? current : { ...current, colors: current.colors.filter(value => value !== index) };
              })}>{selected ? <Check size={19} /> : mana}</button>;
          })}
        </div>
        <div className="life-palette-preview" aria-hidden="true" style={{ background: seatBackground(appearance.colors) }} />
        <p>{appearance.artworks.some(Boolean) ? 'Custom colors show when artwork is cleared.' : 'Select multiple colors to blend them.'}</p>
      </div>}
      <div className="life-commander">
        {!searching && <h2>Commander artwork</h2>}
        {!searching && <div className="life-commander-slots">
          {commanderSlots.map(slot => {
            const artwork = appearance.artworks[slot];
            return <div className="life-commander-slot" key={slot}>
              <button type="button" aria-pressed={editingSlot === slot} onClick={() => setEditingSlot(slot)}>
                <small>Commander {slot + 1}</small>
                {artwork && <><CommanderArtwork key={artwork.url} artwork={artwork} showError /><strong>{artwork.name}</strong></>}
              </button>
              {artwork && <button type="button" className="life-icon" aria-label={`Remove artwork for Commander ${slot + 1}`}
                onClick={() => setCommanderArtwork(editingPlayer, slot, null)}><X size={15} /></button>}
            </div>;
          })}
        </div>}
        <CommanderSearch key={editingSlot} searching={searching}
          recent={recentCommanders.filter(artwork => artwork.name !== appearance.artworks[1 - editingSlot]?.name)}
          excludedName={appearance.artworks[1 - editingSlot]?.name} onFocus={() => setSearching(true)}
          onChoose={artwork => chooseCommander(editingPlayer, artwork)} />
      </div>
    </div>}
    </section></div>}
    </div></div>
    {pulses.map(pulse => <QuickEffectMotion key={pulse.id} pulse={pulse} />)}
    {!screen && flights.map(flight => <CommanderStrike key={flight.id} flight={flight} />)}
    {drag && <CommanderArrow drag={drag} game={game} />}
  </main>;
}
