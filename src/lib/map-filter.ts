/**
 * What the live map shows. Every pinned store, branch and distributor is a "place" with a channel
 * (retail store, SAMT, MT outlet, MT head office, distributor) and the account it sits inside
 * (the distributor that supplies it, or the chain an outlet belongs to). The filter bar narrows that
 * list by channel, by whose beat a place is on, by the distributor it sits inside, and by name.
 * Pure functions, so the page and the tests agree.
 */
import type { Branch, Distributor, RecurringScheduleEntry, Retailer, Weekday } from './types';
import type { PinnedStore } from './store-presence';
import { channelOfDistributor, channelOfRetailer } from './store-channels';
import { WEEKDAY_SHORT } from './weekly-beat';

export type MapChannel = 'RETAIL' | 'SAMT' | 'OUTLET' | 'CHAIN' | 'DISTRIBUTOR';

export const MAP_CHANNELS: { id: MapChannel; label: string; kind: PinnedStore['kind'] }[] = [
  { id: 'RETAIL', label: 'Retail stores', kind: 'RETAILER' },
  { id: 'SAMT', label: 'SAMT', kind: 'RETAILER' },
  { id: 'OUTLET', label: 'MT outlets', kind: 'BRANCH' },
  { id: 'CHAIN', label: 'MT head offices', kind: 'DISTRIBUTOR' },
  { id: 'DISTRIBUTOR', label: 'Distributors', kind: 'DISTRIBUTOR' },
];
export const CHANNEL_LABEL: Record<MapChannel, string> = { RETAIL: 'Retail store', SAMT: 'SAMT', OUTLET: 'MT outlet', CHAIN: 'MT head office', DISTRIBUTOR: 'Distributor' };

export interface MapPlace extends PinnedStore {
  channel: MapChannel;
  /** The distributor or chain this place sits inside, if it names one. */
  parentId?: string;
  parentName?: string;
  area?: string;
}

/** A place with no usable pin: it cannot be drawn. (0, 0) means "no pin". */
export interface UnpinnedPlace { id: string; name: string; channel: MapChannel }

const hasPin = (s: { lat?: number; lng?: number }) => typeof s.lat === 'number' && typeof s.lng === 'number' && Number.isFinite(s.lat) && Number.isFinite(s.lng) && !(s.lat === 0 && s.lng === 0);

/** Every retailer, branch and distributor, split into those that can be drawn and those with no pin. */
export function buildPlaces(retailers: Retailer[], branches: Branch[], distributors: Distributor[]): { places: MapPlace[]; unpinned: UnpinnedPlace[] } {
  const places: MapPlace[] = [];
  const unpinned: UnpinnedPlace[] = [];
  const add = (place: Omit<MapPlace, 'lat' | 'lng'> & { lat?: number; lng?: number }) => {
    if (hasPin(place)) places.push(place as MapPlace);
    else unpinned.push({ id: place.id, name: place.name, channel: place.channel });
  };
  for (const r of retailers) add({ id: r.id, name: r.name, lat: r.lat, lng: r.lng, kind: 'RETAILER', channel: channelOfRetailer(r) === 'SAMT' ? 'SAMT' : 'RETAIL', parentId: r.distributorId || undefined, parentName: r.distributorName || undefined, area: r.area || r.city });
  for (const b of branches) add({ id: b.id, name: b.name, lat: b.lat, lng: b.lng, kind: 'BRANCH', channel: 'OUTLET', parentId: b.distributorId || undefined, parentName: b.distributorName || undefined, area: b.area || b.city });
  for (const d of distributors) add({ id: d.id, name: d.name, lat: d.lat, lng: d.lng, kind: 'DISTRIBUTOR', channel: channelOfDistributor(d) === 'CHAIN_STORE' ? 'CHAIN' : 'DISTRIBUTOR', parentId: d.parentDistributorId || undefined, area: d.city });
  return { places, unpinned };
}

export type MapDay = Weekday | 'ANY';

export interface MapFilter {
  /** Channels to show; an empty set shows nothing. */
  channels: ReadonlySet<MapChannel>;
  /** Only the standing stops of this rider. Empty: no beat filter. */
  officerId: string;
  /** With a rider: only the stops that happen on this weekday. */
  day: MapDay;
  /** Only this distributor or chain and what sits inside it (stores, outlets, smaller distributors). Empty: no filter. */
  insideId: string;
  /** Part of a name (or of the account it sits inside). */
  query: string;
}

