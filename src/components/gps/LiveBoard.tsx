'use client';

/**
 * Everyone at once. A map with each person's last position (and how precise it is), and beside it a
 * list that says, per person, what they are doing right now, how far they have gone today and how
 * long they have spent in stores. Choose a person to see their route so far today.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { AlertTriangle, BatteryLow, CalendarSearch, Crosshair, Filter as FilterIcon, Maximize2, Minimize2, RefreshCw, Route as RouteIcon, Smartphone } from 'lucide-react';
import type { DutyStatus, OfficeLocation, RecurringScheduleEntry } from '@/lib/types';
import type { PinnedStore } from '@/lib/store-presence';
import { formatDuration } from '@/lib/gps-analysis';
import type { DayReport, LiveStaff } from '@/lib/gps-types';
import { ageLabel, freshness, liveHeadline } from '@/lib/gps-view';
import { nepalDay } from '@/lib/field-activity';
import { escapeHtml, type MapArrow, type MapCircle, type MapMarker, type MapStore } from './map-types';
import { MapLegend, staffMarkerHtml, Stat, TONE_COLOR, TONE_PILL } from './staff-ui';
import { routeLayers } from './route-layers';
import RouteStyleBar, { useRouteStyle } from './RouteStyleBar';
import MapFilterBar from './MapFilters';
import { placePopupHtml } from './place-popup';
import { ALL_CHANNELS, NO_FILTER, accountsWithInside, beatsOf, countByChannel, filterPlaces, isFiltered, type MapFilter, type MapPlace, type UnpinnedPlace } from '@/lib/map-filter';

const TrackMap = dynamic(() => import('./TrackMap'), { ssr: false, loading: () => <div className="h-[460px] animate-pulse rounded-2xl bg-slate-100" /> });

export const DUTY_LABEL: Record<DutyStatus, string> = { ONLINE: 'Online', IN_FIELD: 'In field', ON_BREAK: 'On break', OFFLINE: 'Off duty', ON_LEAVE: 'On leave' };

interface Props {
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onOpenDay: (officerId: string, day: string) => void;
  canEdit: boolean;
  onDutyChange: (officerId: string, duty: DutyStatus) => void;
  stores: PinnedStore[];
  /** Every pinned store, branch and distributor with the account it sits inside (what the filters work on). */
  places?: MapPlace[];
  /** Places with no location, so not on the map. */
  unpinned?: UnpinnedPlace[];
  /** Standing beat stops, for the "beat of" filter. */
  schedules?: RecurringScheduleEntry[];
  /** Field staff, for the "beat of" list. */
  riders?: { id: string; name: string }[];
  office: OfficeLocation | null;
  /** Bumped by the page to force a reload (Sync button). */
  reloadToken: number;
  onSetupPhone?: () => void;
}

type Filter = 'ALL' | 'ACTIVE' | 'ATTENTION';

const km = (value: number) => `${value.toFixed(1)} km`;

