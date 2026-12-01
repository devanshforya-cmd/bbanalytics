'use client';

import React from 'react';
import { X } from 'lucide-react';
import NumberInput from '@/components/common/NumberInput';
import SearchSelect, { type SearchOption } from '@/components/common/SearchSelect';

export type DispatchLine = { productId: string; cartons: number; units: number; /** Units per carton for this dispatch, when it differs from the product's usual size. */ cartonSize?: number };

interface Props {
  index: number;
  line: DispatchLine;
  /** Products that can still be picked on this line. */
  options: SearchOption[];
  /** The product's usual carton size (0 when it has none) and the size in force on this line. */
  usual: number;
  size: number;
  totalUnits: number;
  /** Price per unit for this store; 0 when unknown. */
  unitPrice: number;
  showMoney: boolean;
  onProduct: (productId: string) => void;
  onCartonSize: (typed: string) => void;
  onCartons: (typed: string) => void;
  onUnits: (typed: string) => void;
  onRemove: () => void;
}

/**
 * One product line of a new dispatch order.
 *
 * On a phone the product picker gets a full-width row of its own, with Per carton, Cartons, Units
 * and the remove button together on the row below. Only from `sm` up do all five share one row.
 * (The old single row left the product picker about 50 px wide on a 360 px screen, so it could not
 * be tapped or typed into and only the number boxes worked.)
 */
export default function DispatchLineRow({ index, line, options, usual, size, totalUnits, unitPrice, showMoney, onProduct, onCartonSize, onCartons, onUnits, onRemove }: Props) {
  return (
    <li className="grid grid-cols-[repeat(3,minmax(0,1fr))_32px] items-end gap-2 rounded-xl border border-slate-200 p-2 sm:grid-cols-[minmax(0,1fr)_64px_64px_64px_32px]">
      <SearchSelect className="col-span-4 sm:col-span-1" label={`Product ${index + 1}`} options={options} value={line.productId} onChange={onProduct} placeholder="Search product or short name" />
      <label className="block min-w-0 text-[11px] font-semibold text-slate-600">Per carton
        <NumberInput type="number" min={1} max={1000} disabled={!line.productId} value={size || ''} placeholder="—" title={usual ? `Usually ${usual} per carton` : 'No carton size on the product'}
          onChange={(e) => onCartonSize(e.target.value)}
          className={`mt-1 w-full rounded-lg border px-2 py-2 text-center font-semibold disabled:bg-slate-50 ${line.cartonSize ? 'border-amber-400 text-amber-800' : 'border-slate-300'}`} />
      </label>
      <label className="block min-w-0 text-[11px] font-semibold text-slate-600">Cartons
        <NumberInput type="number" min={0} disabled={!size} value={line.cartons || ''} title={size ? `${size} units per carton` : 'No carton size set'} onChange={(e) => onCartons(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-2 text-center font-semibold disabled:bg-slate-50" />
      </label>
      <label className="block min-w-0 text-[11px] font-semibold text-slate-600">Units
        <NumberInput type="number" min={0} value={line.units || ''} onChange={(e) => onUnits(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-2 text-center font-semibold" />
      </label>
      <button type="button" aria-label={`Remove product ${index + 1}`} onClick={onRemove} className="mb-1.5 rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"><X className="h-4 w-4" /></button>
      {totalUnits > 0 && <span className="col-span-full text-right text-[11px] text-slate-600">{totalUnits} units{showMoney && unitPrice ? ` × ${unitPrice} = NPR ${(totalUnits * unitPrice).toLocaleString()}` : ''}</span>}
    </li>
  );
}
