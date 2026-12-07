'use client';

import React from 'react';
import { Check, Gift, Wallet } from 'lucide-react';
import NumberInput from '@/components/common/NumberInput';
import type { CollaborationType } from '@/lib/types';
import { COLLABORATION_HELP, COLLABORATION_LABEL } from '@/lib/marketing';

const OPTIONS: { type: CollaborationType; icon: typeof Gift }[] = [{ type: 'PR', icon: Gift }, { type: 'PAID', icon: Wallet }];

/**
 * PR package (products only, free content) or Paid content (products and a fee). Used when a send is
 * recorded and when an earlier send is marked. The amount box shows only for Paid.
 */
export default function CollaborationTypeField({ idPrefix, label, type, fee, onType, onFee, error, feeError, paidDisabledNote }: {
  idPrefix: string;
  label: React.ReactNode;
  type: CollaborationType | '';
  fee: string;
  onType: (type: CollaborationType) => void;
  onFee: (fee: string) => void;
  error?: string;
  feeError?: string;
  /** When set, Paid cannot be chosen and this is why (a role without money cannot record or see an amount). */
  paidDisabledNote?: string;
}) {
  return (
    <section>
      <span id={`${idPrefix}-label`} className="mb-1.5 block font-bold text-slate-700">{label}</span>
      <div role="radiogroup" aria-labelledby={`${idPrefix}-label`} className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {OPTIONS.map(({ type: option, icon: Icon }) => {
          const on = type === option;
          const disabled = option === 'PAID' && !!paidDisabledNote;
          return (
            <button key={option} type="button" role="radio" aria-checked={on} disabled={disabled} onClick={() => onType(option)}
              className={`flex items-start gap-2.5 rounded-xl border p-3 text-left transition disabled:cursor-not-allowed disabled:opacity-50 ${on ? 'border-purple-500 bg-purple-50 ring-2 ring-purple-100' : 'border-slate-200 bg-white hover:border-purple-300'}`}>
              <span className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${on ? 'bg-purple-600 text-white' : 'bg-slate-100 text-slate-500'}`}>{on ? <Check className="h-3.5 w-3.5" /> : <Icon className="h-3.5 w-3.5" />}</span>
              <span className="min-w-0">
                <span className="block font-bold text-slate-900">{COLLABORATION_LABEL[option]}</span>
                <span className="block text-[11px] leading-snug text-slate-500">{COLLABORATION_HELP[option]}</span>
              </span>
            </button>
          );
        })}
      </div>
      {paidDisabledNote && <p className="mt-1 text-[11px] text-slate-500">{paidDisabledNote}</p>}
      {error && <p className="mt-1 text-[11px] font-medium text-rose-600" role="alert">{error}</p>}
      {type === 'PAID' && (
        <div className="mt-2.5 max-w-xs">
          <label htmlFor={`${idPrefix}-fee`} className="mb-1 block font-bold text-slate-700">Amount paid (NPR) <span className="text-rose-600">*</span></label>
          <NumberInput id={`${idPrefix}-fee`} type="number" min={1} step="any" value={fee} onChange={(event) => onFee(event.target.value)} placeholder="For example 5000"
            aria-invalid={!!feeError} className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-mono outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100" />
          <p className="mt-1 text-[11px] text-slate-500">What you paid them for the content, on top of the products. Never counted as a sale.</p>
          {feeError && <p className="mt-0.5 text-[11px] font-medium text-rose-600" role="alert">{feeError}</p>}
        </div>
      )}
    </section>
  );
}
