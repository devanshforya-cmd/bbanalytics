'use client';

import { managerIdsOf } from '@/lib/team';
import InfoTip from '@/components/common/InfoTip';
import React, { useMemo, useState, useEffect } from 'react';
import { db } from '@/lib/db/db-service';
import { fetchLatestPingsFromSupabase, recordGpsPing } from '@/lib/db/gps-service';
import { getSessionUser } from '@/lib/auth';
import { geolocationMessage } from '@/lib/gps-validation';
import { getTodayAd } from '@/lib/nepali-calendar';
import { pinnedStores, storeAt } from '@/lib/store-presence';
import { canPerform, getScope, hasAccess } from '@/lib/permissions';
import LeaveBoard from '@/components/field/LeaveBoard';
import { StaffLiveLocation, StaffLiveStatus, BeatItem, DutyStatus } from '@/lib/types';
import InteractiveMap from '@/components/common/InteractiveMap';
import PageGuard from '@/components/common/PageGuard';
import EmptyState from '@/components/common/EmptyState';
import {
  Navigation,
  MapPin,
  Phone,
  MessageSquare,
  Activity,
  CheckCircle2,
  RefreshCw,
  Lightbulb,
  Play,
  PowerOff,
  Coffee,
  CalendarDays,
  TrendingUp,
  UserCheck, Clock } from 'lucide-react';

const DUTY_BADGES: Record<
  DutyStatus,
  { label: string; color: string; bg: string; border: string; icon: React.ComponentType<{ className?: string }> }
> = {
  ONLINE: {
    label: 'Online',
    color: 'text-emerald-700',
    bg: 'bg-emerald-50',
    border: 'border-emerald-200',
    icon: CheckCircle2,
  },
  IN_FIELD: {
    label: 'In field',
    color: 'text-blue-700',
    bg: 'bg-blue-50',
    border: 'border-blue-200',
    icon: TrendingUp,
  },
  ON_BREAK: {
    label: 'On break',
    color: 'text-amber-700',
    bg: 'bg-amber-50',
    border: 'border-amber-200',
    icon: Coffee,
  },
  OFFLINE: {
    label: 'Off duty',
    color: 'text-slate-600',
    bg: 'bg-slate-100',
    border: 'border-slate-300',
    icon: PowerOff,
  },
  ON_LEAVE: {
    label: 'On leave',
    color: 'text-rose-700',
    bg: 'bg-rose-50',
    border: 'border-rose-200',
    icon: CalendarDays,
  },
};

