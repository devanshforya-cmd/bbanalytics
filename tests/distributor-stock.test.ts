import test from 'node:test';
import assert from 'node:assert/strict';
import { balanceSheet, currentStock, mergeSheets, stockMovements, supplyLog } from '../src/lib/store-stock.ts';
import { countSheet, storeStockStatus } from '../src/lib/stock-count-sheet.ts';

const DIST = 'dist1';
const STORE = 'ret1';
const product = (id: string) => ({ productId: id, productName: id, brandCode: 'BB_FOR' });
const line = (id: string, quantity: number) => ({ ...product(id), quantity, quantityPcs: quantity });

/** An order billed to a store inside the distributor: its dispatch order is created at once. */
const billed = (over: Record<string, unknown>) => ({
  id: 'dp1', dispatchNumber: 'DP-0001', orderId: 'so1', orderNumber: 'SO-0001', storeId: STORE, storeName: 'Sagar Mart', entityType: 'RETAILER',
  fulfilledBy: 'DISTRIBUTOR', fulfillerId: DIST, fulfillerName: 'Mahalaxmi', distributorId: STORE, distributorName: 'Sagar Mart',
  status: 'ORDER_RECEIVED', orderDateAd: '2026-12-05', dispatchDateAd: '', dispatchDateBs: '', createdBy: 'x', createdAt: '2026-12-05T06:00:00Z', items: [line('p1', 24)], ...over,
}) as any;
const counted = (id: string, entityId: string, dateAd: string, items: Record<string, number>, createdAt: string) => ({
  id, officerId: 'u', officerName: 'Rep', entityType: entityId === DIST ? 'DISTRIBUTOR' : 'RETAILER', entityId, storeName: entityId, dateBs: '', dateAd,
  items: Object.entries(items).map(([productId, shelfQty]) => ({ ...product(productId), shelfQty, previousQty: 0, flaggedDrop: false })), createdAt,
}) as any;

const base = { storeId: DIST, secondaryOrders: [] as any[] };

test('an order billed to a store inside the distributor takes the units off at billing, before delivery', () => {
  const input = { ...base, dispatches: [billed({})], stockCounts: [counted('c1', DIST, '2026-12-01', { p1: 100 }, '2026-12-01T08:00:00Z')] };
  const moves = stockMovements(input);
  assert.deepEqual(moves.map((m) => [m.kind, m.change, m.balanceBefore, m.balanceAfter]), [['COUNT', 100, 0, 100], ['SUPPLIED', -24, 100, 76]]);
  const out = moves[1];
  assert.equal(out.dateAd, '2026-12-05');
  assert.equal(out.toStoreName, 'Sagar Mart');
  assert.equal(out.orderNumber, 'SO-0001');
  assert.equal(out.dispatchNumber, 'DP-0001');
  assert.equal(out.deliveryStatus, 'ORDER_RECEIVED', 'not delivered yet, and the stock is already off');
  assert.equal(currentStock(input).get('p1'), 76);
});

test('delivery later changes nothing at the distributor; the store gets the units then, so the network total only moves once', () => {
  const orderBilled = billed({});
  const delivered = billed({ status: 'DELIVERED', deliveredDateAd: '2026-12-06' });
  const counts = [counted('c1', DIST, '2026-12-01', { p1: 100 }, '2026-12-01T08:00:00Z'), counted('c2', STORE, '2026-12-01', { p1: 10 }, '2026-12-01T09:00:00Z')];
  const total = (dispatches: any[]) => (currentStock({ storeId: DIST, dispatches, secondaryOrders: [], stockCounts: counts }).get('p1') || 0) + (currentStock({ storeId: STORE, dispatches, secondaryOrders: [], stockCounts: counts }).get('p1') || 0);
  assert.equal(currentStock({ storeId: DIST, dispatches: [delivered], secondaryOrders: [], stockCounts: counts }).get('p1'), 76);
  assert.equal(currentStock({ storeId: STORE, dispatches: [delivered], secondaryOrders: [], stockCounts: counts }).get('p1'), 34);
  assert.equal(total([delivered]), 110, 'after delivery 76 + 34 = the 110 that existed');
  assert.equal(total([orderBilled]), 86, 'while it is on the way the 24 are in neither place: 76 + 10');
});

