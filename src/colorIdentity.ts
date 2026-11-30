const colorOrder = ['W', 'U', 'B', 'R', 'G'] as const;

function identityKey(colors: readonly string[]): string {
  const identity = new Set(colors);
  return colorOrder.filter(color => identity.has(color)).join('');
}

// Modern card order for identities that wrap around the color wheel or form a wedge.
const printedOrder: Partial<Record<string, string>> = {
  WR: 'RW', WG: 'GW', UG: 'GU',
  WUG: 'GWU', WUR: 'URW', WBR: 'RWB', WRG: 'RGW', UBG: 'BGU', URG: 'GUR',
  WBRG: 'BRGW', WURG: 'RGWU', WUBG: 'GWUB',
};

export function orderedColorIdentity(colors: readonly string[], manaCost?: string): string[] {
  const key = identityKey(colors);
  if (!key) return ['C'];
  // Honor an individual printing when a single mana line spells out the whole identity.
  if (manaCost && !manaCost.includes('/')) {
    const pips = [...new Set((manaCost.match(/\{[WUBRG]\}/g) || []).map(pip => pip[1]))];
    if (identityKey(pips) === key) return pips;
  }
  return (printedOrder[key] ?? key).split('');
}

const names: Record<string, string> = {
  W: 'White', U: 'Blue', B: 'Black', R: 'Red', G: 'Green',
  WU: 'Azorius', WR: 'Boros', UB: 'Dimir', BG: 'Golgari', RG: 'Gruul',
  UR: 'Izzet', WB: 'Orzhov', BR: 'Rakdos', WG: 'Selesnya', UG: 'Simic',
  WBG: 'Abzan', WUG: 'Bant', WUB: 'Esper', UBR: 'Grixis', WUR: 'Jeskai',
  BRG: 'Jund', WBR: 'Mardu', WRG: 'Naya', UBG: 'Sultai', URG: 'Temur',
  UBRG: 'Glint', WBRG: 'Dune', WURG: 'Ink', WUBG: 'Witch', WUBR: 'Yore',
  WUBRG: 'WUBRG',
};

export function colorIdentityName(colors: readonly string[]): string {
  const key = identityKey(colors);
  return key ? names[key] || 'Multicolor' : 'Colorless';
}
