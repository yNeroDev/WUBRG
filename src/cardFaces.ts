import type { Card, CardFace } from './types';

/** The compact offline catalog keeps the front image but omits card_faces. */
export function backImageCandidate(card: Card): string | undefined {
  if (!card.name.includes(' // ')) return undefined;
  const front = card.image_uris?.normal;
  if (!front || !front.startsWith('https://cards.scryfall.io/')) return undefined;
  const back = front.replace(/\/normal\/front\//, '/normal/back/');
  return back === front ? undefined : back;
}

export function picturedCardFaces(card: Card, verifiedBack?: string): CardFace[] {
  const supplied = card.card_faces?.filter(face => face.image_uris?.normal) || [];
  if (supplied.length > 1) return supplied;
  if (!verifiedBack) return supplied;
  const [frontName, backName] = card.name.split(' // ');
  return [
    { name: frontName || card.name, image_uris: { normal: supplied[0]?.image_uris?.normal || card.image_uris?.normal } },
    { name: backName || 'Back face', image_uris: { normal: verifiedBack } },
  ];
}
