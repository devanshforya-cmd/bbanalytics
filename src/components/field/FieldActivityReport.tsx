'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Download, MapPin, Truck, AlertTriangle } from 'lucide-react';
import { db } from '@/lib/db/db-service';
import { isFieldOfficer } from '@/lib/staff-roles';
import { canDownload } from '@/lib/download-access';
import { downloadCSV, generateCSV } from '@/lib/csv';
import { NEPALI_MONTHS, formatBsDateOnly, getTodayAd, shiftAdDate } from '@/lib/nepali-calendar';
import { bsMonthOf, bsMonthRange, fieldActivity, type ActivityRow, type DayTravel, type Grouping } from '@/lib/field-activity';
import SearchSelect from '@/components/common/SearchSelect';
import PagedList from '@/components/common/PagedList';
import LeaveBoard from '@/components/field/LeaveBoard';

type Preset = 'TODAY' | 'YESTERDAY' | 'THIS_WEEK' | 'LAST_WEEK' | 'THIS_MONTH' | 'LAST_MONTH' | 'CUSTOM';
const PRESETS: { key: Preset; label: string }[] = [
  { key: 'TODAY', label: 'Today' }, { key: 'YESTERDAY', label: 'Yesterday' }, { key: 'THIS_WEEK', label: 'This week' }, { key: 'LAST_WEEK', label: 'Last week' },
  { key: 'THIS_MONTH', label: 'This month' }, { key: 'LAST_MONTH', label: 'Last month' }, { key: 'CUSTOM', label: 'Dates' },
];
const GROUPS: { key: Grouping; label: string }[] = [{ key: 'DAY', label: 'Daily' }, { key: 'WEEK', label: 'Weekly' }, { key: 'MONTH', label: 'Monthly' }];

const clock = (iso: string | null | undefined) => iso ? new Date(iso).toLocaleTimeString('en-GB', { timeZone: 'Asia/Kathmandu', hour: 'numeric', minute: '2-digit' }) : '–';
const hours = (mins: number) => mins >= 60 ? `${Math.floor(mins / 60)} h ${mins % 60} min` : `${mins} min`;
const bs = (day: string) => formatBsDateOnly(`${day}T12:00:00`);
const monthName = (period: string) => { const [y, m] = period.split('-').map(Number); return `${NEPALI_MONTHS[m - 1]?.en || ''} ${y}`; };

function range(preset: Preset, today: string, custom: { from: string; to: string }): { from: string; to: string } {
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
  const sunday = shiftAdDate(today, -weekday);
  switch (preset) {
    case 'TODAY': return { from: today, to: today };
    case 'YESTERDAY': { const y = shiftAdDate(today, -1); return { from: y, to: y }; }
    case 'THIS_WEEK': return { from: sunday, to: today };
    case 'LAST_WEEK': return { from: shiftAdDate(sunday, -7), to: shiftAdDate(sunday, -1) };
    case 'THIS_MONTH': { const r = bsMonthRange(bsMonthOf(today)); return { from: r.from, to: today }; }
    case 'LAST_MONTH': { const r = bsMonthRange(bsMonthOf(today), -1); return { from: r.from, to: r.to }; }
    default: return custom;
  }
}

/**
 * When each field person started and finished, which stores they checked in and out of, time in
 * stores and kilometres travelled, by day, week or Nepali month.
 */
