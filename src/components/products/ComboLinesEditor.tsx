'use client';

import React from 'react';
import { Plus, Trash2 } from 'lucide-react';
import NumberInput from '@/components/common/NumberInput';
import { newComboLine, productsForLine, type ComboLine } from '@/lib/combo-form';
import type { Product } from '@/lib/types';

/** The products of a combo being created: one row each, as many as needed. */
export default function ComboLinesEditor({ lines, onChange, products, brandCode }: { lines: ComboLine[]; onChange: (lines: ComboLine[]) => void; products: Product[]; brandCode: string }) {
  const available = products.filter((product) => product.brandCode === brandCode && product.active !== false);
  return (
    <>
      {lines.map((line, index) => {
        const options = productsForLine(lines, line.id, products, brandCode);
        const change = (patch: Partial<ComboLine>) => onChange(lines.map((entry) => (entry.id === line.id ? { ...entry, ...patch } : entry)));
        return (
          <div key={line.id} className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-2" data-testid="combo-line">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold text-slate-700">Product #{index + 1}{index === 0 ? ' (required)' : ''}:</span>
              {lines.length > 1 && (
                <button
                  type="button"
                  aria-label={`Remove product ${index + 1}`}
                  onClick={() => onChange(lines.filter((entry) => entry.id !== line.id))}
                  className="inline-flex min-h-[36px] items-center gap-1 rounded-lg px-2 text-[11px] font-bold text-rose-700 hover:bg-rose-50"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" /> Remove
                </button>
              )}
            </div>
            <div className="grid grid-cols-3 gap-2">
              <select
                aria-label={`Product ${index + 1}`}
                value={line.productId}
                onChange={(e) => change({ productId: e.target.value })}
                className="col-span-2 px-2.5 py-2 border border-slate-300 rounded-lg text-xs font-medium bg-white"
                required={index === 0}
              >
                <option value="">Select product</option>
                {options.map((product) => (
                  <option key={product.id} value={product.id}>
                    {product.name} (MRP {product.mrp})
                  </option>
                ))}
              </select>
              <NumberInput
                type="number"
                min="1"
                step="1"
                aria-label={`Quantity of product ${index + 1}`}
                value={line.quantity}
                onChange={(e) => change({ quantity: Number(e.target.value) })}
                className="px-2.5 py-2 border border-slate-300 rounded-lg text-xs font-mono text-center font-bold"
                placeholder="Qty"
                required={!!line.productId}
              />
            </div>
          </div>
        );
      })}
      <button
        type="button"
        onClick={() => onChange([...lines, newComboLine()])}
        disabled={available.length <= lines.length}
        className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-slate-300 text-xs font-bold text-blue-700 hover:bg-blue-50 disabled:cursor-not-allowed disabled:text-slate-400 disabled:hover:bg-transparent"
      >
        <Plus className="h-4 w-4" aria-hidden="true" /> Add another product{available.length <= lines.length ? ' (all products in this brand are added)' : ''}
      </button>
    </>
  );
}
