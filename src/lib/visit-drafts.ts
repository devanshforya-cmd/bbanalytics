/**
 * Work a rider has typed or photographed during a store visit but not saved yet.
 *
 * A store's products are rarely on one shelf: a rider counts one section, photographs it, walks to
 * the next and comes back to the form. So the numbers and photos are kept on the phone for the visit
 * (they survive closing the form, switching to the camera and the browser reloading) until the rider
 * taps Save or checks out. Checking out saves whatever is still waiting, so nothing typed is lost.
 */
import { db as appDb, type DatabaseService } from './db/db-service';
import { SHELF_PHOTO_LIMIT, limitShelfPhotos } from './shelf-photos';
import { buildCountItems, countSheet, type SheetRow } from './stock-count-sheet';
import { buildSalesItems, currentStock } from './store-stock';
import { productLabel } from './sub-brands';
import type { Product, StockCount, StockCountItem } from './types';

export type StockMode = 'COUNT' | 'SALES';
export type Quantities = Record<string, number | null>;

export interface StockDraft {
  mode: StockMode;
  quantities: Record<StockMode, Quantities>;
  extraIds: string[];
}

export interface ShelfDraft {
  rackSection: string;
  before: string[];
  after: string[];
}

/** The part of a beat stop the drafts need. */
export interface VisitStop {
  id: string;
  entityId: string;
  entityType: 'BRANCH' | 'RETAILER';
  storeName: string;
  dateAd: string;
  dateBs: string;
}

export const DEFAULT_RACK_SECTION = 'Main Eye-Level Rack';

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
const browserStore = (): Store | null => {
  try { return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null; } catch { return null; }
};

const keyOf = (kind: 'stock' | 'shelf', userId: string, visitId: string) => `bb-draft-${kind}:${userId}:${visitId}`;

