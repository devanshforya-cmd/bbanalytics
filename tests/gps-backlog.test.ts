import test from 'node:test';
import assert from 'node:assert/strict';
import { BACKLOG_MAX, BACKLOG_MAX_AGE_MS, addToBacklog, nextBatch, parseBacklogBody, pruneBacklog, validBacklogFix, withoutPhoneAppOverlap, withoutSent } from '../src/lib/gps-backlog.ts';
import { db } from '../src/lib/db/db-service.ts';
import { clearGpsBacklog, flushGpsBacklog, gpsBacklogSize, queueGpsFix } from '../src/lib/db/gps-service.ts';

const NOW = Date.parse('2026-12-08T08:00:00Z');
const at = (seconds: number) => new Date(NOW + seconds * 1000).toISOString();
const fix = (seconds: number, lat = 27.7, lng = 85.3, accuracy?: number) => ({ lat, lng, capturedAt: at(seconds), ...(accuracy !== undefined ? { accuracy } : {}) });

test('a fix must be real, recent and sane to be kept or accepted', () => {
  assert.equal(validBacklogFix(fix(-30), NOW), true);
  assert.equal(validBacklogFix(fix(0, 91), NOW), false, 'latitude out of range');
  assert.equal(validBacklogFix({ ...fix(0), capturedAt: 'later' }, NOW), false);
  assert.equal(validBacklogFix({ ...fix(0), lat: '27.7' }, NOW), false);
  assert.equal(validBacklogFix(fix(300), NOW), false, 'from the future');
  assert.equal(validBacklogFix(fix(-(BACKLOG_MAX_AGE_MS / 1000) - 60), NOW), false, 'older than a day');
  assert.equal(validBacklogFix(fix(-3600, 27.7, 85.3, 5), NOW), true, 'an hour old is fine: it was kept while offline');
  assert.equal(validBacklogFix(fix(0, 27.7, 85.3, -1), NOW), false);
  assert.equal(validBacklogFix(null, NOW), false);
});

test('the backlog keeps every spaced fix, in time order, once', () => {
  let list = [] as ReturnType<typeof fix>[];
  for (const s of [-100, -90, -85, -80, -70, -90]) list = addToBacklog(list, fix(s), NOW);
  // -85 is only 5 s after -90 so it is left out; the repeat of -90 is ignored.
  assert.deepEqual(list.map((f) => Date.parse(f.capturedAt) - NOW), [-100000, -90000, -80000, -70000]);
  // An older fix arriving late slots into place.
  list = addToBacklog(list, fix(-120), NOW);
  assert.equal(list[0].capturedAt, at(-120));
});

test('the backlog is capped, dropping the oldest', () => {
  let list = [] as ReturnType<typeof fix>[];
  for (let i = 0; i < BACKLOG_MAX + 50; i++) list.push(fix(-3600 + i * 2));
  list = pruneBacklog(list, NOW);
  assert.equal(list.length, BACKLOG_MAX);
  assert.equal(list[list.length - 1].capturedAt, at(-3600 + (BACKLOG_MAX + 49) * 2));
});

test('batches go oldest first and only what the server confirmed is removed', () => {
  const list = [fix(-60), fix(-50), fix(-40), fix(-30)];
  const batch = nextBatch(list, 2);
  assert.deepEqual(batch.map((f) => f.capturedAt), [at(-60), at(-50)]);
  assert.deepEqual(withoutSent([...list, fix(-20)], batch).map((f) => f.capturedAt), [at(-40), at(-30), at(-20)]);
});

test('the server takes a batch: invalid entries are counted, repeats and order are fixed, the size is limited', () => {
  const body = [fix(-10), fix(-50), fix(-50), { lat: 'x', lng: 1, capturedAt: at(0) }, fix(-30, 27.8, 85.4, 12)];
  const result = parseBacklogBody(body, NOW);
  assert.deepEqual(result.fixes.map((f) => f.capturedAt), [at(-50), at(-30), at(-10)]);
  assert.equal(result.fixes[1].accuracy, 12);
  assert.equal(result.rejected, 1);
  assert.deepEqual(parseBacklogBody('nope', NOW), { fixes: [], rejected: 0 });
  const many = parseBacklogBody(Array.from({ length: 150 }, (_, i) => fix(-3000 + i * 10)), NOW, 100);
  assert.equal(many.fixes.length, 100);
  assert.equal(many.rejected, 50);
});

