/**
 * Deliveries given to a rider become stops on that rider's route for the day, tagged as deliveries.
 * A store already on the route for a sales visit carries the delivery too. Pure, so the planner,
 * the rider's phone and the tests agree.
 */
import type { BeatItem, Dispatch } from './types';
import { dispatchStatus } from './dispatch-flow';

/** Still to be delivered by someone. */
export const openDelivery = (dispatch: Dispatch) => ['PACKED', 'DISPATCHED'].includes(dispatchStatus(dispatch)) && dispatch.fulfilledBy !== 'DISTRIBUTOR';

export const deliveryStopId = (officerId: string, storeId: string, dateAd: string) => `delivery_${officerId}_${storeId}_${dateAd}`.slice(0, 170);

const storeOf = (dispatch: Dispatch) => dispatch.storeId || dispatch.branchId || dispatch.distributorId;

export interface DeliveryStopChanges {
  /** Existing stops whose delivery list changes. */
  update: { beatId: string; dispatchIds: string[] }[];
  /** New delivery stops: one per store, with every delivery for it. */
  create: { storeId: string; dispatches: Dispatch[] }[];
  /** Delivery-only stops not started whose deliveries went to someone else or were cancelled. */
  remove: string[];
}

export function deliveryStopChanges(beats: BeatItem[], dispatches: Dispatch[], officerId: string, dateAd: string): DeliveryStopChanges {
  const day = beats.filter((beat) => beat.officerId === officerId && beat.dateAd === dateAd);
  const mine = dispatches.filter((dispatch) => dispatch.riderId === officerId && openDelivery(dispatch) && storeOf(dispatch));
  const byStore = new Map<string, Dispatch[]>();
  for (const dispatch of mine) byStore.set(storeOf(dispatch)!, [...(byStore.get(storeOf(dispatch)!) || []), dispatch]);
  const delivered = new Set(dispatches.filter((d) => dispatchStatus(d) === 'DELIVERED').map((d) => d.id));

  const changes: DeliveryStopChanges = { update: [], create: [], remove: [] };
  for (const beat of day) {
    const wanted = (byStore.get(beat.entityId) || []).map((d) => d.id);
    // Keep deliveries done at this stop, so the stop still shows what was delivered there.
    const kept = (beat.dispatchIds || []).filter((id) => delivered.has(id) || wanted.includes(id));
    // Checked in counts as visited straight away; a stop still takes deliveries until check-out.
    const next = [...new Set([...kept, ...(beat.status !== 'SKIPPED' && !beat.checkedOutAt ? wanted : [])])];
    const same = next.length === (beat.dispatchIds || []).length && next.every((id) => beat.dispatchIds!.includes(id));
    if (beat.visitType === 'DELIVERY' && beat.status === 'PENDING' && !beat.checkedInAt && !next.length) { changes.remove.push(beat.id); continue; }
    if (!same) changes.update.push({ beatId: beat.id, dispatchIds: next });
  }
  for (const [storeId, list] of byStore) {
    if (day.some((beat) => beat.entityId === storeId)) continue;
    changes.create.push({ storeId, dispatches: list });
  }
  return changes;
}

/** How a stop is labelled on the route. */
export function stopKind(beat: Pick<BeatItem, 'visitType' | 'dispatchIds'>): 'DELIVERY' | 'VISIT_AND_DELIVERY' | 'VISIT' {
  if (beat.visitType === 'DELIVERY') return 'DELIVERY';
  return beat.dispatchIds?.length ? 'VISIT_AND_DELIVERY' : 'VISIT';
}
