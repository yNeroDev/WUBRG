import type { Board, Finish, ParsedRow } from './types';
import { isCurrency } from './pricing';

function parseCsvLine(line: string, delimiter: string): string[] {
  const cells: string[] = [];
  let value = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (char === '"') {
      if (quoted && line[i + 1] === '"') { value += '"'; i++; }
      else quoted = !quoted;
    } else if (char === delimiter && !quoted) { cells.push(value.trim()); value = ''; }
    else value += char;
  }
  cells.push(value.trim());
  return cells;
}

const key = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, '');
function pick(record: Record<string, string>, ...names: string[]) { return names.map(name => record[key(name)]).find(Boolean) || ''; }
function finish(value: string): Finish { return /etched/i.test(value) ? 'etched' : /^(true|yes|1|foil|f)$/i.test(value) ? 'foil' : 'nonfoil'; }
function board(value: string): Board {
  const text = value.toLowerCase();
  return text.includes('commander') ? 'commander' : text.includes('side') ? 'sideboard' : text.includes('maybe') ? 'maybeboard' : text.includes('token') ? 'tokens' : 'main';
}

export function parseCardImport(input: string): { rows: ParsedRow[]; errors: string[] } {
  const lines = input.replace(/^\uFEFF/, '').split(/\r?\n/);
  const rows: ParsedRow[] = [];
  const errors: string[] = [];
  const first = lines.find(line => line.trim()) || '';
  const delimiter = (first.match(/;/g)?.length || 0) > (first.match(/,/g)?.length || 0) ? ';' : ',';
  const headerCells = parseCsvLine(first, delimiter).map(key);
  const csv = headerCells.some(cell => ['name', 'cardname', 'card', 'scryfallid'].includes(cell))
    && headerCells.some(cell => ['setcode', 'set', 'edition', 'collectornumber', 'quantity', 'count', 'qty', 'foil', 'finish', 'condition'].includes(cell));
  if (csv) {
    const header = parseCsvLine(first, delimiter).map(key);
    const headerIndex = lines.indexOf(first);
    for (let index = headerIndex + 1; index < lines.length; index++) {
      if (!lines[index].trim()) continue;
      const cells = parseCsvLine(lines[index], delimiter);
      const record = Object.fromEntries(header.map((name, column) => [name, cells[column] || '']));
      const name = pick(record, 'name', 'card name', 'card', 'cardname');
      const scryfallId = pick(record, 'scryfall id', 'scryfallid');
      if (!name && !scryfallId) { errors.push(`Line ${index + 1}: missing card name or Scryfall ID`); continue; }
      const quantity = Number(pick(record, 'quantity', 'count', 'qty') || 1);
      if (!Number.isInteger(quantity) || quantity < 1) { errors.push(`Line ${index + 1}: invalid quantity`); continue; }
      const rawPurchase = pick(record, 'purchase price', 'purchaseprice');
      const purchase = Number(rawPurchase.replace(',', '.'));
      const currency = pick(record, 'purchase currency', 'purchase price currency', 'currency').toUpperCase();
      const hasPurchase = Boolean(rawPurchase) && Number.isFinite(purchase) && purchase >= 0;
      if (hasPurchase && currency && !isCurrency(currency)) {
        errors.push(`Line ${index + 1}: unsupported purchase currency ${currency}`);
        continue;
      }
      rows.push({
        name, scryfallId: scryfallId || undefined,
        set: pick(record, 'set code', 'setcode', 'set', 'edition') || undefined,
        collectorNumber: pick(record, 'collector number', 'collectornumber', 'card number', 'number') || undefined,
        quantity, finish: finish(pick(record, 'foil', 'finish')),
        condition: pick(record, 'condition') || 'Near Mint',
        language: pick(record, 'language', 'lang') || 'English',
        location: pick(record, 'binder', 'list', 'location') || 'Collection',
        purchasePrice: hasPurchase ? purchase : undefined,
        purchaseCurrency: hasPurchase && isCurrency(currency) ? currency : undefined,
        purchasePriceSource: hasPurchase ? (pick(record, 'purchase price source', 'purchasepricesource') === 'market' ? 'market' : 'manual') : undefined,
        orderedAt: pick(record, 'date ordered', 'ordered date', 'order date') || undefined,
        board: board(pick(record, 'board', 'section', 'category')),
        line: index + 1,
      });
    }
  } else {
    let section: Board = 'main';
    lines.forEach((raw, index) => {
      const line = raw.trim();
      if (!line || line.startsWith('//') || line.startsWith('#')) return;
      if (/^(commander|sideboard|maybeboard|mainboard|deck|tokens?)\s*:?$/i.test(line)) { section = board(line); return; }
      let cardLine = line; let category = ''; let selectedFinish: Finish = 'nonfoil';
      for (let token = 0; token < 7; token++) {
        const before = cardLine;
        cardLine = cardLine.replace(/\s+\^[^^]*\^\s*$/, '');
        const categoryMatch = cardLine.match(/\s+\[([^\]]+)\]\s*$/);
        if (categoryMatch && !/^[a-z0-9]+:[a-z0-9]+$/i.test(categoryMatch[1])) { category = categoryMatch[1]; cardLine = cardLine.slice(0, categoryMatch.index).trimEnd(); }
        if (/\s+\*F\*\s*$/i.test(cardLine)) { selectedFinish = 'foil'; cardLine = cardLine.replace(/\s+\*F\*\s*$/i, ''); }
        const finishMatch = cardLine.match(/\s+(non[- ]?foil|foil|etched)\s*$/i);
        if (finishMatch) { selectedFinish = finish(finishMatch[1]); cardLine = cardLine.slice(0, finishMatch.index).trimEnd(); }
        if (cardLine === before) break;
      }
      const match = cardLine.match(/^(?:(\d+)\s*[xX]?\s+)?(.+?)\s+\[([A-Za-z0-9]+):([A-Za-z0-9-]+)\]$/)
        || cardLine.match(/^(?:(\d+)\s*[xX]?\s+)?(.+?)\s+([A-Za-z0-9]{2,8})\s+([0-9][A-Za-z0-9-]*)$/)
        || cardLine.match(/^(?:(\d+)\s*[xX]?\s+)?(.+?)(?:\s+\(([A-Za-z0-9]+)\)(?:\s+(\S+))?)?$/);
      if (!match) { errors.push(`Line ${index + 1}: could not parse`); return; }
      const quantity = Number(match[1] || 1);
      const name = match[2].trim();
      if (!name || quantity < 1) { errors.push(`Line ${index + 1}: invalid card or quantity`); return; }
      rows.push({ name, set: match[3], collectorNumber: match[4], quantity, finish: selectedFinish, condition: 'Near Mint', language: 'English', location: 'Collection', board: category ? board(category) : section, line: index + 1 });
    });
  }
  return { rows, errors };
}

export function csvCell(value: unknown): string {
  const text = String(value ?? '');
  return /[",\r\n;]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
