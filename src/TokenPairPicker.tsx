import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { searchTokenPrintings } from './scryfall';
import { isToken, pairTokens, tokenPrintingLabel } from './pairedTokens';
import type { Card } from './types';
import Scanner from './Scanner';

export default function TokenPairPicker({ front, onPair, onClose }: { front: Card; onPair: (paired: Card) => Promise<unknown> | unknown; onClose: () => void }) {
  const source = front.paired_token?.front || front;
  const [name, setName] = useState(front.paired_token?.back.name || source.name.split(' // ')[0]);
  const [setCode, setSetCode] = useState(front.paired_token?.back.set.replace(/^t(?=[a-z0-9]{3,})/, '') || '');
  const [number, setNumber] = useState(front.paired_token?.back.collector_number || '');
  const [results, setResults] = useState<Card[]>([]);
  const [nextPage, setNextPage] = useState<string>();
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [scanBack, setScanBack] = useState(false);
  const [scannedName, setScannedName] = useState('');
  const [scanRevision, setScanRevision] = useState(0);
  const request = useRef(0);

  async function find(page?: string) {
    const version = ++request.current;
    const cleanName = name.trim().replace(/["\\]/g, '');
    if (cleanName.length < 2 && !setCode.trim()) { setResults([]); return; }
    setLoading(true); setError('');
    const code = setCode.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
    const collector = number.trim().replace(/[^a-z0-9-]/gi, '');
    const helperName = /^(?:the )?monarch$|^foretell$/i.test(cleanName);
    const queryFor = (tokenCode: string) => [cleanName && `name:"${/^monarch$/i.test(cleanName) ? 'The Monarch' : cleanName}"`, !helperName && 't:token', tokenCode && `set:${tokenCode}`,
      collector && `cn:${/^\d+$/.test(collector) ? Number(collector) : collector}`].filter(Boolean).join(' ');
    try {
      let result = await searchTokenPrintings(queryFor(code ? code.startsWith('t') ? code : `t${code}` : ''), page);
      if (!page && code && !code.startsWith('t') && !result.data.length)
        result = await searchTokenPrintings(queryFor(code));
      if (version !== request.current) return;
      setResults(previous => page ? [...previous, ...result.data.filter(card => isToken(card) && !previous.some(entry => entry.id === card.id))] : result.data.filter(isToken));
      setNextPage(result.next_page);
    } catch (issue) {
      if (version === request.current) setError(issue instanceof Error && issue.name === 'AbortError'
        ? 'Scryfall took too long to respond. Try again.'
        : issue instanceof Error ? issue.message : 'Could not find token printings');
    } finally { if (version === request.current) setLoading(false); }
  }

  useEffect(() => {
    const timer = window.setTimeout(() => void find(), 350);
    return () => { window.clearTimeout(timer); request.current++; };
  }, [name, setCode, number, scanRevision]);

  async function choose(back: Card) {
    if (saving) return;
    setSaving(true); setError('');
    try { if (await onPair(pairTokens(source, back)) !== false) onClose(); }
    catch (issue) { setError(issue instanceof Error ? issue.message : 'Could not pair these tokens'); }
    finally { setSaving(false); }
  }

  return createPortal(<div className="token-pair-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !saving) onClose(); }}>
    <section className="token-pair-sheet" role="dialog" aria-modal="true" aria-label="Pair token sides">
      <div className="sheet-drag-indicator" aria-hidden="true" />
      <div className="token-pair-heading"><span>ONE PHYSICAL TOKEN</span><h2>Pair the reverse side</h2><p>{source.name} · {tokenPrintingLabel(source)} stays on the front. Choose the printing on its back.</p></div>
      <button type="button" className="token-pair-scan" disabled={saving} onClick={() => setScanBack(true)}>Scan reverse with camera</button>
      {scannedName && <p className="token-pair-scan-hint">Found {scannedName}. Choose the exact edition below before pairing.</p>}
      <div className="token-pair-fields"><label>Name<input value={name} onChange={event => setName(event.target.value)} placeholder="Spirit" /></label><label>Set<input value={setCode} onChange={event => setSetCode(event.target.value)} placeholder="VOW" autoCapitalize="characters" /></label><label>Number<input value={number} onChange={event => setNumber(event.target.value)} placeholder="002" inputMode="numeric" /></label></div>
      {error && <div className="notice error token-pair-error"><span>{error}</span><button type="button" disabled={loading} onClick={() => void find()}>Retry</button></div>}
      <div className="token-pair-results">{results.filter(card => card.id !== source.id).map(card => <button type="button" key={card.id} disabled={saving} onClick={() => void choose(card)}><img src={card.image_uris?.small || card.card_faces?.[0]?.image_uris?.small || card.image_uris?.normal} alt="" /><span><strong>{card.name}</strong><small>{tokenPrintingLabel(card)} · {card.type_line}</small></span><b>Pair</b></button>)}{!results.length && <p>{loading ? 'Finding tokens…' : error || 'Enter a name, set, or collector number.'}</p>}</div>
      {nextPage && <button type="button" className="token-pair-more" disabled={loading} onClick={() => void find(nextPage)}>More token printings</button>}
      <button type="button" className="token-pair-cancel" disabled={saving} onClick={onClose}>Back to card</button>
    </section>
    {scanBack && <div className="scanner-overlay token-back-scanner"><Scanner onExit={() => setScanBack(false)} onCard={card => {
      setScanBack(false);
      if (!isToken(card)) { setError('The scanned reverse is not a token or token helper'); return; }
      setError('');
      setScannedName(card.name);
      setName(card.name);
      setSetCode('');
      setNumber('');
      setScanRevision(value => value + 1);
    }} /></div>}
  </div>, document.body);
}
