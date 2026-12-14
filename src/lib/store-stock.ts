/**
 * A store's stock, kept like a running account per product.
 *
 *   + Received   stock delivered to the store (a delivered dispatch, or an older delivered store
 *                order that has no dispatch)
 *   − Sold       units the store reported selling ("Sold today" entries)
 *   = Balance
 *   Count        a shelf count ("Stock on shelf now") replaces the balance with what was counted.
 *                Fewer than the records = sold (worked out from the count); more = found.
 *
 * Closing = opening + received − sold + found, for any period. Pure functions, so the
 * entry forms, the store's balance sheet and the overview all agree.
 */
import { dispatchStatus } from './dispatch-flow';
import type { Dispatch, DispatchStatus, SecondaryOrder, StockCount } from './types';

/**
 * RECEIVED / SOLD / COUNT work at any store. SUPPLIED and RESTORED are for a distributor's own stock:
 * units billed to a store it supplies go out the day the order is billed (SUPPLIED), and come back
 * if that order is cancelled (RESTORED).
 */
export type MovementKind = 'RECEIVED' | 'SOLD' | 'COUNT' | 'SUPPLIED' | 'RESTORED';

export interface StockMovement {
  productId: string;
  productName: string;
  brandCode: string;
  dateAd: string;
  kind: MovementKind;
  /** Units in (+) or out (−). For a count, the count difference. */
  change: number;
  /** For a count: what was counted. */
  counted?: number;
  balanceBefore: number;
  balanceAfter: number;
  /** DP-0045, SO-0108, or who made the entry. */
  ref: string;
  by?: string;
  /** True for the first record of a product at the store, when it was a count (its opening stock). */
  opening?: boolean;
  /** Whose stock this movement belongs to (the store or distributor the sheet was built for). */
  holderId?: string;
  /** SUPPLIED / RESTORED: the store the units were billed to, and the documents. */
  toStoreId?: string;
  toStoreName?: string;
  orderNumber?: string;
  dispatchNumber?: string;
  dispatchId?: string;
  /** SUPPLIED: how far the delivery to that store has got. */
  deliveryStatus?: DispatchStatus;
  /** SUPPLIED / RESTORED before the product's first count: listed, but the opening count sets the balance, so they do not move it. */
  preOpening?: boolean;
  /** A RESTORED line that changed nothing, because a count after the billing already shows those units. */
  note?: string;
}

export interface StockInput {
  storeId: string;
  dispatches: Dispatch[];
  secondaryOrders: SecondaryOrder[];
  stockCounts: StockCount[];
}

const day = (value?: string) => (value || '').slice(0, 10);
/** The Nepal calendar day of a timestamp (UTC+5:45). */
const nepalDay = (iso?: string) => { const time = Date.parse(iso || ''); return Number.isNaN(time) ? '' : new Date(time + 345 * 60000).toISOString().slice(0, 10); };
const RANK: Record<MovementKind, number> = { RECEIVED: 0, SOLD: 1, SUPPLIED: 1, RESTORED: 1, COUNT: 2 };
const OPEN_DISPATCH = new Set(['ORDER_RECEIVED', 'PACKED', 'DISPATCHED']);

const forStore = (storeId: string, record: { storeId?: string; branchId?: string; distributorId?: string; entityId?: string }) =>
  record.storeId ? record.storeId === storeId : record.branchId ? record.branchId === storeId : (record.entityId || record.distributorId) === storeId;

/** True when an entry is a "Sold today" entry rather than a shelf count. */
export const isSalesEntry = (count: Pick<StockCount, 'mode'>) => count.mode === 'SALES';

type SupplyMeta = Pick<StockMovement, 'toStoreId' | 'toStoreName' | 'orderNumber' | 'dispatchNumber' | 'dispatchId' | 'deliveryStatus'>;
interface RawEvent { productId: string; productName: string; brandCode: string; dateAd: string; at: string; kind: MovementKind; qty: number; ref: string; by?: string; rank: number; meta?: SupplyMeta; since?: string }

