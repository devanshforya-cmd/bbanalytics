/** Dates on the cheque tracker: which cheques need action today, and the collected-date filter. */
import type { Cheque } from './types';

/** Settled cheques need nothing more. */
const SETTLED = new Set<Cheque['status']>(['CASHED', 'BOUNCED', 'LOST']);

/** The day a cheque can go to the bank: its agreed cash date, or the new date when it was delayed. */
export const chequeActionDate = (cheque: Cheque) => (cheque.status === 'DELAYED' && cheque.newExpectedDate ? cheque.newExpectedDate : cheque.cashDateAd || '').slice(0, 10);

const addDays = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);

export type Urgency = 'OVERDUE' | 'TODAY' | 'SOON';

/**
 * Unsettled cheques whose bank day has passed, is today, or comes within `soonDays`,
 * most urgent first (oldest date, then the largest amount).
 */
export function urgentCheques(cheques: Cheque[], today: string, soonDays = 2): { cheque: Cheque; urgency: Urgency; date: string }[] {
  const until = addDays(today, soonDays);
  return cheques.flatMap((cheque) => {
    if (SETTLED.has(cheque.status)) return [];
    const date = chequeActionDate(cheque);
    if (!date || date > until) return [];
    const urgency: Urgency = date < today ? 'OVERDUE' : date === today ? 'TODAY' : 'SOON';
    return [{ cheque, urgency, date }];
  }).sort((a, b) => a.date.localeCompare(b.date) || b.cheque.amount - a.cheque.amount);
}

export type CollectedRange = 'THIS_MONTH' | 'LAST_7' | 'LAST_30' | 'LAST_90' | 'THIS_YEAR' | 'ALL';
export const COLLECTED_RANGES: { value: CollectedRange; label: string }[] = [
  { value: 'THIS_MONTH', label: 'This month' }, { value: 'LAST_7', label: 'Last 7 days' }, { value: 'LAST_30', label: 'Last 30 days' },
  { value: 'LAST_90', label: 'Last 90 days' }, { value: 'THIS_YEAR', label: 'This year' }, { value: 'ALL', label: 'All time' },
];

/** First day (inclusive) a range covers, or '' for all time. */
export function rangeStart(range: CollectedRange, today: string): string {
  switch (range) {
    case 'THIS_MONTH': return `${today.slice(0, 7)}-01`;
    case 'LAST_7': return addDays(today, -6);
    case 'LAST_30': return addDays(today, -29);
    case 'LAST_90': return addDays(today, -89);
    case 'THIS_YEAR': return `${today.slice(0, 4)}-01-01`;
    default: return '';
  }
}

/** Collected within the range. Cheques without a collected date fall back to when they were logged. */
export function collectedIn(cheque: Cheque, range: CollectedRange, today: string): boolean {
  const start = rangeStart(range, today);
  if (!start) return true;
  const day = (cheque.receivedDateAd || cheque.createdAt || '').slice(0, 10);
  return !!day && day >= start && day <= today;
}
