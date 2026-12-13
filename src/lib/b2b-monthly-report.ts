/**
 * The B2B monthly sales sheet: what the stores sold, received and hold, by store, product and day.
 *
 * Every stock figure comes from the same running account the store pages use (`balanceSheet` in
 * store-stock.ts), and the per-day split is cut from that account's own movements. So the days add up to
 * the month, and the month matches what each store's page says. Pure functions: the app page and the
 * shared links build the sheet the same way.
 *
 *   Units sold   what the store reported selling ("Sold today"), plus units a shelf count found missing
 *   Received     delivered dispatches (and older delivered store orders)
 *   Found        units a count found above the records
 *   Opening / closing   stock at the start of the first day / the end of the last day
 *   Orders       store orders placed in the period (not cancelled), units and value billed
 *   Calls        logged calls to the store; productive = an order or a payment promised
 */
import type { CallLog, Dispatch, Product, SecondaryOrder, StockCount, Visit } from './types';
import { balanceSheet, type BalanceRow, type StockInput } from './store-stock';
import { lineSubBrandId, matchesBrandFilter, productLabel } from './sub-brands';
import { generateCSV } from './csv';

export interface B2BStore { id: string; name: string; kind: 'BRANCH' | 'RETAILER'; chainName?: string; place?: string; officerName?: string }

export interface B2BReportInput {
  stores: B2BStore[];
  products: Product[];
  dispatches: Dispatch[];
  secondaryOrders: SecondaryOrder[];
  stockCounts: StockCount[];
  visits: Visit[];
  callLogs: CallLog[];
  /** 'ALL', a brand code, or "BRAND/sub-brand-id". */
  brand: string;
  /** Brands the viewer may see. Everything else is left out whatever `brand` says. */
  allowedBrands?: string[] | 'ALL';
  from: string;
  to: string;
  /** False: no rupee amount is worked out or returned. */
  withMoney: boolean;
}

export interface B2BProductColumn { id: string; name: string; brandCode: string; subBrandId?: string }

export interface B2BStoreRow {
  id: string; name: string; kind: 'BRANCH' | 'RETAILER'; chain: string; place: string; officer: string;
  visits: number; calls: number; productiveCalls: number; productivePct: number | null;
  activeDays: number; lastEntryAd: string | null;
  opening: number; received: number; sold: number; found: number; closing: number;
  unitsPerDay: number | null; unitsPerProductiveCall: number | null;
  orders: number; orderUnits: number; freeUnits: number; orderCents: number;
  outOfStock: number; lowStock: number; needsCheck: number;
  soldByProduct: Record<string, number>; receivedByProduct: Record<string, number>; closingByProduct: Record<string, number>;
}

export interface B2BDayRow {
  date: string; day: string; sold: number; received: number; found: number;
  orders: number; orderCents: number; visits: number; calls: number; productiveCalls: number; storesSelling: number;
  soldByProduct: Record<string, number>;
}

export interface B2BProductRow {
  id: string; name: string; brandCode: string;
  opening: number; received: number; sold: number; found: number; closing: number;
  storesSelling: number; storesStocking: number; storesOut: number;
  orderUnits: number; orderCents: number;
}

export interface B2BTotals {
  stores: number; storesSelling: number; storesActive: number;
  opening: number; received: number; sold: number; found: number; closing: number;
  visits: number; calls: number; productiveCalls: number; productivePct: number | null;
  orders: number; orderUnits: number; freeUnits: number; orderCents: number;
  outOfStock: number; lowStock: number; needsCheck: number;
}

export interface B2BMonthlyReport {
  from: string; to: string; brand: string; withMoney: boolean;
  columns: B2BProductColumn[];
  stores: B2BStoreRow[];
  days: B2BDayRow[];
  products: B2BProductRow[];
  totals: B2BTotals;
  /** Opening and closing stock per product across all stores, for the daily sheet's footer. */
  openingByProduct: Record<string, number>; closingByProduct: Record<string, number>; receivedByProduct: Record<string, number>; soldByProduct: Record<string, number>;
}

const DAY_MS = 86400000;
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const day = (value?: string) => (value || '').slice(0, 10);
const MAX_DAYS = 93;
const PRODUCTIVE = new Set(['Order Received', 'Payment Promised']);