function rawEvents(input: StockInput): RawEvent[] {
  const events: RawEvent[] = [];
  const dispatched = new Set<string>();
  for (const disp of input.dispatches) {
    if (!forStore(input.storeId, disp)) continue;
    if (disp.orderId) dispatched.add(disp.orderId);
    // Older dispatches have no status: they count as delivered on their dispatch date.
    const delivered = disp.status === 'DELIVERED' || (!disp.status && !!disp.dispatchDateAd);
    if (!delivered) continue;
    const dateAd = day(disp.deliveredDateAd || disp.dispatchDateAd || disp.createdAt);
    if (!dateAd) continue;
    for (const item of disp.items) {
      const qty = item.quantityPcs ?? item.quantity ?? 0;
      if (qty > 0) events.push({ productId: item.productId, productName: item.productName, brandCode: item.brandCode, dateAd, at: disp.createdAt || dateAd, kind: 'RECEIVED', qty, ref: disp.dispatchNumber || disp.orderNumber || 'Delivery', rank: RANK.RECEIVED });
    }
  }
  // A distributor's own stock: what it supplies to the stores inside it goes out when the order is billed.
  for (const disp of input.dispatches) {
    if (disp.fulfilledBy !== 'DISTRIBUTOR' || disp.fulfillerId !== input.storeId || disp.storeId === input.storeId) continue;
    const billedOn = day(disp.orderDateAd) || nepalDay(disp.createdAt);
    if (!billedOn) continue;
    const status = dispatchStatus(disp);
    const cancelled = [...(disp.statusHistory || [])].reverse().find((change) => change.status === 'CANCELLED');
    const cameBackOn = status === 'CANCELLED' ? (nepalDay(cancelled?.at) || billedOn) : '';
    const meta: SupplyMeta = { toStoreId: disp.storeId, toStoreName: disp.storeName, orderNumber: disp.orderNumber, dispatchNumber: disp.dispatchNumber, dispatchId: disp.id, deliveryStatus: status };
    const ref = disp.orderNumber || disp.dispatchNumber || 'Order';
    for (const item of disp.items) {
      const qty = item.quantityPcs ?? item.quantity ?? 0;
      if (qty <= 0) continue;
      const base = { productId: item.productId, productName: item.productName, brandCode: item.brandCode, qty, ref, meta };
      events.push({ ...base, dateAd: billedOn, at: disp.createdAt || billedOn, kind: 'SUPPLIED', rank: RANK.SUPPLIED });
      if (status === 'CANCELLED') events.push({ ...base, dateAd: cameBackOn < billedOn ? billedOn : cameBackOn, at: cancelled?.at || disp.createdAt || billedOn, kind: 'RESTORED', rank: RANK.RESTORED, since: disp.createdAt || billedOn });
    }
  }
  // Older store orders delivered without a dispatch order.
  for (const order of input.secondaryOrders) {
    if (order.entityId !== input.storeId || order.status !== 'DELIVERED' || dispatched.has(order.id)) continue;
    for (const item of order.items) {
      const qty = (item.totalUnits || 0) + (item.freeUnits || 0);
      if (qty > 0) events.push({ productId: item.productId, productName: item.productName, brandCode: item.brandCode, dateAd: day(order.orderDateAd), at: order.createdAt, kind: 'RECEIVED', qty, ref: order.orderNumber || 'Store order', rank: RANK.RECEIVED });
    }
  }
  for (const count of input.stockCounts) {
    if (count.entityId !== input.storeId) continue;
    const dateAd = day(count.dateAd) || day(count.createdAt);
    const sales = isSalesEntry(count);
    for (const item of count.items) {
      if (sales) { if ((item.soldQty || 0) > 0) events.push({ productId: item.productId, productName: item.productName, brandCode: item.brandCode, dateAd, at: count.createdAt, kind: 'SOLD', qty: item.soldQty || 0, ref: 'Sales entry', by: count.officerName, rank: RANK.SOLD }); }
      else events.push({ productId: item.productId, productName: item.productName, brandCode: item.brandCode, dateAd, at: count.createdAt, kind: 'COUNT', qty: Math.max(0, item.shelfQty || 0), ref: 'Shelf count', by: count.officerName, rank: RANK.COUNT });
    }
  }
  // A product counted earlier the same day than an order was billed: the count came first, so the billing comes after it.
  const countedAt = new Map<string, string>();
  for (const event of events) if (event.kind === 'COUNT') { const key = `${event.dateAd}|${event.productId}`; if ((countedAt.get(key) || '') < event.at) countedAt.set(key, event.at); }
  for (const event of events) {
    if (event.kind !== 'SUPPLIED' && event.kind !== 'RESTORED') continue;
    const counted = countedAt.get(`${event.dateAd}|${event.productId}`);
    if (counted && counted < event.at) event.rank = 3;
  }
  // Within a day: deliveries, then sales and supplies, then counts (a count is the day's end state).
  return events.sort((a, b) => a.dateAd.localeCompare(b.dateAd) || a.rank - b.rank || (a.at || '').localeCompare(b.at || ''));
}