export const ALL_CHANNELS: ReadonlySet<MapChannel> = new Set(MAP_CHANNELS.map((c) => c.id));
export const NO_FILTER: MapFilter = { channels: ALL_CHANNELS, officerId: '', day: 'ANY', insideId: '', query: '' };

/** A standing stop counts while it is switched on and has not ended. */
const liveEntry = (entry: RecurringScheduleEntry, todayAd: string) => entry.active !== false && (!entry.endDateAd || entry.endDateAd >= todayAd);

/** Store ids on a rider's beat, on one weekday or on any. */
export function beatStoreIds(schedules: RecurringScheduleEntry[], officerId: string, day: MapDay, todayAd: string): Set<string> {
  return new Set(schedules.filter((e) => e.officerId === officerId && liveEntry(e, todayAd) && (day === 'ANY' || (e.daysOfWeek || []).includes(day))).map((e) => e.storeId));
}

/** Ids of an account and everything inside it, however deep: stores, outlets, smaller distributors and their stores. */
export function insideIds(places: MapPlace[], rootId: string): Set<string> {
  const out = new Set<string>([rootId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const place of places) if (place.parentId && out.has(place.parentId) && !out.has(place.id)) { out.add(place.id); grew = true; }
  }
  return out;
}

/** The places the filter lets through. `ignoreChannels` is for counting what each channel chip would add. */
export function filterPlaces(places: MapPlace[], filter: MapFilter, schedules: RecurringScheduleEntry[], todayAd: string, ignoreChannels = false): MapPlace[] {
  const beat = filter.officerId ? beatStoreIds(schedules, filter.officerId, filter.day, todayAd) : null;
  const inside = filter.insideId ? insideIds(places, filter.insideId) : null;
  const words = filter.query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return places.filter((place) => {
    if (!ignoreChannels && !filter.channels.has(place.channel)) return false;
    if (beat && !beat.has(place.id)) return false;
    if (inside && !inside.has(place.id)) return false;
    if (words.length) {
      const text = `${place.name} ${place.parentName || ''} ${place.area || ''}`.toLowerCase();
      if (!words.every((w) => text.includes(w))) return false;
    }
    return true;
  });
}

export function countByChannel(places: MapPlace[]): Record<MapChannel, number> {
  const counts: Record<MapChannel, number> = { RETAIL: 0, SAMT: 0, OUTLET: 0, CHAIN: 0, DISTRIBUTOR: 0 };
  for (const place of places) counts[place.channel] += 1;
  return counts;
}

/** True when the filter hides anything that the default view would show. */
export const isFiltered = (filter: MapFilter) => filter.channels.size !== ALL_CHANNELS.size || !!filter.officerId || !!filter.insideId || !!filter.query.trim();

/** "Sun, Tue" for the weekdays a rider visits a place, in week order. */
export function beatDays(entries: RecurringScheduleEntry[]): string {
  const days = new Set<Weekday>(entries.flatMap((e) => e.daysOfWeek || []));
  const order: Weekday[] = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
  return order.filter((d) => days.has(d)).map((d) => WEEKDAY_SHORT[d]).join(', ');
}

/** Who has a place on their beat, with the days: [{ officerId, days }]. */
export function beatsOf(placeId: string, schedules: RecurringScheduleEntry[], todayAd: string): { officerId: string; days: string }[] {
  const byRider = new Map<string, RecurringScheduleEntry[]>();
  for (const entry of schedules) if (entry.storeId === placeId && liveEntry(entry, todayAd)) byRider.set(entry.officerId, [...(byRider.get(entry.officerId) || []), entry]);
  return [...byRider.entries()].map(([officerId, entries]) => ({ officerId, days: beatDays(entries) })).filter((b) => b.days);
}

/** Distributors and chains that have something inside them, for the "Inside" picker; biggest first. */
export function accountsWithInside(places: MapPlace[]): { id: string; name: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const place of places) if (place.parentId) counts.set(place.parentId, (counts.get(place.parentId) || 0) + 1);
  const names = new Map(places.map((p) => [p.id, p.name]));
  const fromParents = new Map(places.filter((p) => p.parentId && p.parentName).map((p) => [p.parentId!, p.parentName!]));
  return [...counts.entries()].map(([id, count]) => ({ id, name: names.get(id) || fromParents.get(id) || 'Unknown', count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}
