/**
 * Shelf stock counts: what to count at a store, what to expect on the shelf, and how each store
 * stands. Pure functions so the form, the store page and the overview agree.
 *
 * What the store "carries" = products it has ordered (any order that was not cancelled) or that were
 * counted there before. Only active products are listed; anything else is behind "add another
 * product" on the form.
 */
import type { Product, SecondaryOrder, StockCount } from './types';
import { productLabel } from './sub-brands';
import { shelfForecast } from './store-records';

const DAY = 86400000;
const day = (value?: string) => (value || '').slice(0, 10);
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);

export interface SheetRow {
  productId: string;
  label: string;
  fullName: string;
  brandCode: string;
  subBrandId?: string;
  lastQty: number | null;
  lastDateAd: string | null;
  /** Units ordered for the store since the last count (not cancelled). */
  deliveredSince: number;
  /** Units sold per day, from the last two counts; null until there are two. */
  perDay: number | null;
  /** What should be on the shelf today; null when there is no earlier count. */
  expected: number | null;
}

export interface SheetInput {
  storeId: string;
  products: Product[];
  secondaryOrders: SecondaryOrder[];
  stockCounts: StockCount[];
  todayAd: string;
  /** The store's brands; null or empty = all brands. */
  brandCodes?: string[] | null;
  /** Units the records say are in the store, per product. Products with stock there are listed too. */
  stock?: Map<string, number>;
  /**
   * A distributor: what to expect on the shelf is what its own stock records say (deliveries in, orders
   * billed to its stores out), not a forecast from its purchase orders. A distributor with no history lists every active product.
   */
  distributor?: boolean;
}

function storeCounts(input: SheetInput) {
  return input.stockCounts.filter((count) => count.entityId === input.storeId)
    .sort((a, b) => (day(a.dateAd) || day(a.createdAt)).localeCompare(day(b.dateAd) || day(b.createdAt)));
}

/** The rows to count at a store, most-ordered first. */
export function countSheet(input: SheetInput): { rows: SheetRow[]; others: Product[]; hiddenAtZero: number } {
  const brands = input.brandCodes?.length ? input.brandCodes.map((code) => code.toUpperCase()) : null;
  const active = input.products.filter((product) => product.active !== false && (!brands || brands.includes(String(product.brandCode).toUpperCase())));
  const orders = input.secondaryOrders.filter((order) => order.entityId === input.storeId && order.status !== 'CANCELLED');
  const counts = storeCounts(input);
  const forecast = shelfForecast(counts, orders);
  const ordered = new Map<string, number>();
  for (const order of orders) for (const item of order.items) ordered.set(item.productId, (ordered.get(item.productId) || 0) + (item.totalUnits || 0));
  const counted = new Set(counts.flatMap((count) => count.items.map((item) => item.productId)));
  const stocked = input.stock || new Map<string, number>();
  const known = active.filter((product) => ordered.has(product.id) || counted.has(product.id) || stocked.has(product.id));
  // A new store has no history yet: list every product of its brands so opening stock can be entered.
  const carried = known.length ? known : (brands || input.distributor ? active : []);

  const rows = carried.map((product): SheetRow => {
    const last = [...counts].reverse().find((count) => count.items.some((item) => item.productId === product.id));
    const lastItem = last?.items.find((item) => item.productId === product.id);
    const lastDateAd = last ? day(last.dateAd) || day(last.createdAt) : null;
    const deliveredSince = orders.filter((order) => !lastDateAd || day(order.orderDateAd) > lastDateAd)
      .reduce((sum, order) => sum + order.items.filter((item) => item.productId === product.id).reduce((acc, item) => acc + (item.totalUnits || 0), 0), 0);
    const perDay = forecast.find((row) => row.productId === product.id)?.perDay ?? null;
    const expected = input.distributor
      ? (stocked.has(product.id) ? Math.max(0, Math.round(stocked.get(product.id) || 0)) : null)
      : lastItem && lastDateAd
        ? Math.max(0, Math.round(lastItem.shelfQty + deliveredSince - (perDay || 0) * Math.max(0, daysBetween(lastDateAd, input.todayAd))))
        : null;
    return { productId: product.id, label: productLabel(product), fullName: product.name, brandCode: product.brandCode, subBrandId: product.subBrandId,
      lastQty: lastItem ? lastItem.shelfQty : null, lastDateAd, deliveredSince, perDay, expected };
  }).sort((a, b) => (ordered.get(b.productId) || 0) - (ordered.get(a.productId) || 0) || a.label.localeCompare(b.label));

  // Counted at zero last time and not billed since: nothing to count until a new order comes in.
  // They stay under "add another product" in case the store got stock some other way.
  const soldOut = rows.filter((row) => row.lastQty === 0 && row.deliveredSince === 0 && !((stocked.get(row.productId) || 0) > 0));
  const out = new Set(soldOut.map((row) => row.productId));
  return {
    rows: rows.filter((row) => !out.has(row.productId)),
    others: active.filter((product) => !carried.some((row) => row.id === product.id) || out.has(product.id)),
    hiddenAtZero: soldOut.length,
  };
}