/** Every stock movement at a store, oldest first, with the running balance per product. */
export function stockMovements(input: StockInput): StockMovement[] {
  const events = rawEvents(input);
  const willBeCounted = new Set(events.filter((event) => event.kind === 'COUNT').map((event) => event.productId));
  const balance = new Map<string, number>();
  // Products with a delivery, a sale or a count: the first count of any other product is its opening stock.
  const known = new Set<string>();
  const counted = new Set<string>();
  const lastCountAt = new Map<string, string>();
  return events.map((event) => {
    const before = balance.get(event.productId) || 0;
    const supply = event.kind === 'SUPPLIED' || event.kind === 'RESTORED';
    // The opening count sets a distributor's balance, so units billed before it are listed but not taken off.
    const preOpening = supply && willBeCounted.has(event.productId) && !counted.has(event.productId);
    let after: number;
    let note: string | undefined;
    if (preOpening) after = before;
    else if (event.kind === 'RECEIVED') after = before + event.qty;
    else if (event.kind === 'SOLD' || event.kind === 'SUPPLIED') after = before - event.qty;
    else if (event.kind === 'RESTORED') {
      // A count taken after the billing already shows the units that never left.
      const alreadyCounted = (lastCountAt.get(event.productId) || '') > (event.since || '');
      after = alreadyCounted ? before : before + event.qty;
      if (alreadyCounted) note = 'Already in a later count';
    } else after = event.qty;
    const opening = event.kind === 'COUNT' && !known.has(event.productId);
    if (event.kind === 'RECEIVED' || event.kind === 'SOLD' || event.kind === 'COUNT') known.add(event.productId);
    if (event.kind === 'COUNT') { counted.add(event.productId); lastCountAt.set(event.productId, event.at); }
    balance.set(event.productId, after);
    const change = preOpening ? (event.kind === 'SUPPLIED' ? -event.qty : event.qty) : after - before;
    return {
      productId: event.productId, productName: event.productName, brandCode: event.brandCode, dateAd: event.dateAd, kind: event.kind,
      change, ...(event.kind === 'COUNT' ? { counted: event.qty } : {}), balanceBefore: before, balanceAfter: after,
      ref: event.ref, ...(event.by ? { by: event.by } : {}), ...(opening ? { opening: true } : {}),
      holderId: input.storeId, ...(event.meta || {}), ...(preOpening ? { preOpening: true } : {}), ...(note ? { note } : {}),
    };
  });
}

/** Units on the way to the store: dispatch orders not delivered yet, and store orders without one. */
export function onOrder(input: Pick<StockInput, 'storeId' | 'dispatches' | 'secondaryOrders'>): Map<string, number> {
  const result = new Map<string, number>();
  const add = (id: string, qty: number) => result.set(id, (result.get(id) || 0) + qty);
  const dispatched = new Set<string>();
  for (const disp of input.dispatches) {
    if (!forStore(input.storeId, disp)) continue;
    if (disp.orderId) dispatched.add(disp.orderId);
    if (!disp.status || !OPEN_DISPATCH.has(disp.status)) continue;
    for (const item of disp.items) add(item.productId, item.quantityPcs ?? item.quantity ?? 0);
  }
  for (const order of input.secondaryOrders) {
    if (order.entityId !== input.storeId || dispatched.has(order.id) || !['PENDING_DISPATCH', 'DISPATCHED'].includes(order.status)) continue;
    for (const item of order.items) add(item.productId, (item.totalUnits || 0) + (item.freeUnits || 0));
  }
  return result;
}

/** What the records say is in the store now, per product. Products never received or counted are absent. */
export function currentStock(input: StockInput): Map<string, number> {
  const result = new Map<string, number>();
  for (const move of stockMovements(input)) result.set(move.productId, move.balanceAfter);
  return result;
}

