'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { CalendarDays, Map as MapIcon, Navigation, RefreshCw, Smartphone, Table2, X } from 'lucide-react';
import { db } from '@/lib/db/db-service';
import { recordGpsPing } from '@/lib/db/gps-service';
import { getSessionUser } from '@/lib/auth';
import { geolocationMessage } from '@/lib/gps-validation';
import { buildPlaces } from '@/lib/map-filter';
import { nepalDay } from '@/lib/field-activity';
import { canPerform, hasAccess, isSuperAdmin } from '@/lib/permissions';
import { isFieldOfficer } from '@/lib/staff-roles';
import type { DutyStatus } from '@/lib/types';
import InfoTip from '@/components/common/InfoTip';
import LeaveBoard from '@/components/field/LeaveBoard';
import PageGuard from '@/components/common/PageGuard';
import Portal from '@/components/common/Portal';
import { toast } from '@/components/common/Toast';
import LiveBoard, { DUTY_LABEL } from '@/components/gps/LiveBoard';
import DayReportView from '@/components/gps/DayReportView';
import SummaryReport from '@/components/gps/SummaryReport';
import PhoneSetup from '@/components/gps/PhoneSetup';

type Tab = 'LIVE' | 'DAY' | 'SUMMARY';
const TABS: { id: Tab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'LIVE', label: 'Live', icon: MapIcon },
  { id: 'DAY', label: 'Day report', icon: CalendarDays },
  { id: 'SUMMARY', label: 'Summary', icon: Table2 },
];

