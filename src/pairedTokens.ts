import type { Card, CardFace } from './types';

export function isToken(card: Card) {
  return Boolean(card.paired_token) || /token/i.test(card.type_line) ||
    card.layout === 'token' || card.layout === 'double_faced_token' ||
    /^t[a-z0-9]{3,}$/i.test(card.set);
}

export function tokenPrintingLabel(card: Card) {
  const code = card.set.toUpperCase().replace(/^T(?=[A-Z0-9]{3,})/, '');
  return `${code} #${card.collector_number}`;
}

/** Accept the set code and number printed on a token, including VOC 001. */
export function tokenSearchQuery(input: string) {
  const text = input.trim();
  const match = text.match(/^(.+?)\s+([a-z0-9]{3,6})\s+#?([0-9][a-z0-9-]*)$/i);
  if (!match) return /^(?:the )?monarch$|^foretell$/i.test(text)
    ? `name:"${/^monarch$/i.test(text) ? 'The Monarch' : text}"`
    : `${text} t:token`;
  const [, name, printedSet, printedNumber] = match;
  const code = printedSet.toLowerCase();
  const set = code.startsWith('t') ? code : `t${code}`;
  const number = /^\d+$/.test(printedNumber) ? String(Number(printedNumber)) : printedNumber;
  const helper = /^(?:the )?monarch$|^foretell$/i.test(name);
  return `name:"${(/^monarch$/i.test(name) ? 'The Monarch' : name).replace(/["\\]/g, '')}"${helper ? '' : ' t:token'} set:${set} cn:${number}`;
}

function face(card: Card): CardFace {
  const existing = card.card_faces?.[0];
  return { name: existing?.name || card.name, type_line: existing?.type_line || card.type_line,
    mana_cost: existing?.mana_cost || card.mana_cost, oracle_text: existing?.oracle_text || card.oracle_text,
    image_uris: existing?.image_uris || card.image_uris };
}

export function pairTokens(frontInput: Card, backInput: Card): Card {
  const front = frontInput.paired_token?.front || frontInput;
  const back = backInput.paired_token?.front || backInput;
  if (!isToken(front) || !isToken(back)) throw new Error('Choose two token printings');
  if (front.id === back.id) throw new Error('Choose a different printing for the reverse side');
  const id = `paired-token:${[front.id, back.id].sort().join(':')}`;
  const finishes = front.finishes.filter(value => back.finishes.includes(value));
  return {
    id, name: `${face(front).name} // ${face(back).name}`,
    set: front.set, set_name: `${tokenPrintingLabel(front)} // ${tokenPrintingLabel(back)}`,
    collector_number: front.collector_number, rarity: front.rarity,
    type_line: `${face(front).type_line || front.type_line} // ${face(back).type_line || back.type_line}`,
    cmc: 0, color_identity: [...new Set([...front.color_identity, ...back.color_identity])],
    lang: front.lang, finishes: finishes.length ? finishes : ['nonfoil'], prices: {},
    image_uris: front.image_uris || face(front).image_uris,
    card_faces: [face(front), face(back)], paired_token: { front, back },
  };
}