test('a cancelled order puts the units back, and both lines are listed', () => {
  const cancelled = billed({ status: 'CANCELLED', statusHistory: [{ status: 'ORDER_RECEIVED', at: '2026-12-05T06:00:00Z', byName: 'x' }, { status: 'CANCELLED', at: '2026-12-07T04:00:00Z', byName: 'x' }] });
  const input = { ...base, dispatches: [cancelled], stockCounts: [counted('c1', DIST, '2026-12-01', { p1: 100 }, '2026-12-01T08:00:00Z')] };
  const moves = stockMovements(input);
  assert.deepEqual(moves.map((m) => [m.kind, m.dateAd, m.balanceAfter]), [['COUNT', '2026-12-01', 100], ['SUPPLIED', '2026-12-05', 76], ['RESTORED', '2026-12-07', 100]]);
  const sheet = balanceSheet(input, '2026-12-01', '2026-12-10');
  assert.equal(sheet.rows[0].supplied, 24);
  assert.equal(sheet.rows[0].restored, 24);
  assert.equal(sheet.rows[0].closing, 100);
  assert.equal(supplyLog(input)[0].cancelled, true);
});

test('a count taken after the billing already shows the units, so cancelling does not add them twice', () => {
  const cancelled = billed({ status: 'CANCELLED', statusHistory: [{ status: 'CANCELLED', at: '2026-12-09T04:00:00Z', byName: 'x' }] });
  const input = { ...base, dispatches: [cancelled], stockCounts: [counted('c1', DIST, '2026-12-01', { p1: 100 }, '2026-12-01T08:00:00Z'), counted('c2', DIST, '2026-12-07', { p1: 100 }, '2026-12-07T08:00:00Z')] };
  const moves = stockMovements(input);
  const restored = moves.find((m) => m.kind === 'RESTORED')!;
  assert.equal(restored.change, 0);
  assert.equal(restored.note, 'Already in a later count');
  assert.equal(currentStock(input).get('p1'), 100);
});

test('orders billed before the first count are listed but do not move the balance: the opening count sets it', () => {
  const input = { ...base, dispatches: [billed({ orderDateAd: '2026-11-20', createdAt: '2026-11-20T06:00:00Z' })], stockCounts: [counted('c1', DIST, '2026-12-01', { p1: 100 }, '2026-12-01T08:00:00Z')] };
  const moves = stockMovements(input);
  assert.equal(moves[0].kind, 'SUPPLIED');
  assert.equal(moves[0].preOpening, true);
  assert.equal(moves[1].opening, true);
  assert.equal(moves[1].balanceBefore, 0);
  assert.equal(currentStock(input).get('p1'), 100);
  // The period that holds both: the identity still adds up, because the early order is outside it.
  const row = balanceSheet(input, '2026-11-01', '2026-12-31').rows[0];
  assert.equal(row.supplied, 0);
  assert.equal(row.closing, row.opening + row.received - row.supplied + row.restored - row.sold + row.found);
  assert.equal(row.closing, 100);
  assert.equal(supplyLog(input)[0].lines[0].beforeFirstCount, true);
});

test('a distributor never counted shows what went out as a negative balance, until the first count', () => {
  const input = { ...base, dispatches: [billed({})], stockCounts: [] as any[] };
  assert.equal(currentStock(input).get('p1'), -24);
  const row = balanceSheet(input, '2026-12-01', '2026-12-31').rows[0];
  assert.equal(row.status, 'NEGATIVE');
  assert.equal(row.closing, -24);
});

