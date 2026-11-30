export default function SetSymbol({ set, rarity = 'common' }: { set: string; rarity?: string }) {
  return <img className={`set-symbol set-symbol-${rarity.toLowerCase()}`}
    src={`https://svgs.scryfall.io/sets/${encodeURIComponent(set.toLowerCase())}.svg`}
    alt="" loading="lazy" onError={event => { event.currentTarget.style.display = 'none'; }} />;
}