export type RowCheck = 'OK' | 'MORE_THAN_POSSIBLE' | 'MUCH_LOWER' | 'OUT';

/**
 * Sense-check one count. More than last count + units delivered means a miscount or stock from
 * another supplier; much lower than expected is worth a second look.
 */
export function checkCount(row: Pick<SheetRow, 'lastQty' | 'deliveredSince' | 'expected'>, qty: number): RowCheck {
  if (qty === 0) return 'OUT';
  if (row.lastQty !== null && qty > row.lastQty + row.deliveredSince) return 'MORE_THAN_POSSIBLE';
  if (row.expected !== null && row.expected >= 6 && qty < row.expected * 0.5) return 'MUCH_LOWER';
  return 'OK';
}

/**
 * How a count compares with what the system said was in stock. `system` is the stock the records showed
 * just before the count (undefined or null: nothing was recorded yet, so this count is the opening stock).
 */
export type CountGap = { kind: 'FIRST' } | { kind: 'MATCH'; diff: 0 } | { kind: 'SHORT'; diff: number } | { kind: 'EXTRA'; diff: number };
export function countGap(counted: number, system: number | null | undefined): CountGap {
  if (system === undefined || system === null) return { kind: 'FIRST' };
  const diff = Math.round(counted) - Math.round(system);
  if (diff === 0) return { kind: 'MATCH', diff: 0 };
  return diff < 0 ? { kind: 'SHORT', diff } : { kind: 'EXTRA', diff };
}

/**
 * The items to save: counted rows only, with the previous count and the drop flag set properly.
 * `stock` is what the records showed in stock at that moment; it is kept with the count so the
 * difference (counted minus system) can always be shown later.
 */
export function buildCountItems(rows: SheetRow[], quantities: Record<string, number | null | undefined>, stock?: Map<string, number>) {
  return rows.filter((row) => typeof quantities[row.productId] === 'number').map((row) => {
    const shelfQty = Math.max(0, Math.round(quantities[row.productId] as number));
    const previousQty = row.lastQty ?? 0;
    const system = stock?.get(row.productId);
    return { productId: row.productId, productName: row.fullName, brandCode: row.brandCode, ...(row.subBrandId ? { subBrandId: row.subBrandId } : {}),
      shelfQty, previousQty, flaggedDrop: row.lastQty !== null && row.lastQty > 0 && shelfQty < row.lastQty * 0.5,
      ...(typeof system === 'number' ? { systemQty: Math.round(system) } : {}) };
  });
}

export interface StoreStockStatus {
  storeId: string;
  lastCountAd: string | null;
  daysSinceCount: number | null;
  outOfStock: number;
  runningLow: number;
  counted: number;
}

/** How a store stands: when it was last counted and how many products are out or running low (≤ 7 days left). */
export function storeStockStatus(storeId: string, stockCounts: StockCount[], secondaryOrders: SecondaryOrder[], todayAd: string): StoreStockStatus {
  const counts = stockCounts.filter((count) => count.entityId === storeId);
  const orders = secondaryOrders.filter((order) => order.entityId === storeId && order.status !== 'CANCELLED');
  const rows = shelfForecast(counts, orders);
  // "Sold today" entries update stock but are not shelf counts.
  const lastCountAd = counts.filter((count) => count.mode !== 'SALES').map((count) => day(count.dateAd) || day(count.createdAt)).sort().pop() || null;
  return {
    storeId, lastCountAd, daysSinceCount: lastCountAd ? daysBetween(lastCountAd, todayAd) : null,
    outOfStock: rows.filter((row) => row.status === 'OUT').length,
    runningLow: rows.filter((row) => row.daysLeft !== null && row.daysLeft <= 7 && row.status !== 'OUT').length,
    counted: rows.length,
  };
}