test('on the day of a count: billed after the count comes off it; billed before the count is covered by it', () => {
  const dispatch = billed({ orderDateAd: '2026-12-05', createdAt: '2026-12-05T10:00:00Z' });
  const countBefore = counted('c1', DIST, '2026-12-05', { p1: 100 }, '2026-12-05T04:00:00Z');
  const countAfter = counted('c1', DIST, '2026-12-05', { p1: 100 }, '2026-12-05T14:00:00Z');
  assert.equal(currentStock({ ...base, dispatches: [dispatch], stockCounts: [countBefore] }).get('p1'), 76);
  assert.equal(currentStock({ ...base, dispatches: [dispatch], stockCounts: [countAfter] }).get('p1'), 100);
});

test('balance sheet adds up with supplies, and goes-per-day follows what is billed to stores', () => {
  const input = {
    ...base,
    dispatches: [
      billed({ id: 'a', dispatchNumber: 'DP-1', orderNumber: 'SO-1', orderDateAd: '2026-12-03', createdAt: '2026-12-03T06:00:00Z', items: [line('p1', 20)] }),
      billed({ id: 'b', dispatchNumber: 'DP-2', orderNumber: 'SO-2', orderDateAd: '2026-12-06', createdAt: '2026-12-06T06:00:00Z', items: [line('p1', 10)], storeId: 'ret2', storeName: 'Gita Store' }),
      { id: 'in', dispatchNumber: 'DP-9', storeId: DIST, status: 'DELIVERED', deliveredDateAd: '2026-12-04', distributorId: DIST, distributorName: 'M', dispatchDateAd: '2026-12-04', dispatchDateBs: '', createdBy: 'x', createdAt: '2026-12-04T05:00:00Z', items: [line('p1', 50)] } as any,
    ],
    stockCounts: [counted('c1', DIST, '2026-12-01', { p1: 100 }, '2026-12-01T08:00:00Z')],
  };
  const row = balanceSheet(input, '2026-12-01', '2026-12-10').rows[0];
  assert.equal(row.opening, 100);
  assert.equal(row.received, 50);
  assert.equal(row.supplied, 30);
  assert.equal(row.closing, 120);
  assert.equal(row.closing, row.opening + row.received - row.supplied + row.restored - row.sold + row.found);
  assert.equal(row.perDay, 3, '30 units billed over 10 days');
  assert.equal(row.soldPerDay, 0);
  const log = supplyLog(input);
  assert.deepEqual(log.map((entry) => [entry.dispatchNumber, entry.storeName, entry.units]), [['DP-2', 'Gita Store', 10], ['DP-1', 'Sagar Mart', 20]], 'newest first');
  assert.deepEqual(log[1].lines.map((l) => [l.balanceBefore, l.qty, l.balanceAfter]), [[100, 20, 80]]);
  assert.deepEqual(log[0].lines.map((l) => [l.balanceBefore, l.qty, l.balanceAfter]), [[130, 10, 120]], 'the second order starts from what the first and the delivery left');
});

test('combined with its stores, units passed on are a transfer: the pace is what the stores sell', () => {
  const dispatches = [billed({ status: 'DELIVERED', deliveredDateAd: '2026-12-06' })];
  const counts = [counted('c1', DIST, '2026-12-01', { p1: 100 }, '2026-12-01T08:00:00Z'), counted('c2', STORE, '2026-12-01', { p1: 10 }, '2026-12-01T09:00:00Z'),
    { ...counted('s1', STORE, '2026-12-08', { p1: 24 }, '2026-12-08T09:00:00Z'), mode: 'SALES', items: [{ ...product('p1'), soldQty: 10, shelfQty: 24, previousQty: 34, flaggedDrop: false }] }];
  const sheets = [DIST, STORE].map((storeId) => balanceSheet({ storeId, dispatches, secondaryOrders: [], stockCounts: counts }, '2026-12-01', '2026-12-10'));
  const merged = mergeSheets(sheets);
  const row = merged.rows[0];
  assert.equal(row.closing, 76 + 24);
  assert.equal(row.supplied, 24);
  assert.equal(row.received, 24);
  assert.equal(row.perDay, 1, 'only the 10 the store sold, over 10 days, not the 24 passed on as well');
  assert.equal(merged.totals.supplied, 24);
  const labelled = row.movements.map((m) => m.holderId);
  assert.ok(labelled.includes(DIST) && labelled.includes(STORE), 'each line says whose stock it moved');
});

