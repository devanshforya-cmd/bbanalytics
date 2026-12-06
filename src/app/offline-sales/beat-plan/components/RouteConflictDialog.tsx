'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Users, ArrowRightLeft } from 'lucide-react';
import Portal from '@/components/common/Portal';
import { WEEKDAY_SHORT } from '@/lib/weekly-beat';
import { holderNames, type RouteChoice, type RouteConflict } from '@/lib/route-conflicts';

export interface RouteConflictRequest {
  conflicts: RouteConflict[];
  /** The rider the stores are being given to. */
  assignee: string;
  /** Where the clash is, for the heading: "on 22 Nov 2026" or "on Sundays". */
  when: string;
}

type Resolve = (choices: Record<string, RouteChoice> | null) => void;

/**
 * Asks what to do about a store another rider already has: give it to both riders, or move it to
 * the new rider and take it off the other. Resolves to one choice per store, or null when the
 * manager goes back.
 */
export function useRouteConflicts() {
  const [pending, setPending] = useState<(RouteConflictRequest & { resolve: Resolve }) | null>(null);
  const confirm = useCallback((request: RouteConflictRequest) => new Promise<Record<string, RouteChoice> | null>((resolve) => setPending({ ...request, resolve })), []);
  const dialog = pending ? <RouteConflictDialog {...pending} onDone={(choices) => { pending.resolve(choices); setPending(null); }} /> : null;
  return { confirm, dialog };
}

/** Carry out the "move" choices; returns the stores to give to both riders. */
export function applyRouteChoices(choices: Record<string, RouteChoice>, move: (storeId: string) => void): string[] {
  const shared: string[] = [];
  for (const [storeId, choice] of Object.entries(choices)) { if (choice === 'MOVE') move(storeId); else shared.push(storeId); }
  return shared;
}

const holderDays = (days: readonly string[]) => (days.length ? ` (${days.map((day) => WEEKDAY_SHORT[day as keyof typeof WEEKDAY_SHORT]).join(', ')})` : '');

function RouteConflictDialog({ conflicts, assignee, when, onDone }: RouteConflictRequest & { onDone: Resolve }) {
  const [choices, setChoices] = useState<Record<string, RouteChoice>>({});
  const choose = (storeId: string, choice: RouteChoice) => setChoices((all) => ({ ...all, [storeId]: choice }));
  const chooseAll = (choice: RouteChoice) => setChoices(Object.fromEntries(conflicts.map((conflict) => [conflict.storeId, choice === 'MOVE' && conflict.locked ? 'BOTH' : choice])));
  const ready = conflicts.every((conflict) => choices[conflict.storeId]);
  const many = conflicts.length > 1;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onDone(null); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onDone]);

  return (
    <Portal>
      <div className="fixed inset-0 z-[60] flex items-end justify-center bg-slate-900/60 p-0 sm:items-center sm:p-4" role="alertdialog" aria-modal="true" aria-labelledby="route-conflict-title">
        <div className="flex max-h-[92vh] w-full max-w-lg flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl sm:rounded-2xl">
          <div className="flex items-start gap-3 border-b border-amber-200 bg-amber-50 px-5 py-4">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" aria-hidden="true" />
            <div>
              <h2 id="route-conflict-title" className="text-base font-bold text-amber-950">{many ? `${conflicts.length} stores are already on another rider’s route` : 'This store is already on another rider’s route'}</h2>
              <p className="mt-0.5 text-xs text-amber-900">Planned for {assignee} {when}. A store normally has one rider, so choose what to do with {many ? 'each' : 'it'}.</p>
            </div>
          </div>

          {many && (
            <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-5 py-2.5 text-xs">
              <span className="font-semibold text-slate-600">For all:</span>
              <button type="button" onClick={() => chooseAll('BOTH')} className="rounded-lg border border-slate-300 bg-white px-3 py-2 font-bold text-slate-800 hover:bg-slate-50">Assign to both</button>
              <button type="button" onClick={() => chooseAll('MOVE')} className="rounded-lg border border-slate-300 bg-white px-3 py-2 font-bold text-slate-800 hover:bg-slate-50">Move to {assignee}</button>
            </div>
          )}

          <ul className="flex-1 divide-y divide-slate-100 overflow-y-auto">
            {conflicts.map((conflict) => {
              const picked = choices[conflict.storeId];
              const lockedBy = conflict.holders.filter((holder) => holder.locked);
              return (
                <li key={conflict.storeId} className="space-y-2.5 px-5 py-3.5">
                  <div>
                    <p className="text-sm font-bold text-slate-900">{conflict.storeName}</p>
                    <p className="text-xs text-amber-800">Already with <strong>{conflict.holders.map((holder, i) => `${i ? ', ' : ''}${holder.officerName}${holderDays(holder.days)}`).join('')}</strong></p>
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2" role="group" aria-label={`What to do with ${conflict.storeName}`}>
                    <button type="button" aria-pressed={picked === 'BOTH'} onClick={() => choose(conflict.storeId, 'BOTH')}
                      className={`flex min-h-[52px] items-start gap-2 rounded-xl border px-3 py-2.5 text-left text-xs ${picked === 'BOTH' ? 'border-blue-600 bg-blue-50 ring-1 ring-blue-600' : 'border-slate-300 bg-white hover:border-blue-400'}`}>
                      <Users className="mt-0.5 h-4 w-4 shrink-0 text-blue-700" aria-hidden="true" />
                      <span><strong className="block text-slate-900">Assign to both</strong><span className="text-slate-600">{holderNames(conflict.holders)} keeps it, and {assignee} gets it too.</span></span>
                    </button>
                    <button type="button" aria-pressed={picked === 'MOVE'} disabled={conflict.locked} onClick={() => choose(conflict.storeId, 'MOVE')}
                      className={`flex min-h-[52px] items-start gap-2 rounded-xl border px-3 py-2.5 text-left text-xs disabled:cursor-not-allowed disabled:opacity-50 ${picked === 'MOVE' ? 'border-blue-600 bg-blue-50 ring-1 ring-blue-600' : 'border-slate-300 bg-white hover:border-blue-400'}`}>
                      <ArrowRightLeft className="mt-0.5 h-4 w-4 shrink-0 text-blue-700" aria-hidden="true" />
                      <span><strong className="block text-slate-900">Move to {assignee}</strong><span className="text-slate-600">Only {assignee} has it. It is taken off {holderNames(conflict.holders)}.</span></span>
                    </button>
                  </div>
                  {lockedBy.length > 0 && <p className="text-[11px] font-medium text-slate-600">{holderNames(lockedBy)} already visited it today, so it cannot be taken off them.</p>}
                </li>
              );
            })}
          </ul>

          <div className="flex items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3.5">
            <button type="button" onClick={() => onDone(null)} className="rounded-xl px-4 py-3 text-xs font-semibold text-slate-700 hover:bg-slate-200">Go back</button>
            <button type="button" disabled={!ready} onClick={() => onDone(choices)} className="rounded-xl bg-blue-600 px-5 py-3 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-50">
              {ready ? 'Continue' : `Choose for ${conflicts.filter((conflict) => !choices[conflict.storeId]).length} more`}
            </button>
          </div>
        </div>
      </div>
    </Portal>
  );
}
