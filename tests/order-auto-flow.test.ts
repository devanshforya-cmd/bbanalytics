import test from 'node:test';
import assert from 'node:assert/strict';
import { FIELD_SALES_OFFICER_TEMPLATE } from '../src/lib/permissions.ts';
import { autoDeliverTimeFor, canStillBeAmended, deliveredByTimer, isDueForAutoDelivery, nepalDateOf, startsDispatched } from '../src/lib/order-auto-flow.ts';
import { prepareRecordData } from '../src/lib/db/server-workspace.ts';
import { SETTLE_BATCH, customerAfterDelivery, settleWith } from '../src/lib/db/order-auto-delivery.ts';
import { DatabaseService } from '../src/lib/db/db-service.ts';
import { findAddOnTarget, findChangeTarget } from '../src/lib/order-merge.ts';

const HOUR = 3600 * 1000;
const admin: any = { id: 'admin', fullName: 'Admin', email: '', phone: '', isSuperAdmin: true, assignedBrands: ['ALL'] };
const context: any = { users: [admin], brands: [{ code: 'A' }], records: [] };
const orderData = (extra: object = {}): any => ({ id: 'o1', orderNumber: 'A-1', brandCode: 'A', platform: 'WhatsApp', deliveryMethod: 'Pathao', orderDateAd: '2026-12-13', customerPhone: '9800000001', customerName: 'Sita', items: [], status: 'PENDING', ...extra });
const create = (extra: object = {}) => { const mutation: any = { collection: 'orders', id: 'o1', operation: 'upsert', data: orderData(extra) }; prepareRecordData(admin, mutation, null, context); return mutation.data; };

test('which new orders start dispatched', () => {
  assert.equal(startsDispatched({ status: 'PENDING' }), true);
  assert.equal(startsDispatched({}), true);
  assert.equal(startsDispatched({ status: 'DISPATCHED' }), true, 'the entry screens send new orders as Dispatched');
  assert.equal(startsDispatched({ status: 'DISPATCHED', exchangeReturnId: 'r1' }), false);
  assert.equal(startsDispatched({ status: 'DELIVERED' }), false, 'an order entered with its own status keeps it');
  assert.equal(startsDispatched({ status: 'CANCELLED' }), false);
  assert.equal(startsDispatched({ status: 'PENDING', exchangeRequested: true }), false, 'an exchange message waits for its return');
  assert.equal(startsDispatched({ status: 'PENDING', exchangeReturnId: 'r1' }), false, 'a replacement follows the exchange steps by hand');
  assert.equal(startsDispatched({ status: 'PENDING', exchangeOfOrderId: 'o0' }), false);
});

test('the server starts a new order as dispatched and sets its own 24-hour timer', () => {
  const before = Date.now();
  const saved = create({ autoDeliverAt: '2020-01-01T00:00:00.000Z', autoDelivered: true });
  assert.equal(saved.status, 'DISPATCHED');
  assert.ok(saved.dispatchedDateAd, 'the dispatch date is set');
  const due = Date.parse(saved.autoDeliverAt);
  assert.ok(due >= before + 24 * HOUR && due <= Date.now() + 24 * HOUR, 'a browser cannot choose the time');
  assert.equal(saved.autoDelivered, undefined);
  // The app sends a new order already as Dispatched; it still gets the server's timer.
  const fromApp = create({ status: 'DISPATCHED', dispatchedDateAd: '2026-12-13', autoDeliverAt: '2099-01-01T00:00:00.000Z' });
  assert.equal(fromApp.status, 'DISPATCHED');
  assert.ok(Date.parse(fromApp.autoDeliverAt) >= before + 24 * HOUR && Date.parse(fromApp.autoDeliverAt) <= Date.now() + 24 * HOUR, 'timer set even when the order came in as Dispatched');
  assert.equal(create({ status: 'DISPATCHED', exchangeOfOrderId: 'o0' }).autoDeliverAt, undefined);
  const replacement = create({ exchangeReturnId: 'r1' });
  assert.equal(replacement.status, 'PENDING'); assert.equal(replacement.autoDeliverAt, undefined);
  const explicit = create({ status: 'DELIVERED' });
  assert.equal(explicit.status, 'DELIVERED'); assert.equal(explicit.autoDeliverAt, undefined);
});

