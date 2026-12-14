'use client';

import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import PagedList from '@/components/common/PagedList';
import { db } from '@/lib/db/db-service';
import { statusLabel } from '@/lib/dispatch-flow';
import { formatDualDate } from '@/lib/nepali-calendar';
import { supplyLog, type SupplyEntry } from '@/lib/store-stock';
import { productLabel } from '@/lib/sub-brands';

const bs = (ad: string) => formatDualDate(ad).split(' (')[0];

const TONE: Record<string, string> = {
  DELIVERED: 'bg-emerald-100 text-emerald-800',
  CANCELLED: 'bg-slate-200 text-slate-700',
  ORDER_RECEIVED: 'bg-blue-100 text-blue-800',
  PACKED: 'bg-amber-100 text-amber-900',
  DISPATCHED: 'bg-violet-100 text-violet-800',
};

/**
 * Every order billed to a store inside this distributor, and how it took stock off the distributor:
 * which store, which order and dispatch, and for each product the stock before and after.
 */
export default function DistributorSupplyLog({ distributorId, version = 0 }: { distributorId: string; version?: number }) {
  const [open, setOpen] = useState<string | null>(null);
  const products = db.getProducts('ALL');
  const entries = useMemo(() => {
    void version;
    return supplyLog({ storeId: distributorId, dispatches: db.getDispatches(), secondaryOrders: db.getSecondaryOrders({ allBrands: true }), stockCounts: db.getStockCounts() });
  }, [distributorId, version]);

  if (!entries.length) {
    return (
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5" aria-labelledby="supply-log-title">
        <h3 id="supply-log-title" className="text-sm font-bold text-slate-900">Billed to stores from this distributor&apos;s stock</h3>
        <p className="mt-1 text-xs text-slate-500">Nothing billed yet. When a store inside this distributor places an order, the units come off the distributor&apos;s stock the day it is billed, and every one is listed here.</p>
      </section>
    );
  }

  const unitsOut = entries.filter((entry) => !entry.cancelled).reduce((sum, entry) => sum + entry.units, 0);
  const label = (line: SupplyEntry['lines'][number]) => { const product = products.find((p) => p.id === line.productId); return product ? productLabel(product) : line.productName; };

  return (
    <section className="rounded-2xl border border-slate-200 bg-white shadow-sm" aria-labelledby="supply-log-title">
      <div className="border-b border-slate-100 p-4 sm:p-5">
        <h3 id="supply-log-title" className="text-sm font-bold text-slate-900">Billed to stores from this distributor&apos;s stock</h3>
        <p className="mt-0.5 text-xs text-slate-500">
          {entries.length} {entries.length === 1 ? 'order' : 'orders'} · {unitsOut.toLocaleString()} units taken off its stock. Units come off the day an order is billed and go back if it is cancelled. Open an order to see each product: stock before, stock after.
        </p>
      </div>
      <ul className="divide-y divide-slate-100 px-2 sm:px-3">
        <PagedList items={entries} label="orders" pageSize={10} asItem render={(page) => page.map((entry) => {
          const expanded = open === entry.dispatchId;
          return (
            <li key={entry.dispatchId} className="py-2">
              <button type="button" onClick={() => setOpen(expanded ? null : entry.dispatchId)} aria-expanded={expanded} className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-slate-50">
                {expanded ? <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" /> : <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold text-slate-900">{entry.storeName}</span>
                  <span className="block text-[11px] text-slate-500">{bs(entry.dateAd)} · {[entry.orderNumber, entry.dispatchNumber].filter(Boolean).join(' · ') || 'order'}</span>
                </span>
                <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold ${TONE[entry.status] || 'bg-slate-100 text-slate-700'}`}>{statusLabel(entry.status)}</span>
                <span className={`w-20 shrink-0 text-right text-sm font-black tabular-nums ${entry.cancelled ? 'text-slate-400 line-through' : 'text-rose-700'}`}>−{entry.units.toLocaleString()}</span>
              </button>
              {expanded && (
                <div className="mx-2 mt-1 overflow-x-auto rounded-xl border border-slate-200 bg-slate-50/60 p-3" tabIndex={0}>
                  <p className="mb-2 text-[11px] text-slate-600">
                    Billed on {bs(entry.dateAd)} to <strong>{entry.storeName}</strong>. The store gets these units when the order is delivered; the distributor&apos;s stock came down when it was billed.
                    {entry.cancelled && <> The order was cancelled{entry.restoredOn ? ` on ${bs(entry.restoredOn)}` : ''}, so the units are back.</>}
                  </p>
                  <table className="w-full min-w-[460px] text-[11px]">
                    <thead className="text-slate-500"><tr><th className="py-1 text-left font-semibold">Product</th><th className="py-1 text-right font-semibold">Stock before</th><th className="py-1 text-right font-semibold">Billed</th><th className="py-1 text-right font-semibold">Stock after</th></tr></thead>
                    <tbody className="divide-y divide-slate-100">
                      {entry.lines.map((line) => (
                        <tr key={line.productId}>
                          <td className="py-1.5 text-slate-800">{label(line)}</td>
                          <td className="py-1.5 text-right tabular-nums text-slate-600">{line.beforeFirstCount ? '–' : line.balanceBefore}</td>
                          <td className="py-1.5 text-right font-bold tabular-nums text-rose-700">−{line.qty}</td>
                          <td className="py-1.5 text-right font-bold tabular-nums text-slate-900">
                            {line.beforeFirstCount ? <span className="font-normal text-slate-500" title="Billed before the first count, so the count sets the balance instead">before first count</span> : line.balanceAfter}
                            {line.restoredQty > 0 && <span className="block font-normal text-emerald-700">+{line.restoredQty} back (cancelled)</span>}
                            {line.note && <span className="block font-normal text-slate-500">{line.note}</span>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </li>
          );
        })} />
      </ul>
    </section>
  );
}
