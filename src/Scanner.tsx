import { useEffect, useRef, useState } from 'react';
import { Camera, ImagePlus, Search, ScanLine, X } from 'lucide-react';
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { closestArtwork, closestArtworkForName, fingerprint, loadArtIndex } from './artMatcher';
import type { CardBounds } from './cardDetection';
import { rectifyCard } from './cardVision';
import { loadOfflineCatalog } from './offline';
import { art, autocompleteCards, fetchCard } from './scryfall';
import type { Card } from './types';
import { buildTitleIndex, rankTitles, type TitleIndex } from './scannerRecognition';

interface CardTextPlugin { recognize(options: { image: string }): Promise<{ text: string; lines: string[] }> }
const cardText = registerPlugin<CardTextPlugin>('CardText');

let titleIndexPromise: Promise<TitleIndex> | null = null;
function loadTitleIndex(): Promise<TitleIndex> {
  if (!titleIndexPromise) titleIndexPromise = Promise.all([loadOfflineCatalog(), loadArtIndex()])
    .then(([catalog, index]) => buildTitleIndex([...catalog.map(card => card.name), ...index.cards.map(card => card.name)]))
    .catch(error => { titleIndexPromise = null; throw error; });
  return titleIndexPromise;
}

function normalize(value: string) { return value.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim(); }

