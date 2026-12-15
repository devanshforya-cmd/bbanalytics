'use client';

import PagedList from '@/components/common/PagedList';
import React, { useEffect, useMemo, useState } from 'react';
import Link from '@/components/common/AccessLink';
import { ClipboardList, Download, Search, ShoppingCart } from 'lucide-react';
import PageGuard from '@/components/common/PageGuard';
import DownloadButton from '@/components/common/DownloadButton';
import { canDownload } from '@/lib/download-access';
import { downloadStockCountWorkbook } from '@/lib/export/record-downloads';
import InfoTip from '@/components/common/InfoTip';
import ShelfCountSheet, { type CountTarget } from '@/components/stock/ShelfCountSheet';
import { db } from '@/lib/db/db-service';
import { getScope } from '@/lib/permissions';
import { formatDualDate } from '@/lib/nepali-calendar';
import { storeStockStatus } from '@/lib/stock-count-sheet';
import { balanceSheet, currentStock } from '@/lib/store-stock';
import { shelfForecast } from '@/lib/store-records';
import { productLabel } from '@/lib/sub-brands';
import CountGapBadge from '@/components/stock/CountGapBadge';

/** A store counted longer ago than this is due for a count. */
const DUE_AFTER_DAYS = 14;
type Filter = 'ALL' | 'OUT' | 'LOW' | 'DUE' | 'NEVER';

const todayAd = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kathmandu' });
const minusDays = (ad: string, days: number) => new Date(Date.parse(`${ad}T00:00:00Z`) - days * 86400000).toISOString().slice(0, 10);