function read<T>(key: string, store: Store | null): T | null {
  if (!store) return null;
  try {
    const raw = store.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch { return null; }
}
function write(key: string, value: unknown, store: Store | null) {
  if (!store) return;
  try { store.setItem(key, JSON.stringify(value)); } catch { /* storage full or blocked: the form still works, it just cannot be restored */ }
}
function drop(key: string, store: Store | null) {
  if (!store) return;
  try { store.removeItem(key); } catch { /* nothing to remove */ }
}

/** Entered numbers only: an empty box means "not entered", so it is not stored. */
function entered(quantities: Quantities | undefined): Quantities {
  return Object.fromEntries(Object.entries(quantities || {}).filter(([, value]) => typeof value === 'number' && Number.isFinite(value)));
}
export const hasEntries = (draft: Pick<StockDraft, 'quantities'> | null | undefined) =>
  !!draft && (Object.keys(entered(draft.quantities?.COUNT)).length > 0 || Object.keys(entered(draft.quantities?.SALES)).length > 0);

export function loadStockDraft(userId: string, visitId: string, store: Store | null = browserStore()): StockDraft | null {
  const draft = read<StockDraft>(keyOf('stock', userId, visitId), store);
  if (!draft || typeof draft !== 'object') return null;
  return {
    mode: draft.mode === 'SALES' ? 'SALES' : 'COUNT',
    quantities: { COUNT: entered(draft.quantities?.COUNT), SALES: entered(draft.quantities?.SALES) },
    extraIds: Array.isArray(draft.extraIds) ? draft.extraIds.filter((id) => typeof id === 'string') : [],
  };
}
export function saveStockDraft(userId: string, visitId: string, draft: StockDraft, store: Store | null = browserStore()) {
  const clean: StockDraft = { mode: draft.mode, quantities: { COUNT: entered(draft.quantities.COUNT), SALES: entered(draft.quantities.SALES) }, extraIds: draft.extraIds };
  if (!hasEntries(clean)) { drop(keyOf('stock', userId, visitId), store); return; }
  write(keyOf('stock', userId, visitId), clean, store);
}
export const clearStockDraft = (userId: string, visitId: string, store: Store | null = browserStore()) => drop(keyOf('stock', userId, visitId), store);

export function loadShelfDraft(userId: string, visitId: string, store: Store | null = browserStore()): ShelfDraft | null {
  const draft = read<ShelfDraft>(keyOf('shelf', userId, visitId), store);
  if (!draft || typeof draft !== 'object') return null;
  const urls = (list: unknown) => (Array.isArray(list) ? limitShelfPhotos(list.filter((url): url is string => typeof url === 'string' && !!url)) : []);
  return { rackSection: typeof draft.rackSection === 'string' && draft.rackSection.trim() ? draft.rackSection : DEFAULT_RACK_SECTION, before: urls(draft.before), after: urls(draft.after) };
}
export function saveShelfDraft(userId: string, visitId: string, draft: ShelfDraft, store: Store | null = browserStore()) {
  write(keyOf('shelf', userId, visitId), { ...draft, before: limitShelfPhotos(draft.before), after: limitShelfPhotos(draft.after) }, store);
}
export const clearShelfDraft = (userId: string, visitId: string, store: Store | null = browserStore()) => drop(keyOf('shelf', userId, visitId), store);

/** Which of this visit's actions have work waiting to be saved. */
export function pendingDraftActions(userId: string, visitId: string, store: Store | null = browserStore()): Set<'STOCK_COUNT' | 'SHELF_PHOTOS'> {
  const out = new Set<'STOCK_COUNT' | 'SHELF_PHOTOS'>();
  if (hasEntries(loadStockDraft(userId, visitId, store))) out.add('STOCK_COUNT');
  const shelf = loadShelfDraft(userId, visitId, store);
  if (shelf && (shelf.before.length || shelf.after.length)) out.add('SHELF_PHOTOS');
  return out;
}

// ---- Stock count -----------------------------------------------------------------------------

/** The rows to enter for a visit, plus what is already saved for it. The visit's own saved entry is left out of the history so it is never compared with itself. */
export function visitStockSheet(stop: Pick<VisitStop, 'id' | 'entityId' | 'dateAd'>, mode: StockMode, db: DatabaseService = appDb) {
  const existing = stop.id ? db.getVisitStockCount(stop.id, mode) : undefined;
  const history = db.getStockCounts().filter((count) => count.id !== existing?.id);
  const orders = db.getSecondaryOrders({ allBrands: true });
  const stock = currentStock({ storeId: stop.entityId, dispatches: db.getDispatches(), secondaryOrders: orders, stockCounts: history });
  const store = db.getUnifiedStoreById(stop.entityId);
  const sheet = countSheet({ storeId: stop.entityId, products: db.getProducts('ALL'), secondaryOrders: orders, stockCounts: history, todayAd: stop.dateAd, brandCodes: store?.brandCodes || null, stock, distributor: store?.type === 'DISTRIBUTOR' });
  return { sheet, stock, existing };
}

/** Rows for products added from "another product on the shelf". */
export function extraRows(others: Product[], ids: string[]): SheetRow[] {
  return ids.flatMap((id) => {
    const product = others.find((entry) => entry.id === id);
    return product ? [{ productId: id, label: productLabel(product), fullName: product.name, brandCode: product.brandCode, subBrandId: product.subBrandId,
      lastQty: null, lastDateAd: null, deliveredSince: 0, perDay: null, expected: null } satisfies SheetRow] : [];
  });
}

/** The numbers already saved for a visit, as form values. */
export function savedQuantities(existing: StockCount | undefined, mode: StockMode): Quantities {
  const out: Quantities = {};
  for (const item of existing?.items || []) out[item.productId] = mode === 'SALES' ? (item.soldQty ?? 0) : item.shelfQty;
  return out;
}

/** Items to save for one kind of entry, from the form values. */
export function stockItems(rows: SheetRow[], quantities: Quantities, mode: StockMode, stock: Map<string, number>): StockCountItem[] {
  return mode === 'SALES'
    ? buildSalesItems(rows.map((row) => ({ productId: row.productId, productName: row.fullName, brandCode: row.brandCode, subBrandId: row.subBrandId })), quantities, stock) as StockCountItem[]
    : buildCountItems(rows, quantities, stock) as StockCountItem[];
}

/** Save what a rider has entered for one kind of entry. Returns the saved record, or null when nothing was entered. */
export function saveVisitStock(stop: VisitStop, mode: StockMode, quantities: Quantities, extraIds: string[], db: DatabaseService = appDb): StockCount | null {
  const { sheet, stock } = visitStockSheet(stop, mode, db);
  const rows = [...sheet.rows, ...extraRows(sheet.others, extraIds)];
  const items = stockItems(rows, quantities, mode, stock);
  if (!items.length) return null;
  return db.saveVisitStockCount({ storeName: stop.storeName, entityType: stop.entityType, entityId: stop.entityId, visitId: stop.id, items, mode, dateAd: stop.dateAd, dateBs: stop.dateBs });
}

// ---- Shelf photos ----------------------------------------------------------------------------

export function saveVisitShelf(stop: VisitStop, draft: ShelfDraft, db: DatabaseService = appDb) {
  const before = limitShelfPhotos(draft.before, SHELF_PHOTO_LIMIT);
  const after = limitShelfPhotos(draft.after, SHELF_PHOTO_LIMIT);
  if (!before.length && !after.length) return null;
  return db.saveVisitShelfPhotos({ visitId: stop.id, storeName: stop.storeName, entityType: stop.entityType, entityId: stop.entityId,
    rackSection: draft.rackSection.trim() || DEFAULT_RACK_SECTION, beforePhotoUrls: before, afterPhotoUrls: after, dateAd: stop.dateAd, dateBs: stop.dateBs });
}

// ---- Check-out -------------------------------------------------------------------------------

/**
 * Save everything still waiting for this visit. Called as the rider checks out (or the day is ended
 * with the store still open). Each draft is cleared only once it is saved, so a failure keeps it.
 */
export function flushVisitDrafts(userId: string, stop: VisitStop, store: Store | null = browserStore(), db: DatabaseService = appDb): { stock: number; shelf: number } {
  const done = { stock: 0, shelf: 0 };
  const stock = loadStockDraft(userId, stop.id, store);
  if (stock) {
    let ok = true;
    for (const mode of ['COUNT', 'SALES'] as const) {
      if (!Object.keys(entered(stock.quantities[mode])).length) continue;
      try { if (saveVisitStock(stop, mode, stock.quantities[mode], stock.extraIds, db)) done.stock += 1; } catch { ok = false; }
    }
    if (ok) clearStockDraft(userId, stop.id, store);
  }
  const shelf = loadShelfDraft(userId, stop.id, store);
  if (shelf && (shelf.before.length || shelf.after.length)) {
    try { if (saveVisitShelf(stop, shelf, db)) done.shelf += 1; clearShelfDraft(userId, stop.id, store); } catch { /* kept for the next try */ }
  }
  return done;
}
