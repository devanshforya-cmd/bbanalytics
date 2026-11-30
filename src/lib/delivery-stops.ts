/**
 * Deliveries given to a rider become stops on that rider's route for the day, tagged as deliveries.
 * A store already on the route for a visit that is not finished carries the delivery too. A store
 * can get several deliveries in a day: once a stop there is finished, the next delivery gets a new
 * stop. Pure, so the planner, the rider's phone and the tests agree.
 */
import type { BeatItem, Dispatch } from './types';
import { dispatchStatus } from './dispatch-flow';

/** Still to be delivered by someone. */
export const openDelivery = (dispatch: Dispatch) => ['PACKED', 'DISPATCHED'].includes(dispatchStatus(dispatch)) && dispatch.fulfilledBy !== 'DISTRIBUTOR';

/** One stop per delivery run: the first delivery on it names it, so a second run the same day is a new stop. */
export const deliveryStopId = (officerId: string, storeId: string, dateAd: string, firstDispatchId?: string) =>
  `delivery_${officerId}_${storeId}_${dateAd}${firstDispatchId ? `_${firstDispatchId}` : ''}`.slice(0, 170);

const storeOf = (dispatch: Dispatch) => dispatch.storeId || dispatch.branchId || dispatch.distributorId;
/** A stop that can still take a delivery: not skipped and not checked out. */
const stillOpen = (beat: BeatItem) => beat.status === 'PENDING' || (beat.status === 'VISITED' && !!beat.checkedInAt && !beat.checkedOutAt);

export interface DeliveryStopChanges {
  /** Existing stops whose delivery list changes. */
  update: { beatId: string; dispatchIds: string[] }[];
  /** New delivery stops: one per store run, with every open delivery for it. */
  create: { storeId: string; dispatches: Dispatch[] }[];
  /** Delivery-only stops not started whose deliveries went to someone else or were cancelled. */
  remove: string[];
}

export function deliveryStopChanges(beats: BeatItem[], dispatches: Dispatch[], officerId: string, dateAd: string): DeliveryStopChanges {
  const day = beats.filter((beat) => beat.officerId === officerId && beat.dateAd === dateAd);
  const mine = new Set(dispatches.filter((d) => d.riderId === officerId && openDelivery(d) && storeOf(d)).map((d) => d.id));
  const delivered = new Set(dispatches.filter((d) => dispatchStatus(d) === 'DELIVERED').map((d) => d.id));
  const changes: DeliveryStopChanges = { update: [], create: [], remove: [] };

  // A finished stop keeps its orders as a record of what was taken there (delivered or not).
  // Orders still open after it was finished go to a new run.
  const next = new Map<string, string[]>();
  for (const beat of day) next.set(beat.id, stillOpen(beat) ? (beat.dispatchIds || []).filter((id) => delivered.has(id) || mine.has(id)) : [...(beat.dispatchIds || [])]);
  const placed = new Set(day.filter(stillOpen).flatMap((beat) => next.get(beat.id) || []).filter((id) => !delivered.has(id)));

  const byStore = new Map<string, Dispatch[]>();
  for (const dispatch of dispatches) {
    if (!mine.has(dispatch.id) || placed.has(dispatch.id)) continue;
    const store = storeOf(dispatch)!;
    byStore.set(store, [...(byStore.get(store) || []), dispatch]);
  }
  for (const [storeId, list] of byStore) {
    const open = day.find((beat) => beat.entityId === storeId && stillOpen(beat));
    if (open) next.set(open.id, [...new Set([...(next.get(open.id) || []), ...list.map((d) => d.id)])]);
    else changes.create.push({ storeId, dispatches: list });
  }

  for (const beat of day) {
    const ids = next.get(beat.id) || [];
    if (beat.visitType === 'DELIVERY' && beat.status === 'PENDING' && !beat.checkedInAt && !ids.length) { changes.remove.push(beat.id); continue; }
    const before = beat.dispatchIds || [];
    if (ids.length !== before.length || ids.some((id) => !before.includes(id))) changes.update.push({ beatId: beat.id, dispatchIds: ids });
  }
  return changes;
}

/** How a stop is labelled on the route. */
export function stopKind(beat: Pick<BeatItem, 'visitType' | 'dispatchIds'>): 'DELIVERY' | 'VISIT_AND_DELIVERY' | 'VISIT' {
  if (beat.visitType === 'DELIVERY') return 'DELIVERY';
  return beat.dispatchIds?.length ? 'VISIT_AND_DELIVERY' : 'VISIT';
}
