'use client';

import React from 'react';
import Link from '@/components/common/AccessLink';
import {
  MapPin,
  CheckCircle2,
  AlertTriangle,
  Clock,
  Compass,
  ArrowRight,
  Route,
  Phone,
} from 'lucide-react';
import { BeatItem } from '@/lib/types';
import { JOB_LABEL, type DayJob } from '@/lib/weekly-beat';
import { MapPinOff, Truck } from 'lucide-react';
import { stopKind } from '@/lib/delivery-stops';
import { db } from '@/lib/db/db-service';
import { priorityColor as getPriorityColor } from '@/lib/ui-utils';

interface BeatRouteListProps {
  beatItems: BeatItem[];
  activeBeatId: string | null;
  onSelectBeat: (item: BeatItem) => void;
  onOpenCheckIn: (item: BeatItem) => void;
  onResumeWorkspace: (item: BeatItem) => void;
  onOptimizeRoute: () => void;
  isOptimizing?: boolean;
  /** Jobs to do at each stop (payment to collect, order to deliver, tasks there). */
  jobsByBeat?: Record<string, DayJob[]>;
}

const clock = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { timeZone: 'Asia/Kathmandu', hour: 'numeric', minute: '2-digit' });
const minutesBetween = (from: string, to: string) => Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 60000));

/** Visit, delivery, or both: shown on every stop so the rider knows what the stop is for. */
function StopKindTag({ item }: { item: BeatItem }) {
  const kind = stopKind(item);
  const count = item.dispatchIds?.length || 0;
  if (kind === 'VISIT') return <span className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-blue-50 text-blue-800 border border-blue-200">Sales visit</span>;
  // Which orders this stop is for, so two deliveries to the same store are told apart.
  const orders = (item.dispatchIds || []).map((id) => db.getDispatches().find((d) => d.id === id)).filter((d): d is NonNullable<typeof d> => !!d);
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold bg-purple-100 text-purple-800 border border-purple-200">
      <Truck className="h-3 w-3" />{kind === 'DELIVERY' ? 'Delivery' : 'Visit + delivery'}
      {orders.length ? `: ${orders.map((d) => `${d.dispatchNumber || d.orderNumber || 'order'}${d.status === 'DELIVERED' ? ' ✓' : ''}`).join(', ')}` : count > 1 ? ` (${count} orders)` : ''}
    </span>
  );
}