export default function LiveStaffTrackingPage() {
  const currentUser = getSessionUser() || db.getCurrentUser();
  const canEditGps = canPerform(currentUser, 'gps_tracking', 'EDIT');
  const canDownload = isSuperAdmin(currentUser) || hasAccess(currentUser, 's.download');
  const [tab, setTab] = useState<Tab>('LIVE');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dayView, setDayView] = useState<{ officerId: string; day: string } | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [syncing, setSyncing] = useState(false);
  const [setupOpen, setSetupOpen] = useState(false);
  const [version, setVersion] = useState(0);

  // Stores, staff and the office come from the workspace the app already keeps in sync.
  useEffect(() => {
    db.syncWithSupabase().catch(() => {}).then(() => setVersion((v) => v + 1));
    const refresh = () => setVersion((v) => v + 1);
    window.addEventListener('bb-db-updated', refresh);
    return () => window.removeEventListener('bb-db-updated', refresh);
  }, []);

  // Every retailer, branch and distributor with a pin, and the ones without (listed in the filter bar).
  const { places, unpinned } = useMemo(() => buildPlaces(db.getRetailers(), db.getBranches(), db.getDistributors()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [version]);
  const stores = places;
  const schedules = useMemo(() => db.getRecurringSchedules(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [version]);
  const office = db.getOfficeLocation();
  const people = useMemo(() => {
    const visible = db.visibleOwners(currentUser, 'gps_tracking');
    return db.getUsers().filter((u) => u.active !== false && isFieldOfficer(u) && (!visible || visible.has(u.id)))
      .map((u) => ({ id: u.id, name: u.fullName })).sort((a, b) => a.name.localeCompare(b.name));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version, currentUser.id]);

  const openDay = (officerId: string, day: string) => { setDayView({ officerId, day }); setTab('DAY'); };
  const showDay = dayView || (people[0] ? { officerId: selectedId && people.some((p) => p.id === selectedId) ? selectedId : people[0].id, day: nepalDay(new Date().toISOString()) } : null);

  const sync = async () => {
    setSyncing(true);
    await db.syncWithSupabase().catch(() => {});
    setReloadToken((n) => n + 1); setVersion((v) => v + 1); setSyncing(false);
  };

  const handleDutyChange = async (officerId: string, newDuty: DutyStatus) => {
    if (!canPerform(getSessionUser() || db.getCurrentUser(), 'gps_tracking', 'EDIT')) return;
    const response = await fetch('/api/gps/ping', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify({ officerId, dutyStatus: newDuty }) });
    const result = await response.json().catch(() => null);
    if (!response.ok || !result?.success) { toast.error(result?.error || 'Could not update the duty status.'); return; }
    db.setOfficerDutyStatus(officerId, newDuty);
    toast.success(`${people.find((p) => p.id === officerId)?.name || 'Officer'} marked ${DUTY_LABEL[newDuty].toLowerCase()}.`);
    setReloadToken((n) => n + 1);
  };

  const pingMyGps = () => {
    const owner = db.getCurrentUser().id;
    if (typeof navigator === 'undefined' || !navigator.geolocation) { toast.error('Geolocation is not supported by your browser.'); return; }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const user = getSessionUser() || db.getCurrentUser();
        if (user.id !== owner) return;
        void recordGpsPing(user.id, user.fullName, pos.coords.latitude, pos.coords.longitude, 'IN_TRANSIT', undefined, undefined, new Date(pos.timestamp).toISOString(), pos.coords.accuracy).then((saved) => {
          if (saved) toast.success(`Position saved (accurate to ±${Math.round(pos.coords.accuracy)} m).`); else toast.error('Position is pending on this device; shared GPS storage is unavailable.');
          setReloadToken((n) => n + 1);
        });
      },
      (err) => toast.error(geolocationMessage(err.code)),
      { enableHighAccuracy: true, timeout: 8000 },
    );
  };

  return (
    <PageGuard feature="gps_tracking">
      <div className="space-y-5 pb-12">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <h1 className="flex items-center gap-2 text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
            <span>Staff tracking</span>
            <InfoTip label="About this page">Where everyone is right now, where each person has been, how long they stopped at each store, and how far they travelled. Positions come from the phone app, cleaned of GPS jitter and bad fixes.</InfoTip>
          </h1>
          <div className="flex flex-wrap items-center gap-2">
            {hasAccess(currentUser, 'beat_plans') && (
              <>
                <button type="button" onClick={() => setSetupOpen(true)} className="btn btn-secondary text-xs"><Smartphone className="h-3.5 w-3.5" />Set up my phone</button>
                <button type="button" onClick={pingMyGps} className="btn btn-secondary text-xs" title="Send this device's position now"><Navigation className="h-3.5 w-3.5" />Ping my GPS</button>
              </>
            )}
            <button type="button" onClick={() => void sync()} disabled={syncing} className="btn btn-secondary text-xs disabled:opacity-60"><RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />Sync</button>
          </div>
        </div>

        <div role="tablist" aria-label="Tracking views" className="flex w-fit rounded-xl border border-slate-200 bg-slate-50 p-1">
          {TABS.map(({ id, label, icon: Icon }) => (
            <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
              className={`flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-sm font-medium transition ${tab === id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}>
              <Icon className="h-4 w-4" />{label}
            </button>
          ))}
        </div>

        {tab === 'LIVE' && (
          <>
            <LeaveBoard compact />
            <LiveBoard selectedId={selectedId} onSelect={setSelectedId} onOpenDay={openDay} canEdit={canEditGps} onDutyChange={handleDutyChange}
              stores={stores} places={places} unpinned={unpinned} schedules={schedules} riders={people.map((p) => ({ id: p.id, name: p.name }))} office={office} reloadToken={reloadToken} onSetupPhone={hasAccess(currentUser, 'beat_plans') ? () => setSetupOpen(true) : undefined} />
          </>
        )}
        {tab === 'DAY' && (showDay
          ? <DayReportView people={people} officerId={showDay.officerId} day={showDay.day} onChange={(officerId, day) => setDayView({ officerId, day })} canDownload={canDownload} stores={stores} />
          : <p className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-600">There are no field staff to show.</p>)}
        {tab === 'SUMMARY' && <SummaryReport people={people} onOpenDay={openDay} canDownload={canDownload} />}
      </div>

      {setupOpen && (
        <Portal>
          <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/50 p-4" role="dialog" aria-modal="true" aria-label="Set up background tracking">
            <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-5 shadow-xl">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="flex items-center gap-2 text-base font-bold text-slate-900"><Smartphone className="h-4 w-4 text-slate-500" />Track from your pocket</h2>
                <button type="button" onClick={() => setSetupOpen(false)} aria-label="Close" className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"><X className="h-4 w-4" /></button>
              </div>
              <PhoneSetup userId={currentUser.id} />
            </div>
          </div>
        </Portal>
      )}
    </PageGuard>
  );
}
