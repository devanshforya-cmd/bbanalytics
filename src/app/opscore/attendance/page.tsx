'use client';

import React, { useEffect, useState } from 'react';
import Link from '@/components/common/AccessLink';
import { AlertTriangle, CalendarOff, ChevronLeft, ChevronRight, Clock, Download, ExternalLink, Loader2, LogIn, LogOut, MapPin, Plus, X } from 'lucide-react';
import { db } from '@/lib/db/db-service';
import { getSessionUser } from '@/lib/auth';
import { canPerform, getScope, hasAccess, isSuperAdmin } from '@/lib/permissions';
import { teamIdsOf } from '@/lib/team';
import { formatBsDateOnly } from '@/lib/nepali-calendar';
import { nepalClock } from '@/lib/work-hours';
import { formatMinutes, monthOf, nepalTimeLabel, shiftMonth, type AttendanceDay, type DayStatus } from '@/lib/attendance';
import type { AttendanceRecord, User } from '@/lib/types';
import Breadcrumbs from '@/components/common/Breadcrumbs';
import PageGuard from '@/components/common/PageGuard';
import Portal from '@/components/common/Portal';
import LeaveBoard from '@/components/field/LeaveBoard';
import { toast } from '@/components/common/Toast';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const LEAVE_REASONS = ['Annual leave', 'Sick leave', 'Personal', 'Other'];

const STATUS: Record<DayStatus, { label: string; chip: string }> = {
  PRESENT: { label: 'Present', chip: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  LATE: { label: 'Late', chip: 'bg-amber-50 text-amber-800 border-amber-200' },
  LEAVE: { label: 'Leave', chip: 'bg-blue-50 text-blue-700 border-blue-200' },
  ABSENT: { label: 'Absent', chip: 'bg-red-50 text-red-700 border-red-200' },
  PENDING: { label: 'Not in yet', chip: 'bg-slate-50 text-slate-600 border-slate-200' },
  UPCOMING: { label: '', chip: 'text-slate-300 border-transparent' },
  OFF: { label: 'Day off', chip: 'bg-slate-50 text-slate-500 border-slate-200' },
  HOLIDAY: { label: 'Holiday', chip: 'bg-slate-50 text-slate-500 border-slate-200' },
};

type Fix = { lat: number; lng: number } | { error: string };

/** The phone's position, or why there isn't one. Never rejects: clocking in must not depend on GPS. */
function getPosition(): Promise<Fix> {
  return new Promise((resolve) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) { resolve({ error: 'This browser cannot share its location.' }); return; }
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
      (error) => resolve({ error: error.code === error.PERMISSION_DENIED ? 'Location is blocked for this site.' : 'Could not get your position.' }),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    );
  });
}

const distanceLabel = (metres: number) => (metres < 1000 ? `${metres} m` : `${(metres / 1000).toFixed(1)} km`);
const monthLabel = (monthAd: string) => new Date(`${monthAd}-01T00:00:00Z`).toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const mapLink = (lat: number, lng: number) => `https://www.google.com/maps?q=${lat},${lng}`;

