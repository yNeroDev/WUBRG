import type { CollectionItem } from './types';

type CopyDetails = Pick<CollectionItem, 'cardId' | 'finish' | 'condition' | 'language' | 'location' | 'note' | 'purchasePrice' | 'purchaseCurrency' | 'purchasePriceSource' | 'orderedAt'>;

export function samePhysicalCopyGroup(a: CopyDetails, b: CopyDetails): boolean {
  return a.cardId === b.cardId && a.finish === b.finish && a.condition === b.condition &&
    a.language === b.language && a.location === b.location && a.note === b.note;
}

export function compatibleAcquisitions(a: CopyDetails, b: CopyDetails): boolean {
  if (!samePhysicalCopyGroup(a, b)) return false;
  const manualA = a.purchasePriceSource === 'manual';
  const manualB = b.purchasePriceSource === 'manual';
  return !manualA || !manualB ||
    (a.purchasePrice === b.purchasePrice && (a.purchaseCurrency ?? 'EUR') === (b.purchaseCurrency ?? 'EUR') &&
      a.orderedAt === b.orderedAt);
}

export function preferredCollectionCopy(a: CollectionItem, b: CollectionItem): CollectionItem {
  const manualA = a.purchasePriceSource === 'manual';
  const manualB = b.purchasePriceSource === 'manual';
  if (manualA !== manualB) return manualA ? a : b;
  return a.addedAt <= b.addedAt ? a : b;
}

export function compareCollectionCopies(a: CollectionItem, b: CollectionItem): number {
  return Number(b.purchasePriceSource === 'manual') - Number(a.purchasePriceSource === 'manual') ||
    a.addedAt - b.addedAt || a.id.localeCompare(b.id);
}
