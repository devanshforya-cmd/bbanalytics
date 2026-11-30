/**
 * Two people (or a person and the server) changed the same record. Each field is taken from
 * whoever changed it; only a field both changed to different values is a real conflict.
 */
type Rec = Record<string, unknown>;

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Fields that change on every save and never count as a conflict. */
const NOISE = new Set(['updatedAt', 'updated_at', 'lastEditToken', '_edit']);

export interface MergeResult { merged: Rec; conflicts: string[] }

/**
 * base: the record as this person last saw it. mine: their edited copy. theirs: what the server has now.
 * Conflicting fields keep `prefer`'s value in `merged`, and are listed in `conflicts`.
 */
export function mergeRecord(base: Rec, mine: Rec, theirs: Rec, prefer: 'mine' | 'theirs' = 'mine'): MergeResult {
  const merged: Rec = {};
  const conflicts: string[] = [];
  for (const key of new Set([...Object.keys(base), ...Object.keys(mine), ...Object.keys(theirs)])) {
    const b = base[key];
    const m = mine[key];
    const t = theirs[key];
    let value: unknown;
    if (same(m, b)) value = t;
    else if (same(t, b) || same(m, t)) value = m;
    else {
      value = prefer === 'mine' ? m : t;
      if (!NOISE.has(key)) conflicts.push(key);
    }
    if (value !== undefined) merged[key] = value;
  }
  return { merged, conflicts };
}

/** A field name for people: "paymentTerms" → "payment terms". */
export const fieldLabel = (key: string) => key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ').toLowerCase();
