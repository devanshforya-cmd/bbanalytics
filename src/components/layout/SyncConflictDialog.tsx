'use client';

import React, { useEffect, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import Portal from '@/components/common/Portal';
import { syncManager } from '@/lib/offline-sync';
import { toast } from '@/components/common/Toast';
import { fieldLabel } from '@/lib/record-merge';
import type { WorkspaceMutation } from '@/lib/db/workspace-types';

const RECORD: Record<string, string> = {
  orders: 'online order', secondaryOrders: 'store order', dispatches: 'dispatch order', retailers: 'store', branches: 'outlet', distributors: 'chain or distributor',
  beatItems: 'beat stop', cheques: 'cheque', documents: 'document', tasks: 'task', products: 'product', customers: 'customer', stockCounts: 'stock count',
};

const show = (value: unknown) => {
  if (value === undefined || value === null || value === '') return 'empty';
  if (typeof value === 'object') return Array.isArray(value) ? `${value.length} item${value.length === 1 ? '' : 's'}` : 'changed details';
  return String(value).slice(0, 80);
};

/**
 * Pops up when a save is stopped because someone else changed the same details of a record.
 * Everything else merges on its own; this only asks when both changed the same thing.
 */
export default function SyncConflictDialog() {
  const [, setTick] = useState(0);
  // A change the server refused (no permission, invalid) is shown at once, in plain words.
  useEffect(() => {
    const refused = (event: Event) => {
      const detail = (event as CustomEvent<{ collection?: string; message?: string; status?: number }>).detail || {};
      // Only a permission refusal is a matter for the manager; anything else says what to change.
      const hint = detail.status === 403 || detail.status === undefined ? ' Ask your manager if you need this access.' : '';
      toast.error(`Not saved: your change to this ${RECORD[detail.collection || ''] || 'record'} was refused.`, detail.message ? `${detail.message}${hint}` : undefined);
    };
    window.addEventListener('bb-sync-refused', refused);
    return () => window.removeEventListener('bb-sync-refused', refused);
  }, []);
  useEffect(() => {
    const bump = () => setTick((t) => t + 1);
    window.addEventListener('bb-sync-conflict', bump);
    const unsubscribe = syncManager.subscribe(bump);
    return () => { window.removeEventListener('bb-sync-conflict', bump); unsubscribe?.(); };
  }, []);
  const conflict = syncManager.getConflicts()[0];
  if (!conflict) return null;
  const mutation = conflict.payload as unknown as WorkspaceMutation;
  const mine = (mutation.data || {}) as Record<string, unknown>;
  const theirs = conflict.conflict?.theirs;
  const name = String(mine.storeName || mine.name || mine.fullName || mine.title || mine.orderNumber || mine.dispatchNumber || mine.chequeNumber || '').slice(0, 80);
  const fields = conflict.conflict?.fields || [];
  const deleted = conflict.conflictVersion === 0;
  const settle = (keep: 'mine' | 'theirs') => { syncManager.resolveConflict(conflict.id, keep); setTick((t) => t + 1); };

  return (
    <Portal><div className="fixed inset-0 z-[70] flex items-end justify-center bg-slate-900/60 p-0 sm:items-center sm:p-4" role="alertdialog" aria-modal="true" aria-labelledby="conflict-title">
      <div className="w-full max-w-md space-y-4 rounded-t-2xl bg-white p-5 text-sm shadow-2xl sm:rounded-2xl">
        <div className="flex items-start gap-3">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
          <div>
            <h2 id="conflict-title" className="text-base font-bold text-slate-900">{deleted ? 'This was deleted by someone else' : 'Someone else changed this too'}</h2>
            <p className="mt-1 text-slate-600">
              {deleted ? `The ${RECORD[mutation.collection] || 'record'}${name ? ` "${name}"` : ''} was deleted while you were changing it. Keep yours to bring it back, or let it go.`
                : `You and ${conflict.conflict?.changedBy || 'another person'} both changed the same details of the ${RECORD[mutation.collection] || 'record'}${name ? ` "${name}"` : ''}. Everything else was combined. Choose which version to keep for these:`}
            </p>
          </div>
        </div>
        {!deleted && fields.length > 0 && (
          <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 text-xs">
            {fields.slice(0, 8).map((field) => (
              <li key={field} className="grid grid-cols-[110px_1fr_1fr] gap-2 px-3 py-2">
                <span className="font-semibold text-slate-700">{fieldLabel(field)}</span>
                <span className="text-slate-900"><span className="block text-[11px] text-slate-500">Yours</span>{show(mine[field])}</span>
                <span className="text-slate-900"><span className="block text-[11px] text-slate-500">Theirs</span>{theirs ? show(theirs[field]) : 'not shown'}</span>
              </li>
            ))}
          </ul>
        )}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" onClick={() => settle('theirs')} className="rounded-lg border border-slate-300 bg-white px-4 py-2.5 font-semibold text-slate-800 hover:bg-slate-50">{deleted ? 'Let it go' : 'Keep theirs'}</button>
          <button type="button" onClick={() => settle('mine')} className="rounded-lg bg-blue-600 px-4 py-2.5 font-bold text-white hover:bg-blue-700">{deleted ? 'Bring it back with my changes' : 'Keep mine'}</button>
        </div>
      </div>
    </div></Portal>
  );
}
