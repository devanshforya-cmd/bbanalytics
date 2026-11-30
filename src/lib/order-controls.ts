/**
 * Settings for store orders: which field staff may change margins and payment terms when they
 * book an order, and who is reminded to collect payment some days after a delivery.
 */
import type { Dispatch } from './types';

export interface OrderControls {
  /** Field staff who book at the store's own margins and cannot change them. */
  lockedMarginIds: string[];
  /** Field staff who book at the store's own payment terms and cannot change them. */
  lockedTermsIds: string[];
  /** Days after delivery to remind about payment, whatever the credit terms say. */
  reminderDays: number;
  /** Who gets the payment reminder. Empty: Super Admins. */
  reminderUserIds: string[];
}

export const DEFAULT_ORDER_CONTROLS: OrderControls = { lockedMarginIds: [], lockedTermsIds: [], reminderDays: 30, reminderUserIds: [] };

const ids = (value: unknown): string[] => Array.isArray(value)
  ? [...new Set(value.filter((id): id is string => typeof id === 'string' && id.length > 0 && id.length <= 120))].slice(0, 500)
  : [];

export function validateOrderControls(value: unknown): OrderControls {
  const raw = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const days = Math.round(Number(raw.reminderDays));
  return {
    lockedMarginIds: ids(raw.lockedMarginIds),
    lockedTermsIds: ids(raw.lockedTermsIds),
    reminderDays: Number.isFinite(days) && days >= 1 && days <= 365 ? days : DEFAULT_ORDER_CONTROLS.reminderDays,
    reminderUserIds: ids(raw.reminderUserIds).slice(0, 20),
  };
}

export const canSetMargins = (controls: OrderControls, userId: string) => !controls.lockedMarginIds.includes(userId);
export const canSetTerms = (controls: OrderControls, userId: string) => !controls.lockedTermsIds.includes(userId);

const addDays = (day: string, days: number) => new Date(Date.parse(`${day.slice(0, 10)}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);

/**
 * Delivered orders not yet paid whose reminder day has come in the last `windowDays` days, so a
 * missed run still catches up but years-old orders do not flood anyone. Each is reminded once
 * (the caller dedupes by id).
 */
export function paymentReminders(dispatches: Dispatch[], controls: OrderControls, today: string, windowDays = 14): { dispatch: Dispatch; dueOn: string; daysSince: number }[] {
  const earliest = addDays(today, -windowDays);
  return dispatches.flatMap((dispatch) => {
    if (dispatch.status !== 'DELIVERED' || !dispatch.deliveredDateAd || dispatch.paymentStatus === 'COLLECTED') return [];
    if (/cash|cod/i.test(dispatch.paymentTerms || '') && dispatch.paymentStatus === undefined) return [];
    const dueOn = addDays(dispatch.deliveredDateAd, controls.reminderDays);
    if (dueOn > today || dueOn < earliest) return [];
    const daysSince = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${dispatch.deliveredDateAd.slice(0, 10)}T00:00:00Z`)) / 86400000);
    return [{ dispatch, dueOn, daysSince }];
  });
}