test('browser fixes beside a phone-app report are left out; the rest stay', () => {
  const app = [Date.parse(at(-100)), Date.parse(at(0))];
  const kept = withoutPhoneAppOverlap([fix(-200), fix(-150), fix(-60), fix(-40), fix(60), fix(130)], app);
  // within 120 s of -100 or 0: -200 (100 s), -150 (50 s), -60, -40, 60 (60 s) are all close; 130 s is 130 away from 0.
  assert.deepEqual(kept.map((f) => f.capturedAt), [at(130)]);
  assert.equal(withoutPhoneAppOverlap([fix(0)], []).length, 1);
});

// ---- the phone side: keep, fail, then catch up ----
function phone() {
  const storage = new Map<string, string>();
  const g = globalThis as any;
  const saved = { window: g.window, localStorage: g.localStorage, fetch: g.fetch, user: db.getCurrentUser, update: db.updateStaffPing, now: Date.now };
  g.window = {};
  g.localStorage = { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => storage.set(k, v), removeItem: (k: string) => storage.delete(k) };
  db.getCurrentUser = (() => ({ id: 'rider' })) as typeof db.getCurrentUser;
  db.updateStaffPing = () => {};
  return { storage, restore: () => { g.window = saved.window; g.localStorage = saved.localStorage; g.fetch = saved.fetch; db.getCurrentUser = saved.user; db.updateStaffPing = saved.update; Date.now = saved.now; } };
}

test('fixes taken without signal are kept, then uploaded oldest first once there is signal', async () => {
  const env = phone();
  try {
    const clock = Date.now();
    const fresh = (back: number) => ({ lat: 27.7 + back / 1e5, lng: 85.3, capturedAt: new Date(clock - back * 1000).toISOString(), accuracy: 8 });
    const bodies: any[] = [];
    let online = false;
    (globalThis as any).fetch = async (_url: string, options: { body: string }) => { if (!online) throw new Error('no signal'); bodies.push(JSON.parse(options.body)); return { ok: true, status: 200 }; };
    // Three positions, 20 s apart, with no signal: all kept, none lost.
    for (const back of [60, 40, 20]) { assert.equal(queueGpsFix('rider', fresh(back), 'IN_TRANSIT'), true); assert.equal(await flushGpsBacklog('rider'), false); }
    assert.equal(gpsBacklogSize('rider'), 3);
    // Signal returns; one more fix comes in and everything goes in one request.
    online = true;
    assert.equal(queueGpsFix('rider', fresh(0), 'AT_STORE', 'Shop A'), true);
    assert.equal(await flushGpsBacklog('rider'), true);
    assert.equal(bodies.length, 1);
    assert.deepEqual(bodies[0].fixes.map((f: any) => f.capturedAt), [60, 40, 20, 0].map((back) => fresh(back).capturedAt));
    assert.equal(bodies[0].status, 'AT_STORE');
    assert.equal(bodies[0].currentStoreName, 'Shop A');
    assert.equal(gpsBacklogSize('rider'), 0);
  } finally { env.restore(); }
});

test('a failed upload keeps the batch; a batch the server calls invalid is dropped so it cannot block the rest', async () => {
  const env = phone();
  try {
    const clock = Date.now();
    const fresh = (back: number) => ({ lat: 27.7, lng: 85.3, capturedAt: new Date(clock - back * 1000).toISOString() });
    queueGpsFix('rider', fresh(30)); queueGpsFix('rider', fresh(10));
    (globalThis as any).fetch = async () => ({ ok: false, status: 503 });
    assert.equal(await flushGpsBacklog('rider'), false);
    assert.equal(gpsBacklogSize('rider'), 2, 'a busy server keeps them');
    (globalThis as any).fetch = async () => ({ ok: false, status: 401 });
    assert.equal(await flushGpsBacklog('rider'), false);
    assert.equal(gpsBacklogSize('rider'), 2, 'signed out keeps them');
    (globalThis as any).fetch = async () => ({ ok: false, status: 400 });
    assert.equal(await flushGpsBacklog('rider'), true);
    assert.equal(gpsBacklogSize('rider'), 0, 'invalid: dropped');
  } finally { env.restore(); }
});

test('another account never uploads this phone’s backlog, and clearing removes it', async () => {
  const env = phone();
  try {
    const clock = Date.now();
    queueGpsFix('rider', { lat: 27.7, lng: 85.3, capturedAt: new Date(clock - 5000).toISOString() });
    let calls = 0;
    (globalThis as any).fetch = async () => { calls++; return { ok: true, status: 200 }; };
    db.getCurrentUser = (() => ({ id: 'someone-else' })) as typeof db.getCurrentUser;
    assert.equal(await flushGpsBacklog('rider'), false);
    assert.equal(calls, 0);
    db.getCurrentUser = (() => ({ id: 'rider' })) as typeof db.getCurrentUser;
    clearGpsBacklog('rider');
    assert.equal(gpsBacklogSize('rider'), 0);
  } finally { env.restore(); }
});