export default function StockCountsPage() {
  const [version, setVersion] = useState(0);
  const [filter, setFilter] = useState<Filter>('ALL');
  const [officer, setOfficer] = useState('ALL');
  const [search, setSearch] = useState('');
  const [target, setTarget] = useState<CountTarget | null>(null);
  const [openCount, setOpenCount] = useState<string | null>(null);

  useEffect(() => {
    const refresh = () => setVersion((n) => n + 1);
    window.addEventListener('bb-db-updated', refresh);
    return () => window.removeEventListener('bb-db-updated', refresh);
  }, []);

  const user = db.getCurrentUser();
  const scope = getScope(user, 'stock_counts');
  const today = todayAd();

  const data = useMemo(() => {
    void version;
    const counts = db.getStockCounts();
    const orders = db.getSecondaryOrders({ allBrands: true });
    // A distributor keeps stock of its own, so it is counted too. An MT chain's stock is at its outlets, so the head office is not.
    const distributors = db.getDistributors().filter((d) => d.storeType !== 'CHAIN_STORE' && d.type !== 'Retail Chain' && d.type !== 'Pharmacy Chain' && !db.getBranches().some((b) => b.distributorId === d.id));
    const stores = [
      ...db.getRetailers().map((r) => ({ id: r.id, name: r.name, entityType: 'RETAILER' as 'RETAILER' | 'BRANCH' | 'DISTRIBUTOR', area: [r.area, r.city].filter(Boolean).join(', '), officerId: r.assignedOfficerId as string | undefined, officerName: r.assignedOfficerName as string | undefined, kind: 'Retailer' })),
      ...db.getBranches().map((b) => ({ id: b.id, name: b.name, entityType: 'BRANCH' as 'RETAILER' | 'BRANCH' | 'DISTRIBUTOR', area: [b.area, b.city].filter(Boolean).join(', '), officerId: b.assignedOfficerId as string | undefined, officerName: b.assignedOfficerName as string | undefined, kind: 'Chain branch' })),
      ...distributors.map((d) => ({ id: d.id, name: d.name, entityType: 'DISTRIBUTOR' as 'RETAILER' | 'BRANCH' | 'DISTRIBUTOR', area: d.city || '', officerId: undefined as string | undefined, officerName: undefined as string | undefined, kind: 'Distributor' })),
    ].filter((store) => scope !== 'OWN' || store.officerId === user.id);
    const dispatches = db.getDispatches();
    const rows = stores.map((store) => {
      const stock = currentStock({ storeId: store.id, dispatches, secondaryOrders: orders, stockCounts: counts });
      const units = [...stock.values()].reduce((sum, qty) => sum + Math.max(0, qty), 0);
      const status = storeStockStatus(store.id, counts, orders, today);
      // A distributor's pace comes from what is billed to its stores, not from its own purchase orders.
      if (store.entityType === 'DISTRIBUTOR') {
        const sheet = balanceSheet({ storeId: store.id, dispatches, secondaryOrders: orders, stockCounts: counts }, minusDays(today, 29), today);
        status.outOfStock = sheet.rows.filter((row) => row.status === 'OUT').length;
        status.runningLow = sheet.rows.filter((row) => row.status === 'LOW').length;
      }
      return { ...store, status, stockUnits: stock.size ? units : null };
    });
    const storeIds = new Set(stores.map((store) => store.id));
    const recent = counts.filter((count) => storeIds.has(count.entityId))
      .sort((a, b) => (b.dateAd || b.createdAt).localeCompare(a.dateAd || a.createdAt)).slice(0, 25);
    return { rows, recent, counts, orders };
  }, [version, scope, user.id, today]);

  const isDue = (row: (typeof data.rows)[number]) => row.status.daysSinceCount === null || row.status.daysSinceCount > DUE_AFTER_DAYS;
  const tally = {
    OUT: data.rows.filter((row) => row.status.outOfStock > 0).length,
    LOW: data.rows.filter((row) => row.status.runningLow > 0).length,
    DUE: data.rows.filter(isDue).length,
    NEVER: data.rows.filter((row) => row.status.daysSinceCount === null).length,
    WEEK: data.counts.filter((count) => (count.dateAd || '') >= new Date(Date.parse(`${today}T00:00:00Z`) - 6 * 86400000).toISOString().slice(0, 10)).length,
  };
  const officers = [...new Map(data.rows.filter((row) => row.officerId).map((row) => [row.officerId, row.officerName || 'Not named'])).entries()];
  const shown = data.rows
    .filter((row) => filter === 'ALL' || (filter === 'OUT' ? row.status.outOfStock > 0 : filter === 'LOW' ? row.status.runningLow > 0 : filter === 'DUE' ? isDue(row) : row.status.daysSinceCount === null))
    .filter((row) => officer === 'ALL' || row.officerId === officer)
    .filter((row) => !search.trim() || `${row.name} ${row.area}`.toLowerCase().includes(search.trim().toLowerCase()))
    .sort((a, b) => b.status.outOfStock - a.status.outOfStock || b.status.runningLow - a.status.runningLow || (b.status.daysSinceCount ?? 9999) - (a.status.daysSinceCount ?? 9999));

  const products = db.getProducts('ALL');
  const chip = (key: Filter, label: string, count?: number) => (
    <button key={key} type="button" onClick={() => setFilter(key)} aria-pressed={filter === key}
      className={`rounded-full border px-3 py-1 text-xs font-semibold ${filter === key ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'}`}>
      {label}{count !== undefined ? ` (${count})` : ''}
    </button>
  );

  return (
    <PageGuard feature="stock_counts">
      <div className="space-y-6 pb-12">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="flex items-center gap-1.5 text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
              Stock counts
              <InfoTip label="About this page">Stock at every store and distributor: counts of what is on the shelf, and what each store sold. Open one for its stock balance sheet. A distributor&apos;s stock goes down as orders are billed to the stores it supplies, and each one needs a count at least every {DUE_AFTER_DAYS} days. A store is due for a count after {DUE_AFTER_DAYS} days. Running low means about a week of stock or less at the current selling pace.</InfoTip>
            </h1>
            <p className="mt-1 text-sm text-slate-500">Count a store&apos;s shelf or enter what it sold today. Both update the store&apos;s stock.</p>
          </div>
          <DownloadButton datasets={['stock_counts']} records={{ stockCounts: data.counts.filter((count) => shown.some((row) => row.id === count.entityId)) }} />
        </div>

        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[
            { label: 'Stores with something out of stock', value: tally.OUT, tone: 'text-rose-700', key: 'OUT' as Filter },
            { label: 'Stores running low', value: tally.LOW, tone: 'text-amber-700', key: 'LOW' as Filter },
            { label: `Due for a count (over ${DUE_AFTER_DAYS} days or never)`, value: tally.DUE, tone: 'text-slate-900', key: 'DUE' as Filter },
            { label: 'Counts in the last 7 days', value: tally.WEEK, tone: 'text-blue-700', key: null },
          ].map((tile) => (
            <button key={tile.label} type="button" disabled={!tile.key} onClick={() => tile.key && setFilter(tile.key)}
              className="rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-xs enabled:hover:border-slate-300">
              <div className={`text-2xl font-black ${tile.tone}`}>{tile.value}</div>
              <div className="mt-1 text-xs text-slate-500">{tile.label}</div>
            </button>
          ))}
        </div>

        <section className="rounded-2xl border border-slate-200 bg-white shadow-xs">
          <div className="flex flex-col gap-3 border-b border-slate-100 p-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-wrap gap-2">
              {chip('ALL', 'All stores and distributors', data.rows.length)}
              {chip('OUT', 'Out of stock', tally.OUT)}
              {chip('LOW', 'Running low', tally.LOW)}
              {chip('DUE', 'Due for a count', tally.DUE)}
              {chip('NEVER', 'Never counted', tally.NEVER)}
            </div>
            <div className="flex gap-2">
              {scope !== 'OWN' && officers.length > 1 && (
                <select aria-label="Officer" value={officer} onChange={(e) => setOfficer(e.target.value)} className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs">
                  <option value="ALL">All officers</option>
                  {officers.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                </select>
              )}
              <label className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
                <input aria-label="Search stores" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Store or area"
                  className="w-44 rounded-lg border border-slate-200 py-2 pl-8 pr-3 text-xs outline-none focus:border-blue-400" />
              </label>
            </div>
          </div>

          {shown.length === 0 ? (
            <p className="p-8 text-center text-sm text-slate-500">{data.rows.length ? 'No stores or distributors match these filters.' : 'No stores yet. Add stores in Stores & branches.'}</p>
          ) : (
            <div className="overflow-x-auto" tabIndex={0}>
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-100 bg-slate-50 text-[11px] text-slate-500">
                    <th className="p-3 font-semibold">Store</th>
                    <th className="p-3 font-semibold">Officer</th>
                    <th className="p-3 font-semibold">Last counted</th>
                    <th className="p-3 text-right font-semibold">In stock</th>
                    <th className="p-3 text-center font-semibold">Out of stock</th>
                    <th className="p-3 text-center font-semibold">Running low</th>
                    <th className="p-3" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {<PagedList items={shown} label="stock counts" pageSize={25} asRow render={(pageRows) => pageRows.map((row) => (
                    <tr key={row.id} className="hover:bg-slate-50/70">
                      <td className="p-3">
                        <Link href={`/offline-sales/stores/${row.id}`} className="font-semibold text-slate-900 hover:text-blue-700 hover:underline">{row.name}</Link>
                        <div className="text-[11px] text-slate-500">{[row.kind, row.area].filter(Boolean).join(' · ')}</div>
                      </td>
                      <td className="p-3 text-slate-600">{row.officerName || 'Not assigned'}</td>
                      <td className="p-3">
                        {row.status.lastCountAd ? (
                          <span className={isDue(row) ? 'font-semibold text-amber-700' : 'text-slate-700'}>
                            {formatDualDate(row.status.lastCountAd).split(' (')[0]}
                            <span className="block text-[11px] font-normal text-slate-500">{row.status.daysSinceCount === 0 ? 'today' : `${row.status.daysSinceCount} days ago`}</span>
                          </span>
                        ) : <span className="font-semibold text-amber-700">Never</span>}
                      </td>
                      <td className="p-3 text-right tabular-nums">{row.stockUnits === null ? <span className="text-slate-400">–</span> : <Link href={`/offline-sales/stores/${row.id}?tab=stock`} className="font-bold text-slate-900 hover:text-blue-700 hover:underline">{row.stockUnits.toLocaleString()}</Link>}</td>
                      <td className="p-3 text-center">{row.status.outOfStock ? <span className="rounded-full bg-rose-50 px-2 py-0.5 font-bold text-rose-700">{row.status.outOfStock}</span> : <span className="text-slate-400">–</span>}</td>
                      <td className="p-3 text-center">{row.status.runningLow ? <span className="rounded-full bg-amber-50 px-2 py-0.5 font-bold text-amber-700">{row.status.runningLow}</span> : <span className="text-slate-400">–</span>}</td>
                      <td className="p-3 text-right">
                        <span className="inline-flex gap-1.5">
                          <button type="button" onClick={() => setTarget({ storeId: row.id, storeName: row.name, entityType: row.entityType, mode: 'COUNT' })}
                            className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-50"><ClipboardList className="h-3.5 w-3.5 text-blue-600" /> Count</button>
                          {row.entityType !== 'DISTRIBUTOR' && (
                            <button type="button" onClick={() => setTarget({ storeId: row.id, storeName: row.name, entityType: row.entityType, mode: 'SALES' })}
                              className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-50"><ShoppingCart className="h-3.5 w-3.5 text-violet-600" /> Sold today</button>
                          )}
                        </span>
                      </td>
                    </tr>
                  ))} />}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
          <h2 className="text-sm font-bold text-slate-900">Recent counts and sales</h2>
          {data.recent.length === 0 ? <p className="mt-2 text-sm text-slate-500">No counts yet.</p> : (
            <ul className="mt-3 divide-y divide-slate-100">
              {<PagedList items={data.recent} label="stock counts" pageSize={10} asItem render={(pageRows) => pageRows.map((count) => {
                const open = openCount === count.id;
                const forecast = open ? shelfForecast(data.counts.filter((c) => c.entityId === count.entityId), data.orders.filter((o) => o.entityId === count.entityId && o.status !== 'CANCELLED')) : [];
                const out = count.items.filter((item) => item.shelfQty === 0).length;
                return (
                  <li key={count.id} className="py-2.5">
                    <button type="button" onClick={() => setOpenCount(open ? null : count.id)} aria-expanded={open} className="flex w-full items-center justify-between gap-3 text-left">
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-semibold text-slate-900">{count.storeName} <span className={`ml-1 rounded-full px-1.5 py-0.5 text-[11px] font-bold ${count.mode === 'SALES' ? 'bg-violet-100 text-violet-800' : 'bg-blue-100 text-blue-800'}`}>{count.mode === 'SALES' ? 'Sold' : 'Count'}</span></span>
                        <span className="text-[11px] text-slate-500">{count.dateBs || count.dateAd} · {count.officerName || 'not recorded'} · {count.items.length} {count.items.length === 1 ? 'product' : 'products'}{out ? ` · ${out} out of stock` : ''}</span>
                      </span>
                      <span className="shrink-0 text-xs font-semibold text-blue-700">{open ? 'Hide' : 'Show'}</span>
                    </button>
                    {open && canDownload(db.getCurrentUser()) && (
                      <button type="button" onClick={() => downloadStockCountWorkbook(count, db.getProducts('ALL'), db.getBrands('ALL'))} className="mt-2 inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"><Download className="h-3 w-3" /> Download this count</button>
                    )}
                    {open && (
                      <table className="mt-2 w-full text-left text-xs">
                        <thead><tr className="text-[11px] text-slate-500"><th className="py-1 font-semibold">Product</th>{count.mode === 'SALES' && <th className="py-1 text-right font-semibold">Sold</th>}<th className="py-1 text-right font-semibold">{count.mode === 'SALES' ? 'Stock after' : 'Shelf'}</th><th className="py-1 text-right font-semibold">Before</th>{count.mode !== 'SALES' && <><th className="py-1 text-right font-semibold" title="What the system showed in stock just before this count">System had</th><th className="py-1 pl-2 text-right font-semibold" title="Counted minus what the system showed">Difference</th></>}<th className="py-1 text-right font-semibold">Sells a day</th></tr></thead>
                        <tbody className="divide-y divide-slate-50">
                          {count.items.map((item) => {
                            const product = products.find((p) => p.id === item.productId);
                            const pace = forecast.find((row) => row.productId === item.productId)?.perDay;
                            return (
                              <tr key={item.productId}>
                                <td className="py-1.5 text-slate-800">{product ? productLabel(product) : item.productName}</td>
                                {count.mode === 'SALES' && <td className="py-1.5 text-right font-bold text-violet-800">{item.soldQty || 0}</td>}
                                <td className={`py-1.5 text-right font-bold ${item.shelfQty === 0 ? 'text-rose-700' : 'text-slate-900'}`}>{item.shelfQty}</td>
                                <td className="py-1.5 text-right text-slate-500">{item.previousQty}</td>
                                {count.mode !== 'SALES' && <>
                                  <td className="py-1.5 text-right text-slate-500">{item.systemQty ?? '–'}</td>
                                  <td className="py-1.5 pl-2 text-right">{item.systemQty === undefined ? <span className="text-slate-400">–</span> : <CountGapBadge counted={item.shelfQty} system={item.systemQty} compact />}</td>
                                </>}
                                <td className="py-1.5 text-right text-slate-500">{pace == null ? '–' : pace}</td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    )}
                  </li>
                );
              })} />}
            </ul>
          )}
        </section>
      </div>
      <ShelfCountSheet target={target} onSaved={() => setVersion((n) => n + 1)} onClose={() => setTarget(null)} />
    </PageGuard>
  );
}