export default function FieldActivityReport() {
  const today = getTodayAd();
  const [preset, setPreset] = useState<Preset>('TODAY');
  const [grouping, setGrouping] = useState<Grouping>('DAY');
  const [custom, setCustom] = useState({ from: shiftAdDate(today, -6), to: today });
  const [person, setPerson] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [travel, setTravel] = useState<DayTravel[]>([]);
  const [travelState, setTravelState] = useState<'loading' | 'ok' | 'error'>('loading');
  const [version, setVersion] = useState(0);
  const { from, to } = range(preset, today, custom);

  useEffect(() => {
    const refresh = () => setVersion((v) => v + 1);
    window.addEventListener('bb-db-updated', refresh);
    return () => window.removeEventListener('bb-db-updated', refresh);
  }, []);

  useEffect(() => {
    let cancelled = false;
    setTravelState('loading');
    fetch(`/api/gps/activity?from=${from}&to=${to}`, { cache: 'no-store', credentials: 'same-origin' })
      .then((response) => response.json().then((body) => ({ ok: response.ok, body })))
      .then(({ ok, body }) => { if (cancelled) return; if (ok && body?.success && Array.isArray(body.data)) { setTravel(body.data); setTravelState('ok'); } else { setTravel([]); setTravelState('error'); } })
      .catch(() => { if (!cancelled) { setTravel([]); setTravelState('error'); } });
    return () => { cancelled = true; };
  }, [from, to]);

  const me = db.getCurrentUser();
  const visible = db.visibleOwners(me, 'staff_scorecards');
  const people = db.getUsers().filter((u) => (!visible || visible.has(u.id)) && (isFieldOfficer(u) || u.id === me.id)).sort((a, b) => a.fullName.localeCompare(b.fullName));
  const rows = useMemo(() => fieldActivity({
    beats: db.getBeatItems(), travel, people: db.getUsers(), from, to, grouping,
    officerIds: new Set(person ? [person] : people.map((p) => p.id)),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [travel, from, to, grouping, person, version, people.length]);

  const totals = rows.reduce((sum, r) => ({ visited: sum.visited + r.visited, planned: sum.planned + r.planned, deliveries: sum.deliveries + r.deliveries, minutes: sum.minutes + r.minutesInStores, km: sum.km + r.km, flagged: sum.flagged + r.flagged }),
    { visited: 0, planned: 0, deliveries: 0, minutes: 0, km: 0, flagged: 0 });
  const activePeople = new Set(rows.filter((r) => r.daysWorked > 0).map((r) => r.officerId)).size;
  const periodLabel = (r: ActivityRow) => grouping === 'DAY' ? bs(r.period) : grouping === 'WEEK' ? `Week of ${bs(r.period)}` : monthName(r.period);

  const download = () => {
    const csv = generateCSV<ActivityRow>([
      { key: 'officerName', label: 'Person' },
      { key: 'period', label: grouping === 'DAY' ? 'Day (BS)' : grouping === 'WEEK' ? 'Week starting (BS)' : 'Month (BS)', formatter: (_v, r) => periodLabel(r) },
      { key: 'daysWorked', label: 'Days worked' },
      { key: 'firstCheckIn', label: 'First check-in', formatter: (v) => grouping === 'DAY' ? clock(v as string) : v ? bs(String(v).slice(0, 10)) + ' ' + clock(v as string) : '' },
      { key: 'lastCheckOut', label: 'Last check-out', formatter: (v) => grouping === 'DAY' ? clock(v as string) : v ? bs(String(v).slice(0, 10)) + ' ' + clock(v as string) : '' },
      { key: 'firstGps', label: 'First GPS', formatter: (v) => clock(v as string) }, { key: 'lastGps', label: 'Last GPS', formatter: (v) => clock(v as string) },
      { key: 'planned', label: 'Stops planned' }, { key: 'visited', label: 'Stops visited' }, { key: 'skipped', label: 'Skipped' }, { key: 'deliveries', label: 'Deliveries' },
      { key: 'minutesInStores', label: 'Minutes in stores' }, { key: 'km', label: 'Km travelled' }, { key: 'flagged', label: 'Flagged check-ins' },
    ], rows);
    downloadCSV(csv, `field-activity-${from}-to-${to}`);
  };

  const pill = (active: boolean) => `h-8 rounded-md px-3 text-[13px] transition-colors ${active ? 'bg-white font-medium text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'}`;
  const num = 'px-3 py-2.5 text-right tabular-nums';
  return (
    <section className="space-y-4" aria-labelledby="activity-title">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h2 id="activity-title" className="text-base font-bold text-slate-900">Check-ins &amp; travel</h2>
          <p className="mt-0.5 text-xs text-slate-500">{bs(from)}{from !== to ? ` to ${bs(to)}` : ''}. Times are check-in and check-out at stores; kilometres come from the phone&apos;s GPS while on duty.</p>
        </div>
        {canDownload(me) && rows.length > 0 && <button type="button" onClick={download} className="inline-flex items-center gap-1.5 self-start rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"><Download className="h-3.5 w-3.5" />CSV</button>}
      </div>

      <div className="flex flex-col gap-2 rounded-xl border border-slate-200 bg-white p-3 lg:flex-row lg:flex-wrap lg:items-center">
        <div role="group" aria-label="Period" className="flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1">
          {PRESETS.map((p) => <button key={p.key} type="button" aria-pressed={preset === p.key} onClick={() => { setPreset(p.key); if (p.key === 'TODAY' || p.key === 'YESTERDAY') setGrouping('DAY'); }} className={pill(preset === p.key)}>{p.label}</button>)}
        </div>
        {preset === 'CUSTOM' && (
          <span className="flex items-center gap-1.5 text-xs">
            <input type="date" aria-label="From" value={custom.from} max={today} onChange={(e) => e.target.value && setCustom((c) => ({ ...c, from: e.target.value }))} className="rounded-lg border border-slate-300 px-2 py-1" />
            <span className="text-slate-500">to</span>
            <input type="date" aria-label="To" value={custom.to} max={today} onChange={(e) => e.target.value && setCustom((c) => ({ ...c, to: e.target.value }))} className="rounded-lg border border-slate-300 px-2 py-1" />
          </span>
        )}
        <div role="group" aria-label="Show by" className="flex gap-1 rounded-lg bg-slate-100 p-1">
          {GROUPS.map((g) => <button key={g.key} type="button" aria-pressed={grouping === g.key} onClick={() => setGrouping(g.key)} className={pill(grouping === g.key)}>{g.label}</button>)}
        </div>
        <div className="w-full lg:ml-auto lg:w-64"><SearchSelect id="activity-person" options={people.map((p) => ({ value: p.id, label: p.fullName, hint: p.territory || undefined }))} value={person} onChange={setPerson} allowClear clearLabel="Everyone" placeholder="Everyone" /></div>
      </div>

      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {[
          { label: 'People in the field', value: String(activePeople) },
          { label: 'Stops visited', value: `${totals.visited} of ${totals.planned}` },
          { label: 'Deliveries on route', value: String(totals.deliveries) },
          { label: 'Time in stores', value: hours(totals.minutes) },
          { label: 'Km travelled', value: travelState === 'loading' ? '…' : travelState === 'error' ? 'Unavailable' : `${Math.round(totals.km * 10) / 10} km` },
          { label: 'Flagged check-ins', value: String(totals.flagged), tone: totals.flagged ? 'text-amber-800' : undefined },
        ].map((tile) => (
          <div key={tile.label} className="rounded-xl border border-slate-200 bg-white px-3 py-2.5">
            <dt className="text-[11px] font-semibold text-slate-500">{tile.label}</dt>
            <dd className={`text-lg font-black tabular-nums ${tile.tone || 'text-slate-900'}`}>{tile.value}</dd>
          </div>
        ))}
      </dl>
      <LeaveBoard compact />
      {travelState === 'error' && <p className="rounded-lg bg-amber-50 p-2.5 text-xs text-amber-900">Kilometres could not be loaded right now. Check-in and check-out times below are complete.</p>}

      {rows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-xs text-slate-600">No stops or travel recorded for this period.</div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white" tabIndex={0}>
          <table className="w-full min-w-[980px] text-xs">
            <thead className="bg-slate-50 text-[11px] text-slate-500">
              <tr>
                <th className="px-3 py-2 text-left font-semibold">Person</th>
                <th className="px-3 py-2 text-left font-semibold">{grouping === 'DAY' ? 'Day' : grouping === 'WEEK' ? 'Week' : 'Month'}</th>
                {grouping !== 'DAY' && <th className="px-3 py-2 text-right font-semibold">Days worked</th>}
                <th className="px-3 py-2 text-left font-semibold" title="First store check-in, and when their location first came in">Started</th>
                <th className="px-3 py-2 text-left font-semibold" title="Last store check-out, and when their location last came in">Finished</th>
                <th className="px-3 py-2 text-right font-semibold">Stops visited</th>
                <th className="px-3 py-2 text-right font-semibold">Skipped</th>
                <th className="px-3 py-2 text-right font-semibold">Deliveries</th>
                <th className="px-3 py-2 text-right font-semibold">Time in stores</th>
                <th className="px-3 py-2 text-right font-semibold">Km</th>
                <th className="px-3 py-2 text-left font-semibold">Check</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              <PagedList items={rows.map((r) => ({ ...r, id: `${r.officerId}|${r.period}` }))} asRow columns={grouping === 'DAY' ? 10 : 11} label="rows" render={(page) => page.map((r) => {
                const key = r.id;
                const expanded = open === key;
                const when = (iso: string | null) => !iso ? '–' : grouping === 'DAY' ? clock(iso) : `${bs(new Date(Date.parse(iso) + 345 * 60000).toISOString().slice(0, 10))} ${clock(iso)}`;
                return (
                  <React.Fragment key={key}>
                    <tr className={expanded ? 'bg-slate-50/70' : 'hover:bg-slate-50/70'}>
                      <td className="px-3 py-2.5">
                        <button type="button" aria-expanded={expanded} onClick={() => setOpen(expanded ? null : key)} className="flex items-center gap-1.5 text-left font-semibold text-slate-900">
                          {expanded ? <ChevronDown className="h-3.5 w-3.5 text-slate-400" /> : <ChevronRight className="h-3.5 w-3.5 text-slate-400" />}{r.officerName}
                        </button>
                      </td>
                      <td className="px-3 py-2.5 text-slate-700">{periodLabel(r)}</td>
                      {grouping !== 'DAY' && <td className={num}>{r.daysWorked}</td>}
                      <td className="px-3 py-2.5 text-slate-800">{r.firstCheckIn ? when(r.firstCheckIn) : <span className="text-slate-400">No check-in</span>}{r.firstGps ? <span className="block text-[11px] text-slate-500">Location on {clock(r.firstGps)}</span> : null}</td>
                      <td className="px-3 py-2.5 text-slate-800">{r.lastCheckOut ? when(r.lastCheckOut) : <span className="text-slate-400">No check-out</span>}{r.lastGps ? <span className="block text-[11px] text-slate-500">Location off {clock(r.lastGps)}</span> : null}</td>
                      <td className={num}>{r.visited} / {r.planned}</td>
                      <td className={`${num} ${r.skipped ? 'text-amber-800' : 'text-slate-400'}`}>{r.skipped || '–'}</td>
                      <td className={`${num} ${r.deliveries ? 'text-violet-800' : 'text-slate-400'}`}>{r.deliveries || '–'}</td>
                      <td className={num}>{r.minutesInStores ? hours(r.minutesInStores) : '–'}</td>
                      <td className={`${num} font-semibold`}>{travelState === 'loading' ? '…' : r.km ? `${r.km}` : '–'}</td>
                      <td className="px-3 py-2.5">{r.flagged ? <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-900"><AlertTriangle className="h-3 w-3" />{r.flagged} flagged</span> : <span className="text-slate-400">–</span>}</td>
                    </tr>
                    {expanded && (
                      <tr>
                        <td colSpan={grouping === 'DAY' ? 10 : 11} className="bg-slate-50/70 px-3 pb-3 pt-0">
                          {r.stops.length === 0 ? <p className="rounded-lg bg-white p-3 text-[11px] text-slate-500">No stops planned. Travel only.</p> : (
                            <table className="w-full rounded-lg bg-white text-[11px]">
                              <thead className="text-slate-500"><tr><th className="px-3 py-1.5 text-left font-semibold">Store</th>{grouping !== 'DAY' && <th className="px-3 py-1.5 text-left font-semibold">Day</th>}<th className="px-3 py-1.5 text-left font-semibold">Check-in</th><th className="px-3 py-1.5 text-left font-semibold">Check-out</th><th className="px-3 py-1.5 text-right font-semibold">Time</th><th className="px-3 py-1.5 text-right font-semibold">From store</th><th className="px-3 py-1.5 text-left font-semibold">Result</th></tr></thead>
                              <tbody className="divide-y divide-slate-100">
                                {r.stops.map((stop) => (
                                  <tr key={stop.beatId}>
                                    <td className="px-3 py-1.5 font-semibold text-slate-800"><span className="inline-flex items-center gap-1">{stop.kind === 'VISIT' ? <MapPin className="h-3 w-3 text-slate-400" /> : <Truck className="h-3 w-3 text-violet-600" />}{stop.storeName}</span>{stop.kind !== 'VISIT' && <span className="ml-1 text-violet-700">{stop.kind === 'DELIVERY' ? 'Delivery' : 'Visit + delivery'}</span>}</td>
                                    {grouping !== 'DAY' && <td className="px-3 py-1.5 text-slate-600">{stop.checkedInAt ? bs(new Date(Date.parse(stop.checkedInAt) + 345 * 60000).toISOString().slice(0, 10)) : '–'}</td>}
                                    <td className="px-3 py-1.5 text-slate-700">{clock(stop.checkedInAt)}</td>
                                    <td className="px-3 py-1.5 text-slate-700">{clock(stop.checkedOutAt)}</td>
                                    <td className="px-3 py-1.5 text-right tabular-nums">{stop.minutes === null ? '–' : `${stop.minutes} min`}</td>
                                    <td className={`px-3 py-1.5 text-right tabular-nums ${stop.distanceM !== undefined && stop.distanceM > 150 ? 'font-bold text-amber-800' : 'text-slate-600'}`}>{stop.distanceM === undefined ? '–' : `${Math.round(stop.distanceM)} m`}</td>
                                    <td className="px-3 py-1.5 text-slate-700">{stop.status === 'VISITED' ? (stop.checkedInAt && !stop.checkedOutAt ? 'Checked in, never checked out' : 'Done') : stop.status === 'SKIPPED' ? `Skipped${stop.skipReason ? `: ${stop.skipReason}` : ''}` : stop.checkedInAt ? 'In store now' : 'Not visited'}{stop.flags.length ? <span className="ml-1 text-amber-800">· {stop.flags.join('; ')}</span> : null}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          )}
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })} />
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