export default function Scanner({ onCard, onExit, paused = false }: { onCard: (card: Card) => void; onExit: () => void; paused?: boolean }) {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState('');
  const [cameraActive, setCameraActive] = useState(false);
  const [recognized, setRecognized] = useState(false);
  const [awaitingNext, setAwaitingNext] = useState(false);
  const [bounds, setBounds] = useState<CardBounds | null>(null);
  const [status, setStatus] = useState('');
  const [query, setQuery] = useState('');
  const [matches, setMatches] = useState<Card[]>([]);
  const [busy, setBusy] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const searchVersion = useRef(0);
  const skipLiveQuery = useRef(false);
  const recentMatches = useRef<string[]>([]);
  const liveSession = useRef(0);
  const startRequest = useRef(0);
  const ocrWorker = useRef<Awaited<ReturnType<typeof import('tesseract.js')['createWorker']>> | null>(null);
  const ocrStarted = useRef(0);
  const resumeNeedsClear = useRef(false);
  const lastAcceptedHash = useRef<Uint32Array | null>(null);

  useEffect(() => {
    if (!file) { setPreview(''); return; }
    const url = URL.createObjectURL(file); setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  useEffect(() => {
    return () => { startRequest.current++; stream.current?.getTracks().forEach(track => track.stop()); void ocrWorker.current?.terminate(); };
  }, []);
  useEffect(() => {
    if (paused) {
      resumeNeedsClear.current = true;
      setAwaitingNext(true);
      stopCamera();
      return;
    }
    const timer = window.setTimeout(() => void startCamera(), 100);
    return () => window.clearTimeout(timer);
  }, [paused]);
  useEffect(() => { if (cameraActive && video.current && stream.current) { video.current.srcObject = stream.current; void video.current.play().catch(() => setStatus('Tap the camera view to start the preview.')); } }, [cameraActive]);
  useEffect(() => {
    if (!cameraActive) return;
    const session = ++liveSession.current;
    let timer = 0;
    let wake: (() => void) | undefined;
    const run = async () => {
      try {
        setStatus('Preparing card catalog…');
        const [index, titles, catalog] = await Promise.all([loadArtIndex(), loadTitleIndex(), loadOfflineCatalog()]);
        const cardsByName = new Map(catalog.map(card => [card.name, card]));
        setStatus(`Catalog ready · ${index.cards.length.toLocaleString()} artworks · looking for card edges…`);
        let visibleFrames = 0;
        let clearFrames = 0;
        while (liveSession.current === session) {
          const element = video.current;
          if (element?.videoWidth && element.videoHeight && element.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
            if (!visibleFrames) setStatus('Analyzing camera frame · looking for card edges…');
            const found = await rectifyCard(element, element.videoWidth, element.videoHeight);
            visibleFrames = found ? visibleFrames + 1 : 0;
            setBounds(visibleFrames >= 2 ? found?.bounds || null : null);
            if (resumeNeedsClear.current) {
              // The next card can replace the last one without an empty camera frame.
              const hash = found && lastAcceptedHash.current ? fingerprint(found.image, found.image.width, found.image.height,
                { x: 0, y: 0, width: 1, height: 1, score: 1 }) : null;
              const difference = hash && lastAcceptedHash.current ? hash.reduce((sum, word, index) => {
                let value = word ^ lastAcceptedHash.current![index];
                value -= (value >>> 1) & 0x55555555;
                value = (value & 0x33333333) + ((value >>> 2) & 0x33333333);
                return sum + ((((value + (value >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24);
              }, 0) : 0;
              clearFrames = !found || (difference > 28 && visibleFrames >= 2) ? clearFrames + 1 : 0;
              recentMatches.current = [];
              setRecognized(false);
              if (clearFrames >= 2) {
                resumeNeedsClear.current = false;
                setAwaitingNext(false);
                setStatus('Ready for the next card…');
              } else setStatus('Show the next card…');
            }
            else if (!found) { setStatus('No card outline yet · show the whole card against a plain background'); recentMatches.current = []; setRecognized(false); }
            else {
              const hash = fingerprint(found.image, found.image.width, found.image.height,
                { x: 0, y: 0, width: 1, height: 1, score: 1 });
              const visual = closestArtwork(index, hash);
              let candidate: Card | null = null;
              let checked = false;
              // A low distance without a gap to the next name is not trustworthy.
              if (visual && visual.distance <= 62 && visual.margin >= 14) {
                checked = true;
                candidate = visual.card;
                setStatus(`${candidate.name} · confirming artwork…`);
              } else if (Date.now() - ocrStarted.current >= 400) {
                checked = true;
                ocrStarted.current = Date.now();
                setStatus('Card outline found · reading the printed name…');
                const title = nameCrop(element, element.videoWidth, element.videoHeight, found.bounds);
                try {
                  const lines = await recognizeText(title);
                  const ranked = rankTitles(titles, lines);
                  const first = ranked[0];
                  if (first && first.score >= .83 && first.score - (ranked[1]?.score || 0) >= .06) {
                    const artForName = closestArtworkForName(index, hash, first.name);
                    candidate = artForName?.card || cardsByName.get(first.name) || null;
                    setStatus(`${first.name} · confirming title…`);
                  } else setStatus(first?.score && first.score >= .65 ? `Card found · ${first.name}?` : 'Card found · reading name…');
                  console.debug('[WUBRG scanner]', { artwork: visual && { name: visual.card.name, distance: visual.distance, margin: visual.margin }, title: ranked.slice(0, 2) });
                } catch (error) {
                  console.warn('[WUBRG scanner] title recognition failed', error);
                  setStatus('Card found · adjust focus or lighting');
                }
              }
              if (checked) recentMatches.current = [...recentMatches.current.slice(-2), candidate?.name || ''];
              const confirmations = candidate ? recentMatches.current.filter(name => name === candidate!.name).length : 0;
              if (checked) setRecognized(confirmations >= 2);
              if (candidate && confirmations >= 2 && liveSession.current === session) {
                try { await Haptics.impact({ style: ImpactStyle.Light }); } catch { navigator.vibrate?.(35); }
                lastAcceptedHash.current = hash.slice();
                stopCamera();
                const base = cardsByName.get(candidate.name);
                try { onCard(await fetchCard(candidate.id)); }
                catch { onCard(base || candidate); }
                break;
              }
            }
          }
          await new Promise<void>(resolve => { wake = resolve; timer = window.setTimeout(resolve, 110); });
        }
      } catch (error) {
        if (liveSession.current === session) setStatus(error instanceof Error ? error.message : 'Live recognition failed');
      }
    };
    void run();
    return () => { liveSession.current++; window.clearTimeout(timer); wake?.(); };
  }, [cameraActive]);
  useEffect(() => {
    if (skipLiveQuery.current) { skipLiveQuery.current = false; return; }
    const version = ++searchVersion.current;
    const name = query.trim();
    if (name.length < 2) { setMatches([]); setStatus(''); return; }
    setMatches([]); setStatus('Searching...');
    const timer = window.setTimeout(async () => {
      if (version !== searchVersion.current) return;
      try {
        const page = await autocompleteCards(name);
        if (version === searchVersion.current) {
          setMatches(page.data.slice(0, 8));
          setStatus(page.data.length ? 'Choose the right card and confirm its printing.' : 'No matching cards. Try more of the name.');
        }
      } catch (error) {
        if (version === searchVersion.current) setStatus(error instanceof Error ? error.message : 'Search failed');
      }
    }, 400);
    return () => window.clearTimeout(timer);
  }, [query]);

  async function find(text: string, mode: 'manual' | 'photo' = 'manual') {
    const version = ++searchVersion.current;
    const lines = text.split(/\r?\n/).map(normalize).filter(line => line.length > 2 && line.length < 65).slice(0, 4);
    if (!lines.length) { setStatus('No name found. Try a brighter, straight-on card.'); return; }
    const [catalog, index] = await Promise.all([loadOfflineCatalog(), loadTitleIndex()]);
    const byName = new Map(catalog.map(card => [card.name, card]));
    const ranked = rankTitles(index, lines).map(match => ({ card: byName.get(match.name), score: match.score }))
      .filter((match): match is { card: Card; score: number } => !!match.card);
    if (version !== searchVersion.current) return;
    setMatches(ranked.map(result => result.card));
    if (mode === 'photo') { skipLiveQuery.current = true; setQuery(ranked[0]?.score >= .7 ? ranked[0].card.name : lines[0]); }
    if (mode === 'photo' && ranked[0]?.score >= .9 && ranked[0].score - (ranked[1]?.score || 0) >= .08) { onCard(ranked[0].card); return; }
    setStatus(ranked.length ? 'Review the match, then choose its exact edition.' : 'No close match. Adjust the card or type its name.');
  }

  function nameCrop(source: CanvasImageSource, width: number, height: number, found: CardBounds | null) {
    const canvas = document.createElement('canvas');
    // Focus on the printed title, not the art or rules text below it.
    const x = width * (found ? found.x + found.width * .04 : .04);
    const y = height * (found ? found.y + found.height * .025 : .025);
    const w = width * (found ? found.width * .92 : .92);
    const h = height * (found ? found.height * .16 : .17);
    const scale = Math.min(2.5, 1800 / w);
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('Could not prepare the camera image');
    context.drawImage(source, x, y, w, h, 0, 0, canvas.width, canvas.height);
    return canvas;
  }

  async function recognizeText(canvas: HTMLCanvasElement): Promise<string[]> {
    if (Capacitor.isNativePlatform()) {
      const image = canvas.toDataURL('image/jpeg', .87).split(',')[1];
      const result = await cardText.recognize({ image });
      return result.lines?.length ? result.lines : result.text.split(/\r?\n/);
    }
    if (!ocrWorker.current) {
      const { createWorker } = await import('tesseract.js');
      ocrWorker.current = await createWorker('eng', 1, {
        workerPath: '/ocr/worker.min.js', corePath: '/ocr/tesseract-core-lstm.wasm.js',
        langPath: '/ocr', gzip: false,
      });
    }
    const result = await ocrWorker.current.recognize(canvas);
    return result.data.text.split(/\r?\n/);
  }

  async function scan() {
    if (!file) return;
    setBusy(true); setStatus('Matching artwork…'); setMatches([]);
    try {
      const bitmap = await createImageBitmap(file);
      const found = await rectifyCard(bitmap, bitmap.width, bitmap.height);
      if (found) {
        try {
          const index = await loadArtIndex();
          const match = closestArtwork(index, fingerprint(found.image, found.image.width, found.image.height,
            { x: 0, y: 0, width: 1, height: 1, score: 1 }));
          if (match && match.distance <= 62 && match.margin >= 14) {
            bitmap.close();
            try { onCard(await fetchCard(match.card.id)); } catch { onCard(match.card); }
            return;
          }
        } catch { /* OCR below remains available for photos if the index is missing. */ }
      }
      setStatus('Artwork uncertain · trying the printed name…');
      const canvas = nameCrop(bitmap, bitmap.width, bitmap.height, found?.bounds || null);
      bitmap.close();
      const text = (await recognizeText(canvas)).join('\n').trim();
      if (!text) setStatus('No name found. Try a brighter, straight-on photo, or type the name below.');
      else await find(text, 'photo');
    } catch (error) { setStatus(error instanceof Error ? error.message : 'Could not read image'); }
    finally { setBusy(false); }
  }

  async function startCamera() {
    if (stream.current) return;
    const request = ++startRequest.current;
    if (!navigator.mediaDevices?.getUserMedia) {
      setStatus('Camera access is unavailable in this browser. Choose an image instead.');
      return;
    }
    try {
      const opened = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1080 }, height: { ideal: 1920 }, aspectRatio: { ideal: .75 } }, audio: false });
      if (request !== startRequest.current) { opened.getTracks().forEach(track => track.stop()); return; }
      stream.current = opened;
      setRecognized(false);
      setBounds(null);
      setCameraActive(true);
      if (video.current) video.current.srcObject = stream.current;
      setStatus('Show the whole card against a plain background…');
    } catch (error) {
      const name = error instanceof DOMException ? error.name : '';
      setStatus(name === 'NotAllowedError' || name === 'PermissionDeniedError'
        ? 'Camera access was denied. Allow Camera for WUBRG in Android settings, then try again.'
        : name === 'NotFoundError' || name === 'DevicesNotFoundError'
          ? 'No camera was found on this device. Choose an image instead.'
          : 'Could not start the camera. Choose an image or try again.');
    }
  }
  function stopCamera() { startRequest.current++; liveSession.current++; stream.current?.getTracks().forEach(track => track.stop()); stream.current = null; setCameraActive(false); setBounds(null); }
  async function capture() {
    const element = video.current; if (!element?.videoWidth) return;
    const canvas = document.createElement('canvas'); canvas.width = element.videoWidth; canvas.height = element.videoHeight;
    canvas.getContext('2d')?.drawImage(element, 0, 0);
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', .92));
    if (blob) setFile(new File([blob], 'camera-card.jpg', { type: 'image/jpeg' }));
    stopCamera();
  }

  const frameStyle = (() => {
    if (!bounds || !stage.current || !video.current?.videoWidth) return undefined;
    const width = video.current.videoWidth, height = video.current.videoHeight;
    const stageWidth = stage.current.clientWidth, stageHeight = stage.current.clientHeight;
    const scale = Math.max(stageWidth / width, stageHeight / height);
    const left = (stageWidth - width * scale) / 2;
    const top = (stageHeight - height * scale) / 2;
    return { left: left + bounds.x * width * scale, top: top + bounds.y * height * scale, width: bounds.width * width * scale, height: bounds.height * height * scale };
  })();
  const framePolygon = (() => {
    if (!bounds?.corners || !stage.current || !video.current?.videoWidth) return null;
    const width = video.current.videoWidth, height = video.current.videoHeight;
    const stageWidth = stage.current.clientWidth, stageHeight = stage.current.clientHeight;
    const scale = Math.max(stageWidth / width, stageHeight / height);
    const left = (stageWidth - width * scale) / 2;
    const top = (stageHeight - height * scale) / 2;
    return { points: bounds.corners.map(([x, y]) => `${left + x * width * scale},${top + y * height * scale}`).join(' '),
      width: stageWidth, height: stageHeight };
  })();

  return <>
    {!cameraActive && <div className="page-intro"><div><div className="eyebrow muted">CARD SCANNER</div><h1>Scan a card<span className="title-dot">.</span></h1><p>Point the camera at a card, then confirm its edition before adding it.</p></div></div>}
    <div className={`scanner-layout ${cameraActive ? 'scanner-live' : ''}`}><div className="scanner-panel"><div ref={stage} className={`scanner-stage ${recognized ? 'recognized' : ''}`}>
      {cameraActive ? <video ref={video} autoPlay playsInline muted /> : preview ? <img src={preview} alt="Card to scan" /> : <div className="scan-placeholder"><ScanLine size={55} strokeWidth={1} /><strong>Your card goes here</strong><span>Use your camera or choose a photo</span></div>}
      {cameraActive && <><button className="scanner-exit" onClick={onExit} aria-label="Close scanner"><X size={21} /></button>{framePolygon ? <svg className="scan-frame-svg" viewBox={`0 0 ${framePolygon.width} ${framePolygon.height}`} aria-hidden="true"><polygon points={framePolygon.points} /></svg> : frameStyle && <div className="scan-frame" style={frameStyle} />}{awaitingNext && <button className="scanner-next-copy" onClick={() => { resumeNeedsClear.current = false; recentMatches.current = []; setAwaitingNext(false); setStatus('Scanning again…'); }}>Scan same art again</button>}<div className="scan-live-status">{status || 'Point the camera at a card'}</div></>}
    </div><div className="scanner-actions">{cameraActive ? <><button className="button outline" onClick={() => void capture()}><Camera size={16} /> Use still image</button><button className="button outline" onClick={stopCamera}><X size={16} /> Stop</button></> : <><label className="button primary file-button"><ImagePlus size={16} /> Choose image<input type="file" accept="image/*" capture="environment" onChange={event => { setFile(event.target.files?.[0] || null); setMatches([]); setStatus(''); }} /></label><button className="button outline" onClick={() => void startCamera()}><Camera size={16} /> Use camera</button></>}</div>{!cameraActive && <button className="button outline wide scanner-read" disabled={!file || busy} onClick={() => void scan()}><ScanLine size={17} /> {busy ? 'Reading image...' : 'Recognize card'}</button>}<p className="scanner-note">Experimental artwork scanner. Please verify the card name and edition before adding.</p></div>
    <div className="scanner-panel scanner-results"><div className="eyebrow muted">MATCHING CARDS</div><h2>Find the right one</h2><div className="scanner-query"><Search size={17} /><input value={query} onChange={event => { skipLiveQuery.current = false; setQuery(event.target.value); }} onKeyDown={event => event.key === 'Enter' && void find(query)} placeholder="Type or correct the card name" /><button onClick={() => void find(query)}>Find</button></div>{status && <div className="scan-status">{status}</div>}{matches.length ? <div className="scan-matches">{matches.map(card => <button key={card.id} onClick={() => { stopCamera(); onCard(card); }}><div className="scan-match-art" style={art(card) ? { backgroundImage: `url("${art(card)}")` } : undefined}>{!art(card) && <img src="/favicon.svg" alt="" />}</div><span><strong>{card.name}</strong><small>{card.set_name} · {card.type_line}</small></span><span className="scan-review">Review →</span></button>)}</div> : <div className="scan-empty"><ScanLine size={32} /><p>{file ? 'Recognize the name or type it above.' : 'Your matches will appear here.'}</p></div>}</div></div>
  </>;
}
