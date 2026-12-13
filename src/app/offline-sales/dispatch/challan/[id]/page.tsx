'use client';

import Portal from '@/components/common/Portal';
import { Fragment, useEffect, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import { Download, Printer, Share2, X } from 'lucide-react';
import { db } from '@/lib/db/db-service';
import PageGuard from '@/components/common/PageGuard';
import { canSeeMoney } from '@/components/common/Money';
import { buildChallanModel } from '@/lib/challan';
import { canSharePdf, downloadPdf, makeChallanPdf, sharePdf } from '@/lib/challan-pdf';
import './print.css';

/**
 * Order challan: what the store ordered, laid out to pack from and to send with the goods.
 * Tick boxes make it the picklist; signature boxes make it the delivery note.
 * Opens in its own tab. Share or download it as a PDF (works on a phone), or print it.
 */
export default function ChallanPage() {
  const params = useParams();
  const id = decodeURIComponent(String(params?.id || ''));
  const [, setVersion] = useState(0);
  // The print rules in print.css only apply while this page is open.
  useEffect(() => {
    document.body.classList.add('challan-print');
    return () => document.body.classList.remove('challan-print');
  }, []);
  useEffect(() => {
    const refresh = () => setVersion((v) => v + 1);
    window.addEventListener('bb-db-updated', refresh);
    void db.syncWithSupabase().catch(() => {}).then(refresh);
    return () => window.removeEventListener('bb-db-updated', refresh);
  }, []);
  const dispatch = db.getDispatches().find((d) => d.id === id);
  const withMoney = canSeeMoney();

  const store = !dispatch ? null : dispatch.entityType === 'BRANCH' || dispatch.branchId
    ? db.getBranches().find((b) => b.id === (dispatch.storeId || dispatch.branchId))
    : db.getRetailers().find((r) => r.id === (dispatch.storeId || dispatch.distributorId)) || db.getDistributors().find((d) => d.id === (dispatch.storeId || dispatch.distributorId));
  const model = dispatch ? buildChallanModel({ dispatch, products: db.getProducts(), brands: db.getBrands('ALL'), store: store as { address?: string; contactName?: string; contactPhone?: string } | null, withMoney }) : null;

  // The PDF is made as soon as the page is ready, so Share can open the phone's share sheet at the tap
  // (phones only allow that straight after a tap).
  const modelKey = model ? JSON.stringify(model) : '';
  const [pdf, setPdf] = useState<File | null>(null);
  const [pdfError, setPdfError] = useState('');
  const [canShare, setCanShare] = useState(false);
  const [busy, setBusy] = useState<'' | 'share' | 'download'>('');
  const [message, setMessage] = useState('');
  const modelRef = useRef(model);
  modelRef.current = model;
  useEffect(() => { setCanShare(canSharePdf()); }, []);
  useEffect(() => {
    const current = modelRef.current;
    if (!current) return;
    let cancelled = false;
    setPdf(null);
    setPdfError('');
    makeChallanPdf(current).then((file) => { if (!cancelled) setPdf(file); }).catch((error) => { if (!cancelled) setPdfError(error instanceof Error ? error.message : 'The PDF could not be made.'); });
    return () => { cancelled = true; };
  }, [modelKey]);

  const withPdf = async (action: 'share' | 'download') => {
    const current = modelRef.current;
    if (!current || busy) return;
    setBusy(action);
    setMessage('');
    try {
      const file = pdf || await makeChallanPdf(current);
      if (action === 'download') { downloadPdf(file); setMessage(`Saved ${file.name} to this device's downloads.`); }
      else if (await sharePdf(file, `Challan ${current.dispatchNumber}`) === 'shared') setMessage('Shared.');
    } catch (error) {
      setMessage(error instanceof Error ? `${error.message} You can still use Print and choose Save as PDF.` : 'The PDF could not be made. You can still use Print and choose Save as PDF.');
    } finally {
      setBusy('');
    }
  };

  if (!dispatch || !model) {
    return (
      <PageGuard feature="dispatches">
        <p className="p-8 text-center text-sm text-slate-600">This dispatch order was not found. It may still be syncing; refresh in a moment.</p>
      </PageGuard>
    );
  }

  return (
    <PageGuard feature="dispatches">
      <Portal><div className="fixed inset-0 z-[80] overflow-y-auto bg-slate-100 print:bg-white">
        <div className="no-print sticky top-0 z-10 border-b border-slate-200 bg-white px-4 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-semibold text-slate-800">Order challan {model.dispatchNumber}</p>
            <div className="flex flex-wrap items-center gap-2">
              {canShare && (
                <button type="button" onClick={() => void withPdf('share')} disabled={Boolean(busy) || (!pdf && !pdfError)} className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-60"><Share2 className="h-4 w-4" /> {busy === 'share' ? 'Opening…' : 'Share PDF'}</button>
              )}
              <button type="button" onClick={() => void withPdf('download')} disabled={Boolean(busy)} className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-bold disabled:opacity-60 ${canShare ? 'border border-slate-300 bg-white text-slate-800 hover:bg-slate-50' : 'bg-blue-600 text-white hover:bg-blue-700'}`}><Download className="h-4 w-4" /> {busy === 'download' ? 'Making PDF…' : 'Download PDF'}</button>
              <button type="button" onClick={() => window.print()} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-800 hover:bg-slate-50"><Printer className="h-4 w-4" /> Print</button>
              <button type="button" onClick={() => window.close()} aria-label="Close" className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-50"><X className="h-4 w-4" /></button>
            </div>
          </div>
          {(message || pdfError) && <p role="status" className={`mt-2 text-xs ${pdfError && !message ? 'text-amber-800' : 'text-slate-600'}`}>{message || `${pdfError} You can still use Print and choose Save as PDF.`}</p>}
        </div>

        <article id="challan" className="mx-auto my-6 max-w-[210mm] bg-white p-8 text-xs leading-5 text-black shadow-sm">
          <header className="flex items-start justify-between border-b-2 border-black pb-3">
            <div>
              <p className="text-lg font-bold">Brand Bucket</p>
              <p className="text-[11px] text-slate-700">Kathmandu, Nepal</p>
            </div>
            <div className="text-right">
              <h1 className="text-xl font-bold tracking-tight">Order challan</h1>
              <p className="font-mono text-sm font-bold">{model.dispatchNumber}</p>
              {model.storeOrder && <p className="font-mono text-[11px]">Store order {model.storeOrder}</p>}
            </div>
          </header>

          <section className="grid grid-cols-2 gap-6 border-b border-slate-300 py-3">
            <div>
              <p className="text-[11px] font-bold uppercase text-slate-600">To</p>
              <p className="text-sm font-bold">{model.to}</p>
              {model.toBranchOf && <p>{model.toBranchOf}</p>}
              {model.address && <p>{model.address}</p>}
              {model.contact && <p>{model.contact}</p>}
            </div>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 self-start">
              {model.details.map((row) => <Fragment key={row.label}><dt className="text-slate-600">{row.label}</dt><dd>{row.value}</dd></Fragment>)}
            </dl>
          </section>

          <table className="mt-3 w-full border-collapse text-left">
            <thead>
              <tr className="border-y border-black text-[11px]">
                <th className="py-1.5 pr-2">#</th>
                <th className="py-1.5 pr-2">Product</th>
                <th className="py-1.5 pr-2 text-right">Cartons</th>
                <th className="py-1.5 pr-2 text-right">Loose</th>
                <th className="py-1.5 pr-2 text-right">Units</th>
                {model.withMoney && <th className="py-1.5 pr-2 text-right">Rate</th>}
                {model.withMoney && <th className="py-1.5 pr-2 text-right">Amount</th>}
                <th className="py-1.5 text-center">Packed</th>
              </tr>
            </thead>
            <tbody>
              {model.rows.map((row) => (
                <tr key={row.no} className="border-b border-slate-300 align-top">
                  <td className="py-1.5 pr-2">{row.no}</td>
                  <td className="py-1.5 pr-2">
                    <span className="font-semibold">{row.name}</span>
                    <span className="block text-[11px] text-slate-600">{row.detail}</span>
                  </td>
                  <td className="py-1.5 pr-2 text-right tabular-nums">{row.cartons}</td>
                  <td className="py-1.5 pr-2 text-right tabular-nums">{row.loose}</td>
                  <td className="py-1.5 pr-2 text-right font-bold tabular-nums">{row.units}</td>
                  {model.withMoney && <td className="py-1.5 pr-2 text-right tabular-nums">{row.rate}</td>}
                  {model.withMoney && <td className="py-1.5 pr-2 text-right tabular-nums">{row.amount}</td>}
                  <td className="py-1.5 text-center"><span className="inline-block h-4 w-4 border border-black" aria-label="Tick when packed" /></td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-b-2 border-black font-bold">
                <td />
                <td className="py-1.5 pr-2">{model.totalLabel}</td>
                <td /><td />
                <td className="py-1.5 pr-2 text-right tabular-nums">{model.totalUnits}</td>
                {model.withMoney && <td />}
                {model.withMoney && <td className="py-1.5 pr-2 text-right tabular-nums">{model.totalValue}</td>}
                <td />
              </tr>
            </tfoot>
          </table>

          {model.note && <p className="mt-3"><span className="font-semibold">Note:</span> {model.note}</p>}

          <section className="mt-10 grid grid-cols-3 gap-6 text-[11px]">
            {['Packed by', 'Checked by', 'Received by (store stamp and signature)'].map((label) => (
              <div key={label}>
                <div className="h-14 border-b border-black" />
                <p className="mt-1">{label}</p>
                <p className="text-slate-600">Date:</p>
              </div>
            ))}
          </section>
          <p className="mt-6 text-[11px] text-slate-500">Printed {new Date().toLocaleString('en-GB', { timeZone: 'Asia/Kathmandu' })} from Brand Bucket Analytics.</p>
        </article>
      </div></Portal>
    </PageGuard>
  );
}
