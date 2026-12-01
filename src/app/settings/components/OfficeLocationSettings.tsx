'use client';

import React, { useState } from 'react';
import { MapPin, ExternalLink } from 'lucide-react';
import { db } from '@/lib/db/db-service';
import { toast } from '@/components/common/Toast';
import { DEFAULT_OFFICE_RADIUS_M, MAX_OFFICE_RADIUS_M, MIN_OFFICE_RADIUS_M } from '@/lib/attendance';
import type { OfficeLocation } from '@/lib/types';

/** The office position: attendance compares each clock-in and clock-out with it to say "at office" or "away". */
export default function OfficeLocationSettings() {
  const [saved, setSaved] = useState<OfficeLocation | null>(() => db.getOfficeLocation());
  const [lat, setLat] = useState(() => saved?.lat.toString() ?? '');
  const [lng, setLng] = useState(() => saved?.lng.toString() ?? '');
  const [radius, setRadius] = useState(() => String(saved?.radiusMetres ?? DEFAULT_OFFICE_RADIUS_M));
  const [label, setLabel] = useState(() => saved?.label ?? '');
  const [detecting, setDetecting] = useState(false);
  const [accuracy, setAccuracy] = useState<number | null>(null);

  const latNum = Number(lat);
  const lngNum = Number(lng);
  const hasPoint = lat.trim() !== '' && lng.trim() !== '' && Number.isFinite(latNum) && Number.isFinite(lngNum);

  const detect = () => {
    if (!navigator.geolocation) { toast.error('This browser cannot share its location.'); return; }
    setDetecting(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLat(pos.coords.latitude.toFixed(6));
        setLng(pos.coords.longitude.toFixed(6));
        setAccuracy(Math.round(pos.coords.accuracy));
        setDetecting(false);
        toast.success('Position found. Check it on the map, then save.');
      },
      (error) => { setDetecting(false); toast.error(error.code === error.PERMISSION_DENIED ? 'Location is blocked for this site. Allow it in the browser and try again.' : 'Could not get a position. Move near a window and try again.'); },
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 },
    );
  };

  const save = () => {
    try {
      const office = db.setOfficeLocation({ lat: latNum, lng: lngNum, radiusMetres: Number(radius) || DEFAULT_OFFICE_RADIUS_M, ...(label.trim() ? { label: label.trim() } : {}) });
      setSaved(office);
      setRadius(String(office.radiusMetres));
      toast.success('Office location saved. New clock-ins are checked against it.');
    } catch (error) { toast.error(error instanceof Error ? error.message : 'Not saved.'); }
  };

  const changed = !saved || saved.lat !== latNum || saved.lng !== lngNum || saved.radiusMetres !== Number(radius) || (saved.label ?? '') !== label.trim();
  const radiusTight = accuracy !== null && Number(radius) < accuracy * 1.5;

  return (
    <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
      <div className="flex items-center gap-3">
        <div className="rounded-2xl bg-rose-50 p-2.5 text-rose-600"><MapPin className="h-5 w-5" /></div>
        <div>
          <h3 className="text-base font-bold text-slate-900">Office location for attendance</h3>
          <p className="text-xs text-slate-500">Staff who clock in or out inside this circle are marked &quot;at office&quot;; anywhere else is &quot;away&quot;. Stand inside the office and press the button to set it.</p>
        </div>
      </div>

      <div className="flex flex-wrap items-end gap-3 text-xs">
        <label className="font-semibold text-slate-700">Latitude
          <input type="text" inputMode="decimal" value={lat} onChange={(e) => setLat(e.target.value)} placeholder="27.717200" className="mt-1 block w-32 rounded-lg border border-slate-300 px-2 py-1.5 font-mono" />
        </label>
        <label className="font-semibold text-slate-700">Longitude
          <input type="text" inputMode="decimal" value={lng} onChange={(e) => setLng(e.target.value)} placeholder="85.324000" className="mt-1 block w-32 rounded-lg border border-slate-300 px-2 py-1.5 font-mono" />
        </label>
        <label className="font-semibold text-slate-700">Circle radius (metres)
          <input type="number" min={MIN_OFFICE_RADIUS_M} max={MAX_OFFICE_RADIUS_M} value={radius} onChange={(e) => setRadius(e.target.value)} className="mt-1 block w-28 rounded-lg border border-slate-300 px-2 py-1.5" />
        </label>
        <label className="font-semibold text-slate-700">Name <span className="font-normal text-slate-400">(optional)</span>
          <input type="text" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Head office" maxLength={60} className="mt-1 block w-40 rounded-lg border border-slate-300 px-2 py-1.5" />
        </label>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={detect} disabled={detecting} className="btn btn-secondary flex items-center gap-1.5 text-xs">
          <MapPin className="h-3.5 w-3.5" />{detecting ? 'Finding position…' : 'Use my current position'}
        </button>
        <button type="button" onClick={save} disabled={!hasPoint || !changed} className="btn btn-primary text-xs">Save office location</button>
        {hasPoint && (
          <a href={`https://www.google.com/maps?q=${latNum},${lngNum}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 underline">
            Check on map <ExternalLink className="h-3 w-3" />
          </a>
        )}
      </div>

      {accuracy !== null && (
        <p className={`rounded-lg p-2.5 text-[11px] ${radiusTight ? 'bg-amber-50 text-amber-800' : 'bg-slate-50 text-slate-600'}`}>
          This position is accurate to about {accuracy} m.{radiusTight ? ` A radius of ${radius} m is tight for that: phones drift indoors, so people at their desks could show as away. Try ${Math.max(50, Math.ceil(accuracy * 2 / 10) * 10)} m or more.` : ''}
        </p>
      )}

      {saved
        ? <p className="rounded-lg bg-emerald-50 p-2.5 text-[11px] text-emerald-800"><strong>Set:</strong> {saved.label ? `${saved.label}, ` : ''}{saved.lat.toFixed(5)}, {saved.lng.toFixed(5)} within {saved.radiusMetres} m.</p>
        : <p className="rounded-lg bg-amber-50 p-2.5 text-[11px] text-amber-800">No office location yet. Until one is set, every clock-in shows as away from the office.</p>}
    </div>
  );
}
