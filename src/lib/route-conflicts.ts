/**
 * One store, one rider: who already holds a store on the day (or on the weekdays) a manager is
 * about to give it to someone else. Pure, so the route screens, the weekly board and the saves
 * all agree. The manager then decides: give it to both riders, or move it to the new rider and
 * take it off the other.
 */
import type { BeatItem, RecurringScheduleEntry, Weekday } from './types';
import { WEEKDAYS, schedulesOn, weekdayOf } from './weekly-beat';

export type RouteChoice = 'BOTH' | 'MOVE';

/** A rider who already has the store. */
export interface RouteHolder {
  officerId: string;
  officerName: string;
  /** Their standing weekly stop for the store, when that is how they hold it. */
  scheduleId?: string;
  /** The weekdays involved (for a one-day check, that date's weekday). */
  days: Weekday[];
  /** Their planned stops for the store on the day. */
  beatIds: string[];
  /** Already visited today: it cannot be taken off them. */
  locked: boolean;
}

export interface RouteConflict {
  storeId: string;
  storeName: string;
  holders: RouteHolder[];
  /** True when every holder has already visited, so "move" is not possible. */
  locked: boolean;
}

export interface ConflictInput {
  /** The rider being given the stores. They never conflict with themselves. */
  officerId: string;
  storeIds: readonly string[];
  /** One day (AD, YYYY-MM-DD): stops planned for that date and standing stops that fall on it. */
  dateAd?: string;
  /** Weekdays of a standing route. */
  days?: readonly Weekday[];
  schedules: readonly RecurringScheduleEntry[];
  beats: readonly BeatItem[];
  officerName: (officerId: string) => string;
  storeName: (storeId: string) => string;
}

const isSalesStop = (beat: BeatItem) => beat.visitType !== 'DELIVERY' && beat.status !== 'SKIPPED';

/** The stores in `storeIds` that another rider already holds, with who holds each. */
export function findRouteConflicts(input: ConflictInput): RouteConflict[] {
  const wanted = new Set(input.storeIds);
  if (!wanted.size) return [];
  const byStore = new Map<string, Map<string, RouteHolder>>();
  const holder = (storeId: string, officerId: string): RouteHolder => {
    const stores = byStore.get(storeId) || new Map<string, RouteHolder>();
    byStore.set(storeId, stores);
    const found = stores.get(officerId) || { officerId, officerName: input.officerName(officerId), days: [], beatIds: [], locked: false };
    stores.set(officerId, found);
    return found;
  };
  const addDays = (target: RouteHolder, days: readonly Weekday[]) => { for (const day of days) if (!target.days.includes(day)) target.days.push(day); };

  if (input.dateAd) {
    const day = weekdayOf(input.dateAd);
    for (const beat of input.beats) {
      if (beat.dateAd !== input.dateAd || beat.officerId === input.officerId || !wanted.has(beat.entityId) || !isSalesStop(beat)) continue;
      const entry = holder(beat.entityId, beat.officerId);
      entry.beatIds.push(beat.id);
      if (beat.scheduleId) entry.scheduleId = beat.scheduleId;
      // Visited, or in the store right now: it is theirs for the day.
      if (beat.status !== 'PENDING' || beat.checkedInAt) entry.locked = true;
      addDays(entry, [day]);
    }
    for (const schedule of schedulesOn([...input.schedules], input.dateAd)) {
      if (schedule.officerId === input.officerId || !wanted.has(schedule.storeId)) continue;
      const entry = holder(schedule.storeId, schedule.officerId);
      entry.scheduleId = schedule.id;
      addDays(entry, [day]);
    }
  }
  if (input.days?.length) {
    const days = WEEKDAYS.filter((day) => input.days!.includes(day));
    for (const schedule of input.schedules) {
      if (schedule.active === false || schedule.officerId === input.officerId || !wanted.has(schedule.storeId)) continue;
      const shared = days.filter((day) => (schedule.daysOfWeek || []).includes(day));
      if (!shared.length) continue;
      const entry = holder(schedule.storeId, schedule.officerId);
      entry.scheduleId = schedule.id;
      addDays(entry, shared);
    }
  }

  const seen = new Set<string>();
  return input.storeIds.filter((id) => { if (seen.has(id) || !byStore.has(id)) return false; seen.add(id); return true; }).map((storeId) => {
    const holders = [...byStore.get(storeId)!.values()].map((entry) => ({ ...entry, days: WEEKDAYS.filter((day) => entry.days.includes(day)) }))
      .sort((a, b) => a.officerName.localeCompare(b.officerName));
    return { storeId, storeName: input.storeName(storeId), holders, locked: holders.every((entry) => entry.locked) };
  });
}

/** "Bikram", "Bikram and Parthak", "Bikram, Parthak and Salina". */
export function holderNames(holders: readonly Pick<RouteHolder, 'officerName'>[]): string {
  const names = holders.map((entry) => entry.officerName);
  return names.length <= 1 ? (names[0] || '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** Store id to the riders already holding it, for highlighting a store list in one pass. */
export function holdersByStore(input: Omit<ConflictInput, 'storeIds'> & { storeIds: readonly string[] }): Map<string, RouteHolder[]> {
  return new Map(findRouteConflicts(input).map((conflict) => [conflict.storeId, conflict.holders]));
}
