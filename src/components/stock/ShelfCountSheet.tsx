'use client';

import NumberInput from '@/components/common/NumberInput';
import Portal from '@/components/common/Portal';
import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Plus, Search, X } from 'lucide-react';
import SearchSelect from '@/components/common/SearchSelect';
import { db } from '@/lib/db/db-service';
import { toast } from '@/components/common/Toast';
import { formatDualDate } from '@/lib/nepali-calendar';
import { productLabel } from '@/lib/sub-brands';
import { checkCount, countGap, type SheetRow } from '@/lib/stock-count-sheet';
import CountGapBadge from './CountGapBadge';
import { extraRows, loadStockDraft, saveStockDraft, savedQuantities, stockItems, visitStockSheet, type Quantities, type StockMode } from '@/lib/visit-drafts';
import type { StockCount } from '@/lib/types';

export interface CountTarget {
  storeId: string;
  storeName: string;
  /** A distributor is counted on its own stock: no "sold today" entry, and no shelf photos are needed. */
  entityType: 'BRANCH' | 'RETAILER' | 'DISTRIBUTOR';
  visitId?: string;
  dateAd?: string;
  dateBs?: string;
  /** Which form opens first: what is on the shelf now, or what was sold today. */
  mode?: 'COUNT' | 'SALES';
}

const todayAd = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kathmandu' });
const CHECK_TEXT = {
  OUT: { text: 'None on the shelf', tone: 'text-rose-700' },
  MORE_THAN_POSSIBLE: { text: 'More than last count plus deliveries. Check again?', tone: 'text-amber-700' },
  MUCH_LOWER: { text: 'Much lower than expected. Check again?', tone: 'text-amber-700' },
  OK: { text: '', tone: '' },
} as const;

/**
 * What the form starts with. On a store visit: the numbers the rider left unsaved, else what they
 * saved earlier in the visit (so it can be changed until check-out). Elsewhere: empty.
 */
function openingState(target: CountTarget) {
  const empty = { COUNT: {}, SALES: {} } as Record<StockMode, Quantities>;
  const start = { mode: (target.entityType === 'DISTRIBUTOR' ? 'COUNT' : target.mode || 'COUNT') as StockMode, byMode: empty, dirty: { COUNT: false, SALES: false } as Record<StockMode, boolean>, extraIds: [] as string[] };
  if (!target.visitId) return start;
  const stop = { id: target.visitId, entityId: target.storeId, dateAd: target.dateAd || todayAd() };
  const draft = loadStockDraft(db.getCurrentUser().id, target.visitId);
  const extra = new Set<string>(draft?.extraIds || []);
  const byMode: Record<StockMode, Quantities> = { COUNT: {}, SALES: {} };
  for (const kind of ['COUNT', 'SALES'] as const) {
    const unsaved = draft?.quantities[kind] || {};
    if (Object.keys(unsaved).length) { byMode[kind] = unsaved; start.dirty[kind] = true; continue; }
    const { sheet, existing } = visitStockSheet(stop, kind);
    byMode[kind] = savedQuantities(existing, kind);
    for (const item of existing?.items || []) if (!sheet.rows.some((row) => row.productId === item.productId) && sheet.others.some((product) => product.id === item.productId)) extra.add(item.productId);
  }
  return { ...start, mode: (target.mode || draft?.mode || 'COUNT') as StockMode, byMode, extraIds: [...extra] };
}

/**
 * Update a store's stock, two ways:
 *  - Stock on shelf now: count the shelf. The count replaces what the records say.
 *  - Sold today: enter units sold. Each is taken off the store's current stock.
 * Lists what the store carries (or, for a new store, every product of its brands). Empty means
 * "not entered", not zero.
 */
