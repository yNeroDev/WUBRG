import { useEffect, useState } from 'react';
import { db, setCollectionFinish } from './db';
import { usePricing } from './PricingProvider';
import type { Card, CollectionItem, Finish } from './types';

export default function CollectionValueEditor({ item, card, onError }: { item: CollectionItem; card: Card; onError: (message: string) => void }) {
  const { preferences, changeFromPurchase } = usePricing();
  const currency = item.purchasePrice === undefined ? preferences.currency : item.purchaseCurrency ?? 'EUR';
  const [paid, setPaid] = useState(item.purchasePrice?.toString() || '');
  useEffect(() => { setPaid(item.purchasePrice?.toString() || ''); }, [item.id, item.purchasePrice]);

  const entered = paid.trim() ? Number(paid.replace(',', '.')) : undefined;
  const change = entered === undefined ? undefined : changeFromPurchase(card, item, entered);

  async function savePaid() {
    const value = paid.trim() ? Number(paid.replace(',', '.')) : undefined;
    if (value !== undefined && (!Number.isFinite(value) || value < 0)) {
      setPaid(item.purchasePrice?.toString() || '');
      onError('Enter a valid purchase price');
      return;
    }
    if (value === item.purchasePrice && (value === undefined || item.purchasePriceSource !== 'market')) return;
    try { await db.collection.update(item.id, { purchasePrice: value, purchaseCurrency: value === undefined ? undefined : currency,
      purchasePriceSource: value === undefined ? undefined : 'manual' }); }
    catch { onError('Could not save purchase price'); setPaid(item.purchasePrice?.toString() || ''); }
  }

  async function saveDate(value: string) {
    try { await db.collection.update(item.id, { orderedAt: value || undefined }); }
    catch { onError('Could not save order date'); }
  }

  async function saveFinish(value: Finish) {
    try { await setCollectionFinish(item.id, value); }
    catch { onError('Could not save finish'); }
  }

  return <div className="collection-value-editor">
    <div className="collection-value-prices">
      <label className="collection-paid"><span>{item.purchasePriceSource === 'market' ? 'Starting value' : 'Paid per copy'}</span><span className="collection-price-input"><span>{currency}</span><input aria-label={`Price paid or starting value per copy for ${card.name}`} type="text" inputMode="decimal" value={paid} placeholder="—" onChange={event => setPaid(event.target.value)} onBlur={() => void savePaid()} onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }} /></span></label>
      {change !== undefined && <span className={`collection-change ${change > 0 ? 'up' : change < 0 ? 'down' : 'flat'}`} title="Change from saved starting value to current market reference">{change > 0 ? '+' : ''}{Math.round(change)}%</span>}
    </div>
    {item.purchasePriceSource === 'market' && <small className="collection-value-note">Starting value saved automatically. Edit it to enter what you paid.</small>}
    <div className="collection-editor-details"><label><span>Finish</span><select aria-label={`Finish for ${card.name}`} value={item.finish} onChange={event => void saveFinish(event.target.value as Finish)}>{(['nonfoil', 'foil', 'etched'] as Finish[]).filter(value => card.finishes.includes(value) || value === item.finish).map(value => <option key={value} value={value}>{value === 'nonfoil' ? 'Non-foil' : value === 'foil' ? 'Foil' : 'Etched'}</option>)}</select></label><label><span>Date ordered</span><input aria-label={`Date ordered for ${card.name}`} type="date" value={item.orderedAt || ''} onChange={event => void saveDate(event.target.value)} /></label></div>
  </div>;
}