/** Every date from `from` to `to`, inclusive. At most about three months, so a bad range cannot run away. */
export function datesBetween(from: string, to: string): string[] {
  const start = Date.parse(`${from}T00:00:00Z`), end = Date.parse(`${to}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return [];
  const dates: string[] = [];
  for (let at = start; at <= end && dates.length < MAX_DAYS; at += DAY_MS) dates.push(new Date(at).toISOString().slice(0, 10));
  return dates;
}

const round1 = (value: number) => Math.round(value * 10) / 10;
const round2 = (value: number) => Math.round(value * 100) / 100;
const add = (map: Record<string, number>, key: string, by: number) => { if (by) map[key] = (map[key] || 0) + by; };

function group<T>(rows: T[], key: (row: T) => string | undefined): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const row of rows) { const id = key(row); if (!id) continue; const list = map.get(id); if (list) list.push(row); else map.set(id, [row]); }
  return map;
}

export function buildB2BMonthlyReport(input: B2BReportInput): B2BMonthlyReport {
  const { from, to, withMoney } = input;
  const dates = datesBetween(from, to);
  const inRange = (date: string) => date >= from && date <= to;
  const productById = new Map(input.products.map((product) => [product.id, product]));
  const allowed = input.allowedBrands === undefined || input.allowedBrands === 'ALL' ? null : new Set(input.allowedBrands.map((code) => code.toUpperCase()));
  const passes = (line: { productId: string; brandCode?: string; subBrandId?: string | null }) => {
    const brand = String(line.brandCode || productById.get(line.productId)?.brandCode || '').toUpperCase();
    if (allowed && !allowed.has(brand)) return false;
    return matchesBrandFilter(input.brand, { productId: line.productId, brandCode: brand, subBrandId: lineSubBrandId(line, input.products) }, input.products);
  };

  // Stock records, grouped once per store (the same rule the store pages use to pick a store's records).
  const dispatches = group(input.dispatches, (record) => record.storeId || record.branchId || record.distributorId);
  const orders = group(input.secondaryOrders, (order) => order.entityId);
  const counts = group(input.stockCounts, (count) => count.entityId);
  const visits = group(input.visits, (visit) => visit.entityId);
  const calls = group(input.callLogs, (log) => log.entityId);

  const dayRows = new Map<string, B2BDayRow>(dates.map((date) => [date, {
    date, day: WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()], sold: 0, received: 0, found: 0,
    orders: 0, orderCents: 0, visits: 0, calls: 0, productiveCalls: 0, storesSelling: 0, soldByProduct: {},
  }]));
  const sellers = new Map<string, Set<string>>(dates.map((date) => [date, new Set<string>()]));

  const productTotals = new Map<string, B2BProductRow>();
  const productRow = (id: string, row?: Pick<BalanceRow, 'productName' | 'brandCode'>): B2BProductRow => {
    let entry = productTotals.get(id);
    if (!entry) {
      const product = productById.get(id);
      entry = { id, name: productLabel(product, row?.productName || ''), brandCode: product?.brandCode || row?.brandCode || '', opening: 0, received: 0, sold: 0, found: 0, closing: 0, storesSelling: 0, storesStocking: 0, storesOut: 0, orderUnits: 0, orderCents: 0 };
      productTotals.set(id, entry);
    }
    return entry;
  };

  const storeRows: B2BStoreRow[] = [];
  for (const store of input.stores) {
    const stockInput: StockInput = {
      storeId: store.id,
      dispatches: dispatches.get(store.id) || [],
      secondaryOrders: orders.get(store.id) || [],
      stockCounts: counts.get(store.id) || [],
    };
    const sheet = balanceSheet(stockInput, from, to);
    const row: B2BStoreRow = {
      id: store.id, name: store.name, kind: store.kind, chain: store.chainName || '', place: store.place || '', officer: store.officerName || '',
      visits: 0, calls: 0, productiveCalls: 0, productivePct: null, activeDays: 0, lastEntryAd: null,
      opening: 0, received: 0, sold: 0, found: 0, closing: 0, unitsPerDay: null, unitsPerProductiveCall: null,
      orders: 0, orderUnits: 0, freeUnits: 0, orderCents: 0, outOfStock: 0, lowStock: 0, needsCheck: 0,
      soldByProduct: {}, receivedByProduct: {}, closingByProduct: {},
    };

    for (const line of sheet.rows) {
      if (!passes({ productId: line.productId, brandCode: line.brandCode })) continue;
      const product = productRow(line.productId, line);
      row.opening += line.opening; row.received += line.received; row.sold += line.sold; row.found += line.found; row.closing += line.closing;
      product.opening += line.opening; product.received += line.received; product.sold += line.sold; product.found += line.found; product.closing += line.closing;
      if (line.sold > 0) product.storesSelling++;
      if (line.closing > 0) product.storesStocking++;
      if (line.status === 'OUT') { row.outOfStock++; product.storesOut++; } else if (line.status === 'LOW') row.lowStock++; else if (line.status === 'NEGATIVE') row.needsCheck++;
      add(row.soldByProduct, line.productId, line.sold); add(row.receivedByProduct, line.productId, line.received); add(row.closingByProduct, line.productId, line.closing);
      // The day-by-day split of the same movements the totals above came from.
      for (const move of line.movements) {
        const target = dayRows.get(move.dateAd);
        if (!target) continue;
        if (move.kind === 'RECEIVED') target.received += move.change;
        else if (move.kind === 'SOLD' || (move.kind === 'COUNT' && !move.opening && move.change < 0)) {
          const units = -move.change;
          target.sold += units; add(target.soldByProduct, line.productId, units); sellers.get(move.dateAd)!.add(store.id);
        } else if (move.kind === 'COUNT' && !move.opening && move.change > 0) target.found += move.change;
      }
    }

    // Store orders placed in the period.
    for (const order of stockInput.secondaryOrders) {
      if (order.status === 'CANCELLED') continue;
      const date = day(order.orderDateAd);
      if (!inRange(date)) continue;
      const items = order.items.filter((item) => passes(item));
      if (!items.length) continue;
      const cents = withMoney ? items.reduce((sum, item) => sum + Math.round((item.totalAmount || 0) * 100), 0) : 0;
      row.orders++; row.orderUnits += items.reduce((sum, item) => sum + (item.totalUnits || 0), 0); row.freeUnits += items.reduce((sum, item) => sum + (item.freeUnits || 0), 0); row.orderCents += cents;
      const target = dayRows.get(date);
      if (target) { target.orders++; target.orderCents += cents; }
      for (const item of items) { const product = productRow(item.productId, { productName: item.productName, brandCode: item.brandCode }); product.orderUnits += item.totalUnits || 0; if (withMoney) product.orderCents += Math.round((item.totalAmount || 0) * 100); }
    }

    // Visits, calls and the days the store was worked on.
    const active = new Set<string>();
    for (const visit of visits.get(store.id) || []) {
      const date = day(visit.dateAd || visit.checkInTime);
      if (!inRange(date)) continue;
      row.visits++; active.add(date);
      const target = dayRows.get(date); if (target) target.visits++;
    }
    for (const entry of stockInput.stockCounts) {
      const date = day(entry.dateAd || entry.createdAt);
      if (!inRange(date)) continue;
      active.add(date);
      if (!row.lastEntryAd || date > row.lastEntryAd) row.lastEntryAd = date;
    }
    for (const log of calls.get(store.id) || []) {
      const date = day(log.dateAd || log.createdAt);
      if (!inRange(date)) continue;
      row.calls++;
      const productive = PRODUCTIVE.has(log.outcome);
      if (productive) row.productiveCalls++;
      const target = dayRows.get(date); if (target) { target.calls++; if (productive) target.productiveCalls++; }
    }
    row.activeDays = active.size;
    row.productivePct = row.calls ? round1((row.productiveCalls / row.calls) * 100) : null;
    row.unitsPerDay = row.activeDays ? round2(row.sold / row.activeDays) : null;
    row.unitsPerProductiveCall = row.productiveCalls ? round2(row.sold / row.productiveCalls) : null;
    storeRows.push(row);
  }

  for (const [date, target] of dayRows) target.storesSelling = sellers.get(date)!.size;

  // Only stores and products that did something in the scope are listed.
  const columns = [...productTotals.values()]
    .filter((product) => product.opening || product.received || product.sold || product.found || product.closing || product.orderUnits)
    .map((product) => ({ id: product.id, name: product.name, brandCode: product.brandCode, subBrandId: productById.get(product.id)?.subBrandId }))
    .sort((a, b) => a.brandCode.localeCompare(b.brandCode) || (a.subBrandId || '').localeCompare(b.subBrandId || '') || a.name.localeCompare(b.name));
  const columnIds = new Set(columns.map((column) => column.id));
  const products = [...productTotals.values()].filter((product) => columnIds.has(product.id)).sort((a, b) => b.sold - a.sold || a.name.localeCompare(b.name));

  const sum = (pick: (row: B2BStoreRow) => number) => storeRows.reduce((total, row) => total + pick(row), 0);
  const totals: B2BTotals = {
    stores: storeRows.length,
    storesSelling: storeRows.filter((row) => row.sold > 0).length,
    storesActive: storeRows.filter((row) => row.activeDays > 0 || row.orders > 0).length,
    opening: sum((row) => row.opening), received: sum((row) => row.received), sold: sum((row) => row.sold), found: sum((row) => row.found), closing: sum((row) => row.closing),
    visits: sum((row) => row.visits), calls: sum((row) => row.calls), productiveCalls: sum((row) => row.productiveCalls), productivePct: null,
    orders: sum((row) => row.orders), orderUnits: sum((row) => row.orderUnits), freeUnits: sum((row) => row.freeUnits), orderCents: sum((row) => row.orderCents),
    outOfStock: sum((row) => row.outOfStock), lowStock: sum((row) => row.lowStock), needsCheck: sum((row) => row.needsCheck),
  };
  totals.productivePct = totals.calls ? round1((totals.productiveCalls / totals.calls) * 100) : null;

  const byProduct = (pick: (row: B2BProductRow) => number) => Object.fromEntries(products.map((product) => [product.id, pick(product)]));
  return {
    from, to, brand: input.brand, withMoney, columns,
    stores: storeRows.sort((a, b) => b.sold - a.sold || a.name.localeCompare(b.name)),
    days: dates.map((date) => dayRows.get(date)!),
    products, totals,
    openingByProduct: byProduct((row) => row.opening), closingByProduct: byProduct((row) => row.closing),
    receivedByProduct: byProduct((row) => row.received), soldByProduct: byProduct((row) => row.sold),
  };
}

/** The month a date falls in, "2026-12". */
export const monthOf = (date: string) => date.slice(0, 7);
export const lastDayOfMonth = (month: string) => `${month}-${String(new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate()).padStart(2, '0')}`;

// ---------------------------------------------------------------------------------------------
// CSV: one file per view, written exactly as the screen shows it.
// ---------------------------------------------------------------------------------------------

const safeCell = (value: string | number | null | undefined): string | number => {
  if (value === null || value === undefined) return '';
  return typeof value === 'string' && /^[\s]*[=+\-@\t\r]/.test(value) ? `'${value}` : value;
};
function csv(headers: string[], rows: (string | number | null | undefined)[][]): string {
  const keys = headers.map((_, index) => String(index));
  return `﻿${generateCSV(keys.map((key, index) => ({ key, label: String(safeCell(headers[index])) })), rows.map((row) => Object.fromEntries(row.map((value, index) => [keys[index], safeCell(value)]))))}`;
}
const npr = (cents: number) => Math.round(cents) / 100;
export type B2BView = 'stores' | 'days' | 'matrix' | 'products';
export type B2BMeasure = 'sold' | 'received' | 'closing';
export const MEASURE_LABEL: Record<B2BMeasure, string> = { sold: 'Units sold', received: 'Units received', closing: 'Stock at the end' };

export function b2bCsv(report: B2BMonthlyReport, view: B2BView, options: { showMoney: boolean; showStaff: boolean; measure?: B2BMeasure }): string {
  const money = options.showMoney && report.withMoney;
  const names = report.columns.map((column) => column.name);
  if (view === 'stores') {
    const headers = ['Store', 'Type', 'Chain', 'Area', ...(options.showStaff ? ['Officer'] : []), 'Visits', 'Calls made', 'Productive calls', 'Productive %', 'Days worked', 'Opening stock', 'Received', 'Units sold', 'Found extra', 'Stock at the end', 'Units sold per day', 'Units per productive call', 'Store orders', 'Units ordered', 'Free units', ...(money ? ['Order value (NPR)'] : []), 'Products out', 'Products running low', 'Last stock entry'];
    const rows = report.stores.map((row) => [row.name, row.kind === 'BRANCH' ? 'Branch' : 'Store', row.chain, row.place, ...(options.showStaff ? [row.officer] : []), row.visits, row.calls, row.productiveCalls, row.productivePct, row.activeDays, row.opening, row.received, row.sold, row.found, row.closing, row.unitsPerDay, row.unitsPerProductiveCall, row.orders, row.orderUnits, row.freeUnits, ...(money ? [npr(row.orderCents)] : []), row.outOfStock, row.lowStock, row.lastEntryAd || '']);
    const t = report.totals;
    rows.push(['Total', '', '', '', ...(options.showStaff ? [''] : []), t.visits, t.calls, t.productiveCalls, t.productivePct, '', t.opening, t.received, t.sold, t.found, t.closing, '', '', t.orders, t.orderUnits, t.freeUnits, ...(money ? [npr(t.orderCents)] : []), t.outOfStock, t.lowStock, '']);
    return csv(headers, rows);
  }
  if (view === 'days') {
    const headers = ['Date', 'Day', ...names, 'Units sold', 'Units received', 'Stores selling', 'Store orders', ...(money ? ['Order value (NPR)'] : []), 'Visits', 'Calls made', 'Productive calls'];
    const rows: (string | number | null)[][] = report.days.map((row) => [row.date, row.day, ...report.columns.map((column) => row.soldByProduct[column.id] || 0), row.sold, row.received, row.storesSelling, row.orders, ...(money ? [npr(row.orderCents)] : []), row.visits, row.calls, row.productiveCalls]);
    const t = report.totals;
    const blank = (label: string, perProduct: (string | number)[], rest: (string | number)[]) => [label, '', ...perProduct, ...rest];
    rows.push(blank('Total', report.columns.map((column) => report.soldByProduct[column.id] || 0), [t.sold, t.received, '', t.orders, ...(money ? [npr(t.orderCents)] : []), t.visits, t.calls, t.productiveCalls]));
    rows.push(blank('Stock at the start', report.columns.map((column) => report.openingByProduct[column.id] || 0), [t.opening, '', '', '', ...(money ? [''] : []), '', '', '']));
    rows.push(blank('Received in the period', report.columns.map((column) => report.receivedByProduct[column.id] || 0), [t.received, '', '', '', ...(money ? [''] : []), '', '', '']));
    rows.push(blank('Stock at the end', report.columns.map((column) => report.closingByProduct[column.id] || 0), [t.closing, '', '', '', ...(money ? [''] : []), '', '', '']));
    return csv(headers, rows);
  }
  if (view === 'matrix') {
    const measure = options.measure || 'sold';
    const pick = (row: B2BStoreRow, id: string) => (measure === 'sold' ? row.soldByProduct : measure === 'received' ? row.receivedByProduct : row.closingByProduct)[id] || 0;
    const headers = ['Store', 'Chain', ...names, 'Total'];
    const rows: (string | number)[][] = report.stores.map((row) => [row.name, row.chain, ...report.columns.map((column) => pick(row, column.id)), report.columns.reduce((sum, column) => sum + pick(row, column.id), 0)]);
    const column = (id: string) => report.stores.reduce((sum, row) => sum + pick(row, id), 0);
    rows.push(['Total', '', ...report.columns.map((c) => column(c.id)), report.columns.reduce((sum, c) => sum + column(c.id), 0)]);
    return csv(headers, rows);
  }
  const headers = ['Product', 'Brand', 'Opening stock', 'Received', 'Units sold', 'Found extra', 'Stock at the end', 'Stores selling', 'Stores holding stock', 'Stores out of stock', 'Units ordered', ...(money ? ['Order value (NPR)'] : [])];
  return csv(headers, report.products.map((row) => [row.name, row.brandCode, row.opening, row.received, row.sold, row.found, row.closing, row.storesSelling, row.storesStocking, row.storesOut, row.orderUnits, ...(money ? [npr(row.orderCents)] : [])]));
}
