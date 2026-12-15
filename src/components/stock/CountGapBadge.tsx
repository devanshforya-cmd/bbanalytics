import React from 'react';
import { countGap } from '@/lib/stock-count-sheet';

const TONE = {
  FIRST: 'bg-slate-100 text-slate-600',
  MATCH: 'bg-emerald-50 text-emerald-700',
  SHORT: 'bg-rose-50 text-rose-700',
  EXTRA: 'bg-amber-50 text-amber-800',
} as const;

/**
 * The difference between what was counted and what the system said was in stock: "−3 short",
 * "+2 extra", or "matches". `system` null/undefined means nothing was recorded, so the count is the opening stock.
 */
export default function CountGapBadge({ counted, system, compact = false }: { counted: number; system: number | null | undefined; compact?: boolean }) {
  const gap = countGap(counted, system);
  const text = gap.kind === 'FIRST' ? 'Opening stock' : gap.kind === 'MATCH' ? 'Matches' : gap.kind === 'SHORT' ? `−${Math.abs(gap.diff)} short` : `+${gap.diff} extra`;
  const title = gap.kind === 'FIRST' ? 'No stock was recorded before this count, so it sets the opening stock'
    : `Counted ${counted}, the system had ${system}. ${gap.kind === 'SHORT' ? 'Fewer than the system shows.' : gap.kind === 'EXTRA' ? 'More than the system shows.' : 'Same as the system.'}`;
  return <span title={title} className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 font-bold tabular-nums ${compact ? 'text-[10px]' : 'text-[11px]'} ${TONE[gap.kind]}`}>{text}</span>;
}