export default function BeatRouteList({
  beatItems,
  activeBeatId,
  onSelectBeat,
  onOpenCheckIn,
  onResumeWorkspace,
  onOptimizeRoute,
  isOptimizing,
  jobsByBeat = {},
}: BeatRouteListProps) {
  const visitedCount = beatItems.filter((b) => b.status === 'VISITED').length;
  const totalCount = beatItems.length;

  return (
    <div className="space-y-4">
      {/* Route header: the day's stops drawn as a route line, one mark per store */}
      <div className="rounded-2xl border border-black/[0.08] bg-white p-4 sm:p-5">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
          <div>
            <h3 className="text-[15px] font-medium text-slate-900">Today&apos;s route</h3>
            <p className="mt-0.5 text-[13px] text-slate-500"><span className="tabular-nums text-slate-900">{visitedCount}</span> of <span className="tabular-nums">{totalCount}</span> stores visited, in route order</p>
          </div>
          <button type="button" onClick={onOptimizeRoute} disabled={isOptimizing || totalCount < 2} className="btn btn-secondary self-start disabled:opacity-50">
            <Route />{isOptimizing ? 'Reordering…' : 'Reorder by distance'}
          </button>
        </div>
        <div className="mt-4 flex items-center" role="img" aria-label={`${visitedCount} of ${totalCount} stores visited`}>
          {totalCount === 0 ? <div className="h-px w-full bg-black/[0.08]" /> : beatItems.map((item, index) => {
            const done = item.status !== 'PENDING';
            return (
              <React.Fragment key={item.id}>
                {index > 0 && <span className={`h-0.5 flex-1 ${done ? 'bg-blue-600' : 'bg-black/[0.08]'}`} />}
                <span title={item.storeName} className={`h-2.5 w-2.5 shrink-0 rounded-full ${done ? 'bg-blue-600' : 'border-2 border-slate-300 bg-white'}`} />
              </React.Fragment>
            );
          })}
        </div>
      </div>

      {/* Ordered Stores Checklist Grid */}
      <div className="space-y-3">
        {beatItems.length === 0 ? (
          <div className="p-8 text-center bg-white rounded-2xl border border-slate-200 shadow-2xs space-y-2">
            <Compass className="w-8 h-8 text-slate-300 mx-auto" />
            <h4 className="text-sm font-bold text-slate-800">No beat visits scheduled today</h4>
            <p className="text-xs text-slate-500 max-w-sm mx-auto">
              There are no stores queued on your route for today. A manager can set this rider’s weekly routes, or add a one-time stop.
            </p>
          </div>
        ) : (
          beatItems.map((item, index) => {
          const isVisited = item.status === 'VISITED';
          const isSkipped = item.status === 'SKIPPED';
          const isActive = activeBeatId === item.id;
          const priority = item.priority || 'ROUTINE';
          const priorityBadgeClass = getPriorityColor(priority);

          // Visited Store (Collapsed view with checkmarks)
          if (isVisited) {
            return (
              <div
                key={item.id}
                onClick={() => onSelectBeat(item)}
                className="p-3.5 sm:p-4 rounded-2xl border border-emerald-200 bg-emerald-50/25 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition hover:bg-emerald-50/40 cursor-pointer"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <div className="w-8 h-8 rounded-full bg-emerald-600 text-white flex items-center justify-center shrink-0 shadow-2xs">
                    <CheckCircle2 className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-bold text-slate-900 line-through text-slate-600">
                        {item.storeName}
                      </span>
                      <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${item.checkedOutAt || !item.checkedInAt ? 'text-emerald-700 bg-emerald-100' : 'text-blue-800 bg-blue-100'}`}>
                        {item.checkedOutAt || !item.checkedInAt ? 'Completed' : 'In store now: check out when done'}
                      </span>
                    </div>
                    {/* Collapsed summary badges */}
                    <div className="flex items-center gap-2 mt-1.5 flex-wrap text-[11px] font-medium text-slate-500">
                      <StopKindTag item={item} />
                      {(item.checkedInAt || item.checkedOutAt) && (
                        <span className="text-emerald-800 bg-white border border-emerald-200 px-2 py-0.5 rounded-md">
                          {item.checkedInAt ? `In ${clock(item.checkedInAt)}` : 'No check-in'}{item.checkedOutAt ? ` · out ${clock(item.checkedOutAt)}` : ''}{item.checkedInAt && item.checkedOutAt ? ` · ${minutesBetween(item.checkedInAt, item.checkedOutAt)} min` : ''}
                        </span>
                      )}
                      <span className="text-slate-500">
                        {item.address || 'Kathmandu Route'}
                      </span>
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onResumeWorkspace(item);
                  }}
                  className="px-3.5 py-2 rounded-xl border border-emerald-300 bg-white hover:bg-emerald-50 text-emerald-800 font-bold text-xs transition self-end sm:self-center shadow-2xs"
                >
                  {item.checkedInAt && !item.checkedOutAt ? 'Continue' : 'View visit'}
                </button>
              </div>
            );
          }

          // Upcoming or Skipped Store
          return (
            <div
              key={item.id}
              onClick={() => onSelectBeat(item)}
              className={`p-4 rounded-2xl border transition cursor-pointer flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                isActive
                  ? 'border-blue-500 bg-blue-50/30 shadow-xs ring-1 ring-blue-500'
                  : isSkipped
                  ? 'border-slate-200 bg-slate-50/60 opacity-70'
                  : 'border-slate-200 bg-white hover:border-slate-300 hover:shadow-2xs'
              }`}
            >
              <div className="flex items-start gap-3.5 min-w-0">
                {/* Sequence Number */}
                <div
                  className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-black shrink-0 ${
                    isSkipped ? 'bg-slate-300 text-slate-700' : 'bg-slate-900 text-white'
                  }`}
                >
                  {index + 1}
                </div>

                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-bold text-slate-900 truncate">
                      {item.storeName}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-md text-[11px] font-bold ${priorityBadgeClass}`}
                    >
                      {priority === 'HIGH'
                        ? 'High'
                        : priority === 'MEDIUM'
                        ? 'Medium'
                        : 'Routine'}
                    </span>
                    <StopKindTag item={item} />
                    {item.scheduleId && (
                      <span className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-slate-100 text-slate-600 border border-slate-200">Weekly</span>
                    )}
                    {item.catchUpFor?.length ? (
                      <span className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-purple-50 text-purple-800 border border-purple-200" title="This store was on the route earlier this week and was not visited">Catch-up</span>
                    ) : null}
                    {(item.lat === undefined || item.lng === undefined) && (
                      <span className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200" title="No saved location: check-in will ask to save this spot as the store’s location"><MapPinOff className="h-3 w-3" />No pin</span>
                    )}
                    {item.oneTimeOverride && (
                      <span className="px-2 py-0.5 rounded-md text-[11px] font-bold bg-amber-100 text-amber-800 border border-amber-300">
                        Added by admin
                      </span>
                    )}
                    <span className="text-[11px] text-slate-500 font-mono">
                      {item.entityType}
                    </span>
                  </div>

                  <div className="flex items-center gap-3 text-xs text-slate-500 mt-1 flex-wrap">
                    <span className="flex items-center gap-1">
                      <MapPin className="w-3.5 h-3.5 text-slate-400" />
                      {item.address || 'Kathmandu Route'}
                    </span>
                    {item.contactPhone && (
                      <a
                        href={`tel:${item.contactPhone}`}
                        onClick={(e) => e.stopPropagation()}
                        className="flex items-center gap-1 text-blue-600 hover:underline font-mono"
                      >
                        <Phone className="w-3 h-3 text-blue-500" />
                        {item.contactPhone}
                      </a>
                    )}
                  </div>

                  {(jobsByBeat[item.id] || []).length > 0 && (
                    <ul className="mt-2 flex flex-wrap gap-1.5" aria-label="Jobs at this stop">
                      {jobsByBeat[item.id].map((job) => (
                        <li key={job.id} className={`rounded-lg border px-2 py-1 text-[11px] font-semibold ${job.priority === 'HIGH' ? 'border-red-200 bg-red-50 text-red-800' : 'border-blue-200 bg-blue-50 text-blue-800'}`}>
                          {job.kind === 'TASK' ? job.label : `${JOB_LABEL[job.kind]}${job.amount ? ` · NPR ${Math.round(job.amount).toLocaleString()}` : ''}`}

                        </li>
                      ))}
                    </ul>
                  )}
                  {item.catchUpFor?.length ? (
                    <div className="mt-2.5 p-2.5 rounded-xl bg-purple-50/90 border border-purple-200 text-xs text-purple-900 font-medium">
                      {item.managerNotes}
                    </div>
                  ) : item.managerNotes && (
                    <div className="mt-2.5 p-2.5 rounded-xl bg-amber-50/90 border border-amber-200 text-xs text-amber-900 font-medium">
                      <strong className="text-amber-800">Manager directive:</strong> &ldquo;{item.managerNotes}&rdquo;
                    </div>
                  )}
                </div>
              </div>

              {/* Action Buttons */}
              <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                {isSkipped ? (
                  <span className="px-3 py-1.5 rounded-xl bg-slate-200 text-slate-700 text-xs font-semibold">
                    Skipped
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (item.checkedInAt) onResumeWorkspace(item); else onOpenCheckIn(item);
                    }}
                    className={`flex items-center gap-2 px-5 py-3 rounded-xl text-white font-bold text-xs shadow-xs transition min-h-[48px] ${item.visitType === 'DELIVERY' ? 'bg-purple-600 hover:bg-purple-700' : 'bg-blue-600 hover:bg-blue-700'}`}
                  >
                    {item.visitType === 'DELIVERY' ? <Truck className="w-4 h-4" /> : <MapPin className="w-4 h-4" />}
                    <span>{item.checkedInAt ? 'Continue' : item.visitType === 'DELIVERY' ? 'Check in to deliver' : 'Check in'}</span>
                  </button>
                )}
              </div>
            </div>
          );
        }))}
      </div>
    </div>
  );
}
