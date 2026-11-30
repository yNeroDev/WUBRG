import type { Currency } from './pricing';

export type Finish = 'nonfoil' | 'foil' | 'etched';
export type Board = 'main' | 'commander' | 'sideboard' | 'maybeboard' | 'tokens';

export interface CardFace {
  name: string;
  type_line?: string;
  mana_cost?: string;
  oracle_text?: string;
  image_uris?: { small?: string; normal?: string; art_crop?: string };
}

export interface Card {
  id: string;
  oracle_id?: string;
  name: string;
  set: string;
  set_name: string;
  collector_number: string;
  released_at?: string;
  rarity: string;
  type_line: string;
  layout?: string;
  mana_cost?: string;
  cmc: number;
  color_identity: string[];
  colors?: string[];
  oracle_text?: string;
  artist?: string;
  lang: string;
  finishes: string[];
  legalities?: Record<string, string>;
  prices: Partial<Record<'eur' | 'eur_foil' | 'eur_etched' | 'usd' | 'usd_foil' | 'usd_etched', string | null>>;
  image_uris?: { small?: string; normal?: string; art_crop?: string };
  card_faces?: CardFace[];
  paired_token?: { front: Card; back: Card };
  scryfall_uri?: string;
  updatedAt?: number;
}

export interface CollectionItem {
  id: string;
  cardId: string;
  quantity: number;
  finish: Finish;
  condition: string;
  language: string;
  location: string;
  note: string;
  purchasePrice?: number;
  purchaseCurrency?: Currency;
  purchasePriceSource?: 'market' | 'manual';
  orderedAt?: string;
  addedAt: number;
}

export interface Deck {
  id: string;
  name: string;
  format: string;
  description: string;
  assembled: boolean;
  createdAt: number;
  updatedAt: number;
  sortOrder?: number;
}

export interface DeckItem {
  id: string;
  addedAt?: number;
  deckId: string;
  cardId: string;
  quantity: number;
  board: Board;
  finish?: Finish;
  linkedCollectionId?: string;
}

export interface ParsedRow {
  name: string;
  set?: string;
  collectorNumber?: string;
  scryfallId?: string;
  quantity: number;
  finish: Finish;
  condition: string;
  language: string;
  location: string;
  purchasePrice?: number;
  purchaseCurrency?: Currency;
  purchasePriceSource?: 'market' | 'manual';
  orderedAt?: string;
  board: Board;
  line: number;
}
