/**
 * Two people (or a person and the server) changed the same record. Each field is taken from
 * whoever changed it; lists keep what either side added; an order's step keeps the furthest one.
 * Only a plain field both changed to different values is a real conflict.
 */
type Rec = Record<string, unknown>;

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Fields that change on every save and never count as a conflict. */
const NOISE = new Set(['updatedAt', 'updated_at', 'lastEditToken', '_edit']);

/** How far along a dispatch or store order is. Cancelled is handled on its own. */
const STEP: Record<string, number> = { ORDER_RECEIVED: 0, PENDING_DISPATCH: 0, PACKED: 1, DISPATCHED: 2, DELIVERED: 3 };

export interface MergeResult { merged: Rec; conflicts: string[] }

const keyOf = (item: unknown): string => {
  if (item && typeof item === 'object') {
    const o = item as Record<string, unknown>;
    if (typeof o.id === 'string') return `id:${o.id}`;
    if (typeof o.at === 'string') return `at:${o.at}:${String(o.status ?? '')}`;
    if (typeof o.productId === 'string') return `product:${o.productId}`;
  }
  return `v:${JSON.stringify(item)}`;
};
const mergeable = (list: unknown[]) => list.every((item) => typeof item !== 'object' || item === null || keyOf(item).startsWith('id:') || keyOf(item).startsWith('at:'));

/**
 * Three-way merge of a list: keep what is in all three, add what either side added, drop what
 * either side removed. Lines of products (keyed by product) are not merged this way: changing a
 * quantity is a real edit, so those stay field conflicts.
 */
function mergeList(base: unknown[], mine: unknown[], theirs: unknown[]): unknown[] | null {
  if (![base, mine, theirs].every(mergeable)) return null;
  const b = new Map(base.map((x) => [keyOf(x), x]));
  const m = new Map(mine.map((x) => [keyOf(x), x]));
  const t = new Map(theirs.map((x) => [keyOf(x), x]));
  const out = new Map<string, unknown>();
  for (const [k, v] of m) if (!b.has(k) || t.has(k)) out.set(k, v);
  for (const [k, v] of t) if (!b.has(k) && !out.has(k)) out.set(k, v);
  const list = [...out.values()];
  // Histories read oldest first.
  if (list.every((x) => x && typeof x === 'object' && typeof (x as Rec).at === 'string')) list.sort((x, y) => String((x as Rec).at).localeCompare(String((y as Rec).at)));
  else if (list.every((x) => x && typeof x === 'object' && typeof (x as Rec).createdAt === 'string')) list.sort((x, y) => String((x as Rec).createdAt).localeCompare(String((y as Rec).createdAt)));
  return list;
}

/**
 * base: the record as this person last saw it. mine: their edited copy. theirs: what the server has now.
 * Conflicting fields keep `prefer`'s value in `merged`, and are listed in `conflicts`.
 */
export function mergeRecord(base: Rec, mine: Rec, theirs: Rec, prefer: 'mine' | 'theirs' = 'mine'): MergeResult {
  const merged: Rec = {};
  const conflicts: string[] = [];
  // Both moved an order along (office dispatched it, the rider delivered it): the furthest step wins,
  // and the dates that go with that step come from the same side.
  let stepWinner: 'mine' | 'theirs' | null = null;
  const ms = mine.status, ts = theirs.status, bs = base.status;
  if (typeof ms === 'string' && typeof ts === 'string' && ms !== ts && !same(ms, bs) && !same(ts, bs) && ms in STEP && ts in STEP) stepWinner = STEP[ms] >= STEP[ts] ? 'mine' : 'theirs';

  for (const key of new Set([...Object.keys(base), ...Object.keys(mine), ...Object.keys(theirs)])) {
    const b = base[key];
    const m = mine[key];
    const t = theirs[key];
    let value: unknown;
    if (same(m, b)) value = t;
    else if (same(t, b) || same(m, t)) value = m;
    else if (Array.isArray(m) && Array.isArray(t) && mergeList(Array.isArray(b) ? b : [], m, t)) value = mergeList(Array.isArray(b) ? b : [], m, t);
    else if (stepWinner) value = stepWinner === 'mine' ? (m === undefined ? t : m) : (t === undefined ? m : t);
    else if (NOISE.has(key)) value = prefer === 'mine' ? m : t;
    else if (m === undefined || m === null || m === '') value = t;
    else if (t === undefined || t === null || t === '') value = m;
    else { value = prefer === 'mine' ? m : t; conflicts.push(key); }
    if (value !== undefined) merged[key] = value;
  }
  return { merged, conflicts };
}

/** A field name for people: "paymentTerms" → "payment terms". */
export const fieldLabel = (key: string) => key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ').toLowerCase();
