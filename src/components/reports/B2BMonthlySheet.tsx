'use client';

import React, { useMemo, useState } from 'react';
import { Download, Search } from 'lucide-react';
import { b2bCsv, MEASURE_LABEL, type B2BMeasure, type B2BMonthlyReport, type B2BView } from '@/lib/b2b-monthly-report';
import { downloadCSV } from '@/lib/csv';

const num = (value: number | null | undefined) => (value ? new Intl.NumberFormat('en-NP').format(value) : '–');
const dec = (value: number | null | undefined) => (value === null || value === undefined ? '–' : new Intl.NumberFormat('en-NP', { maximumFractionDigits: 2 }).format(value));
const money = (cents: number) => new Intl.NumberFormat('en-NP', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(cents / 100);

const VIEWS: { id: B2BView; label: string; hint: string }[] = [
  { id: 'stores', label: 'By store', hint: 'One line per store: calls, units sold, days worked, stock and orders' },
  { id: 'days', label: 'Day by day', hint: 'Units sold each day, product by product, with stock at the start and end' },
  { id: 'matrix', label: 'Store × product', hint: 'Which store sold, received or holds how much of each product' },
  { id: 'products', label: 'By product', hint: 'Each product across all these stores' },
];

const th = 'whitespace-nowrap border-b border-slate-200 bg-slate-50 px-2.5 py-2 text-right text-[11px] font-semibold text-slate-600';
// Product names are long, so these headers wrap inside a fixed-width column instead of running into the next one.
const productHead = 'w-[7.5rem] min-w-[7.5rem] max-w-[7.5rem] whitespace-normal break-words border-b border-slate-200 bg-slate-50 px-2.5 py-2 align-bottom text-right text-[11px] font-semibold leading-tight text-slate-600';
const td = 'whitespace-nowrap border-b border-slate-100 px-2.5 py-1.5 text-right tabular-nums text-xs text-slate-800';
const first = 'sticky left-0 z-10 border-r border-slate-200 bg-white px-2.5 py-1.5 text-left text-xs';
const firstHead = 'sticky left-0 z-20 border-b border-r border-slate-200 bg-slate-50 px-2.5 py-2 text-left text-[11px] font-semibold text-slate-600';
const foot = 'whitespace-nowrap border-t border-slate-300 bg-slate-50 px-2.5 py-2 text-right text-xs font-bold tabular-nums text-slate-900';

function Card({ title, value, sub, tone = 'plain' }: { title: string; value: React.ReactNode; sub?: React.ReactNode; tone?: 'plain' | 'blue' }) {
  return <div className={`rounded-2xl border px-4 py-3 ${tone === 'blue' ? 'border-blue-100 bg-blue-50' : 'border-slate-200 bg-white'}`}>
    <p className={`text-xs font-semibold ${tone === 'blue' ? 'text-blue-700' : 'text-slate-600'}`}>{title}</p>
    <p className={`text-2xl font-bold ${tone === 'blue' ? 'text-blue-950' : 'text-slate-900'}`}>{value}</p>
    {sub && <p className="mt-0.5 text-[11px] text-slate-600">{sub}</p>}
  </div>;
}

/** The B2B monthly sheet: summary cards and four views of the same numbers. Used in the app and on shared links. */
export default function B2BMonthlySheet({ report, showMoney, showStaff, canDownload = true, fileName }: { report: B2BMonthlyReport; showMoney: boolean; showStaff: boolean; canDownload?: boolean; fileName: string }) {
  const [view, setView] = useState<B2BView>('stores');
  const [measure, setMeasure] = useState<B2BMeasure>('sold');
  const [search, setSearch] = useState('');
  const withMoney = showMoney && report.withMoney;
  const t = report.totals;
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const stores = useMemo(() => report.stores.filter((row) => words.every((word) => `${row.name} ${row.chain} ${row.place}`.toLowerCase().includes(word))), [report.stores, search]); // eslint-disable-line react-hooks/exhaustive-deps
  const empty = !report.stores.length;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-5">
        <Card tone="blue" title="Units sold" value={num(t.sold) === '–' ? '0' : num(t.sold)} sub={`${t.storesSelling} of ${t.stores} store${t.stores === 1 ? '' : 's'} sold something`} />
        <Card title="Units received" value={num(t.received) === '–' ? '0' : num(t.received)} sub={`Stock ${num(t.opening) === '–' ? '0' : num(t.opening)} at the start, ${num(t.closing) === '–' ? '0' : num(t.closing)} at the end`} />
        <Card title="Product lines out of stock" value={num(t.outOfStock) === '–' ? '0' : num(t.outOfStock)} sub={`${t.lowStock} running low${t.needsCheck ? ` · ${t.needsCheck} to check` : ''}`} />
        <Card title="Store orders" value={num(t.orders) === '–' ? '0' : num(t.orders)} sub={withMoney ? `NPR ${money(t.orderCents)} · ${num(t.orderUnits) === '–' ? 0 : num(t.orderUnits)} units` : `${num(t.orderUnits) === '–' ? 0 : num(t.orderUnits)} units ordered`} />
        <Card title="Calls made" value={num(t.calls) === '–' ? '0' : num(t.calls)} sub={`${t.productiveCalls} productive${t.productivePct !== null ? ` (${t.productivePct}%)` : ''} · ${t.visits} visit${t.visits === 1 ? '' : 's'}`} />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" aria-label="Sheet views" className="flex flex-wrap gap-1.5">
          {VIEWS.map((entry) => <button key={entry.id} type="button" role="tab" aria-selected={view === entry.id} title={entry.hint} onClick={() => setView(entry.id)} className={`rounded-xl px-3.5 py-2 text-sm font-semibold ${view === entry.id ? 'bg-blue-700 text-white' : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'}`}>{entry.label}</button>)}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {(view === 'stores' || view === 'matrix') && report.stores.length > 6 && (
            <div className="relative"><Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" aria-hidden="true" />
              <input value={search} onChange={(event) => setSearch(event.target.value)} aria-label="Search stores in this sheet" placeholder="Search stores" className="min-h-[40px] w-44 rounded-lg border border-slate-300 py-2 pl-8 pr-3 text-sm" /></div>
          )}
          {view === 'matrix' && (
            <select value={measure} onChange={(event) => setMeasure(event.target.value as B2BMeasure)} aria-label="What to show for each store and product" className="min-h-[40px] rounded-lg border border-slate-300 px-3 text-sm">
              {(Object.keys(MEASURE_LABEL) as B2BMeasure[]).map((key) => <option key={key} value={key}>{MEASURE_LABEL[key]}</option>)}
            </select>
          )}
          {canDownload && <button type="button" disabled={empty} onClick={() => downloadCSV(b2bCsv(report, view, { showMoney: withMoney, showStaff, measure }), `${fileName}-${view === 'matrix' ? measure : view}.csv`)} className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-blue-700 px-3 text-sm font-semibold text-white disabled:opacity-50"><Download className="h-4 w-4" aria-hidden="true" />Download this view</button>}
        </div>
      </div>
      <p className="text-xs text-slate-500">{VIEWS.find((entry) => entry.id === view)!.hint}. Stock figures come from the same records as each store&apos;s own page.</p>

      {empty && <p className="rounded-2xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-600">There are no stores in this view. Pick other stores, or check that this link or role has stores.</p>}

      {!empty && view === 'stores' && (
        <div className="max-h-[70vh] overflow-auto rounded-2xl border border-slate-200 bg-white" tabIndex={0}>
          <table className="w-full border-separate border-spacing-0">
            <caption className="sr-only">Units sold, calls, stock and orders by store</caption>
            <thead className="sticky top-0 z-20"><tr>
              <th className={`${firstHead} min-w-[15rem]`}>Store</th>
              {showStaff && <th className={`${th} text-left`}>Officer</th>}
              <th className={th}>Visits</th><th className={th}>Calls made</th><th className={th}>Productive calls</th><th className={th}>Productive %</th><th className={th}>Days worked</th>
              <th className={`${th} bg-blue-50 text-blue-800`}>Units sold</th><th className={th}>Sold per day</th><th className={th}>Per productive call</th>
              <th className={th}>Received</th><th className={th}>Stock at end</th>
              <th className={th}>Store orders</th><th className={th}>Units ordered</th>{withMoney && <th className={th}>Order value (NPR)</th>}
              <th className={th}>Out</th><th className={th}>Low</th><th className={th}>Last stock entry</th>
            </tr></thead>
            <tbody>
              {stores.map((row) => <tr key={row.id}>
                <td className={`${first} min-w-[15rem]`}><span className="block font-semibold text-slate-900">{row.name}</span><span className="block text-[11px] text-slate-500">{[row.chain, row.place].filter(Boolean).join(' · ') || (row.kind === 'BRANCH' ? 'Branch' : 'Store')}</span></td>
                {showStaff && <td className={`${td} text-left`}>{row.officer || '–'}</td>}
                <td className={td}>{num(row.visits)}</td><td className={td}>{num(row.calls)}</td><td className={td}>{num(row.productiveCalls)}</td><td className={td}>{row.productivePct === null ? '–' : `${row.productivePct}%`}</td><td className={td}>{num(row.activeDays)}</td>
                <td className={`${td} bg-blue-50/60 font-bold text-blue-900`}>{num(row.sold)}</td><td className={td}>{dec(row.unitsPerDay)}</td><td className={td}>{dec(row.unitsPerProductiveCall)}</td>
                <td className={td}>{num(row.received)}</td><td className={td}>{num(row.closing)}</td>
                <td className={td}>{num(row.orders)}</td><td className={td}>{num(row.orderUnits)}</td>{withMoney && <td className={td}>{row.orderCents ? money(row.orderCents) : '–'}</td>}
                <td className={`${td} ${row.outOfStock ? 'font-bold text-rose-700' : ''}`}>{num(row.outOfStock)}</td><td className={`${td} ${row.lowStock ? 'font-bold text-amber-700' : ''}`}>{num(row.lowStock)}</td><td className={td}>{row.lastEntryAd || '–'}</td>
              </tr>)}
              {!stores.length && <tr><td className="p-4 text-sm text-slate-500" colSpan={20}>No store matches that search.</td></tr>}
            </tbody>
            <tfoot><tr>
              <td className={`${foot} sticky left-0 z-10 border-r text-left`}>Total · {t.stores} store{t.stores === 1 ? '' : 's'}</td>
              {showStaff && <td className={foot} />}
              <td className={foot}>{num(t.visits)}</td><td className={foot}>{num(t.calls)}</td><td className={foot}>{num(t.productiveCalls)}</td><td className={foot}>{t.productivePct === null ? '–' : `${t.productivePct}%`}</td><td className={foot} />
              <td className={`${foot} bg-blue-50 text-blue-900`}>{num(t.sold)}</td><td className={foot} /><td className={foot} />
              <td className={foot}>{num(t.received)}</td><td className={foot}>{num(t.closing)}</td>
              <td className={foot}>{num(t.orders)}</td><td className={foot}>{num(t.orderUnits)}</td>{withMoney && <td className={foot}>{t.orderCents ? money(t.orderCents) : '–'}</td>}
              <td className={foot}>{num(t.outOfStock)}</td><td className={foot}>{num(t.lowStock)}</td><td className={foot} />
            </tr></tfoot>
          </table>
        </div>
      )}

      {!empty && view === 'days' && (
        <div className="max-h-[70vh] overflow-auto rounded-2xl border border-slate-200 bg-white" tabIndex={0}>
          <table className="w-full border-separate border-spacing-0">
            <caption className="sr-only">Units sold each day, by product</caption>
            <thead className="sticky top-0 z-20"><tr>
              <th className={firstHead}>Date</th><th className={`${th} text-left`}>Day</th>
              {report.columns.map((column) => <th key={column.id} className={productHead} title={`${column.name} (${column.brandCode})`}>{column.name}</th>)}
              <th className={`${th} bg-blue-50 text-blue-800`}>Units sold</th><th className={th}>Received</th><th className={th}>Stores selling</th><th className={th}>Store orders</th>{withMoney && <th className={th}>Order value (NPR)</th>}
              <th className={th}>Visits</th><th className={th}>Calls made</th><th className={th}>Productive calls</th>
            </tr></thead>
            <tbody>
              {report.days.map((day) => <tr key={day.date} className={day.sold || day.received || day.orders || day.visits || day.calls ? '' : 'text-slate-400'}>
                <td className={`${first} whitespace-nowrap font-medium`}>{day.date}</td><td className={`${td} text-left`}>{day.day}</td>
                {report.columns.map((column) => <td key={column.id} className={td}>{num(day.soldByProduct[column.id])}</td>)}
                <td className={`${td} bg-blue-50/60 font-bold text-blue-900`}>{num(day.sold)}</td><td className={td}>{num(day.received)}</td><td className={td}>{num(day.storesSelling)}</td><td className={td}>{num(day.orders)}</td>{withMoney && <td className={td}>{day.orderCents ? money(day.orderCents) : '–'}</td>}
                <td className={td}>{num(day.visits)}</td><td className={td}>{num(day.calls)}</td><td className={td}>{num(day.productiveCalls)}</td>
              </tr>)}
            </tbody>
            <tfoot>
              {([['Total sold', report.soldByProduct, t.sold, true], ['Stock at the start', report.openingByProduct, t.opening, false], ['Received', report.receivedByProduct, t.received, false], ['Stock at the end', report.closingByProduct, t.closing, false]] as [string, Record<string, number>, number, boolean][]).map(([label, per, total, main]) => (
                <tr key={label}>
                  <td className={`${foot} sticky left-0 z-10 border-r text-left`}>{label}</td><td className={foot} />
                  {report.columns.map((column) => <td key={column.id} className={foot}>{num(per[column.id])}</td>)}
                  <td className={`${foot} ${main ? 'bg-blue-50 text-blue-900' : ''}`}>{num(total)}</td>
                  <td className={foot} colSpan={withMoney ? 7 : 6}>{main ? <span className="flex justify-end gap-6 font-bold"><span>{num(t.orders)} orders</span><span>{num(t.visits)} visits</span><span>{num(t.calls)} calls</span><span>{num(t.productiveCalls)} productive</span></span> : ''}</td>
                </tr>
              ))}
            </tfoot>
          </table>
        </div>
      )}

      {!empty && view === 'matrix' && (() => {
        const pick = (row: B2BMonthlyReport['stores'][number], id: string) => (measure === 'sold' ? row.soldByProduct : measure === 'received' ? row.receivedByProduct : row.closingByProduct)[id] || 0;
        const columnTotal = (id: string) => stores.reduce((sum, row) => sum + pick(row, id), 0);
        return (
          <div className="max-h-[70vh] overflow-auto rounded-2xl border border-slate-200 bg-white" tabIndex={0}>
            <table className="w-full border-separate border-spacing-0">
              <caption className="sr-only">{MEASURE_LABEL[measure]} by store and product</caption>
              <thead className="sticky top-0 z-20"><tr>
                <th className={`${firstHead} min-w-[15rem]`}>Store</th>
                {report.columns.map((column) => <th key={column.id} className={productHead} title={`${column.name} (${column.brandCode})`}>{column.name}</th>)}
                <th className={`${th} bg-blue-50 text-blue-800`}>Total</th>
              </tr></thead>
              <tbody>
                {stores.map((row) => <tr key={row.id}>
                  <td className={`${first} min-w-[15rem]`}><span className="block font-semibold text-slate-900">{row.name}</span><span className="block text-[11px] text-slate-500">{row.chain || row.place}</span></td>
                  {report.columns.map((column) => { const value = pick(row, column.id); return <td key={column.id} className={`${td} ${measure === 'closing' && !value && (row.soldByProduct[column.id] || row.receivedByProduct[column.id]) ? 'bg-rose-50 font-bold text-rose-700' : ''}`}>{num(value)}</td>; })}
                  <td className={`${td} bg-blue-50/60 font-bold text-blue-900`}>{num(report.columns.reduce((sum, column) => sum + pick(row, column.id), 0))}</td>
                </tr>)}
                {!stores.length && <tr><td className="p-4 text-sm text-slate-500" colSpan={report.columns.length + 2}>No store matches that search.</td></tr>}
              </tbody>
              <tfoot><tr>
                <td className={`${foot} sticky left-0 z-10 border-r text-left`}>Total</td>
                {report.columns.map((column) => <td key={column.id} className={foot}>{num(columnTotal(column.id))}</td>)}
                <td className={`${foot} bg-blue-50 text-blue-900`}>{num(report.columns.reduce((sum, column) => sum + columnTotal(column.id), 0))}</td>
              </tr></tfoot>
            </table>
          </div>
        );
      })()}

      {!empty && view === 'products' && (
        <div className="max-h-[70vh] overflow-auto rounded-2xl border border-slate-200 bg-white" tabIndex={0}>
          <table className="w-full border-separate border-spacing-0">
            <caption className="sr-only">Each product across the stores</caption>
            <thead className="sticky top-0 z-20"><tr>
              <th className={firstHead}>Product</th><th className={`${th} text-left`}>Brand</th><th className={th}>Stock at the start</th><th className={th}>Received</th>
              <th className={`${th} bg-blue-50 text-blue-800`}>Units sold</th><th className={th}>Found extra</th><th className={th}>Stock at the end</th>
              <th className={th}>Stores selling</th><th className={th}>Stores holding stock</th><th className={th}>Stores out</th><th className={th}>Units ordered</th>{withMoney && <th className={th}>Order value (NPR)</th>}
            </tr></thead>
            <tbody>
              {report.products.map((row) => <tr key={row.id}>
                <td className={`${first} font-semibold text-slate-900`}>{row.name}</td><td className={`${td} text-left`}>{row.brandCode}</td>
                <td className={td}>{num(row.opening)}</td><td className={td}>{num(row.received)}</td><td className={`${td} bg-blue-50/60 font-bold text-blue-900`}>{num(row.sold)}</td><td className={td}>{num(row.found)}</td><td className={td}>{num(row.closing)}</td>
                <td className={td}>{num(row.storesSelling)}</td><td className={td}>{num(row.storesStocking)}</td><td className={`${td} ${row.storesOut ? 'font-bold text-rose-700' : ''}`}>{num(row.storesOut)}</td><td className={td}>{num(row.orderUnits)}</td>{withMoney && <td className={td}>{row.orderCents ? money(row.orderCents) : '–'}</td>}
              </tr>)}
              {!report.products.length && <tr><td className="p-4 text-sm text-slate-500" colSpan={12}>No product moved in these dates.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
      <details className="rounded-2xl border border-slate-200 bg-white p-3 text-xs text-slate-600">
        <summary className="cursor-pointer font-semibold text-slate-700">How these numbers are worked out</summary>
        <ul className="mt-2 list-disc space-y-1 pl-5">
          <li><strong>Units sold</strong>: what the store reported selling (“Sold today”), plus units a shelf count found missing from the records.</li>
          <li><strong>Received</strong>: dispatches marked delivered. <strong>Found extra</strong>: units a count found above the records. Stock at the end = start + received − sold + found.</li>
          <li><strong>Days worked</strong>: days with a visit or a stock entry at the store. <strong>Productive calls</strong>: calls that ended in an order or a payment promise.</li>
          <li><strong>Store orders</strong>: orders placed in these dates, cancelled ones left out. Stock held by a distributor&apos;s own warehouse is not counted, only stores and branches.</li>
        </ul>
      </details>
    </div>
  );
}
