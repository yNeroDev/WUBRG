export interface TitleMatch { name: string; score: number }
export interface TitleIndex {
  entries: { name: string; normalized: string }[];
  grams: Map<string, number[]>;
}

export function normalizeTitle(value: string): string {
  return value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
}

function trigrams(value: string): string[] {
  if (value.length < 3) return [value];
  const result = new Set<string>();
  for (let i = 0; i <= value.length - 3; i++) result.add(value.slice(i, i + 3));
  return [...result];
}

export function buildTitleIndex(names: Iterable<string>): TitleIndex {
  const entries: TitleIndex['entries'] = [];
  const grams = new Map<string, number[]>();
  const seen = new Set<string>();
  for (const name of names) {
    const variants = [name, name.split(' // ')[0]];
    for (const variant of variants) {
      const normalized = normalizeTitle(variant);
      if (normalized.length < 2 || seen.has(normalized)) continue;
      seen.add(normalized);
      const index = entries.push({ name, normalized }) - 1;
      for (const gram of trigrams(normalized)) {
        const matches = grams.get(gram) || [];
        matches.push(index);
        grams.set(gram, matches);
      }
    }
  }
  return { entries, grams };
}

function editDistance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) current[j] = Math.min(
      current[j - 1] + 1, previous[j] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
    );
    previous = current;
  }
  return previous[b.length];
}

export function rankTitles(index: TitleIndex, lines: string[]): TitleMatch[] {
  const scores = new Map<string, number>();
  const queries = lines.map(normalizeTitle).filter(line => line.length >= 3 && line.length <= 58).slice(0, 5);
  for (const query of queries) {
    const overlap = new Map<number, number>();
    for (const gram of trigrams(query)) for (const candidate of index.grams.get(gram) || [])
      overlap.set(candidate, (overlap.get(candidate) || 0) + 1);
    const shortlist = [...overlap].sort((a, b) => b[1] - a[1]).slice(0, 250);
    for (const [candidate] of shortlist) {
      const entry = index.entries[candidate];
      if (Math.abs(entry.normalized.length - query.length) > Math.max(5, query.length * .45)) continue;
      const score = 1 - editDistance(query, entry.normalized) / Math.max(query.length, entry.normalized.length);
      if (score > (scores.get(entry.name) || 0)) scores.set(entry.name, score);
    }
  }
  return [...scores].map(([name, score]) => ({ name, score })).sort((a, b) => b.score - a.score).slice(0, 5);
}
