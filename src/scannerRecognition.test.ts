import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { buildTitleIndex, rankTitles } from './scannerRecognition';

const index = buildTitleIndex([
  'Eternal Witness', 'Blade of Shared Souls', 'Sol Ring',
  'Thousand Moons Smithy // Barracks of the Thousand', 'Lightning Bolt',
]);

describe('scanner title matching', () => {
  it('recovers a typical camera OCR substitution', () => {
    const result = rankTitles(index, ['Eternai Witness']);
    expect(result[0].name).toBe('Eternal Witness');
    expect(result[0].score).toBeGreaterThan(.85);
  });

  it('resolves a front face title to the whole card', () => {
    expect(rankTitles(index, ['Thousand Moons Smithy'])[0].name)
      .toBe('Thousand Moons Smithy // Barracks of the Thousand');
  });

  it('does not turn unrelated artwork into a text match', () => {
    expect(rankTitles(index, ['card art very strange'])[0]?.score || 0).toBeLessThan(.7);
  });

  it('finds common cards among the full bundled catalog', () => {
    const catalog = JSON.parse(readFileSync(new URL('../public/offline-cards.json', import.meta.url), 'utf8')) as { name: string }[];
    const full = buildTitleIndex(catalog.map(card => card.name));
    expect(rankTitles(full, ['Eternai Witness'])[0].name).toBe('Eternal Witness');
    expect(rankTitles(full, ['Sol Rlng'])[0].name).toBe('Sol Ring');
    expect(rankTitles(full, ['Thousand Moons Smithy'])[0].name)
      .toBe('Thousand Moons Smithy // Barracks of the Thousand');
  });
});