export default function LiveStaffTrackingPage() {
  const [locations, setLocations] = useState<StaffLiveLocation[]>([]);
  const [beatItems, setBeatItems] = useState<BeatItem[]>([]);
  const [selectedStaffId, setSelectedStaffId] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [filterDuty, setFilterDuty] = useState<'ALL' | 'ACTIVE' | 'OFFLINE'>('ALL');
  const currentUser = getSessionUser() || db.getCurrentUser();
  const canEditGps = canPerform(currentUser, 'gps_tracking', 'EDIT');

  // Every store with a pin, and which one each person is standing at (within 150 m).
  const mappedStores = useMemo(() => pinnedStores(db.getRetailers(), db.getBranches(), db.getDistributors()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [beatItems.length, locations.length]);
  const nearby = (loc: StaffLiveLocation) => Number.isFinite(loc.currentLat) && Number.isFinite(loc.currentLng) ? storeAt({ lat: loc.currentLat, lng: loc.currentLng }, mappedStores) : null;
  // Today's stops per person: checked in (visited) out of planned.
  const stopsFor = (officerId: string) => {
    const mine = beatItems.filter((b) => b.officerId === officerId);
    return { planned: mine.length, visited: mine.filter((b) => b.checkedInAt || b.status === 'VISITED').length };
  };

  // Today's kilometres per person, from the stored GPS trail.
  const [kmToday, setKmToday] = useState<Record<string, number>>({});
  const loadKm = () => {
    const today = getTodayAd();
    fetch(`/api/gps/activity?from=${today}&to=${today}`, { cache: 'no-store', credentials: 'same-origin' })
      .then((r) => r.json()).then((body) => { if (body?.success && Array.isArray(body.data)) setKmToday(Object.fromEntries(body.data.map((d: { officerId: string; km: number }) => [d.officerId, d.km]))); })
      .catch(() => { /* distance stays as it was */ });
  };
  useEffect(() => { loadKm(); const timer = window.setInterval(loadKm, 120000); return () => window.clearInterval(timer); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const reloadLocations = async () => {
    setIsRefreshing(true);
    try {
      const result = await fetchLatestPingsFromSupabase();
      setGpsError(result.error || null);
    } catch (error) {
      setGpsError(error instanceof Error ? error.message : 'Live GPS service is unavailable.');
    }
    const user = getSessionUser() || db.getCurrentUser();
    const users = db.getUsers();
    const allowedOfficerIds = new Set<string>();
    const scope = getScope(user, 'gps_tracking');
    if (scope === 'ALL') {
      users.forEach((staff) => allowedOfficerIds.add(staff.id));
    } else if (scope === 'OWN') {
      allowedOfficerIds.add(user.id);
    } else {
      const pendingIds = [user.id];
      while (pendingIds.length) {
        const managerId = pendingIds.pop()!;
        users.forEach((staff) => {
          if (managerIdsOf(staff).includes(managerId) && !allowedOfficerIds.has(staff.id)) {
            allowedOfficerIds.add(staff.id);
            pendingIds.push(staff.id);
          }
        });
      }
      allowedOfficerIds.add(user.id);
    }
    const locs = db.getStaffLiveLocations().filter((location) => allowedOfficerIds.has(location.officerId));
    // enrich with latest duty status from db
    const enriched = locs.map((l) => {
      const reportedDuty = db.getOfficerDutyStatus(l.officerId) || l.dutyStatus || 'ONLINE';
      const pingAgeMs = Date.now() - Date.parse(l.lastPingTimestamp);
      const pingIsFresh = Number.isFinite(pingAgeMs) && pingAgeMs <= 120_000;
      // In working hours a field officer is on duty by itself; a quiet phone is "no signal", not "day ended".
      const expected = reportedDuty !== 'ON_LEAVE' && (db.autoTrackingNow(l.officerId) || ['ONLINE', 'IN_FIELD', 'ON_BREAK'].includes(reportedDuty));
      const dutyStatus: DutyStatus = reportedDuty === 'ON_LEAVE' ? 'ON_LEAVE' : pingIsFresh ? (reportedDuty === 'OFFLINE' ? 'IN_FIELD' : reportedDuty) : expected ? 'IN_FIELD' : 'OFFLINE';
      return {
        ...l,
        noSignal: !pingIsFresh && expected,
        dutyStatus,
        isOnline: pingIsFresh && reportedDuty !== 'OFFLINE' && reportedDuty !== 'ON_LEAVE',
      };
    });
    setLocations(enriched);
    // Only today's stops: older ones would crowd the map with past visits.
    const today = getTodayAd();
    setBeatItems(db.getBeatItems().filter((b) => b.dateAd === today));
    if (!selectedStaffId && enriched.length > 0) {
      setSelectedStaffId(enriched[0].officerId);
    }
    setIsRefreshing(false);
  };

  const handlePingMyGps = () => {
    const owner = db.getCurrentUser().id;
    if (typeof navigator !== 'undefined' && navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const lat = pos.coords.latitude;
          const lng = pos.coords.longitude;
          const user = getSessionUser() || db.getCurrentUser();
          if (user.id !== owner) return;
          void recordGpsPing(user.id, user.fullName, lat, lng, 'IN_TRANSIT', undefined, undefined, new Date(pos.timestamp).toISOString(), pos.coords.accuracy).then(async (saved) => {
            triggerToast(saved
              ? 'GPS position saved to the shared live feed.'
              : 'GPS position is pending on this device; shared GPS storage is unavailable.');
            await reloadLocations();
          });
        },
        (err) => {
          triggerToast(geolocationMessage(err.code));
        },
        { enableHighAccuracy: true, timeout: 8000 }
      );
    } else {
      triggerToast('Geolocation is not supported by your browser.');
    }
  };

  useEffect(() => {
    db.syncWithSupabase().catch(() => {}).then(() => reloadLocations());
    reloadLocations();
    const handleDbUpdate = () => {
      reloadLocations();
    };
    window.addEventListener('bb-db-updated', handleDbUpdate);

    const interval = setInterval(() => {
      reloadLocations();
    }, 15000);
    return () => {
      window.removeEventListener('bb-db-updated', handleDbUpdate);
      clearInterval(interval);
    };
  }, []);

  const triggerToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3000);
  };

  const handleDutyChange = async (officerId: string, newDuty: DutyStatus) => {
    const user = getSessionUser() || db.getCurrentUser();
    if (!canPerform(user, 'gps_tracking', 'EDIT')) return;
    const response = await fetch('/api/gps/ping', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ officerId, dutyStatus: newDuty }),
    });
    const result = await response.json().catch(() => null);
    if (!response.ok || !result?.success) {
      triggerToast(result?.error || 'Could not update officer duty status.');
      return;
    }
    db.setOfficerDutyStatus(officerId, newDuty);
    const officer = locations.find((l) => l.officerId === officerId);
    reloadLocations();
    triggerToast(
      `${officer?.officerName || 'Officer'} marked as ${DUTY_BADGES[newDuty].label}`
    );
  };

  // Real refresh telemetry for officer
  const handleRefreshPing = async (officerId: string) => {
    const rep = locations.find((l) => l.officerId === officerId);
    if (!rep) return;
    await reloadLocations();
    triggerToast(`Real-time location updated for ${rep.officerName}.`);
  };

  const filteredLocations = locations.filter((loc) => {
    const duty = loc.dutyStatus || 'ONLINE';
    if (filterDuty === 'ACTIVE') return duty === 'ONLINE' || duty === 'IN_FIELD';
    if (filterDuty === 'OFFLINE') return duty === 'OFFLINE' || duty === 'ON_BREAK' || duty === 'ON_LEAVE';
    return true;
  });

  const selectedStaff = locations.find((l) => l.officerId === selectedStaffId) || filteredLocations[0];

  return (
    <PageGuard feature="gps_tracking">
      <div className="space-y-6 pb-12">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight flex items-center gap-2">
                        <span>Live GPS tracking</span>
<InfoTip label="About this page">Monitor on-duty sales officers, live store dwell times, transit corridors, and route breadcrumbs.</InfoTip></h1>
          
        </div>

        {/* Live Controls */}
        <div className="flex flex-wrap items-center gap-2">
          {toastMessage && (
            <div className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-lg text-xs font-semibold shadow-xs animate-in fade-in">
              <Lightbulb className="w-3.5 h-3.5 text-emerald-600" />
              <span>{toastMessage}</span>
            </div>
          )}

          {/* Duty Filter */}
          <div className="flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs font-medium">
            <button
              type="button"
              onClick={() => setFilterDuty('ALL')}
              className={`rounded-md px-2.5 py-1 transition ${
                filterDuty === 'ALL' ? 'bg-white font-bold text-slate-900 shadow-2xs' : 'text-slate-600'
              }`}
            >
              All ({locations.length})
            </button>
            <button
              type="button"
              onClick={() => setFilterDuty('ACTIVE')}
              className={`rounded-md px-2.5 py-1 transition ${
                filterDuty === 'ACTIVE' ? 'bg-white font-bold text-emerald-700 shadow-2xs' : 'text-slate-600'
              }`}
            >
              Active only
            </button>
            <button
              type="button"
              onClick={() => setFilterDuty('OFFLINE')}
              className={`rounded-md px-2.5 py-1 transition ${
                filterDuty === 'OFFLINE' ? 'bg-white font-bold text-slate-800 shadow-2xs' : 'text-slate-600'
              }`}
            >
              Offline / break
            </button>
          </div>

          {hasAccess(currentUser, 'beat_plans') && <button
            type="button"
            onClick={handlePingMyGps}
            className="btn btn-primary"
            title="Pin current device GPS location to map"
          >
            <Navigation className="w-3.5 h-3.5" />
            <span>Ping my GPS</span>
          </button>}

          <button
            type="button"
            onClick={reloadLocations}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white text-slate-700 hover:bg-slate-100 rounded-lg border border-slate-200 text-xs font-semibold shadow-2xs transition-colors"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Sync live</span>
          </button>
        </div>
      </div>

      <LeaveBoard compact />
      {gpsError && (
        <div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
          <strong>Live GPS is unavailable.</strong> {gpsError} Map positions may be cached on this device; they are not confirmed as shared live data.
        </div>
      )}

      {filteredLocations.length === 0 ? (
        <div className="bg-white rounded-xl border border-slate-200 p-8 shadow-xs">
          <EmptyState
            type="visits"
            title="No field officers online"
            description="No field sales officers are currently transmitting live GPS pings or active on beat routes. Officers will appear on the radar once they mark their duty status as Online."
          />
        </div>
      ) : (
        <>
          {/* Rep Status Overview Cards */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {filteredLocations.map((loc) => {
          const isSelected = selectedStaff?.officerId === loc.officerId;
          const currentDuty = loc.dutyStatus || 'ONLINE';
          const dutyBadge = DUTY_BADGES[currentDuty] || DUTY_BADGES.ONLINE;
          const isOffline = currentDuty === 'OFFLINE' || currentDuty === 'ON_LEAVE';
          const DutyIcon = dutyBadge.icon;

          return (
            <div
              key={loc.officerId}
              onClick={() => setSelectedStaffId(loc.officerId)}
              className={`bg-white rounded-xl p-5 border transition cursor-pointer shadow-xs ${
                isSelected
                  ? 'border-blue-600 ring-2 ring-blue-500/20 shadow-md'
                  : isOffline
                  ? 'border-slate-200 bg-slate-50/40 opacity-80'
                  : 'border-slate-200 hover:border-slate-300'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-3">
                  <div
                    className={`w-10 h-10 rounded-full font-bold flex items-center justify-center text-sm border shadow-2xs ${
                      isOffline
                        ? 'bg-slate-200 text-slate-600 border-slate-300'
                        : 'bg-blue-100 text-blue-700 border-blue-200'
                    }`}
                  >
                    {(loc.officerName || 'Officer')
                      .split(' ')
                      .filter(Boolean)
                      .map((n) => n[0])
                      .join('')
                      .slice(0, 2)
                      .toUpperCase()}
                  </div>
                  <div>
                    <h3 className="font-bold text-slate-900 text-sm">{loc.officerName}</h3>
                    <div className="flex items-center gap-2 mt-0.5 text-xs text-slate-500">
                      <span className="flex items-center gap-1">
                        <span
                          className={`h-2 w-2 rounded-full ${
                            currentDuty === 'ONLINE' || currentDuty === 'IN_FIELD'
                              ? 'bg-emerald-500 animate-pulse'
                              : currentDuty === 'ON_BREAK'
                              ? 'bg-amber-500'
                              : 'bg-slate-400'
                          }`}
                        />
                        {dutyBadge.label}
                      </span>
                      <span>•</span>
                      <span>Battery not reported</span>
                    </div>
                  </div>
                </div>

                {/* Duty Status Badge */}
                <div
                  className={`flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-bold border ${dutyBadge.bg} ${dutyBadge.color} ${dutyBadge.border}`}
                >
                  <DutyIcon className="w-3 h-3" />
                  <span>{dutyBadge.label}</span>
                </div>
              </div>

              {/* Dwell / Current Position Info */}
              <div className="mt-4 pt-3 border-t border-slate-100 space-y-1.5 text-xs">
                {(loc as StaffLiveLocation & { noSignal?: boolean }).noSignal ? (
                  <div className="p-2 rounded-lg bg-amber-50 text-amber-900 text-[11px] font-medium flex items-start gap-2">
                    <PowerOff className="mt-0.5 w-3.5 h-3.5 shrink-0 text-amber-700" />
                    <span>No location since {loc.lastPingTimestamp ? new Date(loc.lastPingTimestamp).toLocaleTimeString('en-GB', { timeZone: 'Asia/Kathmandu', hour: 'numeric', minute: '2-digit' }) : 'today started'}. Their phone has stopped sending: the app may be closed or location is off on their phone.</span>
                  </div>
                ) : isOffline ? (
                  <div className="p-2 rounded-lg bg-slate-100 text-slate-600 text-[11px] font-medium flex items-center gap-2">
                    <PowerOff className="w-3.5 h-3.5 text-slate-500" />
                    <span>{currentDuty === 'ON_LEAVE' ? 'On leave today.' : 'Off duty. Location is not shared outside working hours.'}</span>
                  </div>
                ) : nearby(loc) || loc.status === 'AT_STORE' ? (
                  <div className="flex items-center justify-between text-slate-700 font-medium">
                    <span className="flex items-center gap-1.5 text-emerald-700">
                      <MapPin className="w-3.5 h-3.5" />
                      At {nearby(loc)?.store.name || loc.currentStoreName || 'a store'}{nearby(loc) ? <span className="font-normal text-slate-500"> ({Math.round(nearby(loc)!.distance)} m)</span> : null}
                    </span>
                    <span className="inline-flex items-center gap-1 text-slate-500 font-normal">
                      <Clock className="h-3 w-3" aria-hidden="true" />{loc.timeAtCurrentStoreMinutes ? `${loc.timeAtCurrentStoreMinutes}m dwell` : 'Just arrived'}
                    </span>
                  </div>
                ) : (
                  <div className="flex items-center justify-between text-slate-500">
                    <span className="flex items-center gap-1">
                      <Navigation className="w-3.5 h-3.5 text-blue-600" />
                      Moving along beat corridor
                    </span>
                    <span>Lat: {loc.currentLat.toFixed(3)}</span>
                  </div>
                )}

                <div className="flex items-center justify-between text-slate-500 pt-1">
                  <span>Today: <strong className="text-slate-800">{kmToday[loc.officerId] ?? loc.todayDistanceKm ?? 0} km</strong></span>
                  <span>Stops: <strong className="text-blue-600">{stopsFor(loc.officerId).visited} of {stopsFor(loc.officerId).planned} visited</strong></span>
                </div>
              </div>

              {/* Admin Duty Override & Quick Actions */}
              <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  {(() => {
                    const officerUser = db.getUsers().find((u) => u.id === loc.officerId);
                    const rawPhone = officerUser?.phone || '';
                    const cleanPhone = rawPhone.replace(/[^0-9]/g, '');
                    if (!cleanPhone) return null;
                    return (
                      <>
                        <a
                          href={`tel:${cleanPhone}`}
                          className="p-1.5 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-100 transition-colors"
                          title={`Call ${loc.officerName}`}
                          onClick={(e) => e.stopPropagation()}
                        >
                          <Phone className="w-3.5 h-3.5" />
                        </a>
                        <a
                          href={`https://wa.me/${cleanPhone}`}
                          target="_blank"
                          rel="noreferrer"
                          className="p-1.5 rounded-lg border border-slate-200 text-teal-700 hover:bg-teal-50 transition-colors"
                          title={`WhatsApp ${loc.officerName}`}
                          onClick={(e) => e.stopPropagation()}
                        >
                          <MessageSquare className="w-3.5 h-3.5" />
                        </a>
                      </>
                    );
                  })()}

                  {/* 1-Click Toggle Offline / Online */}
                  {canEditGps && <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDutyChange(loc.officerId, isOffline ? 'ONLINE' : 'OFFLINE');
                    }}
                    className={`px-2 py-1 rounded text-[11px] font-bold border transition ${
                      isOffline
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                        : 'bg-slate-100 text-slate-700 border-slate-300 hover:bg-rose-50 hover:text-rose-700 hover:border-rose-200'
                    }`}
                  >
                    {isOffline ? 'Set Online' : 'Mark Offline'}
                  </button>}
                </div>

                <button
                  type="button"
                  disabled={isRefreshing || isOffline}
                  onClick={(e) => {
                    e.stopPropagation();
                    handleRefreshPing(loc.officerId);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 bg-blue-50 hover:bg-blue-100 text-blue-700 font-semibold rounded-lg text-xs transition-colors disabled:opacity-50"
                >
                  <RefreshCw className={`w-3 h-3 ${isRefreshing ? 'animate-spin' : ''}`} />
                  <span>Sync</span>
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Detailed Live View & Route Breadcrumbs */}
      {selectedStaff && (
        <div className="grid grid-cols-1 xl:grid-cols-4 gap-6">
          {/* Current confirmed field positions */}
          <div className="xl:col-span-3 bg-white rounded-xl border border-slate-200 overflow-hidden shadow-xs">
            <div className="p-4 border-b border-slate-100 flex items-center justify-between bg-slate-50/70">
              <div className="flex items-center gap-2">
                <MapPin className="w-4 h-4 text-blue-600" />
                <h3 className="font-bold text-slate-800 text-sm">
                  Active Route Corridor: {selectedStaff.officerName}
                </h3>
              </div>
              <div className="flex items-center gap-2">
                <span
                  className={`px-2 py-0.5 rounded text-[11px] font-bold border ${
                    DUTY_BADGES[selectedStaff.dutyStatus || 'ONLINE']?.bg
                  } ${DUTY_BADGES[selectedStaff.dutyStatus || 'ONLINE']?.color} ${
                    DUTY_BADGES[selectedStaff.dutyStatus || 'ONLINE']?.border
                  }`}
                >
                  {DUTY_BADGES[selectedStaff.dutyStatus || 'ONLINE']?.label}
                </span>
                <span className="text-xs text-slate-500 font-mono hidden sm:inline">
                  GPS Lat: {selectedStaff.currentLat.toFixed(4)}, Lng: {selectedStaff.currentLng.toFixed(4)}
                </span>
              </div>
            </div>

            {/* Real Interactive OpenStreetMap Live Tracking Canvas */}
            <InteractiveMap
              reps={locations}
              beatItems={beatItems}
              stores={mappedStores}
              selectedRepId={selectedStaff?.officerId}
              onSelectRep={setSelectedStaffId}
              kmByOfficer={kmToday}
              className="h-[72vh] min-h-[520px] rounded-none border-x-0 border-t-0"
            />

            {/* Live Telemetry Bar */}
            <div className="p-4 bg-slate-900 text-slate-300 flex flex-wrap items-center justify-between gap-3 text-xs font-mono">
              <div className="flex items-center gap-2">
                <span
                  className={`w-2 h-2 rounded-full ${
                    selectedStaff.dutyStatus === 'OFFLINE'
                      ? 'bg-slate-500'
                      : 'bg-emerald-400 animate-pulse'
                  }`}
                />
                <span>
                  {selectedStaff.dutyStatus === 'OFFLINE'
                    ? 'No recent GPS fix — last known position'
                    : 'Live GPS Feed: Active'}
                </span>
              </div>
              <div className="flex items-center gap-4">
                <span>Stops today: <strong className="text-white">{stopsFor(selectedStaff.officerId).visited} of {stopsFor(selectedStaff.officerId).planned} visited</strong></span>
                <span>Battery: <strong className="text-white">Not reported</strong></span>
                <span>Speed: <strong className="text-white">Not collected</strong></span>
                <span>Accuracy: <strong className="text-white">Not collected</strong></span>
              </div>
            </div>
          </div>

          {/* Route Breadcrumbs Timeline */}
          <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-xs space-y-4">
            <div>
              <h3 className="font-bold text-slate-900 text-sm">Today&apos;s audit breadcrumb log</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Timestamped check-ins, check-outs, and transit intervals.
              </p>
            </div>

            <div className="relative pl-6 space-y-6 before:absolute before:left-2 before:top-2 before:bottom-2 before:w-0.5 before:bg-slate-200">
              {selectedStaff.todayRoute.map((step, idx) => (
                <div key={idx} className="relative text-xs space-y-1">
                  <div className="absolute -left-[22px] top-0.5 w-3 h-3 rounded-full bg-emerald-500 ring-4 ring-white"></div>
                  <div className="font-bold text-slate-900">{step.storeName}</div>
                  <div className="text-slate-500 flex items-center gap-2">
                    <span>Arrived: {step.arrivedAt}</span>
                    {step.departedAt && <span>• Departed: {step.departedAt}</span>}
                  </div>
                  {step.durationMinutes && (
                    <div className="text-[11px] text-emerald-700 font-semibold">
                      Dwell Time: {step.durationMinutes} minutes
                    </div>
                  )}
                </div>
              ))}

              {/* Active State */}
              <div className="relative text-xs space-y-1">
                <div
                  className={`absolute -left-[22px] top-0.5 w-3 h-3 rounded-full ring-4 ring-white ${
                    selectedStaff.dutyStatus === 'OFFLINE'
                      ? 'bg-slate-400'
                      : 'bg-blue-600 animate-ping'
                  }`}
                ></div>
                <div className="font-bold text-slate-900">
                  {selectedStaff.dutyStatus === 'OFFLINE'
                    ? 'Day Concluded (Officer Marked Offline)'
                    : selectedStaff.currentStoreName || 'Transit Corridor'}
                </div>
                <div className="text-slate-500">
                  {selectedStaff.dutyStatus === 'OFFLINE'
                    ? 'No further store visits scheduled today'
                    : selectedStaff.status === 'AT_STORE'
                    ? `Dwell at store: ${selectedStaff.timeAtCurrentStoreMinutes || 12} mins`
                    : 'Traveling to next beat location'}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
      </>
      )}
      </div>
    </PageGuard>
  );
}