export default function ShelfCountSheet({ target, onClose, onSaved }: { target: CountTarget | null; onClose: () => void; onSaved?: (count: StockCount) => void }) {
  // Numbers are kept per kind of entry, so switching between "on shelf" and "sold today" loses nothing.
  const [byMode, setByMode] = useState<Record<StockMode, Quantities>>({ COUNT: {}, SALES: {} });
  // Kinds with changes not saved yet. For a store visit these are kept on the phone until Save or check-out.
  const [dirty, setDirty] = useState<Record<StockMode, boolean>>({ COUNT: false, SALES: false });
  const [extraIds, setExtraIds] = useState<string[]>([]);
  const [adding, setAdding] = useState('');
  const [query, setQuery] = useState('');
  const [confirmPartial, setConfirmPartial] = useState(false);
  const [mode, setMode] = useState<StockMode>(target?.entityType === 'DISTRIBUTOR' ? 'COUNT' : target?.mode || 'COUNT');
  // Callers pass a new object each render: reset only when a different store (or form) is opened.
  const targetKey = target ? `${target.storeId}|${target.visitId || ''}|${target.dateAd || ''}|${target.mode || ''}` : '';
  const [openedFor, setOpenedFor] = useState('');
  if (targetKey !== openedFor) {
    setOpenedFor(targetKey);
    const start = target ? openingState(target) : { mode: 'COUNT' as StockMode, byMode: { COUNT: {}, SALES: {} }, dirty: { COUNT: false, SALES: false }, extraIds: [] as string[] };
    setMode(start.mode); setByMode(start.byMode); setDirty(start.dirty); setExtraIds(start.extraIds); setConfirmPartial(false); setQuery(''); setAdding('');
  }
  const today = target?.dateAd || todayAd();
  const visitId = target?.visitId;
  const quantities = byMode[mode];

  // A store visit keeps unsaved numbers on the phone: closing the form, the camera or a reload does not lose them.
  useEffect(() => {
    if (!visitId || targetKey !== openedFor) return;
    const pending = { COUNT: dirty.COUNT ? byMode.COUNT : {}, SALES: dirty.SALES ? byMode.SALES : {} };
    saveStockDraft(db.getCurrentUser().id, visitId, { mode, quantities: pending, extraIds });
  }, [visitId, targetKey, openedFor, dirty, byMode, extraIds, mode]);

  const { sheet, stock, existing } = useMemo(() => {
    if (!target) return { sheet: { rows: [], others: [], hiddenAtZero: 0 }, stock: new Map<string, number>(), existing: undefined as StockCount | undefined };
    return visitStockSheet({ id: target.visitId || '', entityId: target.storeId, dateAd: today }, mode);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetKey, today, mode]);

  if (!target) return null;
  const distributor = target.entityType === 'DISTRIBUTOR';
  const selling = !distributor && mode === 'SALES';

  const rows: SheetRow[] = [...sheet.rows, ...extraRows(sheet.others, extraIds)];
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shownRows = words.length ? rows.filter((row) => words.every((w) => `${row.label} ${row.fullName} ${row.brandCode}`.toLowerCase().includes(w))) : rows;
  const counted = rows.filter((row) => typeof quantities[row.productId] === 'number').length;
  const missing = rows.length - counted;
  // How far the count is from what the system shows, added up over the products counted so far.
  const gapTotals = selling ? null : rows.reduce((sum, row) => {
    const qty = quantities[row.productId];
    if (typeof qty !== 'number') return sum;
    const gap = countGap(qty, stock.get(row.productId));
    return gap.kind === 'SHORT' ? { ...sum, short: sum.short + Math.abs(gap.diff) } : gap.kind === 'EXTRA' ? { ...sum, extra: sum.extra + gap.diff } : sum;
  }, { short: 0, extra: 0 });
  const set = (id: string, value: number | null) => {
    setConfirmPartial(false);
    setByMode((all) => ({ ...all, [mode]: { ...all[mode], [id]: value === null ? null : Math.max(0, value) } }));
    setDirty((all) => ({ ...all, [mode]: true }));
  };
  const addExtra = (id: string) => { setExtraIds((ids) => (ids.includes(id) ? ids : [...ids, id])); setDirty((all) => ({ ...all, [mode]: true })); };

  const switchMode = (next: StockMode) => { if (next === mode) return; setMode(next); setConfirmPartial(false); };
  const finishSave = (saved: StockCount, savedMode: StockMode) => {
    setConfirmPartial(false);
    // What was just saved is no longer waiting: only later changes are kept as unsaved.
    setDirty((all) => ({ ...all, [savedMode]: false }));
    if (visitId) {
      const waiting = (kind: StockMode) => (kind !== savedMode && dirty[kind] ? byMode[kind] : {});
      saveStockDraft(db.getCurrentUser().id, visitId, { mode, quantities: { COUNT: waiting('COUNT'), SALES: waiting('SALES') }, extraIds });
    }
    onSaved?.(saved);
    onClose();
  };
  const dateBs = target.dateBs || formatDualDate(today).split(' (')[0];
  const store = (items: ReturnType<typeof stockItems>, savedMode: StockMode) => {
    const base = { storeName: target.storeName, entityType: target.entityType, entityId: target.storeId, items, mode: savedMode, dateAd: today, dateBs };
    // On a visit the same entry is updated when saved again, so the rider can change it until check-out.
    return visitId ? db.saveVisitStockCount({ ...base, visitId }) : db.recordStockCount({ ...base, visitId: target.visitId });
  };
  const saveSales = () => {
    const items = stockItems(rows, quantities, 'SALES', stock);
    if (!items.length) { toast.error('Enter units sold for at least one product.'); return; }
    const saved = store(items, 'SALES');
    const units = items.reduce((sum, item) => sum + (item.soldQty || 0), 0);
    toast.success(`Sales saved: ${units} ${units === 1 ? 'unit' : 'units'} taken off ${target.storeName}'s stock.`);
    finishSave(saved, 'SALES');
  };

  const save = (fillMissingWithZero = false) => {
    if (selling) { saveSales(); return; }
    if (!counted && !fillMissingWithZero) { toast.error('Count at least one product.'); return; }
    if (missing && !fillMissingWithZero && !confirmPartial) { setConfirmPartial(true); return; }
    const values = fillMissingWithZero ? Object.fromEntries(rows.map((row) => [row.productId, quantities[row.productId] ?? 0])) : quantities;
    if (fillMissingWithZero) setByMode((all) => ({ ...all, COUNT: values }));
    const items = stockItems(rows, values, 'COUNT', stock);
    const saved = store(items, 'COUNT');
    toast.success(`Shelf count saved: ${items.length} ${items.length === 1 ? 'product' : 'products'} at ${target.storeName}.`);
    finishSave(saved, 'COUNT');
  };

  return (
    <Portal><div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/60 sm:p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="count-title">
      <div className="flex max-h-[94vh] w-full max-w-xl flex-col rounded-t-2xl sm:rounded-2xl bg-white shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div>
            <h3 id="count-title" className="text-base font-bold text-slate-900">{distributor ? 'Count distributor stock' : 'Update stock'}</h3>
            <p className="mt-0.5 text-xs text-slate-500">{target.storeName} · {formatDualDate(today).split(' (')[0]}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1 text-slate-500 hover:bg-slate-100"><X className="h-5 w-5" /></button>
        </div>
        {distributor ? (
          <div className="border-b border-slate-100 px-5 py-3">
            <p className="text-[11px] text-slate-600">Count what is in the distributor&apos;s stock now. The count becomes its stock, and orders billed to the stores it supplies take units off from here. Beside each product you see how far your count is from what the system shows. Photos are not needed.</p>
          </div>
        ) : (
        <div className="border-b border-slate-100 px-5 py-3">
          <div role="tablist" aria-label="What are you entering?" className="grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1">
            {([['COUNT', 'Stock on shelf now', 'Count what is there'], ['SALES', 'Sold today', 'Take sales off the stock']] as const).map(([key, label, hint]) => (
              <button key={key} type="button" role="tab" aria-selected={mode === key} onClick={() => switchMode(key)}
                className={`rounded-lg px-3 py-2 text-left transition ${mode === key ? 'bg-white shadow-xs' : 'hover:bg-white/60'}`}>
                <span className={`block text-xs font-bold ${mode === key ? 'text-slate-900' : 'text-slate-600'}`}>{label}</span>
                <span className="block text-[11px] text-slate-500">{hint}</span>
              </button>
            ))}
          </div>
          <p className="mt-2 text-[11px] text-slate-500">{selling ? 'Each unit sold comes off the store’s current stock.' : 'The count becomes the store’s stock. Any gap from the records shows as a count difference.'}</p>
        </div>
        )}

        {rows.length > 6 && (
          <div className="border-b border-slate-100 px-5 py-2.5">
            <label className="relative block">
              <span className="sr-only">Search products</span>
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" aria-hidden="true" />
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={`Search ${rows.length} products`} className="w-full rounded-lg border border-slate-300 py-2 pl-9 pr-8 text-sm outline-none focus:border-blue-500" />
              {query && <button type="button" aria-label="Clear search" onClick={() => setQuery('')} className="absolute right-2 top-2 rounded p-0.5 text-slate-400 hover:text-slate-700"><X className="h-4 w-4" /></button>}
            </label>
          </div>
        )}
        <div className="flex-1 overflow-y-auto">
          {rows.length > 0 && shownRows.length === 0 && (
            <div className="px-5 py-6 text-center text-xs text-slate-600">No product matches “{query}”. <button type="button" onClick={() => setQuery('')} className="font-semibold text-blue-700 hover:underline">Show all</button></div>
          )}
          {rows.length === 0 ? (
            <div className="px-5 py-8 text-center text-sm text-slate-600">
              No products listed for this {distributor ? 'distributor' : 'store'} yet. Give it its brands, or add a product below.
            </div>
          ) : (
            <ul className="divide-y divide-slate-100">
              {shownRows.map((row) => {
                const qty = quantities[row.productId];
                const check = typeof qty === 'number' && !selling ? checkCount(row, qty) : 'OK';
                const inStock = stock.get(row.productId);
                const after = selling && typeof qty === 'number' ? (inStock || 0) - qty : null;
                return (
                  <li key={row.productId} className="px-5 py-3">
                    <div className="flex items-center gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="line-clamp-2 text-sm font-semibold leading-snug text-slate-900" title={row.fullName}>{row.label}</div>
                        <div className="mt-0.5 text-[11px] text-slate-500">
                          In stock: <strong className={inStock === undefined ? 'text-slate-500' : inStock <= 0 ? 'text-rose-700' : 'text-slate-800'}>{inStock === undefined ? 'no record yet' : inStock}</strong>
                          {!selling && (row.lastQty === null ? ' · not counted before' : ` · last count ${row.lastQty} on ${formatDualDate(row.lastDateAd!).split(' (')[0]}`)}
                          {after !== null && <> · after: <strong className={after < 0 ? 'text-rose-700' : 'text-emerald-700'}>{after}</strong></>}
                        </div>
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1">
                      <div className="flex items-center rounded-xl border border-slate-300 bg-white">
                        <button type="button" aria-label={`One fewer ${row.label}`} onClick={() => set(row.productId, (qty ?? 0) - 1)} className="h-10 w-10 text-lg text-slate-600 hover:bg-slate-100 rounded-l-xl">−</button>
                        <NumberInput aria-label={`${selling ? 'Units sold' : 'Shelf count'} of ${row.label}`} type="number" inputMode="numeric" min={0} placeholder="–" value={qty ?? ''}
                          onChange={(e) => set(row.productId, e.target.value === '' ? null : parseInt(e.target.value) || 0)}
                          className="h-10 w-14 border-x border-slate-200 text-center text-base font-bold outline-none placeholder:text-slate-300" />
                        <button type="button" aria-label={`One more ${row.label}`} onClick={() => set(row.productId, (qty ?? 0) + 1)} className="h-10 w-10 text-lg text-slate-600 hover:bg-slate-100 rounded-r-xl">+</button>
                      </div>
                      {!selling && typeof qty === 'number' && <CountGapBadge counted={qty} system={inStock} />}
                      </div>
                    </div>
                    {after !== null && after < 0 && (
                      <p className="mt-1 flex items-center gap-1 text-[11px] font-medium text-amber-700"><AlertTriangle className="h-3 w-3" />More than the records show in stock. A delivery may be missing; count the shelf to correct it.</p>
                    )}
                    {check !== 'OK' && (
                      <p className={`mt-1 flex items-center gap-1 text-[11px] font-medium ${CHECK_TEXT[check].tone}`}>
                        {check !== 'OUT' && <AlertTriangle className="h-3 w-3" />}{CHECK_TEXT[check].text}
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
          )}

          {sheet.hiddenAtZero > 0 && !selling && (
            <p className="border-t border-slate-100 px-5 pt-3 text-[11px] text-slate-500">{sheet.hiddenAtZero} {sheet.hiddenAtZero === 1 ? 'product was' : 'products were'} counted at 0 last time and not billed since, so {sheet.hiddenAtZero === 1 ? 'it is' : 'they are'} not listed. {sheet.hiddenAtZero === 1 ? 'It comes' : 'They come'} back after the next order. Add one below if it is on the shelf.</p>
          )}
          {sheet.others.length > extraIds.length && (
            <div className="flex items-end gap-2 border-t border-slate-100 px-5 py-3">
              <div className="min-w-0 flex-1"><SearchSelect id="count-add-product" options={sheet.others.filter((product) => !extraIds.includes(product.id)).map((product) => ({ value: product.id, label: productLabel(product), hint: product.sku || undefined }))}
                value={adding} onChange={setAdding} placeholder="Another product on the shelf: type to search" /></div>
              <button type="button" disabled={!adding} onClick={() => { addExtra(adding); setAdding(''); }}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"><Plus className="h-3.5 w-3.5" /> Add</button>
            </div>
          )}
        </div>

        <div className="border-t border-slate-100 px-5 py-3">
          {confirmPartial ? (
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <span className="text-xs text-slate-700">{missing} {missing === 1 ? 'product is' : 'products are'} not counted.</span>
              <div className="flex gap-2">
                <button type="button" onClick={() => setConfirmPartial(false)} className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-600">Keep counting</button>
                <button type="button" onClick={() => save(true)} className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-800">Save them as 0</button>
                <button type="button" onClick={() => save(false)} className="rounded-lg bg-blue-600 px-3 py-2 text-xs font-semibold text-white">Save counted only</button>
              </div>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0 text-xs text-slate-500">
                <span className="block">{selling ? `${counted} ${counted === 1 ? 'product' : 'products'} sold. Leave the rest empty.` : `${counted} of ${rows.length} counted. Empty means not counted.`}</span>
                {gapTotals && (gapTotals.short || gapTotals.extra) ? (
                  <span className="block font-semibold text-slate-700">Difference from the system: {gapTotals.short ? <span className="text-rose-700">−{gapTotals.short} short</span> : null}{gapTotals.short && gapTotals.extra ? ' · ' : ''}{gapTotals.extra ? <span className="text-amber-800">+{gapTotals.extra} extra</span> : null}</span>
                ) : null}
                {visitId && (dirty[mode]
                  ? <span className="block font-semibold text-amber-700">Not saved yet. Your numbers stay here until you save or check out.</span>
                  : existing ? <span className="block text-emerald-700">Saved. Change anything and save again until you check out.</span> : null)}
              </div>
              <div className="flex shrink-0 gap-2">
                <button type="button" onClick={onClose} className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50">{visitId ? 'Close' : 'Cancel'}</button>
                <button type="button" onClick={() => save(false)} disabled={!counted} className="rounded-lg bg-blue-600 px-5 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50">{selling ? 'Save sales' : 'Save count'}</button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div></Portal>
  );
}
