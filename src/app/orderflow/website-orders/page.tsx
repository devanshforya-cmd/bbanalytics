'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from '@/components/common/AccessLink';
import PageGuard from '@/components/common/PageGuard';
import Breadcrumbs from '@/components/common/Breadcrumbs';
import InfoTip from '@/components/common/InfoTip';
import DualDateField, { bsLabel, adLabel } from '@/components/common/DualDateField';
import Money from '@/components/common/Money';
import PagedList from '@/components/common/PagedList';
import { toast } from '@/components/common/Toast';
import { confirmAction } from '@/components/common/confirm';
import { useSubmitGuard } from '@/hooks/useSubmitGuard';
import { useOrderOptions } from '@/hooks/useOrderOptions';
import { db } from '@/lib/db/db-service';
import { canPerform, d2cAssignees } from '@/lib/permissions';
import { activeOrderOptionNames } from '@/lib/order-options';
import { getTodayAd } from '@/lib/nepali-calendar';
import { catalogueEntries, dateInFileName, lineSummary, type AnalysedOrder, type CatalogueEntry, type WebsiteAnalysis } from '@/lib/website-orders';
import {
  AlertTriangle, Check, ChevronDown, ChevronUp, FileUp, Globe, Info, Loader2, RefreshCw, Search, ShieldAlert, UserCheck, UserPlus, Users, X,
} from 'lucide-react';

type Filter = 'ALL' | 'READY' | 'ATTENTION' | 'BLOCKED' | 'IMPORTED';
interface Options { dateAd: string; dateBs: string; platform: string; deliveryMethod: string; assignedToId: string }
interface Created { websiteNumber: string; orderId: string; orderNumber: string; customer: 'existing' | 'new' }

const MAP_KEY = 'bb_website_product_map_v1';
const CHUNK = 40;
const readMap = (): Record<string, string> => { try { const value = JSON.parse(localStorage.getItem(MAP_KEY) || '{}'); return value && typeof value === 'object' && !Array.isArray(value) ? value : {}; } catch { return {}; } };
const writeMap = (map: Record<string, string>) => { try { localStorage.setItem(MAP_KEY, JSON.stringify(map)); } catch { /* storage can be unavailable; the choice then lasts for this visit only */ } };

const label = 'text-[11px] font-semibold uppercase tracking-wide text-slate-500';
const field = 'w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm text-slate-800 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20';

function CustomerBadge({ order }: { order: AnalysedOrder }) {
  const link = order.customer;
  const base = 'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold';
  if (link.status === 'EXISTING') {
    return (
      <span className="flex flex-wrap items-center gap-1">
        <span className={`${base} bg-emerald-50 text-emerald-700`}><UserCheck className="h-3 w-3" />Existing customer · {link.previousOrders} {link.previousOrders === 1 ? 'order' : 'orders'}</span>
        {link.nameMatch === 'DIFFERENT' && <span className={`${base} bg-amber-50 text-amber-800`} title="The saved name for this number is different">Saved as {link.savedName}</span>}
      </span>
    );
  }
  if (link.status === 'ALTERNATE') return <span className={`${base} bg-amber-50 text-amber-800`}><Users className="h-3 w-3" />Second number of {link.alternateOf?.name}</span>;
  if (link.status === 'POSSIBLE') return <span className={`${base} bg-amber-50 text-amber-800`}><Users className="h-3 w-3" />New number · may be {link.possible?.[0]?.name}</span>;
  if (link.status === 'DUPLICATE_PROFILES') return <span className={`${base} bg-rose-50 text-rose-700`}><ShieldAlert className="h-3 w-3" />Duplicate customer profiles</span>;
  return <span className={`${base} bg-sky-50 text-sky-700`}><UserPlus className="h-3 w-3" />New customer</span>;
}

