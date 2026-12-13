'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import PageGuard from '@/components/common/PageGuard';
import InfoTip from '@/components/common/InfoTip';
import B2BMonthlySheet from '@/components/reports/B2BMonthlySheet';
import StoreFilter from '@/components/reports/StoreFilter';
import { db } from '@/lib/db/db-service';
import { canAccessBrand } from '@/lib/permissions';
import { canDownload } from '@/lib/download-access';
import { getTodayAd } from '@/lib/nepali-calendar';
import { canSeeMoney } from '@/components/common/Money';
import { buildB2BMonthlyReport, lastDayOfMonth, type B2BStore } from '@/lib/b2b-monthly-report';
import { buildStoreTree, coveredStores } from '@/lib/store-tree';

function B2BMonthlySales() {
  const today = getTodayAd();
  const [month, setMonth] = useState(() => today.slice(0, 7));
  const [start, setStart] = useState(() => `${today.slice(0, 7)}-01`);
  const [end, setEnd] = useState(() => lastDayOfMonth(today.slice(0, 7)));
  const [brand, setBrand] = useState('ALL');
  const [picked, setPicked] = useState<string[]>([]);
  const [revision, setRevision] = useState(0), [refreshing, setRefreshing] = useState(false), [message, setMessage] = useState('');
  const reload = useCallback(() => setRevision((value) => value + 1), []);
  useEffect(() => {
    window.addEventListener('bb-db-updated', reload);
    return () => window.removeEventListener('bb-db-updated', reload);
  }, [reload]);
  const refresh = useCallback(async () => {
    setRefreshing(true);
    try { const result = await db.syncWithSupabase(); setMessage(result.success ? 'Up to date' : `Showing this device’s saved data. ${result.message}`); }
    catch { setMessage('Showing this device’s saved data. Refresh when connected.'); }
    finally { setRefreshing(false); }
  }, []);
  useEffect(() => { void refresh(); const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void refresh(); }, 60000); return () => window.clearInterval(timer); }, [refresh]);

  const user = db.getCurrentUser();
  const brands = useMemo(() => db.getBrands('ALL').filter((item) => item.status !== 'ARCHIVED' && canAccessBrand(user, item.code)), [revision]); // eslint-disable-line react-hooks/exhaustive-deps
  const brandOptions = useMemo(() => {
    const options: { value: string; label: string }[] = brands.length > 1 ? [{ value: 'ALL', label: 'All brands' }] : [];
    for (const item of brands) {
      options.push({ value: item.code, label: item.name });
      for (const sub of item.subBrands || []) if (sub.isActive !== false) options.push({ value: `${item.code}/${sub.id}`, label: `${item.name} › ${sub.name}` });
    }
    return options;
  }, [brands]);
  useEffect(() => { if (brandOptions.length && !brandOptions.some((option) => option.value === brand)) setBrand(brandOptions[0].value); }, [brandOptions, brand]);

  const tree = useMemo(() => buildStoreTree(db.getDistributors(), db.getBranches(), db.getRetailers()), [revision]); // eslint-disable-line react-hooks/exhaustive-deps
  const rangeValid = /^\d{4}-\d{2}$/.test(month) && start.startsWith(`${month}-`) && end.startsWith(`${month}-`) && start <= end;
  const showMoney = canSeeMoney();
  const report = useMemo(() => {
    if (!rangeValid || !brandOptions.length) return null;
    const stores: B2BStore[] = coveredStores(tree, picked.length ? picked : 'ALL').map((store) => ({ id: store.id, name: store.name, kind: store.kind === 'outlet' ? 'BRANCH' : 'RETAILER', chainName: store.parentName, place: store.place, officerName: store.officerName }));
    return buildB2BMonthlyReport({
      stores, products: db.getProducts('ALL'), dispatches: db.getDispatches(), secondaryOrders: db.getSecondaryOrders({ allBrands: true }), stockCounts: db.getStockCounts(), visits: db.getVisits(), callLogs: db.getCalls(),
      brand, allowedBrands: brands.map((item) => item.code), from: start, to: end, withMoney: showMoney,
    });
  }, [revision, tree, picked, brand, brands, brandOptions.length, start, end, rangeValid, showMoney]); // eslint-disable-line react-hooks/exhaustive-deps
  const changeMonth = (value: string) => { if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) return; setMonth(value); setStart(`${value}-01`); setEnd(lastDayOfMonth(value)); };
  const input = 'mt-1 block min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm';

  return <div className="mx-auto max-w-[1800px] space-y-5 p-4 md:p-6">
    <div className="flex flex-wrap items-start justify-between gap-4"><div>
      <h1 className="flex items-center gap-1.5 text-2xl font-bold text-slate-900">B2B monthly sales sheet<InfoTip label="About this sheet">What the stores and branches sold, received and hold, by store, product and day, with calls and visits. Pick a chain to include every branch under it. The same sheet can be shared as a link limited to chosen stores and brands, from Settings → Shared links.</InfoTip></h1>
      <p className="mt-1 text-sm text-slate-600">Stores, chains and brands of your choice, month by month.</p>
    </div></div>
    <div className="flex flex-wrap items-end gap-3 rounded-2xl border border-slate-200 bg-white p-4">
      <label className="text-xs font-semibold text-slate-700">Brand
        <select value={brand} onChange={(event) => setBrand(event.target.value)} className={`${input} min-w-44`}>{!brandOptions.length && <option value="">No brands</option>}{brandOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
      <div className="text-xs font-semibold text-slate-700">Stores and chains<StoreFilter tree={tree} value={picked} onChange={setPicked} /></div>
      <label className="text-xs font-semibold text-slate-700">Month<input type="month" value={month} onChange={(event) => changeMonth(event.target.value)} className={input} /></label>
      <label className="text-xs font-semibold text-slate-700">From<input type="date" min={`${month}-01`} max={lastDayOfMonth(month)} value={start} onChange={(event) => setStart(event.target.value)} className={input} /></label>
      <label className="text-xs font-semibold text-slate-700">To<input type="date" min={`${month}-01`} max={lastDayOfMonth(month)} value={end} onChange={(event) => setEnd(event.target.value)} className={input} /></label>
      <button type="button" onClick={() => void refresh()} disabled={refreshing} className="inline-flex min-h-[42px] items-center gap-2 rounded-lg border border-slate-300 px-3 text-sm font-semibold disabled:opacity-50"><RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} aria-hidden="true" />{refreshing ? 'Refreshing…' : 'Refresh'}</button>
    </div>
    {message && <p role="status" className="text-xs text-slate-500">{message}.</p>}
    {!rangeValid && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-800">Select a valid date range within the selected month.</p>}
    {!brandOptions.length && <p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-600">No accessible brands are available for this report.</p>}
    {report && <B2BMonthlySheet report={report} showMoney={showMoney} showStaff canDownload={canDownload(user)} fileName={`b2b-monthly-${brand.replace('/', '-')}-${start}-to-${end}`} />}
  </div>;
}
export default function B2BMonthlySalesPage() { return <PageGuard feature="p.b2b_monthly"><B2BMonthlySales /></PageGuard>; }