/** Where a clock-in or clock-out happened, as text for a table cell. */
function Place({ lat, lng, atOffice, at }: { lat?: number; lng?: number; atOffice?: boolean; at?: string }) {
  if (!at) return <span className="text-slate-300">–</span>;
  if (lat === undefined || lng === undefined) return <span className="text-slate-500">No location</span>;
  const metres = db.distanceFromOffice(lat, lng);
  if (atOffice) return <span className="font-semibold text-emerald-700">Office</span>;
  return (
    <a href={mapLink(lat, lng)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-semibold text-amber-800 hover:underline">
      Away{metres !== null ? ` · ${distanceLabel(metres)}` : ''}<ExternalLink className="h-3 w-3" />
    </a>
  );
}

function csvCell(value: string | number | undefined): string {
  const text = value === undefined ? '' : String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function downloadCsv(name: string, rows: (string | number | undefined)[][]) {
  const blob = new Blob([rows.map((row) => row.map(csvCell).join(',')).join('\n')], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url; link.download = name; link.click();
  URL.revokeObjectURL(url);
}

function Stat({ label, value, sub, tone = 'text-slate-900' }: { label: string; value: string | number; sub?: string; tone?: string }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{label}</p>
      <p className={`mt-1 text-2xl font-bold ${tone}`}>{value}</p>
      {sub && <p className="mt-0.5 text-xs text-slate-500">{sub}</p>}
    </div>
  );
}

function AttendanceView() {
  const [currentUser] = useState<User>(() => getSessionUser() || db.getCurrentUser());
  const [, setDataVersion] = useState(0);
  const [monthAd, setMonthAd] = useState(() => monthOf(nepalClock().dateAd));
  const [selectedId, setSelectedId] = useState<string>(currentUser.id);
  const [busy, setBusy] = useState<'in' | 'out' | null>(null);
  const [leaveOpen, setLeaveOpen] = useState(false);

  useEffect(() => {
    const refresh = () => setDataVersion((n) => n + 1);
    window.addEventListener('bb-db-updated', refresh);
    return () => window.removeEventListener('bb-db-updated', refresh);
  }, []);
  const bump = () => setDataVersion((n) => n + 1);

  const scope = getScope(currentUser, 'attendance');
  const isManager = isSuperAdmin(currentUser) || scope !== 'OWN';
  const people = db.getUsers().filter((user) => user.active !== false).filter((user) => {
    if (user.id === currentUser.id) return true;
    if (isSuperAdmin(currentUser) || scope === 'ALL') return true;
    return scope === 'TEAM' && teamIdsOf(currentUser.id, db.getUsers()).has(user.id);
  }).sort((a, b) => a.fullName.localeCompare(b.fullName));
  const everyone = isManager && selectedId === 'ALL';
  const person = people.find((user) => user.id === selectedId) || currentUser;

  const today = nepalClock().dateAd;
  const todays = db.attendanceToday(currentUser.id);
  const office = db.getOfficeLocation();
  const hours = db.getWorkHours();
  const canSetOffice = isSuperAdmin(currentUser) || canPerform(currentUser, 'p.settings_beats', 'EDIT');
  const canLeave = isSuperAdmin(currentUser) || (isManager && canPerform(currentUser, 'beat_plans', 'EDIT'));
  const canDownload = isSuperAdmin(currentUser) || hasAccess(currentUser, 's.download');

  const month = everyone ? null : db.getMonthAttendance(monthAd, person.id);
  const team = everyone ? people.map((user) => ({ user, ...db.getMonthAttendance(monthAd, user.id) })) : [];

  const clock = async (kind: 'in' | 'out') => {
    if (busy) return;
    setBusy(kind);
    const fix = await getPosition();
    try {
      const position = 'error' in fix ? {} : { lat: fix.lat, lng: fix.lng };
      const record = kind === 'in' ? db.clockIn(position) : db.clockOut(position);
      const at = nepalTimeLabel(kind === 'in' ? record.clockInAt : record.clockOutAt);
      const where = 'error' in fix ? 'No location was captured.' : (kind === 'in' ? record.clockInAtOffice : record.clockOutAtOffice) ? 'At the office.' : 'Away from the office.';
      if (kind === 'in') toast.success(`Clocked in at ${at}${record.delayMinutes > 0 ? `, ${formatMinutes(record.delayMinutes)} late` : ''}. ${where}`);
      else toast.success(`Clocked out at ${at}, ${formatMinutes(record.workedMinutes ?? 0)} worked. ${where}`);
      if ('error' in fix) toast.info(`${fix.error} Your manager will see this as "No location".`);
    } catch (error) { toast.error(error instanceof Error ? error.message : 'Not saved.'); }
    finally { setBusy(null); bump(); }
  };

  const exportCsv = () => {
    if (everyone) {
      downloadCsv(`attendance-${monthAd}-team.csv`, [
        ['Name', 'Working days so far', 'Present', 'On leave', 'Absent', 'Late days', 'Total late minutes', 'Total worked minutes', 'Days at office', 'Days away', 'Days with no location'],
        ...team.map(({ user, summary: s }) => [user.fullName, s.elapsedWorkingDays, s.presentDays, s.leaveDays, s.absentDays, s.lateDays, s.totalDelayMinutes, s.totalWorkedMinutes, s.atOfficeDays, s.remoteDays, s.noLocationDays]),
      ]);
      return;
    }
    downloadCsv(`attendance-${monthAd}-${person.fullName.replace(/\s+/g, '-').toLowerCase()}.csv`, [
      ['Date', 'Day', 'Status', 'Clock in', 'Clock out', 'Worked minutes', 'Late minutes', 'In: place', 'Out: place', 'In latitude', 'In longitude', 'Out latitude', 'Out longitude', 'Leave reason', 'Note'],
      ...(month?.days ?? []).map((day) => {
        const r = day.record;
        const place = (lat?: number, lng?: number, at?: boolean) => lat === undefined || lng === undefined ? 'No location' : at ? 'Office' : 'Away';
        return [day.dateAd, WEEKDAYS[day.weekday], STATUS[day.status].label, r ? nepalTimeLabel(r.clockInAt) : '', r?.clockOutAt ? nepalTimeLabel(r.clockOutAt) : '', r?.workedMinutes, day.workDay && r ? r.delayMinutes : '',
          r ? place(r.clockInLat, r.clockInLng, r.clockInAtOffice) : '', r?.clockOutAt ? place(r.clockOutLat, r.clockOutLng, r.clockOutAtOffice) : '', r?.clockInLat, r?.clockInLng, r?.clockOutLat, r?.clockOutLng, day.leave?.reason, r?.note];
      }),
    ]);
  };

  const s = month?.summary;

  return (
    <div className="mx-auto max-w-7xl space-y-6 pb-16">
      <Breadcrumbs items={[{ label: 'Operations', href: '/opscore/tasks' }, { label: 'Attendance' }]} />

      <div>
        <h1 className="text-2xl font-bold text-slate-900">Attendance</h1>
        <p className="text-sm text-slate-500">Clock in and out, see leave and late arrivals by month. Working hours start at {hours.start} Nepal time.</p>
      </div>

      {!office && (
        <div className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <p>The office location is not set, so every clock-in shows as away from the office. {canSetOffice
            ? <Link href="/settings?tab=field-sales" className="font-semibold underline">Set it in Settings → Field sales</Link>
            : 'Ask an administrator to set it in Settings.'}</p>
        </div>
      )}

      {/* Clock card: always about the signed-in person */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5" aria-label="Clock in and out">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="rounded-2xl bg-emerald-50 p-3 text-emerald-600"><Clock className="h-6 w-6" /></div>
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Today · {today}</p>
              {!todays && <p className="text-lg font-bold text-slate-900">You have not clocked in yet</p>}
              {todays && !todays.clockOutAt && <p className="text-lg font-bold text-slate-900">Clocked in at {nepalTimeLabel(todays.clockInAt)}</p>}
              {todays?.clockOutAt && <p className="text-lg font-bold text-slate-900">Done for today · {formatMinutes(todays.workedMinutes ?? 0)}</p>}
              {todays && (
                <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
                  <span>{todays.delayMinutes > 0 ? <span className="font-semibold text-amber-800">{formatMinutes(todays.delayMinutes)} late</span> : <span className="font-semibold text-emerald-700">On time</span>}</span>
                  <span>In: <Place lat={todays.clockInLat} lng={todays.clockInLng} atOffice={todays.clockInAtOffice} at={todays.clockInAt} /></span>
                  {todays.clockOutAt && <span>Out: <Place lat={todays.clockOutLat} lng={todays.clockOutLng} atOffice={todays.clockOutAtOffice} at={todays.clockOutAt} /></span>}
                </p>
              )}
            </div>
          </div>
          {!todays && (
            <button type="button" onClick={() => clock('in')} disabled={!!busy} className="btn btn-primary inline-flex min-w-40 items-center justify-center gap-2 text-sm">
              {busy === 'in' ? <><Loader2 className="h-4 w-4 animate-spin" />Getting location…</> : <><LogIn className="h-4 w-4" />Clock in</>}
            </button>
          )}
          {todays && !todays.clockOutAt && (
            <button type="button" onClick={() => clock('out')} disabled={!!busy} className="btn btn-secondary inline-flex min-w-40 items-center justify-center gap-2 text-sm">
              {busy === 'out' ? <><Loader2 className="h-4 w-4 animate-spin" />Getting location…</> : <><LogOut className="h-4 w-4" />Clock out</>}
            </button>
          )}
        </div>
        <p className="mt-3 flex items-center gap-1.5 text-[11px] text-slate-500"><MapPin className="h-3 w-3" />Your position is read only when you press the button, to tell whether you are at the office. If location is blocked you can still clock in; it shows as &quot;No location&quot;.</p>
      </section>

      {/* Who and which month */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => setMonthAd((m) => shiftMonth(m, -1))} aria-label="Previous month" className="rounded-lg border border-slate-200 bg-white p-2 hover:bg-slate-50"><ChevronLeft className="h-4 w-4" /></button>
          <span className="min-w-36 text-center text-sm font-bold text-slate-900">{monthLabel(monthAd)}</span>
          <button type="button" onClick={() => setMonthAd((m) => shiftMonth(m, 1))} aria-label="Next month" className="rounded-lg border border-slate-200 bg-white p-2 hover:bg-slate-50"><ChevronRight className="h-4 w-4" /></button>
          {monthAd !== monthOf(today) && <button type="button" onClick={() => setMonthAd(monthOf(today))} className="text-xs font-semibold text-blue-700 underline">This month</button>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {isManager && people.length > 1 && (
            <select value={everyone ? 'ALL' : person.id} onChange={(e) => setSelectedId(e.target.value)} aria-label="Whose attendance" className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold">
              <option value="ALL">Everyone</option>
              {people.map((user) => <option key={user.id} value={user.id}>{user.id === currentUser.id ? `${user.fullName} (you)` : user.fullName}</option>)}
            </select>
          )}
          {canDownload && <button type="button" onClick={exportCsv} className="btn btn-secondary inline-flex items-center gap-1.5 text-xs"><Download className="h-3.5 w-3.5" />Download CSV</button>}
        </div>
      </div>

      {/* One person's month */}
      {s && month && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label="Present" value={`${s.presentDays} / ${s.elapsedWorkingDays}`} sub={`${s.workingDays} working days this month`} tone="text-emerald-700" />
            <Stat label="On leave" value={s.leaveDays} sub={s.leaveDays === 1 ? 'working day' : 'working days'} tone="text-blue-700" />
            <Stat label="Absent" value={s.absentDays} sub="no clock-in, no leave" tone={s.absentDays ? 'text-red-700' : 'text-slate-900'} />
            <Stat label="Late" value={s.lateDays} sub={s.lateDays ? `${formatMinutes(s.totalDelayMinutes)} in total · avg ${formatMinutes(s.totalDelayMinutes / s.lateDays)}` : 'no late arrivals'} tone={s.lateDays ? 'text-amber-800' : 'text-slate-900'} />
            <Stat label="Hours worked" value={formatMinutes(s.totalWorkedMinutes)} sub={s.completedDays ? `avg ${formatMinutes(s.totalWorkedMinutes / s.completedDays)} a day` : 'no completed days'} />
            <Stat label="At office" value={s.atOfficeDays} sub="days clocked in at the office" />
            <Stat label="Away" value={s.remoteDays} sub="days clocked in elsewhere" />
            <Stat label="No location" value={s.noLocationDays} sub="clocked in without GPS" />
          </div>
          {(s.missedClockOutDays > 0 || s.extraDays > 0) && (
            <p className="rounded-xl bg-amber-50 p-3 text-xs text-amber-900">
              {s.missedClockOutDays > 0 && <>{s.missedClockOutDays} past {s.missedClockOutDays === 1 ? 'day has' : 'days have'} a clock-in but no clock-out. </>}
              {s.extraDays > 0 && <>{s.extraDays} {s.extraDays === 1 ? 'day' : 'days'} worked on a day off or holiday (not counted as working days).</>}
            </p>
          )}

          <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white" aria-label={`${person.fullName}, ${monthLabel(monthAd)}`}>
            <div className="border-b border-slate-100 px-4 py-3">
              <h2 className="text-sm font-bold text-slate-900">{person.id === currentUser.id ? 'Your days' : person.fullName}</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] text-left text-xs">
                <thead className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                  <tr><th className="px-4 py-2">Date</th><th className="px-3 py-2">Status</th><th className="px-3 py-2">In</th><th className="px-3 py-2">Out</th><th className="px-3 py-2">Worked</th><th className="px-3 py-2">Late by</th><th className="px-3 py-2">Clocked in at</th><th className="px-3 py-2">Clocked out at</th></tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {month.days.map((day: AttendanceDay) => {
                    const r: AttendanceRecord | undefined = day.record;
                    const quiet = day.status === 'OFF' || day.status === 'HOLIDAY' || day.status === 'UPCOMING';
                    return (
                      <tr key={day.dateAd} className={`${day.dateAd === today ? 'bg-blue-50/50' : ''} ${quiet && !r ? 'text-slate-400' : 'text-slate-800'}`}>
                        <td className="px-4 py-2 font-semibold">
                          {day.dateAd.slice(8)} {WEEKDAYS[day.weekday]}
                          <span className="ml-2 font-normal text-slate-400">{formatBsDateOnly(day.dateAd)}</span>
                        </td>
                        <td className="px-3 py-2">
                          {STATUS[day.status].label && <span className={`inline-block rounded-full border px-2 py-0.5 font-semibold ${STATUS[day.status].chip}`}>{STATUS[day.status].label}</span>}
                          {day.leave && !r && <span className="ml-2 text-slate-500">{day.leave.reason}</span>}
                          {r && !day.workDay && <span className="ml-2 text-slate-500">{day.status === 'LATE' || day.status === 'PRESENT' ? 'Extra day' : ''}</span>}
                        </td>
                        <td className="px-3 py-2 font-mono">{r ? nepalTimeLabel(r.clockInAt) : ''}</td>
                        <td className="px-3 py-2 font-mono">{r?.clockOutAt ? nepalTimeLabel(r.clockOutAt) : r && day.dateAd < today ? <span className="text-amber-700">Missing</span> : ''}</td>
                        <td className="px-3 py-2">{r?.workedMinutes !== undefined ? formatMinutes(r.workedMinutes) : ''}</td>
                        <td className="px-3 py-2">{r && day.workDay ? (r.delayMinutes > 0 ? <span className="font-semibold text-amber-800">{formatMinutes(r.delayMinutes)}</span> : <span className="text-emerald-700">On time</span>) : ''}</td>
                        <td className="px-3 py-2">{r && <Place lat={r.clockInLat} lng={r.clockInLng} atOffice={r.clockInAtOffice} at={r.clockInAt} />}</td>
                        <td className="px-3 py-2">{r?.clockOutAt && <Place lat={r.clockOutLat} lng={r.clockOutLng} atOffice={r.clockOutAtOffice} at={r.clockOutAt} />}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {/* Everyone's month */}
      {everyone && (
        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white" aria-label={`Everyone, ${monthLabel(monthAd)}`}>
          <div className="border-b border-slate-100 px-4 py-3"><h2 className="text-sm font-bold text-slate-900">Everyone · {monthLabel(monthAd)}</h2><p className="text-xs text-slate-500">Select a name to see their days.</p></div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-xs">
              <thead className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                <tr><th className="px-4 py-2">Name</th><th className="px-3 py-2">Present</th><th className="px-3 py-2">Leave</th><th className="px-3 py-2">Absent</th><th className="px-3 py-2">Late days</th><th className="px-3 py-2">Total late</th><th className="px-3 py-2">Avg hours</th><th className="px-3 py-2">At office</th><th className="px-3 py-2">Away</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {team.map(({ user, summary: t }) => (
                  <tr key={user.id} onClick={() => setSelectedId(user.id)} className="cursor-pointer hover:bg-slate-50">
                    <td className="px-4 py-2 font-semibold text-slate-900">{user.fullName}</td>
                    <td className="px-3 py-2">{t.presentDays} / {t.elapsedWorkingDays}</td>
                    <td className="px-3 py-2 text-blue-700">{t.leaveDays || ''}</td>
                    <td className={`px-3 py-2 ${t.absentDays ? 'font-semibold text-red-700' : ''}`}>{t.absentDays || ''}</td>
                    <td className={`px-3 py-2 ${t.lateDays ? 'font-semibold text-amber-800' : ''}`}>{t.lateDays || ''}</td>
                    <td className="px-3 py-2">{t.totalDelayMinutes ? formatMinutes(t.totalDelayMinutes) : ''}</td>
                    <td className="px-3 py-2">{t.completedDays ? formatMinutes(t.totalWorkedMinutes / t.completedDays) : ''}</td>
                    <td className="px-3 py-2">{t.atOfficeDays || ''}</td>
                    <td className="px-3 py-2">{t.remoteDays || ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <LeaveBoard compact onAdd={canLeave ? () => setLeaveOpen(true) : undefined} />

      {leaveOpen && <LeaveDialog people={people} defaultId={everyone ? people[0]?.id : person.id} onClose={() => { setLeaveOpen(false); bump(); }} />}
    </div>
  );
}

/** Record leave for anyone the signed-in manager looks after, field or office. */
function LeaveDialog({ people, defaultId, onClose }: { people: User[]; defaultId?: string; onClose: () => void }) {
  const today = nepalClock().dateAd;
  const [officerId, setOfficerId] = useState(defaultId || people[0]?.id || '');
  const [fromAd, setFromAd] = useState(today);
  const [toAd, setToAd] = useState(today);
  const [reason, setReason] = useState(LEAVE_REASONS[0]);
  const [note, setNote] = useState('');

  const save = (event: React.FormEvent) => {
    event.preventDefault();
    try {
      db.addStaffLeave({ officerId, fromAd, toAd, reason, note });
      toast.success('Leave saved. It now counts in the monthly attendance.');
      onClose();
    } catch (error) { toast.error(error instanceof Error ? error.message : 'Leave not saved.'); }
  };

  return (
    <Portal>
      <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/50 p-4" role="dialog" aria-modal="true" aria-label="Record leave">
        <form onSubmit={save} className="w-full max-w-md space-y-4 rounded-2xl bg-white p-5 shadow-xl">
          <div className="flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-base font-bold text-slate-900"><CalendarOff className="h-4 w-4 text-slate-500" />Record leave</h2>
            <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"><X className="h-4 w-4" /></button>
          </div>
          <label className="block text-xs font-semibold text-slate-700">Who
            <select value={officerId} onChange={(e) => setOfficerId(e.target.value)} className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm">
              {people.map((user) => <option key={user.id} value={user.id}>{user.fullName}</option>)}
            </select>
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-xs font-semibold text-slate-700">First day<input type="date" value={fromAd} onChange={(e) => { setFromAd(e.target.value); if (toAd < e.target.value) setToAd(e.target.value); }} className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" /></label>
            <label className="block text-xs font-semibold text-slate-700">Last day<input type="date" value={toAd} min={fromAd} onChange={(e) => setToAd(e.target.value)} className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" /></label>
          </div>
          <label className="block text-xs font-semibold text-slate-700">Kind of leave
            <select value={reason} onChange={(e) => setReason(e.target.value)} className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm">
              {LEAVE_REASONS.map((r) => <option key={r}>{r}</option>)}
            </select>
          </label>
          <label className="block text-xs font-semibold text-slate-700">Note <span className="font-normal text-slate-400">(optional)</span>
            <input type="text" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          </label>
          <p className="text-[11px] text-slate-500">Days off and holidays inside the dates are not counted as leave.</p>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={onClose} className="btn btn-secondary text-sm">Cancel</button>
            <button type="submit" className="btn btn-primary inline-flex items-center gap-1.5 text-sm"><Plus className="h-4 w-4" />Save leave</button>
          </div>
        </form>
      </div>
    </Portal>
  );
}

export default function AttendancePage() {
  return (
    <PageGuard feature="attendance">
      <AttendanceView />
    </PageGuard>
  );
}
