import test from 'node:test';
import assert from 'node:assert/strict';
import { dispatchBelongsToStore, storeOrdersWithDispatches } from '../src/lib/store-records';

const bk = { id: 'dist_bk', name: 'B.K Marketing' };
const disp = (id: string, extra: Record<string, unknown> = {}) => ({
  id, dispatchNumber: id.toUpperCase(), status: 'DELIVERED', storeId: 'dist_bk', storeName: 'B.K Marketing', entityType: 'DISTRIBUTOR',
  distributorId: 'dist_bk', distributorName: 'B.K Marketing', dispatchDateAd: '2026-11-30', dispatchDateBs: '2083-08-14', createdBy: 'aayush', createdAt: '2026-11-30T10:00:00Z',
  totalAmount: 1000, items: [{ productId: 'p1', productName: 'Roll-on', brandCode: 'FORYA', quantity: 10, unitPrice: 100, unitsPerCarton: 5 }], ...extra,
});

test('orders made straight in Orders & dispatch show in the store history', () => {
  const rows = storeOrdersWithDispatches([], [disp('dp-0006'), disp('dp-0007', { storeId: 'dist_kk', storeName: 'KK MART', distributorId: 'dist_kk' })], (d) => dispatchBelongsToStore(d, bk));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].orderNumber, 'DP-0006');
  assert.equal(rows[0].status, 'DELIVERED');
  assert.equal(rows[0].totalUnits, 10);
  assert.equal(rows[0].items[0].cases, 2);
});

test('a dispatch made from a store order is not listed twice', () => {
  const order = { id: 'so1', dispatchId: 'dp-0001', orderDateAd: '2026-11-29', createdAt: '2026-11-29T00:00:00Z' };
  const rows = storeOrdersWithDispatches([order], [disp('dp-0001', { orderId: 'so1' })], () => true);
  assert.deepEqual(rows.map((r) => r.id), ['so1']);
});

test('older dispatches without a store id match by name', () => {
  assert.equal(dispatchBelongsToStore({ storeName: ' b.k marketing ' }, bk), true);
  assert.equal(dispatchBelongsToStore({ storeId: 'other', storeName: 'B.K Marketing' }, bk), false);
});
