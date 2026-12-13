'use client';

import StoredPhoto from '@/components/common/StoredPhoto';
import { DELIVERY_PHOTO_LIMIT } from '@/lib/dispatch-photos';
import Portal from '@/components/common/Portal';
import React, { useState, useEffect } from 'react';
import { capturePhoto } from '@/lib/photo-capture';
import {
  MapPin,
  MapPinOff,
  Clock,
  CheckCircle,
  X,
  Camera,
  Layers,
  CreditCard,
  ShoppingBag,
  LogOut,
  Lightbulb,
  Upload,
} from 'lucide-react';
import { BeatItem, Dispatch } from '@/lib/types';
import { Truck } from 'lucide-react';
import CameraCapture from '@/components/common/CameraCapture';
import Money from '@/components/common/Money';
import { dispatchStatus, dispatchUnits } from '@/lib/dispatch-flow';
import { db } from '@/lib/db/db-service';

interface CheckInFlowProps {
  showCheckInModal: boolean;
  showCheckInOverlay: boolean;
  showStoreActionDashboard: boolean;
  targetBeat: BeatItem | null;
  calculatedDistance: number;
  /** False when the store has no pinned location: no distance check, the check-in place is still recorded. */
  storePinned?: boolean;
  /** The rider may save this spot as the store's location (the store has none and they are allowed to set it). */
  canSetStoreLocation?: boolean;
  /** Their answer to "save this spot as the store's location?". */
  saveStoreLocation?: boolean;
  onSaveStoreLocationChange?: (save: boolean) => void;
  gpsReady: boolean;
  gpsMessage: string;
  overrideReason: string;
  setOverrideReason: (r: string) => void;
  completedActions: Set<string>;
  onConfirmArrival: (photoUrl?: string) => void;
  onDismissCheckIn: () => void;
  onOpenAction: (action: any) => void;
  /** Actions with numbers or photos typed in but not saved yet (kept until Save or check-out). */
  draftActions?: ReadonlySet<string>;
  onConcludeStoreVisit: () => void;
  /** Orders to deliver at this stop. */
  deliveries?: Dispatch[];
  onDeliver?: (dispatchId: string, photoUrls?: string[]) => void;
  /** How precise the current reading is, in metres. */
  gpsAccuracy?: number;
  /** Ask the device for the location again. */
  onRetryGps?: () => void;
  /** Close the stop screen without checking out; the stop shows "Continue". */
  onMinimize?: () => void;
  /** The rider could not hand an order over. */
  onNotDelivered?: (dispatchId: string, reason: string) => void;
}

