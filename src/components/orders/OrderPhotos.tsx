'use client';

import React, { useState } from 'react';
import { X } from 'lucide-react';
import Portal from '@/components/common/Portal';
import StoredPhoto from '@/components/common/StoredPhoto';
import { db } from '@/lib/db/db-service';
import type { Dispatch, SecondaryOrder } from '@/lib/types';

/** Every photo that belongs to a store order and its delivery, in one place. */
export function orderPhotos(dispatch?: Dispatch | null, order?: SecondaryOrder | null): { label: string; url: string }[] {
  const linkedOrder = order || (dispatch?.orderId ? db.getSecondaryOrders({ allBrands: true }).find((o) => o.id === dispatch.orderId) : undefined);
  const linkedDispatch = dispatch || (order ? db.getDispatches().find((d) => d.orderId === order.id) : undefined);
  const deliveryStop = linkedDispatch ? db.getBeatItems().find((b) => b.dispatchIds?.includes(linkedDispatch.id) && b.checkInPhotoUrl) : undefined;
  return [
    linkedOrder?.orderPhotoUrl && { label: 'Order sheet', url: linkedOrder.orderPhotoUrl },
    linkedOrder?.proFormaUrl && { label: 'Pro-forma', url: linkedOrder.proFormaUrl },
    linkedDispatch?.documentUrl && { label: 'Signed challan', url: linkedDispatch.documentUrl },
    deliveryStop?.checkInPhotoUrl && { label: 'Photo at delivery check-in', url: deliveryStop.checkInPhotoUrl },
  ].filter((p): p is { label: string; url: string } => !!p && /^(https?:|data:|blob:|\/)/.test(p.url));
}

export default function OrderPhotos({ dispatch, order, emptyText }: { dispatch?: Dispatch | null; order?: SecondaryOrder | null; emptyText?: string }) {
  const [open, setOpen] = useState<{ label: string; url: string } | null>(null);
  const photos = orderPhotos(dispatch, order);
  if (!photos.length) return emptyText ? <p className="text-[11px] text-slate-500">{emptyText}</p> : null;
  return (
    <div>
      <p className="mb-1 text-[11px] font-semibold text-slate-600">Photos</p>
      <div className="flex flex-wrap gap-2">
        {photos.map((photo) => (
          <button key={photo.label + photo.url} type="button" onClick={() => setOpen(photo)} className="group w-24 text-left" aria-label={`Open ${photo.label}`}>
            <span className="block h-20 w-24 overflow-hidden rounded-lg border border-slate-200 bg-slate-100 group-hover:border-blue-400"><StoredPhoto src={photo.url} alt={photo.label} /></span>
            <span className="mt-0.5 block truncate text-[11px] text-slate-600">{photo.label}</span>
          </button>
        ))}
      </div>
      {open && (
        <Portal><div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 p-4" role="dialog" aria-modal="true" aria-label={open.label} onClick={() => setOpen(null)}>
          <div className="relative w-full max-w-3xl rounded-2xl bg-white p-2" onClick={(e) => e.stopPropagation()}>
            <button type="button" onClick={() => setOpen(null)} aria-label="Close" className="absolute right-3 top-3 z-10 rounded-full bg-slate-900/70 p-1.5 text-white hover:bg-slate-900"><X className="h-5 w-5" /></button>
            <p className="px-2 pb-2 text-sm font-semibold text-slate-900">{open.label}</p>
            <div className="max-h-[80vh] overflow-hidden rounded-xl"><StoredPhoto src={open.url} alt={open.label} imgClassName="mx-auto max-h-[78vh] w-auto max-w-full object-contain" /></div>
          </div>
        </div></Portal>
      )}
    </div>
  );
}