export default function WebsiteOrdersPage() {
  const orderOptions = useOrderOptions();
  const channels = activeOrderOptionNames(orderOptions, 'channels');
  const methods = activeOrderOptionNames(orderOptions, 'deliveryMethods');
  const currentUser = db.getCurrentUser();
  const canCreate = canPerform(currentUser, 'orderflow', 'CREATE');
  const { isSubmitting, guardedSubmit } = useSubmitGuard();

  const [csv, setCsv] = useState('');
  const [fileName, setFileName] = useState('');
  const [dateAd, setDateAd] = useState(getTodayAd());
  const [platform, setPlatform] = useState('');
  const [deliveryMethod, setDeliveryMethod] = useState('');
  const [assigneeId, setAssigneeId] = useState('');
  const [productMap, setProductMap] = useState<Record<string, string>>({});
  const [phoneFixes, setPhoneFixes] = useState<Record<string, string>>({});
  const [analysis, setAnalysis] = useState<WebsiteAnalysis | null>(null);
  const [options, setOptions] = useState<Options | null>(null);
  const [loading, setLoading] = useState(false);
  const [problem, setProblem] = useState('');
  const [choices, setChoices] = useState<Record<string, boolean>>({});
  const [filter, setFilter] = useState<Filter>('ALL');
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [showMatches, setShowMatches] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [done, setDone] = useState<{ created: Created[]; dateAd: string } | null>(null);
  const requestId = useRef(0);

  useEffect(() => { setProductMap(readMap()); }, []);
  useEffect(() => { if (!platform && channels.length) setPlatform(channels.find(name => name === 'Website') || channels[0]); }, [channels, platform]);
  useEffect(() => { if (!deliveryMethod && methods.length) setDeliveryMethod(methods.find(name => name.toLowerCase() === 'daraz') || methods[0]); }, [methods, deliveryMethod]);

  // The catalogue, brands and users can arrive after the page opens (the workspace is still loading); read them again when they do.
  const [dataTick, setDataTick] = useState(0);
  useEffect(() => {
    const bump = () => setDataTick(count => count + 1);
    window.addEventListener('bb-db-updated', bump);
    return () => window.removeEventListener('bb-db-updated', bump);
  }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const assignees = useMemo(() => d2cAssignees(currentUser, db.getUsers()), [currentUser, dataTick]);
  useEffect(() => { if (!assigneeId) setAssigneeId(assignees.find(user => user.id === currentUser.id)?.id || assignees[0]?.id || currentUser.id); }, [assignees, assigneeId, currentUser.id]);

  const catalogueChoices = useMemo(() => {
    const catalogue: CatalogueEntry[] = catalogueEntries(db.getProducts(), db.getCombos());
    const brands = new Map(db.getBrands('ALL').map(entry => [entry.code, entry.name]));
    return catalogue.map(entry => ({ id: entry.id, text: `${entry.name} · ${brands.get(entry.brandCode) || entry.brandCode}${entry.kind === 'combo' ? ' · kit' : ''}` }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataTick]);

  const request = useCallback(async (action: 'preview' | 'commit', extra: Record<string, unknown> = {}) => {
    const response = await fetch('/api/website-orders', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Workspace-User': currentUser.id },
      body: JSON.stringify({ action, csv, orderDateAd: dateAd, platform, deliveryMethod, assignedToId: assigneeId, productMap, phoneFixes, ...extra }),
    });
    const result = await response.json().catch(() => null);
    if (!response.ok || !result?.success) throw new Error(result?.error || 'The request failed. Try again.');
    return result;
  }, [csv, dateAd, platform, deliveryMethod, assigneeId, productMap, phoneFixes, currentUser.id]);

  // Every change (date, a product chosen, a corrected number) is checked again by the server, so the review always matches what will be saved.
  useEffect(() => {
    if (!csv || !platform || !deliveryMethod || !assigneeId || done) return;
    const id = ++requestId.current;
    setLoading(true);
    const timer = setTimeout(() => {
      request('preview').then(result => {
        if (id !== requestId.current) return;
        setAnalysis(result.analysis as WebsiteAnalysis); setOptions(result.options as Options); setProblem('');
      }).catch(error => {
        if (id !== requestId.current) return;
        setAnalysis(null); setProblem(error instanceof Error ? error.message : 'The file could not be checked.');
      }).finally(() => { if (id === requestId.current) setLoading(false); });
    }, 250);
    return () => clearTimeout(timer);
  }, [csv, dateAd, platform, deliveryMethod, assigneeId, productMap, phoneFixes, request, done]);

  const readFile = async (file: File | undefined | null) => {
    if (!file) return;
    if (file.size > 800_000) { toast.error('That file is too large', 'The shipping CSV for one day is far smaller. Check you chose the right file.'); return; }
    if (!/\.(csv|txt)$/i.test(file.name) && !/csv|text/.test(file.type)) { toast.error('Choose the CSV file from the website portal'); return; }
    try {
      const text = await file.text();
      setCsv(text); setFileName(file.name); setPhoneFixes({}); setChoices({}); setOpen(new Set()); setDone(null); setFilter('ALL'); setSearch(''); setAnalysis(null); setProblem('');
    } catch { toast.error('The file could not be read'); }
  };

  const fileDate = dateInFileName(fileName);
  const rows = useMemo(() => analysis?.orders ?? [], [analysis]);
  const checked = (order: AnalysedOrder) => order.selectable && (choices[order.number] ?? order.selectedByDefault);
  const picked = rows.filter(checked);
  const pickedTotal = picked.reduce((sum, order) => sum + order.total, 0);
  const counts = useMemo(() => ({
    ALL: rows.length,
    READY: rows.filter(order => order.selectedByDefault).length,
    ATTENTION: rows.filter(order => order.selectable && order.needsConfirm).length,
    BLOCKED: rows.filter(order => !order.selectable && order.existing?.kind !== 'IMPORTED').length,
    IMPORTED: rows.filter(order => order.existing?.kind === 'IMPORTED').length,
  }), [rows]);
  const shown = useMemo(() => {
    const words = search.trim().toLowerCase();
    return rows.filter(order => {
      if (filter === 'READY' && !order.selectedByDefault) return false;
      if (filter === 'ATTENTION' && !(order.selectable && order.needsConfirm)) return false;
      if (filter === 'BLOCKED' && (order.selectable || order.existing?.kind === 'IMPORTED')) return false;
      if (filter === 'IMPORTED' && order.existing?.kind !== 'IMPORTED') return false;
      return !words || `${order.number} ${order.recipient} ${order.phone} ${order.district} ${order.address}`.toLowerCase().includes(words);
    });
  }, [rows, filter, search]);

  // Every distinct website product name and how it was matched, so a wrong match can be corrected in one place.
  const matches = useMemo(() => {
    const seen = new Map<string, { key: string; name: string; match: AnalysedOrder['lines'][number]['match']; uses: number }>();
    for (const order of rows) for (const line of order.lines) {
      const entry = seen.get(line.key) || { key: line.key, name: line.websiteName, match: line.match, uses: 0 };
      entry.uses += 1; seen.set(line.key, entry);
    }
    return [...seen.values()];
  }, [rows]);
  const needsMatchLook = matches.some(entry => !entry.match || entry.match.confidence === 'CHECK');

  const chooseProduct = (key: string, id: string) => {
    const next = { ...productMap };
    if (id) next[key] = id; else delete next[key];
    setProductMap(next); writeMap(next);
  };
  const fixPhone = (number: string, value: string) => setPhoneFixes(previous => { const next = { ...previous }; if (value.trim()) next[number] = value; else delete next[number]; return next; });
  const toggleOpen = (number: string) => setOpen(previous => { const next = new Set(previous); if (next.has(number)) next.delete(number); else next.add(number); return next; });

  const importNow = async () => {
    if (!picked.length || !options) return;
    const existingCustomers = picked.filter(order => order.customer.status === 'EXISTING').length;
    const ok = await confirmAction({
      title: `Import ${picked.length} website order${picked.length === 1 ? '' : 's'}?`,
      message: `They will be saved with the date ${adLabel(options.dateAd)} (${options.dateBs}), as ${options.platform} orders by ${options.deliveryMethod}.`,
      confirmLabel: `Import ${picked.length}`,
      consequences: [
        `${existingCustomers} linked to existing customers, ${picked.length - existingCustomers} new customer${picked.length - existingCustomers === 1 ? '' : 's'} created`,
        `${picked.filter(order => order.paymentTerms === 'COD').length} COD and ${picked.filter(order => order.paymentTerms === 'Prepaid').length} prepaid`,
        options.dateAd < getTodayAd() ? 'This date is before today, so the orders settle as Delivered by themselves within a few minutes.' : 'Orders start as Dispatched and become Delivered after 24 hours.',
      ],
    });
    if (!ok) return;
    void guardedSubmit(async () => {
      const created: Created[] = [];
      const numbers = picked.map(order => order.number);
      try {
        for (let at = 0; at < numbers.length; at += CHUNK) {
          const batch = numbers.slice(at, at + CHUNK);
          const result = await request('commit', { include: batch, confirm: batch.filter(number => rows.find(order => order.number === number)?.needsConfirm) });
          created.push(...(result.created as Created[]));
        }
        setDone({ created, dateAd: options.dateAd });
        toast.success(`${created.length} website order${created.length === 1 ? '' : 's'} saved`);
        const sync = await db.syncWithSupabase();
        if (!sync.success) toast.info('Orders were saved. Refresh the app to see the latest data.');
      } catch (error) {
        const message = error instanceof Error ? error.message : 'The orders could not be saved.';
        if (created.length) { setDone({ created, dateAd: options.dateAd }); toast.error(`Saved ${created.length} of ${numbers.length}, then stopped`, message); void db.syncWithSupabase(); }
        else toast.error('Nothing was saved', message);
      }
    });
  };

  const reset = () => { setCsv(''); setFileName(''); setAnalysis(null); setOptions(null); setChoices({}); setPhoneFixes({}); setOpen(new Set()); setDone(null); setProblem(''); setFilter('ALL'); setSearch(''); };

  const chip = (value: Filter, text: string) => (
    <button key={value} type="button" onClick={() => setFilter(value)} aria-pressed={filter === value}
      className={`rounded-full border px-3 py-1 text-xs font-semibold transition ${filter === value ? 'border-blue-600 bg-blue-600 text-white' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'}`}>
      {text} <span className="opacity-80">{counts[value]}</span>
    </button>
  );

  return (
    <PageGuard feature="orderflow">
      <div className="mx-auto max-w-7xl space-y-5 pb-40 lg:pb-28">
        <Breadcrumbs items={[{ label: 'Online orders', href: '/orderflow/extractor' }, { label: 'Website orders' }]} />

        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <h1 className="flex items-center gap-2 text-xl font-bold tracking-tight text-slate-900 sm:text-2xl"><Globe className="h-5 w-5 text-blue-600" />Website orders
            <InfoTip label="About this page" align="left">
              <span className="block">The website’s shipping file has no order dates, so you pick the date the orders were placed. Download one day’s file, choose that date, and upload it.</span>
              <span className="mt-1.5 block">Each order is linked to its customer by phone number. A number already in the customer directory is linked to that customer; a new number creates a new customer.</span>
              <span className="mt-1.5 block">An order that was already imported, or that looks like one already saved, is held back until you confirm it.</span>
            </InfoTip>
          </h1>
          <p className="mt-1 text-sm text-slate-500">Upload a day’s website shipping CSV. Nothing is saved until you check the list and press Import.</p>
        </div>

        {!canCreate && <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">You can look at this page, but your role cannot create orders.</div>}

        {done ? (
          <div className="space-y-4 rounded-2xl border border-emerald-200 bg-emerald-50/60 p-5" role="status">
            <div className="flex items-start gap-3">
              <div className="rounded-full bg-emerald-600 p-1.5 text-white"><Check className="h-4 w-4" /></div>
              <div>
                <h2 className="text-lg font-bold text-slate-900">{done.created.length} website order{done.created.length === 1 ? '' : 's'} saved for {adLabel(done.dateAd)}</h2>
                <p className="text-sm text-slate-600">{done.created.filter(entry => entry.customer === 'existing').length} linked to existing customers · {done.created.filter(entry => entry.customer === 'new').length} new customers created.</p>
              </div>
            </div>
            <div className="max-h-72 overflow-y-auto rounded-xl border border-emerald-100 bg-white">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 bg-slate-50 text-slate-500"><tr><th className="px-3 py-2">Website order</th><th className="px-3 py-2">Order in the app</th><th className="px-3 py-2">Customer</th></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {done.created.map(entry => (
                    <tr key={entry.orderId}><td className="px-3 py-1.5 font-mono">{entry.websiteNumber}</td>
                      <td className="px-3 py-1.5"><Link href={`/orderflow/orders/${encodeURIComponent(entry.orderId)}`} className="font-mono font-semibold text-blue-700 hover:underline">{entry.orderNumber}</Link></td>
                      <td className="px-3 py-1.5 text-slate-600">{entry.customer === 'existing' ? 'Existing customer' : 'New customer'}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={reset} className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"><FileUp className="h-4 w-4" />Upload another file</button>
              <Link href="/orderflow/daily-orders" className="inline-flex items-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">See daily orders</Link>
            </div>
          </div>
        ) : (
          <>
            <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
              <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs" aria-label="Order date">
                <h2 className="text-sm font-bold text-slate-900"><span className="mr-2 rounded-full bg-blue-600 px-2 py-0.5 text-xs text-white">1</span>Date the orders were placed</h2>
                <DualDateField id="website-order-date" label="Order date" valueAd={dateAd} onChange={(ad) => setDateAd(ad)} required maxAd={getTodayAd()} />
                {fileDate && fileDate !== dateAd && (
                  <div className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900" role="note">
                    <Info className="h-3.5 w-3.5 shrink-0" />The file name says it was exported on {adLabel(fileDate)}.
                    <button type="button" onClick={() => setDateAd(fileDate)} className="rounded-md bg-amber-600 px-2 py-1 font-semibold text-white hover:bg-amber-700">Use {adLabel(fileDate)}</button>
                  </div>
                )}
                <details className="rounded-lg border border-slate-200 bg-slate-50 text-sm">
                  <summary className="cursor-pointer select-none px-3 py-2 text-xs font-semibold text-slate-600">Sales channel, delivery and responsible person</summary>
                  <div className="grid gap-3 p-3 sm:grid-cols-3">
                    <div><label className={label} htmlFor="web-channel">Sales channel</label>
                      <select id="web-channel" value={platform} onChange={event => setPlatform(event.target.value)} className={field}>{channels.map(name => <option key={name} value={name}>{name}</option>)}</select></div>
                    <div><label className={label} htmlFor="web-delivery">Delivery</label>
                      <select id="web-delivery" value={deliveryMethod} onChange={event => setDeliveryMethod(event.target.value)} className={field}>{methods.map(name => <option key={name} value={name}>{name}</option>)}</select></div>
                    <div><label className={label} htmlFor="web-assignee">Responsible person</label>
                      <select id="web-assignee" value={assigneeId} onChange={event => setAssigneeId(event.target.value)} className={field}>{assignees.map(user => <option key={user.id} value={user.id}>{user.fullName}</option>)}</select></div>
                  </div>
                </details>
              </section>

              <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs" aria-label="Upload the file">
                <h2 className="text-sm font-bold text-slate-900"><span className="mr-2 rounded-full bg-blue-600 px-2 py-0.5 text-xs text-white">2</span>Upload the shipping CSV</h2>
                <label htmlFor="website-csv" onDragOver={event => { event.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)}
                  onDrop={event => { event.preventDefault(); setDragging(false); void readFile(event.dataTransfer.files?.[0]); }}
                  className={`flex cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed px-4 py-8 text-center transition ${dragging ? 'border-blue-500 bg-blue-50' : 'border-slate-300 bg-slate-50 hover:bg-slate-100'}`}>
                  <FileUp className="h-6 w-6 text-slate-500" />
                  <span className="text-sm font-semibold text-slate-800">{fileName || 'Choose the CSV file, or drop it here'}</span>
                  <span className="text-xs text-slate-500">{fileName ? 'Choose another file to replace it' : 'The “shipping orders” export from the website portal'}</span>
                </label>
                <input id="website-csv" type="file" accept=".csv,text/csv,text/plain" className="sr-only" onChange={event => { void readFile(event.target.files?.[0]); event.target.value = ''; }} />
                {loading && <p className="flex items-center gap-2 text-xs text-slate-500" role="status"><Loader2 className="h-3.5 w-3.5 animate-spin" />Checking the file against your customers and catalogue…</p>}
                {problem && <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800" role="alert"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />{problem}</div>}
              </section>
            </div>

            {analysis && options && (
              <>
                {analysis.fileProblems.length > 0 && (
                  <div className="space-y-1 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800" role="alert">{analysis.fileProblems.map(text => <p key={text}>{text}</p>)}</div>
                )}

                {rows.length > 0 && (
                  <>
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4" aria-label="Summary">
                      <div className="rounded-xl border border-slate-200 bg-white p-3"><p className={label}>Orders in the file</p><p className="mt-1 text-2xl font-bold text-slate-900">{analysis.summary.orders}</p><p className="text-xs text-slate-500">{analysis.rowCount} product rows</p></div>
                      <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3"><p className={label}>Ready to import</p><p className="mt-1 text-2xl font-bold text-emerald-700">{analysis.summary.ready}</p><p className="text-xs text-slate-600"><Money>{analysis.summary.total.toLocaleString()}</Money></p></div>
                      <div className="rounded-xl border border-slate-200 bg-white p-3"><p className={label}>Customers</p><p className="mt-1 text-2xl font-bold text-slate-900">{analysis.summary.existingCustomers}<span className="text-sm font-medium text-slate-500"> existing</span></p><p className="text-xs text-slate-500">{analysis.summary.newCustomers} new</p></div>
                      <div className={`rounded-xl border p-3 ${analysis.summary.needAttention + analysis.summary.blocked + analysis.summary.alreadyImported ? 'border-amber-200 bg-amber-50' : 'border-slate-200 bg-white'}`}><p className={label}>Held back</p><p className="mt-1 text-2xl font-bold text-amber-700">{analysis.summary.needAttention + analysis.summary.blocked + analysis.summary.alreadyImported}</p><p className="text-xs text-slate-600">{analysis.summary.needAttention} to confirm · {analysis.summary.blocked} to fix · {analysis.summary.alreadyImported} already in</p></div>
                    </div>

                    {analysis.missingNumbers.length > 0 && (
                      <p className="flex items-start gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600"><Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        Not in this file: {analysis.missingNumbers.slice(0, 12).join(', ')}{analysis.missingNumbers.length > 12 ? ` and ${analysis.missingNumbers.length - 12} more` : ''}. Orders cancelled before shipping would leave gaps like these.</p>
                    )}

                    <section className="rounded-2xl border border-slate-200 bg-white shadow-xs" aria-label="How products were matched">
                      <button type="button" onClick={() => setShowMatches(value => !value)} aria-expanded={showMatches || needsMatchLook}
                        className="flex w-full items-center justify-between gap-2 px-5 py-3 text-left text-sm font-bold text-slate-900">
                        <span>Products matched to your catalogue ({matches.length}){needsMatchLook && <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800">needs a look</span>}</span>
                        {showMatches || needsMatchLook ? <ChevronUp className="h-4 w-4 text-slate-400" /> : <ChevronDown className="h-4 w-4 text-slate-400" />}
                      </button>
                      {(showMatches || needsMatchLook) && (
                        <ul className="divide-y divide-slate-100 border-t border-slate-100">
                          {matches.map(entry => (
                            <li key={entry.key} className="grid gap-2 px-5 py-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] sm:items-center">
                              <div className="min-w-0"><p className="truncate text-xs font-semibold text-slate-800" title={entry.name}>{entry.name}</p><p className="text-[11px] text-slate-500">{entry.uses} order line{entry.uses === 1 ? '' : 's'} · website name</p></div>
                              <div>
                                <label className="sr-only" htmlFor={`match-${entry.key}`}>Catalogue product for {entry.name}</label>
                                <select id={`match-${entry.key}`} value={entry.match?.id || ''} onChange={event => chooseProduct(entry.key, event.target.value)}
                                  className={`${field} ${!entry.match ? 'border-rose-300 bg-rose-50' : entry.match.confidence === 'CHECK' ? 'border-amber-300 bg-amber-50' : ''}`}>
                                  {!entry.match && <option value="">Choose a catalogue product…</option>}
                                  {catalogueChoices.map(choice => <option key={choice.id} value={choice.id}>{choice.text}</option>)}
                                </select>
                                <p className="mt-0.5 text-[11px] text-slate-500">{!entry.match ? 'Not matched yet' : entry.match.confidence === 'CHOSEN' ? 'Chosen by you' : entry.match.confidence === 'CHECK' ? 'Best guess, please check' : 'Matched by name'}</p>
                              </div>
                            </li>
                          ))}
                        </ul>
                      )}
                    </section>

                    <section className="space-y-3" aria-label="Orders in the file">
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                        <div className="flex flex-wrap gap-1.5">{chip('ALL', 'All')}{chip('READY', 'Ready')}{chip('ATTENTION', 'To confirm')}{chip('BLOCKED', 'To fix')}{chip('IMPORTED', 'Already in')}</div>
                        <div className="relative sm:w-64"><Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
                          <input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Find an order, name or number" aria-label="Find an order" className={`${field} pl-8`} /></div>
                      </div>

                      {shown.length === 0 ? <p className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-sm text-slate-500">No orders match this filter.</p> : (
                      <PagedList items={shown} pageSize={25} label="orders"
                        render={(pageOrders) => (
                          <ul className="space-y-2">
                            {pageOrders.map(order => {
                              const isOpen = open.has(order.number);
                              const blocked = !order.selectable;
                              const tone = order.existing?.kind === 'IMPORTED' ? 'border-slate-200 bg-slate-50' : blocked ? 'border-rose-200 bg-rose-50/40' : order.needsConfirm ? 'border-amber-200 bg-amber-50/40' : 'border-slate-200 bg-white';
                              const worst = order.flags.filter(flag => flag.level !== 'info');
                              return (
                                <li key={order.number} className={`rounded-xl border ${tone}`}>
                                  <div className="flex items-start gap-3 p-3">
                                    <input type="checkbox" className="mt-1 h-4 w-4 shrink-0 accent-blue-600" disabled={blocked || !canCreate} checked={checked(order)}
                                      aria-label={`${order.needsConfirm ? 'Import anyway' : 'Select'} ${order.number}`} onChange={event => setChoices(previous => ({ ...previous, [order.number]: event.target.checked }))} />
                                    <div className="min-w-0 flex-1 space-y-1.5">
                                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                                        <span className="font-mono text-xs font-bold text-slate-900">{order.number}</span>
                                        <span className="text-sm font-semibold text-slate-900">{order.recipient}</span>
                                        <span className="font-mono text-xs text-slate-600">{order.phone || 'No number'}{order.phoneFixed && <span className="ml-1 rounded bg-blue-100 px-1 text-[10px] font-semibold text-blue-700">fixed</span>}</span>
                                        <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${order.paymentTerms === 'COD' ? 'bg-orange-50 text-orange-700' : 'bg-violet-50 text-violet-700'}`}>{order.paymentTerms}</span>
                                        <span className="ml-auto text-sm font-bold text-slate-900"><Money>{order.total.toLocaleString()}</Money></span>
                                      </div>
                                      <CustomerBadge order={order} />
                                      <p className="text-xs text-slate-600">{lineSummary(order.lines)} <span className="text-slate-400">· {order.district}</span></p>
                                      {worst.map(flag => (
                                        <p key={flag.code + flag.text} className={`flex items-start gap-1.5 text-xs ${flag.level === 'block' ? 'font-medium text-rose-700' : 'text-amber-800'}`}>
                                          {flag.level === 'block' ? <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" /> : <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />}{flag.text}</p>
                                      ))}
                                      {order.existing?.kind === 'SAME_ITEMS' && <p className="text-xs text-slate-500">Tick the box only if this really is a second order.</p>}
                                    </div>
                                    <button type="button" onClick={() => toggleOpen(order.number)} aria-expanded={isOpen} aria-label={`${isOpen ? 'Hide' : 'Show'} details of ${order.number}`}
                                      className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100">{isOpen ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}</button>
                                  </div>
                                  {isOpen && (
                                    <div className="space-y-3 border-t border-slate-100 px-3 py-3 text-xs text-slate-700">
                                      <div className="grid gap-3 sm:grid-cols-2">
                                        <div><p className={label}>Address</p><p className="mt-0.5">{order.address}</p><p className="text-slate-500">{order.province}</p></div>
                                        <div>
                                          <label className={label} htmlFor={`phone-${order.number}`}>Correct the phone number</label>
                                          <div className="mt-0.5 flex gap-2"><input id={`phone-${order.number}`} inputMode="tel" defaultValue={phoneFixes[order.number] || ''} placeholder={order.phone || '98XXXXXXXX'} maxLength={20}
                                            onBlur={event => fixPhone(order.number, event.target.value)} onKeyDown={event => { if (event.key === 'Enter') (event.target as HTMLInputElement).blur(); }} className={field} />
                                            {phoneFixes[order.number] && <button type="button" onClick={() => fixPhone(order.number, '')} aria-label="Undo the phone fix" className="rounded-lg border border-slate-300 px-2 text-slate-600 hover:bg-slate-50"><X className="h-4 w-4" /></button>}</div>
                                          <p className="mt-0.5 text-[11px] text-slate-500">Changes who this order is linked to.</p>
                                        </div>
                                      </div>
                                      <table className="w-full text-left"><thead className="text-slate-500"><tr><th className="py-1 pr-2 font-semibold">Website product</th><th className="py-1 pr-2 font-semibold">Saved as</th><th className="py-1 pr-2 text-right font-semibold">Qty</th><th className="py-1 text-right font-semibold">Price</th></tr></thead>
                                        <tbody className="divide-y divide-slate-100">{order.lines.map(line => (
                                          <tr key={line.key + line.unitPrice}><td className="py-1 pr-2 text-slate-500">{line.websiteName}</td><td className="py-1 pr-2 font-medium text-slate-800">{line.match?.name || 'Not matched'}</td>
                                            <td className="py-1 pr-2 text-right">{line.quantity}</td><td className="py-1 text-right"><Money>{line.unitPrice.toLocaleString()}</Money></td></tr>))}</tbody></table>
                                      {order.flags.filter(flag => flag.level === 'info').map(flag => <p key={flag.code + flag.text} className="flex items-start gap-1.5 text-slate-600"><Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />{flag.text}</p>)}
                                      {order.customer.status === 'EXISTING' && order.phone && <Link href={`/customers/${order.phone}`} className="inline-block font-semibold text-blue-700 hover:underline">Open the customer</Link>}
                                      {order.existing && order.existing.kind === 'IMPORTED' && <Link href={`/orderflow/orders/${encodeURIComponent(order.existing.orderId)}`} className="inline-block font-semibold text-blue-700 hover:underline">Open {order.existing.orderNumber}</Link>}
                                      {order.customer.sameNumberInFile && order.customer.sameNumberInFile.length > 0 && <p className="text-slate-500">Same number also in this file: {order.customer.sameNumberInFile.join(', ')}.</p>}
                                    </div>
                                  )}
                                </li>
                              );
                            })}
                          </ul>
                        )} />)}
                    </section>
                  </>
                )}
              </>
            )}
          </>
        )}

        {!done && analysis && options && rows.length > 0 && (
          <div className="fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-30 border-t border-slate-200 bg-white/95 px-4 py-3 shadow-[0_-4px_16px_rgba(15,23,42,0.08)] backdrop-blur lg:bottom-0 lg:left-64">
            <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-slate-700"><strong>{picked.length}</strong> of {rows.length} selected · <Money>{pickedTotal.toLocaleString()}</Money> · dated <strong>{adLabel(options.dateAd)}</strong> <span className="text-slate-400">({bsLabel(options.dateAd)})</span></p>
              <div className="flex gap-2">
                <button type="button" onClick={reset} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">Start over</button>
                <button type="button" onClick={() => void importNow()} disabled={!picked.length || !canCreate || isSubmitting || loading}
                  className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-bold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50">
                  {isSubmitting ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}Import {picked.length} order{picked.length === 1 ? '' : 's'}</button>
              </div>
            </div>
          </div>
        )}
      </div>
    </PageGuard>
  );
}