export default function CheckInFlow({
  showCheckInModal,
  showStoreActionDashboard,
  targetBeat,
  calculatedDistance, storePinned = true, canSetStoreLocation = false, saveStoreLocation = true, onSaveStoreLocationChange, gpsReady, gpsMessage, overrideReason, setOverrideReason,
  completedActions,
  onConfirmArrival,
  onDismissCheckIn,
  onOpenAction,
  draftActions,
  onConcludeStoreVisit,
  deliveries = [],
  onDeliver,
  gpsAccuracy,
  onRetryGps,
  onMinimize,
  onNotDelivered,
}: CheckInFlowProps) {
  // Orders the rider says were not handed over at this stop, with the reason.
  const [notDelivered, setNotDelivered] = useState<Record<string, string>>({});
  const [askAtCheckout, setAskAtCheckout] = useState(false);
  const [challans, setChallans] = useState<Record<string, string[]>>({});
  const [photoUrl, setPhotoUrl] = useState<string>('');
  const [savingPhoto, setSavingPhoto] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState<number>(0);
  const photoRequired = db.getRequireStorePhotoAtCheckIn();

  // Reset photo on modal open
  useEffect(() => {
    if (showCheckInModal) {
      setPhotoUrl('');
    }
  }, [showCheckInModal]);

  // Live timer counting up when store workspace is active
  useEffect(() => {
    if (!showStoreActionDashboard || !targetBeat) {
      setElapsedSeconds(0);
      return;
    }

    // Determine start timestamp
    const startTime = targetBeat.checkedInAt
      ? new Date(targetBeat.checkedInAt).getTime()
      : Date.now();

    const interval = setInterval(() => {
      const diffSec = Math.max(0, Math.floor((Date.now() - startTime) / 1000));
      setElapsedSeconds(diffSec);
    }, 1000);

    return () => clearInterval(interval);
  }, [showStoreActionDashboard, targetBeat]);

  if (!targetBeat) return null;

  const formatTimer = (seconds: number) => {
    const m = Math.floor(seconds / 60);
    const s = seconds % 60;
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  };

  const handlePhotoCapture = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setSavingPhoto(true);
    void capturePhoto(file, 'beat_plans', setPhotoUrl, { store: targetBeat?.storeName }).finally(() => setSavingPhoto(false));
  };

  // Check-in only records a genuine device position.
  if (showCheckInModal) {
    // Only ask for a reason when the reading is certainly beyond the store, allowing for its precision.
    const certainlyAway = storePinned && calculatedDistance - Math.min(gpsAccuracy || 0, 500) > 150;
    const canCheckIn = !savingPhoto && gpsReady && (!photoRequired || Boolean(photoUrl)) && (!certainlyAway || Boolean(overrideReason.trim()));

    return (
      <Portal><div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/60 backdrop-blur-xs p-0 sm:p-4">
        <div className="w-full max-w-md bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl overflow-hidden animate-in slide-in-from-bottom sm:zoom-in-95 duration-200">
          <div className="p-6 space-y-4">
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-3">
                <div className="p-3 rounded-2xl bg-blue-50 text-blue-600">
                  <MapPin className="w-6 h-6" />
                </div>
                <div>
                  <h3 className="text-lg font-bold text-slate-900">{targetBeat.visitType === 'DELIVERY' ? 'Check in to deliver' : 'Check in at store'}</h3>
                  <p className="text-xs text-slate-500 font-medium">{targetBeat.storeName}</p>
                </div>
              </div>
              <button
                onClick={onDismissCheckIn}
                className="p-1.5 text-slate-500 hover:text-slate-600 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {!storePinned && canSetStoreLocation && (
              <fieldset className="space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950">
                <legend className="sr-only">Save this store&apos;s location</legend>
                <p className="flex items-center gap-1.5 text-sm font-bold"><MapPinOff className="h-4 w-4" aria-hidden="true" />{targetBeat.storeName} has no saved location</p>
                <p>Are you at the store now? Save this spot as its location, so the next visit gets a distance check and everyone can use Navigate.</p>
                <label className={`flex cursor-pointer items-start gap-2 rounded-lg border p-2.5 ${saveStoreLocation ? 'border-amber-500 bg-white' : 'border-amber-200 bg-amber-50'}`}>
                  <input type="radio" name="save-store-location" checked={saveStoreLocation} onChange={() => onSaveStoreLocationChange?.(true)} className="mt-0.5" />
                  <span><span className="block font-semibold">Yes, I&apos;m at the store. Save my location as the store&apos;s location.</span>
                    <span className="mt-0.5 block text-[11px] text-slate-700">
                      {!gpsReady ? 'Waiting for your location…' : gpsAccuracy !== undefined && gpsAccuracy > 100
                        ? `Your reading is only rough (about ${Math.round(gpsAccuracy)} m), too rough to save. Step outside or wait for a better one. If it stays rough, check in without saving.`
                        : `Will save this spot${gpsAccuracy !== undefined ? ` (about ${Math.round(gpsAccuracy)} m accurate)` : ''} when you check in.`}
                    </span></span>
                </label>
                <label className={`flex cursor-pointer items-start gap-2 rounded-lg border p-2.5 ${!saveStoreLocation ? 'border-amber-500 bg-white' : 'border-amber-200 bg-amber-50'}`}>
                  <input type="radio" name="save-store-location" checked={!saveStoreLocation} onChange={() => onSaveStoreLocationChange?.(false)} className="mt-0.5" />
                  <span className="font-semibold">Not now. Check in without saving a location.</span>
                </label>
              </fieldset>
            )}

            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-1">
              <div className="text-xs font-semibold text-slate-700">
                {targetBeat.address || 'Kathmandu Beat Route'}
              </div>
              <div className="text-[11px] text-slate-500">
                {targetBeat.visitType === 'DELIVERY' ? `Delivery stop: ${deliveries.length} ${deliveries.length === 1 ? 'order' : 'orders'} to hand over. No shelf count needed.` : 'Tap Check In to begin shelf audits, stock counting, and booking orders.'}
              </div>
            </div>

            <div role="status" className={`rounded-xl p-3 text-xs ${gpsReady ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-900'}`}>
              {gpsMessage}{gpsReady ? (storePinned ? ` · about ${calculatedDistance} m from the store` : canSetStoreLocation ? ' · No distance check yet, because the store has no saved location.' : ' · This store has no pinned location, so there is no distance check. Your check-in location is saved.') : ''}
              {!gpsReady && onRetryGps && <button type="button" onClick={onRetryGps} className="mt-2 block rounded-lg border border-amber-300 bg-white px-3 py-1.5 font-bold text-amber-900 hover:bg-amber-100">Try again</button>}
            </div>
            {gpsReady && certainlyAway && <label className="block text-xs font-semibold text-slate-700">You are more than 150 m from the store. Say why you are checking in from here.<textarea value={overrideReason} onChange={event => setOverrideReason(event.target.value)} className="mt-1 block w-full rounded-xl border p-2" required maxLength={500} /></label>}
            {/* Section 10: Mandatory Entrance Photo if configured */}
            {photoRequired && (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                    <Camera className="w-4 h-4 text-blue-600" />
                    <span>Store entrance photo</span>
                    <span className="text-rose-600 font-bold">*Required</span>
                  </label>
                  {photoUrl && (
                    <span className="text-[11px] font-bold text-emerald-600 flex items-center gap-1">
                      <CheckCircle className="w-3.5 h-3.5" /> Captured
                    </span>
                  )}
                </div>

                {photoUrl ? (
                  <div className="relative rounded-xl overflow-hidden border border-emerald-300 h-36 bg-slate-900">
                    <StoredPhoto src={photoUrl} alt="Store Entrance" imgClassName="w-full h-full object-cover" />
                    <label className="absolute bottom-2 right-2 px-3 py-1.5 rounded-lg bg-slate-900/80 text-white text-xs font-semibold cursor-pointer hover:bg-slate-900 transition flex items-center gap-1.5">
                      <Camera className="w-3.5 h-3.5" /> Retake
                      <input
                        type="file"
                        accept="image/*"
                        capture="environment"
                        onChange={handlePhotoCapture}
                        className="hidden"
                      />
                    </label>
                  </div>
                ) : (
                  <label className="flex flex-col items-center justify-center border-2 border-dashed border-blue-300 rounded-2xl p-6 bg-blue-50/50 hover:bg-blue-50 cursor-pointer transition">
                    <div className="w-12 h-12 rounded-full bg-blue-600 text-white flex items-center justify-center mb-2 shadow-sm">
                      <Camera className="w-6 h-6" />
                    </div>
                    <span className="text-xs font-bold text-blue-700">{savingPhoto ? 'Saving photo…' : 'Take Store Photo'}</span>
                    <span className="text-[11px] text-slate-500 mt-0.5">
                      Snap storefront before checking in
                    </span>
                    <input
                      type="file"
                      accept="image/*"
                      capture="environment"
                      disabled={savingPhoto}
                      onChange={handlePhotoCapture}
                      className="hidden"
                    />
                  </label>
                )}
              </div>
            )}
          </div>

          {/* Section 5: Big 56px Check In Button */}
          <div className="p-4 bg-slate-50 border-t border-slate-200 flex items-center gap-3">
            <button
              type="button"
              onClick={onDismissCheckIn}
              className="px-5 h-14 rounded-lg border border-slate-300 bg-white font-semibold text-slate-700 hover:bg-slate-50 text-sm transition"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!canCheckIn}
              onClick={() => onConfirmArrival(photoUrl || undefined)}
              className="flex-1 h-14 rounded-2xl bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white font-bold text-base shadow-sm transition flex items-center justify-center gap-2"
            >
              <MapPin className="w-5 h-5" />
              <span>Check in</span>
            </button>
          </div>
        </div>
      </div></Portal>
    );
  }

  // A stop already checked out is a record: it opens as a summary, never checked out again.
  if (showStoreActionDashboard && targetBeat.checkedOutAt) {
    const clock = (iso?: string) => iso ? new Date(iso).toLocaleTimeString('en-GB', { timeZone: 'Asia/Kathmandu', hour: 'numeric', minute: '2-digit' }) : '–';
    const minutes = targetBeat.checkedInAt ? Math.max(0, Math.round((Date.parse(targetBeat.checkedOutAt) - Date.parse(targetBeat.checkedInAt)) / 60000)) : null;
    return (
      <Portal><div className="fixed inset-0 z-40 flex items-end justify-center bg-slate-900/60 p-0 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label={`Visit to ${targetBeat.storeName}`} onClick={onMinimize}>
        <div className="w-full max-w-md space-y-3 rounded-t-3xl bg-white p-5 text-sm shadow-2xl sm:rounded-2xl" onClick={(e) => e.stopPropagation()}>
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-[11px] font-bold text-emerald-700">Visit finished</p>
              <h3 className="text-base font-bold text-slate-900">{targetBeat.storeName}</h3>
            </div>
            <button type="button" onClick={onMinimize} aria-label="Close" className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"><X className="h-5 w-5" /></button>
          </div>
          <p className="rounded-xl bg-slate-50 p-3 text-xs text-slate-700">Checked in {clock(targetBeat.checkedInAt)} · checked out {clock(targetBeat.checkedOutAt)}{minutes !== null ? ` · ${minutes} min in the store` : ''}</p>
          {deliveries.length > 0 && (
            <ul className="space-y-1 text-xs">
              {deliveries.map((d) => <li key={d.id} className="flex justify-between gap-2"><span className="font-mono font-semibold">{d.dispatchNumber || 'Order'}</span><span className={dispatchStatus(d) === 'DELIVERED' ? 'font-semibold text-emerald-700' : 'font-semibold text-amber-800'}>{dispatchStatus(d) === 'DELIVERED' ? 'Delivered' : 'Not delivered here'}</span></li>)}
            </ul>
          )}
          <p className="text-[11px] text-slate-500">To visit this store again today, ask your manager to add it as a new stop.</p>
          <button type="button" onClick={onMinimize} className="h-11 w-full rounded-xl bg-slate-900 font-bold text-white">Close</button>
        </div>
      </div></Portal>
    );
  }

  // 2. Full-Screen In-Store Operational Workspace (Section 5 & 12)
  if (showStoreActionDashboard) {
    const deliveryOnly = targetBeat.visitType === 'DELIVERY';
    const salesActions = [
      {
        id: 'STOCK_COUNT',
        title: 'Shelf stock count',
        desc: 'Audit stock across your saved product catalogue',
        icon: Layers,
        color: 'text-purple-600 bg-purple-50',
      },
      {
        id: 'SHELF_PHOTOS',
        title: 'Shelf before & after photos',
        desc: 'Capture merchandising compliance & placement evidence',
        icon: Camera,
        color: 'text-blue-600 bg-blue-50',
      },
      {
        id: 'SECONDARY_ORDER',
        title: 'Book secondary order',
        desc: 'Take replenishment order with live store margins',
        icon: ShoppingBag,
        color: 'text-emerald-600 bg-emerald-50',
      },
      {
        id: 'COLLECT_CHEQUE',
        title: 'Collect cheque',
        desc: 'Record physical bank payment & photograph',
        icon: CreditCard,
        color: 'text-amber-600 bg-amber-50',
      },
    ];
    // A delivery stop is only about handing over the order (and taking payment if the store pays on delivery).
    const actions = deliveryOnly ? salesActions.filter((act) => act.id === 'COLLECT_CHEQUE').map((act) => ({ ...act, desc: 'If the store pays by cheque on delivery' })) : salesActions;
    const openDeliveries = deliveries.filter((d) => !['DELIVERED', 'CANCELLED'].includes(dispatchStatus(d)));

    return (
      <Portal><div className="fixed inset-0 z-40 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-0 sm:p-4">
        <div className="w-full max-w-2xl max-h-[92vh] bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl flex flex-col overflow-hidden animate-in slide-in-from-bottom duration-300">
          {/* Active Store Workspace Header with Live Timer (Section 5) */}
          <div className="bg-slate-900 text-white px-5 sm:px-6 py-4 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-3 h-3 rounded-full bg-emerald-500" />
              <div>
                <div className="flex items-center gap-2">
                  <span className={`text-[11px] font-bold ${deliveryOnly ? 'text-violet-300' : 'text-emerald-400'}`}>
                    {deliveryOnly ? 'Delivery stop' : deliveries.length ? 'Store visit + delivery' : 'In-store session'}
                  </span>
                  <span className="text-xs font-mono font-bold text-amber-300 bg-slate-800 px-2 py-0.5 rounded-full flex items-center gap-1">
                    <Clock className="w-3 h-3" />
                    ⏱ Time at store: {formatTimer(elapsedSeconds)}
                  </span>
                </div>
                <h3 className="text-base font-bold text-white mt-0.5">{targetBeat.storeName}</h3>
              </div>
            </div>

            {/* Quick close / minimize */}
            <button
              type="button"
              onClick={onMinimize || onDismissCheckIn}
              className="p-1.5 text-slate-300 hover:text-white rounded-lg transition"
              title="Close for now. You stay checked in; tap Continue on the stop to come back."
              aria-label="Close for now, stay checked in"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Action Grid */}
          <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-4">
            {deliveries.length > 0 && (
              <section aria-label="Orders to deliver" className="space-y-2">
                <h4 className="flex items-center gap-1.5 text-xs font-bold text-slate-900"><Truck className="h-4 w-4 text-violet-600" /> Orders to deliver ({openDeliveries.length} left)</h4>
                {deliveries.map((d) => {
                  const done = dispatchStatus(d) === 'DELIVERED';
                  const amount = d.amountDue ?? d.totalAmount;
                  return (
                    <div key={d.id} className={`rounded-xl border p-3 ${done ? 'border-emerald-300 bg-emerald-50/50' : 'border-violet-200 bg-violet-50/40'}`}>
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-slate-900"><span className="font-mono">{d.dispatchNumber || d.orderNumber || 'Order'}</span>{done && <span className="ml-1.5 text-emerald-700">Delivered ✓</span>}</p>
                          <p className="text-[11px] text-slate-600">{d.items.length} {d.items.length === 1 ? 'product' : 'products'} · {dispatchUnits(d).toLocaleString()} units{amount ? <> · <Money>{Math.round(amount).toLocaleString()}</Money></> : null}{d.paymentTerms ? ` · ${d.paymentTerms}` : ''}</p>
                          <details className="mt-1 text-[11px] text-slate-600"><summary className="cursor-pointer font-semibold text-slate-700">What is in it</summary>
                            <ul className="mt-1 space-y-0.5">{d.items.map((item) => <li key={item.productId}>{item.productName}: <strong>{item.quantity}</strong></li>)}</ul>
                          </details>
                        </div>
                        {!done && onDeliver && (
                          <button type="button" onClick={() => onDeliver(d.id, challans[d.id])} className="shrink-0 rounded-lg bg-violet-600 px-3 py-2 text-xs font-bold text-white hover:bg-violet-700">Mark delivered</button>
                        )}
                      </div>
                      {!done && (
                        <div className="mt-2">
                          <CameraCapture folder="dispatches" store={targetBeat?.storeName} label="Signed challan" sublabel={`Optional. Photo of the challan the store signed. Up to ${DELIVERY_PHOTO_LIMIT} photos.`} maxFiles={DELIVERY_PHOTO_LIMIT}
                            existingUrls={challans[d.id] || []} onRemoveExisting={(index) => setChallans((c) => ({ ...c, [d.id]: (c[d.id] || []).filter((_, i) => i !== index) }))}
                            onUpload={(results) => setChallans((c) => ({ ...c, [d.id]: [...(c[d.id] || []), ...results.map((r) => r.url).filter(Boolean)].slice(0, DELIVERY_PHOTO_LIMIT) }))} />
                        </div>
                      )}
                    </div>
                  );
                })}
              </section>
            )}

            <div className="text-xs text-slate-500 font-medium">
              {deliveryOnly ? 'Hand over the order, then check out. Collect a cheque only if the store pays now.' : 'Record the actions relevant to this visit before checking out.'}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {actions.map((act) => {
                const Icon = act.icon;
                const isCompleted = completedActions.has(act.id);

                return (
                  <button
                    key={act.id}
                    onClick={() => onOpenAction(act.id)}
                    className={`p-4 rounded-xl border text-left transition flex items-start justify-between gap-3 min-h-[72px] ${
                      isCompleted
                        ? 'bg-emerald-50/50 border-emerald-300 ring-1 ring-emerald-300'
                        : 'bg-white border-slate-200 hover:border-blue-400 hover:shadow-xs'
                    }`}
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      <div className={`p-2.5 rounded-xl shrink-0 ${act.color}`}>
                        <Icon className="w-5 h-5" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                          <span>{act.title}</span>
                          {isCompleted && (
                            <CheckCircle className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                          )}
                          {draftActions?.has(act.id) && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800">Not saved yet</span>}
                        </div>
                        <p className="text-[11px] text-slate-500 mt-0.5 line-clamp-2">
                          {act.desc}
                        </p>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {askAtCheckout && openDeliveries.some((d) => !notDelivered[d.id]?.trim()) && (
            <div role="alertdialog" aria-label="Before you check out" className="space-y-2 border-t border-amber-200 bg-amber-50 px-4 py-3 text-xs">
              <p className="font-bold text-amber-950">Before you check out: did you hand these over?</p>
              {openDeliveries.filter((d) => !notDelivered[d.id]?.trim()).map((d) => (
                <div key={d.id} className="flex flex-col gap-2 rounded-lg bg-white p-2.5 sm:flex-row sm:items-center sm:justify-between">
                  <span className="font-semibold text-slate-900"><span className="font-mono">{d.dispatchNumber || 'Order'}</span> · {d.items.length} {d.items.length === 1 ? 'product' : 'products'}</span>
                  <div className="flex flex-wrap gap-1.5">
                    {onDeliver && <button type="button" onClick={() => onDeliver(d.id, challans[d.id])} className="rounded-lg bg-emerald-600 px-3 py-1.5 font-bold text-white hover:bg-emerald-700">Yes, delivered</button>}
                    <select aria-label={`Why ${d.dispatchNumber || 'this order'} was not delivered`} defaultValue="" onChange={(e) => setNotDelivered((n) => ({ ...n, [d.id]: e.target.value }))} className="rounded-lg border border-slate-300 bg-white px-2 py-1.5">
                      <option value="" disabled>No, not delivered…</option>
                      <option>Store was closed</option>
                      <option>Store refused the order</option>
                      <option>Owner or person in charge not there</option>
                      <option>Payment not ready</option>
                      <option>Wrong or missing products</option>
                      <option>Ran out of time</option>
                    </select>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Section 5: Big 56px Check-Out Button */}
          <div className="p-4 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-3">
            <div className="text-xs text-slate-500 hidden sm:block">
              {deliveryOnly ? `${deliveries.length - openDeliveries.length} of ${deliveries.length} delivered` : `${completedActions.size} of ${actions.length} store actions completed`}
            </div>
            <button
              type="button"
              onClick={() => {
                const unanswered = openDeliveries.filter((d) => !notDelivered[d.id]?.trim());
                if (unanswered.length) { setAskAtCheckout(true); return; }
                for (const d of openDeliveries) onNotDelivered?.(d.id, notDelivered[d.id]);
                setNotDelivered({}); setAskAtCheckout(false);
                onConcludeStoreVisit();
              }}
              className="flex-1 sm:flex-initial sm:px-8 h-14 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-base font-bold shadow-sm transition flex items-center justify-center gap-2"
            >
              <LogOut className="w-5 h-5" />
              <span>Check Out ({formatTimer(elapsedSeconds)})</span>
            </button>
          </div>
        </div>
      </div></Portal>
    );
  }

  return null;
}