export interface BalanceRow {
  productId: string;
  productName: string;
  brandCode: string;
  opening: number;
  received: number;
  /** Units sold: entered as sales, plus units gone as found by shelf counts. */
  sold: number;
  soldEntered: number;
  soldByCount: number;
  /** Units a count found above the records (opening stock, an unrecorded delivery, a miscount). */
  found: number;
  /** found − soldByCount: what counts changed in total. */
  countDifference: number;
  /** A distributor's stock: units billed to the stores it supplies in the period. */
  supplied: number;
  /** Units that came back because such an order was cancelled. */
  restored: number;
  closing: number;
  onOrder: number;
  /** Units gone per day in the period: reported sales, any unreported drop found by counts, and (for a distributor) units billed to its stores. */
  perDay: number | null;
  /** Units sold per day at this store itself, without units supplied on to other stores. */
  soldPerDay: number | null;
  /** Days the closing stock lasts at that pace. */
  daysLeft: number | null;
  lastCountAd: string | null;
  status: 'OUT' | 'LOW' | 'OK' | 'NEGATIVE' | 'NO_SALES';
  /** The first count at the store: its opening stock, wherever it came from. */
  openingToDate: number;
  /** Up to the end of the period: units delivered through this system (our dispatches and store orders). */
  billedToDate: number;
  /** Up to the end of the period: units that later counts found above the records (stock that came in without an order here). */
  notBilledToDate: number;
  /** Where the store's stock of this product came from. */
  source: StockSource;
  movements: StockMovement[];
}

/**
 * SYSTEM: everything after the opening stock was billed through this system. OPENING: only the opening
 * stock so far. NOT_BILLED: stock appeared in counts with no order here. MIXED: billed here, and some appeared without an order.
 */
export type StockSource = 'SYSTEM' | 'OPENING' | 'NOT_BILLED' | 'MIXED' | 'NONE';
export const stockSource = (billed: number, notBilled: number, opening = 0): StockSource =>
  billed > 0 && notBilled > 0 ? 'MIXED' : notBilled > 0 ? 'NOT_BILLED' : billed > 0 ? 'SYSTEM' : opening > 0 ? 'OPENING' : 'NONE';

export interface BalanceSheet {
  rows: BalanceRow[];
  totals: { opening: number; received: number; sold: number; found: number; countDifference: number; supplied: number; restored: number; closing: number; onOrder: number };
  from: string;
  to: string;
  days: number;
}

const DAY = 86400000;
function sumRows(rows: BalanceRow[]) {
  return rows.reduce((sum, row) => ({
    opening: sum.opening + row.opening, received: sum.received + row.received, sold: sum.sold + row.sold, found: sum.found + row.found,
    countDifference: sum.countDifference + row.countDifference, supplied: sum.supplied + row.supplied, restored: sum.restored + row.restored,
    closing: sum.closing + row.closing, onOrder: sum.onOrder + row.onOrder,
  }), { opening: 0, received: 0, sold: 0, found: 0, countDifference: 0, supplied: 0, restored: 0, closing: 0, onOrder: 0 });
}
export const daysBetween = (from: string, to: string) => Math.max(1, Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY) + 1);

