'use client';

import React from 'react';
import Money from '@/components/common/Money';
import type { MarketingSend } from '@/lib/types';
import { COLLABORATION_LABEL } from '@/lib/marketing';

const STYLE = {
  PR: 'border-sky-200 bg-sky-50 text-sky-800',
  PAID: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  NONE: 'border-dashed border-slate-300 bg-white text-slate-500',
} as const;

/** PR package, Paid content (with the fee, hidden for roles without money), or "Not marked" for older sends. */
export default function CollaborationBadge({ send, showFee = true }: { send: Pick<MarketingSend, 'collaborationType' | 'creatorFee'>; showFee?: boolean }) {
  const type = send.collaborationType;
  return (
    <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-bold ${STYLE[type ?? 'NONE']}`}
      title={type ? undefined : 'Recorded before PR and Paid were tracked. Open the influencer to mark it.'}>
      {type ? COLLABORATION_LABEL[type] : 'Not marked'}
      {type === 'PAID' && showFee && <><span aria-hidden>·</span><Money>{(send.creatorFee ?? 0).toLocaleString('en-IN')}</Money></>}
    </span>
  );
}