test('a browser cannot move or remove the timer, and a person changing the status ends it', () => {
  const prior: any = { collection: 'orders', id: 'o1', data: { ...orderData({ status: 'DISPATCHED', autoDeliverAt: '2026-12-14T05:00:00.000Z', dispatchedDateAd: '2026-12-13' }), editHistory: [] }, created_by: 'admin', version: 1 };
  const edit = (patch: object) => { const mutation: any = { collection: 'orders', id: 'o1', operation: 'upsert', data: { ...prior.data, ...patch } }; prepareRecordData(admin, mutation, prior, context); return mutation.data; };
  assert.equal(edit({ address: 'New road' }).autoDeliverAt, '2026-12-14T05:00:00.000Z', 'an ordinary edit keeps the timer');
  assert.equal(edit({ autoDeliverAt: '2030-01-01T00:00:00.000Z' }).autoDeliverAt, '2026-12-14T05:00:00.000Z', 'a forged timer is ignored');
  assert.equal(edit({ autoDeliverAt: undefined }).autoDeliverAt, '2026-12-14T05:00:00.000Z', 'a missing timer is put back');
  assert.equal(edit({ status: 'CANCELLED' }).autoDeliverAt, undefined, 'cancelling by hand ends the timer');
  assert.equal(edit({ status: 'PENDING' }).autoDeliverAt, undefined, 'putting it back to pending by hand ends the timer');
});

test('when the timer runs out the order is delivered on the date it was due', () => {
  const order: any = { status: 'DISPATCHED', autoDeliverAt: '2026-12-14T20:00:00.000Z', dispatchedDateAd: '2026-12-13', editHistory: [{ field: 'x' }] };
  assert.equal(isDueForAutoDelivery(order, Date.parse('2026-12-14T19:59:59.000Z')), false);
  assert.equal(isDueForAutoDelivery(order, Date.parse('2026-12-14T20:00:00.000Z')), true);
  assert.equal(isDueForAutoDelivery({ ...order, status: 'CANCELLED' }, Date.parse('2027-01-01')), false);
  assert.equal(isDueForAutoDelivery({ ...order, autoDeliverAt: undefined }, Date.parse('2027-01-01')), false, 'orders from before this rule have no timer');
  const next: any = deliveredByTimer(order, Date.parse('2026-12-16T00:00:00.000Z'));
  assert.equal(next.status, 'DELIVERED'); assert.equal(next.autoDelivered, true); assert.equal(next.autoDeliverAt, undefined);
  assert.equal(next.deliveredDateAd, '2026-12-15', 'Nepal date of the due moment (20:00 UTC is already the next day in Nepal)');
  assert.equal(next.editHistory.length, 2); assert.match(next.editHistory[0].reason, /automatically/);
  assert.equal(nepalDateOf('2026-12-14T18:14:00.000Z'), '2026-12-14'); assert.equal(nepalDateOf('2026-12-14T18:15:00.000Z'), '2026-12-15');
});

test('the customer gains the same delivered count and karma as a hand-marked delivery', () => {
  const before: any = { phone: '9800000001', totalOrders: 3, totalDelivered: 1, totalReturns: 0, totalDeliveryFailures: 0, totalCancellations: 0, karmaScore: 70, segment: 'NEW', activeFlags: [] };
  const after = customerAfterDelivery(before, 'A-1');
  assert.equal(after.totalDelivered, 2); assert.equal(after.karmaScore, 71);
});

// A small stand-in for the database, enough to run the settle step against.
function fakeDatabase(rows: { collection: string; id: string; data: any; version: number }[]) {
  const builder = (mode: 'select' | 'update', payload?: any) => {
    const filters: ((row: any) => boolean)[] = []; let selected = false; let max = Infinity; let range: [number, number] | null = null;
    const path = (col: string, row: any) => (col.startsWith('data->>') ? String(row.data[col.slice(7)] ?? '') || null : row[col]);
    const api: any = {
      select: () => { selected = true; return api; }, order: () => api, limit: (n: number) => { max = n; return api; }, range: (a: number, b: number) => { range = [a, b]; return api; },
      eq: (col: string, value: any) => { filters.push((row) => path(col, row) === value); return api; },
      not: (col: string, _op: string, value: any) => { filters.push((row) => path(col, row) !== value); return api; },
      lte: (col: string, value: any) => { filters.push((row) => { const v = path(col, row); return v !== null && v <= value; }); return api; },
      maybeSingle: () => api.then((r: any) => ({ data: r.data?.[0] ?? null, error: null })),
      then: (resolve: any) => {
        let hit = rows.filter((row) => filters.every((f) => f(row)));
        if (mode === 'update') { hit = hit.slice(0, 1); for (const row of hit) Object.assign(row, { data: payload.data, version: payload.version }); }
        if (range) hit = hit.slice(range[0], range[1] + 1);
        return Promise.resolve({ data: (mode === 'update' && !selected ? null : hit.slice(0, max).map((r) => ({ id: r.id, data: r.data, version: r.version }))), error: null }).then(resolve);
      },
    };
    return api;
  };
  return { from: () => ({ select: () => builder('select').select(), update: (payload: any) => builder('update', payload) }) } as any;
}