/** The balance sheet of one store for a period (dates inclusive, AD). */
export function balanceSheet(input: StockInput, from: string, to: string, lowDays = 7): BalanceSheet {
  const moves = stockMovements(input);
  const pending = onOrder(input);
  const ids = [...new Set([...moves.map((move) => move.productId), ...pending.keys()])];
  const days = daysBetween(from, to);
  const rows = ids.map((productId): BalanceRow => {
    const own = moves.filter((move) => move.productId === productId);
    const before = own.filter((move) => move.dateAd < from && !move.preOpening);
    const inside = own.filter((move) => move.dateAd >= from && move.dateAd <= to);
    // The first count of a product at a store is its opening stock, wherever that stock came from.
    const openingCount = inside.filter((move) => move.opening).reduce((sum, move) => sum + move.change, 0);
    const opening = (before.length ? before[before.length - 1].balanceAfter : 0) + openingCount;
    const received = inside.filter((move) => move.kind === 'RECEIVED').reduce((sum, move) => sum + move.change, 0);
    const soldEntered = inside.filter((move) => move.kind === 'SOLD').reduce((sum, move) => sum - move.change, 0);
    const counts = inside.filter((move) => move.kind === 'COUNT' && !move.opening);
    // A count below the records means those units sold (or went missing); above means they were found.
    const soldByCount = counts.reduce((sum, move) => sum + Math.max(0, -move.change), 0);
    const found = counts.reduce((sum, move) => sum + Math.max(0, move.change), 0);
    const sold = soldEntered + soldByCount;
    const countDifference = found - soldByCount;
    // Units billed to the stores a distributor supplies leave its stock; a cancelled order puts them back.
    const supplied = inside.filter((move) => move.kind === 'SUPPLIED' && !move.preOpening).reduce((sum, move) => sum - move.change, 0);
    const restored = inside.filter((move) => move.kind === 'RESTORED' && !move.preOpening).reduce((sum, move) => sum + move.change, 0);
    const closing = opening + received + restored - supplied - sold + found;
    const active = inside.length > 0 || opening !== 0;
    const perDay = active ? Math.round(((sold + supplied - restored) / days) * 10) / 10 : null;
    const soldPerDay = active ? Math.round((sold / days) * 10) / 10 : null;
    const daysLeft = perDay && perDay > 0 ? Math.round((Math.max(0, closing) / perDay) * 10) / 10 : null;
    const lastCount = [...own].reverse().find((move) => move.kind === 'COUNT');
    const name = own[own.length - 1] || null;
    const toDate = own.filter((move) => move.dateAd <= to);
    const billedToDate = toDate.filter((move) => move.kind === 'RECEIVED').reduce((sum, move) => sum + move.change, 0);
    const openingToDate = toDate.filter((move) => move.opening).reduce((sum, move) => sum + Math.max(0, move.change), 0);
    const notBilledToDate = toDate.filter((move) => move.kind === 'COUNT' && !move.opening).reduce((sum, move) => sum + Math.max(0, move.change), 0);
    const status: BalanceRow['status'] = closing < 0 ? 'NEGATIVE' : closing === 0 ? 'OUT' : daysLeft !== null && daysLeft <= lowDays ? 'LOW' : perDay === 0 ? 'NO_SALES' : 'OK';
    return {
      productId, productName: name?.productName || '', brandCode: name?.brandCode || '', opening, received, sold, soldEntered, soldByCount, found, countDifference, supplied, restored, closing,
      onOrder: pending.get(productId) || 0, perDay, soldPerDay, daysLeft, lastCountAd: lastCount?.dateAd || null, status,
      openingToDate, billedToDate, notBilledToDate, source: stockSource(billedToDate, notBilledToDate, openingToDate), movements: inside,
    };
  });
  const totals = sumRows(rows);
  const rank = { NEGATIVE: 0, OUT: 1, LOW: 2, OK: 3, NO_SALES: 4 } as const;
  rows.sort((a, b) => rank[a.status] - rank[b.status] || (a.daysLeft ?? 9999) - (b.daysLeft ?? 9999) || a.productName.localeCompare(b.productName));
  return { rows, totals, from, to, days };
}

/** One "Sold today" entry: units sold per product, with the balance before and after. */
export function buildSalesItems(rows: { productId: string; productName: string; brandCode: string; subBrandId?: string }[], sold: Record<string, number | null | undefined>, stock: Map<string, number>) {
  return rows.filter((row) => typeof sold[row.productId] === 'number' && (sold[row.productId] as number) > 0).map((row) => {
    const soldQty = Math.max(0, Math.round(sold[row.productId] as number));
    const before = stock.get(row.productId) || 0;
    return { productId: row.productId, productName: row.productName, brandCode: row.brandCode, ...(row.subBrandId ? { subBrandId: row.subBrandId } : {}),
      soldQty, previousQty: before, shelfQty: Math.max(0, before - soldQty), flaggedDrop: false };
  });
}

/** Days of stock left at a pace, and the status that follows. */
function standing(closing: number, perDay: number | null, lowDays = 7): { daysLeft: number | null; status: BalanceRow['status'] } {
  const daysLeft = perDay && perDay > 0 ? Math.round((Math.max(0, closing) / perDay) * 10) / 10 : null;
  return { daysLeft, status: closing < 0 ? 'NEGATIVE' : closing === 0 ? 'OUT' : daysLeft !== null && daysLeft <= lowDays ? 'LOW' : perDay === 0 ? 'NO_SALES' : 'OK' };
}