test('only orders this distributor fulfils reduce its stock', () => {
  const input = {
    ...base,
    dispatches: [billed({ id: 'w', fulfilledBy: 'WAREHOUSE', fulfillerId: undefined }), billed({ id: 'x', fulfillerId: 'someone-else' }), billed({ id: 'y', storeId: DIST })],
    stockCounts: [counted('c1', DIST, '2026-12-01', { p1: 100 }, '2026-12-01T08:00:00Z')],
  };
  assert.equal(currentStock(input).get('p1'), 100);
});

test('the count form: a distributor expects what its stock records say, and a new distributor lists every active product', () => {
  const products = ['p1', 'p2'].map((id) => ({ id, name: id, brandCode: 'BB_FOR', active: true, sku: id })) as any[];
  const input = { ...base, dispatches: [billed({})], stockCounts: [counted('c1', DIST, '2026-12-01', { p1: 100 }, '2026-12-01T08:00:00Z')] };
  const stock = currentStock(input);
  const sheet = countSheet({ storeId: DIST, products, secondaryOrders: [], stockCounts: input.stockCounts, todayAd: '2026-12-10', stock, distributor: true });
  assert.equal(sheet.rows.find((row) => row.productId === 'p1')!.expected, 76, 'not the old count of 100');
  const fresh = countSheet({ storeId: 'dist2', products, secondaryOrders: [], stockCounts: [], todayAd: '2026-12-10', brandCodes: null, distributor: true });
  assert.deepEqual(fresh.rows.map((row) => row.productId).sort(), ['p1', 'p2']);
  const plain = countSheet({ storeId: 'ret9', products, secondaryOrders: [], stockCounts: [], todayAd: '2026-12-10', brandCodes: null });
  assert.equal(plain.rows.length, 0, 'a store with no brands set still lists nothing, as before');
});

test('a distributor is due for a count by the same days rule as a store', () => {
  const counts = [counted('c1', DIST, '2026-11-20', { p1: 100 }, '2026-11-20T08:00:00Z')];
  assert.equal(storeStockStatus(DIST, counts, [], '2026-12-14').daysSinceCount, 24);
  assert.equal(storeStockStatus('dist-never', counts, [], '2026-12-14').daysSinceCount, null);
});

test('a later count is compared with what the system showed: short, extra and matching, per product and in total', () => {
  const input = {
    ...base,
    dispatches: [billed({ items: [line('p1', 24), line('p2', 10), line('p3', 5)] })],
    stockCounts: [
      counted('c1', DIST, '2026-12-01', { p1: 100, p2: 50, p3: 20 }, '2026-12-01T08:00:00Z'),
      // after billing the system shows p1 76, p2 40, p3 15; the distributor counts 70 (short 6), 40 (matches), 18 (3 extra)
      counted('c2', DIST, '2026-12-10', { p1: 70, p2: 40, p3: 18 }, '2026-12-10T08:00:00Z'),
    ],
  };
  const sheet = balanceSheet(input, '2026-12-01', '2026-12-31');
  const row = (id: string) => sheet.rows.find((r) => r.productId === id)!;
  assert.equal(row('p1').countDifference, -6);
  assert.equal(row('p2').countDifference, 0);
  assert.equal(row('p3').countDifference, 3);
  assert.equal(sheet.totals.countDifference, -3);
  // the count statement says what the system had and by how much the count differed
  const count = row('p1').movements.filter((m) => m.kind === 'COUNT' && !m.opening)[0];
  assert.equal(count.balanceBefore, 76);
  assert.equal(count.counted, 70);
  assert.equal(count.change, -6);
  // closing stock is what was counted
  assert.equal(row('p1').closing, 70);
});