test('the settle step delivers only orders whose timer has run out, once, and updates the customer', async () => {
  const now = Date.parse('2026-12-14T12:00:00.000Z');
  const due = { status: 'DISPATCHED', autoDeliverAt: '2026-12-14T09:00:00.000Z', dispatchedDateAd: '2026-12-13', orderNumber: 'A-1', customerPhone: '+977-9800000001', editHistory: [] };
  const rows: { collection: string; id: string; data: any; version: number }[] = [
    { collection: 'orders', id: 'due', data: { id: 'due', ...due }, version: 4 },
    { collection: 'orders', id: 'early', data: { id: 'early', ...due, autoDeliverAt: '2026-12-15T09:00:00.000Z' }, version: 1 },
    { collection: 'orders', id: 'old', data: { id: 'old', status: 'DISPATCHED', orderNumber: 'A-0', customerPhone: '9800000001' }, version: 1 },
    { collection: 'orders', id: 'cancelled', data: { id: 'cancelled', ...due, status: 'CANCELLED' }, version: 1 },
    { collection: 'customers', id: 'c1', data: { id: 'c1', phone: '9800000001', totalOrders: 2, totalDelivered: 0, totalReturns: 0, totalDeliveryFailures: 0, totalCancellations: 0, karmaScore: 70, segment: 'NEW', activeFlags: [] }, version: 7 },
  ];
  const db = fakeDatabase(rows);
  assert.equal(await settleWith(db, now), 1);
  const [settled, early, old, cancelled, customer] = rows;
  assert.equal(settled.data.status, 'DELIVERED'); assert.equal(settled.version, 5); assert.equal(settled.data.autoDelivered, true);
  assert.equal(early.data.status, 'DISPATCHED'); assert.equal(old.data.status, 'DISPATCHED', 'orders from before the rule are never touched'); assert.equal(cancelled.data.status, 'CANCELLED');
  assert.equal(customer.data.totalDelivered, 1); assert.equal(customer.version, 8, 'matched even though the number is written differently');
  assert.equal(await settleWith(db, now), 0, 'a second run finds nothing to do');
  assert.equal(customer.data.totalDelivered, 1, 'and never counts the delivery twice');
});

test('new orders in the app start dispatched, and stay changeable inside the 24 hours', () => {
  const db = new DatabaseService({ server: true });
  const order = db.addOrder({ brandCode: 'A', platform: 'WhatsApp', deliveryMethod: 'Pathao', orderDateAd: '2026-12-13', orderDateBs: '', customerName: 'Sita', customerPhone: '9800000001', province: '', district: '', address: '', paymentTerms: 'COD', orderType: 'NEW', items: [], totalAmount: 0, status: 'PENDING', source: 'MANUAL' } as any, ) as any;
  assert.equal(order.status, 'DISPATCHED'); assert.ok(order.dispatchedDateAd); assert.ok(Date.parse(order.autoDeliverAt) > Date.now() + 23 * HOUR);
  assert.equal(canStillBeAmended(order), true);
  assert.equal(canStillBeAmended({ ...order, status: 'DELIVERED' }), false);
  assert.equal(canStillBeAmended({ status: 'DISPATCHED' }), false, 'older dispatched orders are not changed by message');
  const found = findAddOnTarget([order], { phone: '9800000001', dateAd: '2026-12-13', brandCode: 'A' });
  assert.equal(found.order?.id, order.id);
  assert.equal(findChangeTarget([order], { phone: '9800000001', dateAd: '2026-12-13', brandCode: 'A' }).order?.id, order.id);
});

test('a large backlog is settled a batch at a time, every order exactly once', async () => {
  const now = Date.parse('2026-12-15T12:00:00.000Z');
  const rows: { collection: string; id: string; data: any; version: number }[] = [];
  for (let i = 0; i < 95; i += 1) rows.push({ collection: 'orders', id: `o${i}`, version: 1, data: { id: `o${i}`, status: 'DISPATCHED', autoDeliverAt: '2026-12-14T09:00:00.000Z', dispatchedDateAd: '2026-12-13', orderNumber: `A-${i}`, customerPhone: '', editHistory: [] } });
  const db = fakeDatabase(rows);
  const runs = [await settleWith(db, now), await settleWith(db, now), await settleWith(db, now), await settleWith(db, now)];
  assert.deepEqual(runs, [SETTLE_BATCH, SETTLE_BATCH, 95 - 2 * SETTLE_BATCH, 0]);
  assert.ok(rows.every((row) => row.data.status === 'DELIVERED' && row.version === 2), 'each order delivered once');
});