/** Several stores' sheets as one (an MT chain with its outlets). */
export function mergeSheets(sheets: BalanceSheet[]): BalanceSheet {
  if (sheets.length === 1) return sheets[0];
  const byId = new Map<string, BalanceRow>();
  for (const sheet of sheets) for (const row of sheet.rows) {
    const prev = byId.get(row.productId);
    // Combined, stock a distributor passes on to its stores is a transfer inside the group, so the pace is what the stores themselves sell.
    if (!prev) { byId.set(row.productId, { ...row, perDay: row.soldPerDay, ...standing(row.closing, row.soldPerDay), movements: [...row.movements] }); continue; }
    const closing = prev.closing + row.closing;
    const perDay = prev.perDay === null && row.soldPerDay === null ? null : Math.round(((prev.perDay || 0) + (row.soldPerDay || 0)) * 10) / 10;
    const { daysLeft, status } = standing(closing, perDay);
    byId.set(row.productId, {
      ...prev, opening: prev.opening + row.opening, received: prev.received + row.received, sold: prev.sold + row.sold,
      soldEntered: prev.soldEntered + row.soldEntered, soldByCount: prev.soldByCount + row.soldByCount, found: prev.found + row.found,
      countDifference: prev.countDifference + row.countDifference, supplied: prev.supplied + row.supplied, restored: prev.restored + row.restored,
      closing, onOrder: prev.onOrder + row.onOrder, perDay, soldPerDay: perDay, daysLeft,
      openingToDate: prev.openingToDate + row.openingToDate, billedToDate: prev.billedToDate + row.billedToDate, notBilledToDate: prev.notBilledToDate + row.notBilledToDate,
      source: stockSource(prev.billedToDate + row.billedToDate, prev.notBilledToDate + row.notBilledToDate, prev.openingToDate + row.openingToDate),
      lastCountAd: [prev.lastCountAd, row.lastCountAd].filter(Boolean).sort().pop() || null,
      status,
      movements: [...prev.movements, ...row.movements].sort((a, b) => a.dateAd.localeCompare(b.dateAd)),
    });
  }
  const rows = [...byId.values()];
  const totals = sumRows(rows);
  return { rows, totals, from: sheets[0]?.from || '', to: sheets[0]?.to || '', days: sheets[0]?.days || 1 };
}

// ---- A distributor's supply log: every order billed to a store inside it -------------------------

export interface SupplyLine {
  productId: string;
  productName: string;
  brandCode: string;
  qty: number;
  /** The distributor's stock of this product just before the billing, and just after. */
  balanceBefore: number;
  balanceAfter: number;
  /** Billed before the product's first count: listed, but the opening count sets the balance. */
  beforeFirstCount: boolean;
  /** Units that came back because the order was cancelled. */
  restoredQty: number;
  note?: string;
}

export interface SupplyEntry {
  dispatchId: string;
  /** The day the order was billed. */
  dateAd: string;
  storeId: string;
  storeName: string;
  orderNumber: string;
  dispatchNumber: string;
  status: DispatchStatus;
  units: number;
  cancelled: boolean;
  /** The day the stock came back, when the order was cancelled. */
  restoredOn?: string;
  lines: SupplyLine[];
}

/**
 * Every order billed to a store inside this distributor, newest first, with how each one took stock
 * off the distributor: product by product, the balance before and after.
 */
export function supplyLog(input: StockInput): SupplyEntry[] {
  const entries = new Map<string, SupplyEntry>();
  for (const move of stockMovements(input)) {
    if ((move.kind !== 'SUPPLIED' && move.kind !== 'RESTORED') || !move.dispatchId) continue;
    let entry = entries.get(move.dispatchId);
    if (!entry) {
      entry = { dispatchId: move.dispatchId, dateAd: move.dateAd, storeId: move.toStoreId || '', storeName: move.toStoreName || 'Store', orderNumber: move.orderNumber || '', dispatchNumber: move.dispatchNumber || '',
        status: move.deliveryStatus || 'DISPATCHED', units: 0, cancelled: false, lines: [] };
      entries.set(move.dispatchId, entry);
    }
    let line = entry.lines.find((row) => row.productId === move.productId);
    if (move.kind === 'SUPPLIED') {
      if (!line) { line = { productId: move.productId, productName: move.productName, brandCode: move.brandCode, qty: 0, balanceBefore: move.balanceBefore, balanceAfter: move.balanceAfter, beforeFirstCount: !!move.preOpening, restoredQty: 0 }; entry.lines.push(line); }
      line.qty += -move.change; line.balanceAfter = move.balanceAfter;
      entry.units += -move.change;
    } else {
      entry.cancelled = true; entry.restoredOn = move.dateAd;
      if (line) { line.restoredQty += move.preOpening ? 0 : move.change; if (move.note) line.note = move.note; }
    }
  }
  return [...entries.values()].reverse();
}
