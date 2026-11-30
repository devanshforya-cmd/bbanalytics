'use client';

import React, { useEffect, useState } from 'react';
import { CalendarOff, Plus } from 'lucide-react';
import { db } from '@/lib/db/db-service';
import { formatBsDateOnly, getTodayAd } from '@/lib/nepali-calendar';
import { canPerform } from '@/lib/permissions';
import { toast } from '@/components/common/Toast';
import ConfirmModal from '@/components/common/ConfirmModal';

const bs = (day: string) => formatBsDateOnly(`${day}T12:00:00`);
const span = (from: string, to: string) => from === to ? bs(from) : `${bs(from)} to ${bs(to)}`;

/**
 * Who is on leave today and who is going on leave, for the people this account can see.
 * Planners can add a leave (onAdd) and end or cancel one.
 */
export default function LeaveBoard({ onAdd, compact = false }: { onAdd?: () => void; compact?: boolean }) {
  const [, setTick] = useState(0);
  const [ending, setEnding] = useState<string | null>(null);
  useEffect(() => {
    const bump = () => setTick((t) => t + 1);
    window.addEventListener('bb-db-updated', bump);
    return () => window.removeEventListener('bb-db-updated', bump);
  }, []);
  const me = db.getCurrentUser();
  const visible = db.visibleOwners(me, 'beat_plans');
  const today = getTodayAd();
  const leaves = db.getStaffLeaves().filter((l) => (!visible || visible.has(l.officerId)) && l.toAd >= today);
  const now = leaves.filter((l) => l.fromAd <= today);
  const later = leaves.filter((l) => l.fromAd > today).slice(0, compact ? 3 : 10);
  const canManage = canPerform(me, 'beat_plans', 'EDIT');
  const target = leaves.find((l) => l.id === ending);

  return (
    <section aria-labelledby="leave-title" className="rounded-2xl border border-black/[0.08] bg-white p-4 sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 id="leave-title" className="flex items-center gap-2 text-[15px] font-medium text-slate-900"><CalendarOff className="h-4 w-4 text-slate-500" /> Leave</h2>
          <p className="mt-0.5 text-[13px] text-slate-500">{now.length ? `${now.length} ${now.length === 1 ? 'person is' : 'people are'} on leave today.` : 'Nobody is on leave today.'}{later.length ? ` ${later.length} coming up.` : ''}</p>
        </div>
        {onAdd && canManage && <button type="button" onClick={onAdd} className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"><Plus className="h-3.5 w-3.5" />Add leave</button>}
      </div>
      {(now.length > 0 || later.length > 0) && (
        <ul className="mt-3 divide-y divide-slate-100 text-xs">
          {[...now, ...later].map((l) => {
            const current = l.fromAd <= today;
            return (
              <li key={l.id} className="flex flex-col gap-1 py-2 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="font-semibold text-slate-900">
                    <span className={`mr-1.5 rounded-full px-2 py-0.5 text-[11px] font-bold ${current ? 'bg-rose-100 text-rose-800' : 'bg-slate-100 text-slate-700'}`}>{current ? 'On leave' : 'Coming up'}</span>
                    {l.officerName}
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-600">{span(l.fromAd, l.toAd)} · {l.reason}{l.coveringOfficerName ? ` · ${l.coveringOfficerName} covers` : ' · nobody covering'}{l.note ? ` · ${l.note}` : ''}</p>
                </div>
                {canManage && <button type="button" onClick={() => setEnding(l.id)} className="self-start rounded-lg px-2.5 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-50 sm:self-center">{current ? 'End early' : 'Cancel'}</button>}
              </li>
            );
          })}
        </ul>
      )}
      {target && (
        <ConfirmModal isOpen title={target.fromAd <= today ? `End ${target.officerName}'s leave today?` : `Cancel ${target.officerName}'s leave?`}
          details={[{ label: 'Leave', value: `${span(target.fromAd, target.toAd)} · ${target.reason}` }]}
          consequences={[target.fromAd <= today ? 'They are back from tomorrow. Stops already moved to the person covering stay with them.' : 'The leave is removed. Stops already moved to the person covering stay with them; move them back if needed.']}
          confirmLabel={target.fromAd <= today ? 'End leave' : 'Cancel leave'}
          onConfirm={() => { db.cancelStaffLeave(target.id); setEnding(null); toast.success('Leave updated.'); }} onCancel={() => setEnding(null)} />
      )}
    </section>
  );
}
