import { describe, expect, it } from 'vitest';
import { parseCardImport } from './import';

describe('collection and deck imports', () => {
  it('preserves CSV fields and quoted card names', () => {
    const parsed = parseCardImport('Name,Set Code,Collector Number,Quantity,Foil,Condition,Language,Location,Purchase Price,Date Ordered\n"Atraxa, Praetors’ Voice",2xm,183,2,TRUE,Lightly Played,German,Trade Binder,7.50,2026-10-19');
    expect(parsed.errors).toEqual([]);
    expect(parsed.rows[0]).toMatchObject({ name: 'Atraxa, Praetors’ Voice', set: '2xm', collectorNumber: '183', quantity: 2, finish: 'foil', condition: 'Lightly Played', language: 'German', location: 'Trade Binder', purchasePrice: 7.5, orderedAt: '2026-10-19' });
  });

  it('keeps deck sections when reading text lists', () => {
    const parsed = parseCardImport('Commander\n1 Atraxa, Praetors’ Voice (C16) 28\n\nSideboard\n2 Negate (M19) 54');
    expect(parsed.errors).toEqual([]);
    expect(parsed.rows.map(row => [row.name, row.quantity, row.board])).toEqual([['Atraxa, Praetors’ Voice', 1, 'commander'], ['Negate', 2, 'sideboard']]);
  });

  it('treats commas in a first-line card name as part of the name', () => {
    const parsed = parseCardImport('1x Shiko and Narset, Unified TDC 007 foil\n1x Sol Ring CMM 410 non-foil');
    expect(parsed.errors).toEqual([]);
    expect(parsed.rows).toMatchObject([
      { name: 'Shiko and Narset, Unified', set: 'TDC', collectorNumber: '007', finish: 'foil' },
      { name: 'Sol Ring', set: 'CMM', collectorNumber: '410', finish: 'nonfoil' },
    ]);
  });

  it('reads Archidekt text export metadata without including it in card names', () => {
    const parsed = parseCardImport('1x Thousand Moons Smithy // Barracks of the Thousand (LCI) 39 *F* [Commander] ^Owned,#000000^\n2x Sol Ring (CMM) 410 [Maybeboard]');
    expect(parsed.errors).toEqual([]);
    expect(parsed.rows).toMatchObject([
      { name: 'Thousand Moons Smithy // Barracks of the Thousand', set: 'LCI', collectorNumber: '39', quantity: 1, finish: 'foil', board: 'commander' },
      { name: 'Sol Ring', set: 'CMM', collectorNumber: '410', quantity: 2, finish: 'nonfoil', board: 'maybeboard' },
    ]);
  });

  it('accepts quick set and collector notation with an explicit finish', () => {
    const parsed = parseCardImport('1x Sol Ring RFA 089 non-foil\n2x Goblin TDM 003 foil\n1 Liliana, the Last Hope [EMN:93] etched');
    expect(parsed.errors).toEqual([]);
    expect(parsed.rows).toMatchObject([
      { name: 'Sol Ring', set: 'RFA', collectorNumber: '089', finish: 'nonfoil', quantity: 1 },
      { name: 'Goblin', set: 'TDM', collectorNumber: '003', finish: 'foil', quantity: 2 },
      { name: 'Liliana, the Last Hope', set: 'EMN', collectorNumber: '93', finish: 'etched', quantity: 1 },
    ]);
  });
});