export default function LiveBoard({ selectedId, onSelect, onOpenDay, canEdit, onDutyChange, stores, places = [], unpinned = [], schedules = [], riders = [], office, reloadToken, onSetupPhone }: Props) {
  const [staff, setStaff] = useState<LiveStaff[] | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [filter, setFilter] = useState<Filter>('ALL');
  const [showStores, setShowStores] = useState(true);
  const [route, setRoute] = useState<DayReport | null>(null);
  const [mapFilter, setMapFilter] = useState<MapFilter>(NO_FILTER);
  const [fullscreen, setFullscreen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(true);
  const shell = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch('/api/gps/live', { cache: 'no-store', credentials: 'same-origin' });
      const body = await response.json().catch(() => null);
      if (!response.ok || !body?.success) throw new Error(body?.error || `Live GPS is unavailable (${response.status}).`);
      setStaff(body.data); setError(''); setNow(Date.now());
    } catch (e) { setError(e instanceof Error ? e.message : 'Live GPS could not be loaded.'); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => {
    void load();
    const refresh = window.setInterval(() => { if (document.visibilityState === 'visible') void load(); }, 20000);
    const tick = window.setInterval(() => setNow(Date.now()), 15000);
    const visible = () => { if (document.visibilityState === 'visible') void load(); };
    document.addEventListener('visibilitychange', visible);
    return () => { window.clearInterval(refresh); window.clearInterval(tick); document.removeEventListener('visibilitychange', visible); };
  }, [load, reloadToken]);

  // The chosen person's route so far today.
  const today = nepalDay(new Date(now).toISOString());
  useEffect(() => {
    setRoute(null);
    if (!selectedId) return;
    let cancelled = false;
    const loadRoute = async () => {
      try {
        const response = await fetch(`/api/gps/day?officerId=${encodeURIComponent(selectedId)}&day=${nepalDay(new Date().toISOString())}`, { cache: 'no-store', credentials: 'same-origin' });
        const body = await response.json().catch(() => null);
        if (!cancelled && response.ok && body?.success) setRoute(body.data);
      } catch { /* the map still shows the position */ }
    };
    void loadRoute();
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void loadRoute(); }, 30000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [selectedId, reloadToken]);

  const rows = useMemo(() => (staff || []).map((person) => ({ person, headline: liveHeadline(person, now), fresh: freshness(person.position?.at, now) })), [staff, now]);
  const visibleRows = rows.filter(({ person, fresh }) => filter === 'ALL' ? true
    : filter === 'ACTIVE' ? fresh === 'LIVE' || fresh === 'RECENT'
    : !person.position || person.now.kind === 'NO_SIGNAL' || (person.position.battery != null && person.position.battery <= 15) || (person.position.accuracyM != null && person.position.accuracyM > 100));
  const selected = rows.find(({ person }) => person.officerId === selectedId) || null;

  const totals = rows.reduce((sum, { person, fresh }) => ({
    km: sum.km + (person.today?.km || 0), storeVisits: sum.storeVisits + (person.today?.storesVisited || 0), storeSeconds: sum.storeSeconds + (person.today?.storeSeconds || 0),
    live: sum.live + (fresh === 'LIVE' || fresh === 'RECENT' ? 1 : 0), silent: sum.silent + (!person.position ? 1 : 0),
  }), { km: 0, storeVisits: 0, storeSeconds: 0, live: 0, silent: 0 });

  const markers: MapMarker[] = [];
  const circles: MapCircle[] = [];
  for (const { person, headline, fresh } of rows) {
    if (!person.position) continue;
    const { position } = person;
    const isSelected = person.officerId === selectedId;
    const color = fresh === 'STALE' ? TONE_COLOR.idle : TONE_COLOR[headline.tone];
    markers.push({
      id: person.officerId, lat: position.lat, lng: position.lng, size: 34, z: isSelected ? 1000 : 500,
      html: staffMarkerHtml(person.officerName, color, isSelected), title: person.officerName, onClick: () => onSelect(person.officerId),
      popup: `<div style="min-width:170px"><div style="font-weight:700">${escapeHtml(person.officerName)}</div><div style="font-size:13px">${escapeHtml(headline.text)}</div>`
        + `<div style="color:#64748b;font-size:12px;margin-top:2px">${ageLabel(position.at, now)}${position.accuracyM != null ? ` · ±${Math.round(position.accuracyM)} m` : ''}${position.battery != null ? ` · ${Math.round(position.battery)}%` : ''}</div></div>`,
    });
    if (isSelected && position.accuracyM != null) circles.push({ id: `acc-${person.officerId}`, lat: position.lat, lng: position.lng, radius: position.accuracyM, color: '#2563eb' });
  }
  const [routeStyle, setRouteStyle] = useRouteStyle();
  const [focusTrip, setFocusTrip] = useState<number | null>(null);
  useEffect(() => { setFocusTrip(null); }, [selectedId]);
  const layers = useMemo(() => {
    if (!route || route.officerId !== selectedId) return { lines: [], markers: [], stores: [] as MapStore[], arrows: [] as MapArrow[], summary: null };
    const where = new Map<string, { lat: number; lng: number }>(stores.map((store) => [store.id, store]));
    if (office) where.set('office', office);
    return routeLayers(route.analysis, { placeAt: (id) => where.get(id), style: routeStyle, focus: focusTrip });
  }, [route, selectedId, stores, office, routeStyle, focusTrip]);
  markers.push(...layers.markers);
  // Every store and the office as an icon pin; the places the chosen person stopped at are drawn
  // by their route instead (numbered, in order), so they are left out here.
  const routePlaces = new Set(route && route.officerId === selectedId ? route.analysis.stops.flatMap((stop) => (stop.place ? [stop.place.id] : [])) : []);
  const riderName = useMemo(() => new Map([...riders.map((r) => [r.id, r.name] as const), ...(staff || []).map((p) => [p.officerId, p.officerName] as const)]), [riders, staff]);
  // The places the filter bar lets through, and what each kind chip would add on top of the other filters.
  const shownPlaces = useMemo(() => filterPlaces(places, mapFilter, schedules, today), [places, mapFilter, schedules, today]);
  const chipCounts = useMemo(() => countByChannel(filterPlaces(places, mapFilter, schedules, today, true)), [places, mapFilter, schedules, today]);
  const accounts = useMemo(() => accountsWithInside(places), [places]);
  const beatRiders = useMemo(() => {
    const stops = new Map<string, Set<string>>();
    for (const entry of schedules) if (entry.active !== false && (!entry.endDateAd || entry.endDateAd >= today)) stops.set(entry.officerId, (stops.get(entry.officerId) || new Set()).add(entry.storeId));
    const ids = new Set([...riders.map((r) => r.id), ...stops.keys()]);
    return [...ids].map((id) => ({ id, name: riderName.get(id) || 'Unknown rider', stops: stops.get(id)?.size || 0 })).sort((a, b) => a.name.localeCompare(b.name));
  }, [schedules, riders, riderName, today]);
  const popups = useMemo(() => new Map(shownPlaces.map((place) => [place.id, placePopupHtml(place, beatsOf(place.id, schedules, today).map((b) => ({ name: riderName.get(b.officerId) || 'A rider', days: b.days })))])), [shownPlaces, schedules, today, riderName]);
  const filtered = isFiltered(mapFilter);
  const changeFilter = (next: MapFilter) => {
    setMapFilter(next);
    // Picking someone's beat also picks them: their position and today's route show on the map too.
    if (next.officerId && next.officerId !== mapFilter.officerId) onSelect(next.officerId);
  };
  const resetFilter = () => setMapFilter({ ...NO_FILTER, channels: ALL_CHANNELS });
  // Full screen: a fixed overlay (works everywhere, including the phone app), plus the browser's own
  // full screen where it is allowed. Escape leaves either.
  const enterFullscreen = () => {
    setFiltersOpen(typeof window === 'undefined' || window.innerWidth >= 640);
    setFullscreen(true);
    try { void shell.current?.requestFullscreen?.().catch(() => {}); } catch { /* the overlay alone is enough */ }
  };
  const leaveFullscreen = useCallback(() => {
    setFullscreen(false);
    try { if (document.fullscreenElement) void document.exitFullscreen().catch(() => {}); } catch { /* already out */ }
  }, []);
  useEffect(() => {
    if (!fullscreen) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') leaveFullscreen(); };
    const onChange = () => { if (!document.fullscreenElement) setFullscreen(false); };
    const html = document.documentElement;
    const before = html.style.overflow;
    html.style.overflow = 'hidden';
    document.addEventListener('keydown', onKey);
    document.addEventListener('fullscreenchange', onChange);
    return () => { html.style.overflow = before; document.removeEventListener('keydown', onKey); document.removeEventListener('fullscreenchange', onChange); };
  }, [fullscreen, leaveFullscreen]);

  const mapStores: MapStore[] = [
    ...(showStores ? shownPlaces.filter((place) => !routePlaces.has(place.id)).map((place) => ({ id: place.id, lat: place.lat, lng: place.lng, name: place.name, kind: place.kind, popup: popups.get(place.id) })) : []),
    ...(office && !routePlaces.has('office') ? [{ id: 'office', lat: office.lat, lng: office.lng, name: office.label?.trim() || 'Office', kind: 'OFFICE' as const, z: 50 }] : []),
    ...layers.stores,
  ];
  const legendKinds = [...new Set([...(showStores ? shownPlaces.map((place) => place.kind) : []), ...(office ? ['OFFICE' as const] : [])])];
  const filterSig = filtered ? `${[...mapFilter.channels].sort().join('')}|${mapFilter.officerId}|${mapFilter.day}|${mapFilter.insideId}|${mapFilter.query.trim().toLowerCase()}` : '';
  const fitKey = `${selectedId ? `person:${selectedId}:${route ? 'route' : 'pos'}` : `all:${staff ? staff.length : 0}`}|${filterSig}`;
  // With a filter on, the map frames the places that are left; otherwise it frames the people.
  const fitTo = filtered && shownPlaces.length > 0 ? 'stores' : 'auto';

  return (
    <div className="space-y-4">
      {error && <div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900"><strong>Live GPS is unavailable.</strong> {error}</div>}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Reporting now" value={`${totals.live} of ${rows.length}`} sub={totals.silent ? `${totals.silent} never reported` : 'seen in the last 20 min'} tone={totals.live ? 'text-emerald-700' : 'text-slate-900'} />
        <Stat label="Travelled today" value={km(totals.km)} sub="by road where trips could be matched" />
        <Stat label="Store visits today" value={totals.storeVisits} sub="stops at pinned stores" />
        <Stat label="Time in stores" value={formatDuration(totals.storeSeconds)} sub="all staff together" />
      </div>

      <div className="grid gap-4 lg:grid-cols-[360px_minmax(0,1fr)]">
        {/* People */}
        <div className="flex max-h-[640px] flex-col rounded-2xl border border-slate-200 bg-white">
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 p-2.5">
            <div className="flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs font-medium" role="tablist" aria-label="Filter staff">
              {([['ALL', 'All'], ['ACTIVE', 'Reporting'], ['ATTENTION', 'Needs attention']] as [Filter, string][]).map(([value, label]) => (
                <button key={value} type="button" role="tab" aria-selected={filter === value} onClick={() => setFilter(value)} className={`rounded-md px-2.5 py-1 ${filter === value ? 'bg-white font-bold text-slate-900 shadow-sm' : 'text-slate-600'}`}>{label}</button>
              ))}
            </div>
            <button type="button" onClick={() => void load()} aria-label="Refresh" className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"><RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /></button>
          </div>
          <ul className="flex-1 divide-y divide-slate-100 overflow-y-auto">
            {staff === null && !error && <li className="p-6 text-center text-sm text-slate-500">Loading…</li>}
            {staff !== null && visibleRows.length === 0 && <li className="p-6 text-center text-sm text-slate-500">{rows.length ? 'Nobody matches this filter.' : 'No field staff to show.'}</li>}
            {visibleRows.map(({ person, headline, fresh }) => {
              const isSelected = person.officerId === selectedId;
              const position = person.position;
              return (
                <li key={person.officerId}>
                  <button type="button" onClick={() => onSelect(isSelected ? null : person.officerId)} aria-pressed={isSelected}
                    className={`block w-full px-3 py-2.5 text-left transition hover:bg-slate-50 ${isSelected ? 'bg-blue-50/60' : ''}`}>
                    <div className="flex items-center gap-2">
                      <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: fresh === 'STALE' || fresh === 'NONE' ? TONE_COLOR.idle : TONE_COLOR[headline.tone] }} aria-hidden="true" />
                      <span className="truncate text-sm font-semibold text-slate-900">{person.officerName}</span>
                      <span className="ml-auto shrink-0 text-[11px] text-slate-500">{position ? ageLabel(position.at, now) : ''}</span>
                    </div>
                    <p className={`mt-1 inline-block rounded-full border px-2 py-0.5 text-[11px] font-medium ${TONE_PILL[headline.tone]}`}>{headline.text}</p>
                    {person.today ? (
                      <p className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-slate-600">
                        <span><strong className="text-slate-900">{km(person.today.km)}</strong> today</span>
                        <span><strong className="text-slate-900">{person.today.storesVisited}</strong> stores · {formatDuration(person.today.storeSeconds)}</span>
                        {person.today.otherStopSeconds > 0 && <span>{formatDuration(person.today.otherStopSeconds)} other stops</span>}
                      </p>
                    ) : <p className="mt-1.5 text-xs text-slate-500">Nothing recorded today</p>}
                    {position && (
                      <p className="mt-1 flex flex-wrap items-center gap-x-3 text-[11px] text-slate-500">
                        {position.accuracyM != null && <span className={position.accuracyM > 100 ? 'font-medium text-amber-700' : ''}><Crosshair className="mr-0.5 inline h-3 w-3" />±{Math.round(position.accuracyM)} m</span>}
                        {position.battery != null && <span className={position.battery <= 15 ? 'font-medium text-rose-700' : ''}>{position.battery <= 15 && <BatteryLow className="mr-0.5 inline h-3 w-3" />}{Math.round(position.battery)}%</span>}
                        <span>{position.source === 'owntracks' || position.source === 'traccar' || position.source === 'app' ? 'Phone app' : position.source === 'browser' ? 'Browser only' : ''}</span>
                      </p>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>

        {/* Map */}
        <div className="space-y-2">
          <div ref={shell} role="region" aria-label={fullscreen ? 'Full-screen map' : 'Map and filters'} className={fullscreen ? 'fixed inset-0 z-[1200] flex flex-col gap-2 bg-slate-100 p-2 sm:p-3' : 'space-y-2'}>
            {fullscreen && (
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-slate-900">Live map</h2>
                <div className="flex items-center gap-2">
                  <button type="button" onClick={() => setFiltersOpen((open) => !open)} aria-expanded={filtersOpen} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700">
                    <FilterIcon className="h-3.5 w-3.5" />Filters{filtered ? ' (on)' : ''}
                  </button>
                  <button type="button" onClick={leaveFullscreen} className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white"><Minimize2 className="h-3.5 w-3.5" />Exit full screen</button>
                </div>
              </div>
            )}
            {(!fullscreen || filtersOpen) && (
              <div className={fullscreen ? 'max-h-[40vh] overflow-y-auto' : ''}>
                <MapFilterBar filter={mapFilter} onChange={changeFilter} counts={chipCounts} riders={beatRiders} accounts={accounts} shown={shownPlaces.length} total={places.length}
                  unpinned={unpinned} filtered={filtered} onReset={resetFilter} compact={fullscreen} />
              </div>
            )}
            <div className={fullscreen ? 'relative min-h-0 flex-1' : 'relative'}>
              <TrackMap markers={markers} circles={circles} lines={layers.lines} arrows={layers.arrows} stores={mapStores} fitKey={fitKey} fitTo={fitTo} className={fullscreen ? 'h-full' : 'h-[460px] lg:h-[560px]'} framed={!fullscreen} label="Live staff map" />
              <label className="absolute bottom-10 left-3 z-[500] flex items-center gap-1.5 rounded-lg bg-white/95 px-2.5 py-1.5 text-xs font-medium text-slate-700 shadow">
                <input type="checkbox" checked={showStores} onChange={(e) => setShowStores(e.target.checked)} />Show store pins ({shownPlaces.length}{filtered ? ` of ${places.length}` : ''})
              </label>
              {!fullscreen && (
                <button type="button" onClick={enterFullscreen} aria-label="Open the map full screen" title="Full screen" className="absolute right-[10px] top-[56px] z-[500] flex h-[34px] w-[34px] items-center justify-center rounded-md border-2 border-black/20 bg-white text-slate-700 shadow-sm hover:bg-slate-50">
                  <Maximize2 className="h-4 w-4" />
                </button>
              )}
            </div>
            {route && route.officerId === selectedId && route.analysis.trips.length > 0 && (
              <RouteStyleBar trips={route.analysis.trips} style={routeStyle} onStyle={setRouteStyle} focus={focusTrip} onFocus={setFocusTrip} summary={layers.summary} />
            )}
            {legendKinds.length > 0 && <div className={fullscreen ? 'rounded-xl bg-white/90 px-3 py-1.5' : ''}><MapLegend kinds={legendKinds} /></div>}
          </div>

          {selected ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">{selected.person.officerName}</h3>
                  <p className="text-xs text-slate-500">{selected.headline.text}{selected.person.position ? ` · seen ${ageLabel(selected.person.position.at, now)}` : ''}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {canEdit && (
                    <label className="text-xs text-slate-600">Duty{' '}
                      <select value={selected.person.dutyStatus} onChange={(e) => onDutyChange(selected.person.officerId, e.target.value as DutyStatus)} className="rounded-lg border border-slate-300 px-2 py-1 text-xs">
                        {(Object.keys(DUTY_LABEL) as DutyStatus[]).map((duty) => <option key={duty} value={duty}>{DUTY_LABEL[duty]}</option>)}
                      </select>
                    </label>
                  )}
                  {places.length > 0 && mapFilter.officerId !== selected.person.officerId && (
                    <button type="button" onClick={() => setMapFilter({ ...mapFilter, officerId: selected.person.officerId, day: 'ANY' })} className="btn btn-secondary text-xs"><RouteIcon className="h-3.5 w-3.5" />Show only their beat</button>
                  )}
                  <button type="button" onClick={() => onOpenDay(selected.person.officerId, today)} className="btn btn-primary text-xs"><CalendarSearch className="h-3.5 w-3.5" />Full day report</button>
                </div>
              </div>
              {!selected.person.position && (
                <p className="mt-2 flex items-start gap-2 rounded-lg bg-amber-50 p-2.5 text-xs text-amber-900"><Smartphone className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>This phone has not reported. Ask {selected.person.officerName.split(' ')[0]} to open <strong>Profile → GPS sharing → Keep tracking when the phone is locked</strong> and follow the three steps.{onSetupPhone ? <> <button type="button" className="font-semibold underline" onClick={onSetupPhone}>Set up my own phone</button></> : null}</span></p>
              )}
              {selected.person.now.kind === 'NO_SIGNAL' && (
                <p className="mt-2 flex items-start gap-2 rounded-lg bg-amber-50 p-2.5 text-xs text-amber-900"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /><span>No position for a while. The phone may be off, out of coverage, or the tracking app was closed or battery-restricted.</span></p>
              )}
              {route && route.officerId === selected.person.officerId && route.analysis.stops.length > 0 && (
                <ol className="mt-3 grid gap-1.5 sm:grid-cols-2">
                  {route.analysis.stops.map((stop) => (
                    <li key={stop.index} className="flex items-center gap-2 rounded-lg bg-slate-50 px-2.5 py-1.5 text-xs">
                      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-slate-700 text-[10px] font-bold text-white">{stop.index + 1}</span>
                      <span className="min-w-0 flex-1 truncate font-medium text-slate-800">{stop.place?.name || 'Other stop'}</span>
                      <span className="shrink-0 text-slate-500">{stop.ongoing ? 'now · ' : ''}{formatDuration(stop.seconds)}</span>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          ) : (
            <p className="text-xs text-slate-500">Choose a person, on the list or the map, to see where they have been today.</p>
          )}
        </div>
      </div>
    </div>
  );
}
