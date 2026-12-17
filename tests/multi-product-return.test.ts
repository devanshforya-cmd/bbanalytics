import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseService } from '../src/lib/db/db-service';
import { DEFAULT_SUPER_ADMIN } from './fixtures';
import { buildReturnLines, describeReturnLines, returnableLines } from '../src/lib/return-lines';
import { linesComingBack } from '../src/lib/order-tickets';
import type { Brand, Combo, Order, Product, ReturnEntry } from '../src/lib/types';

const product = (id: string, name: string, mrp: number): Product => ({ id, name, mrp, brandId: 'b', brandCode: 'BRAND', sku: `SKU-${id}`, category: 'Care', unitPrice: mrp, thresholdQty: 0, keywords: [], active: true });
const A = product('a', 'Body Wash', 700), B = product('b', 'Shampoo', 800), C = product('c', 'Conditioner', 800);
const brand = { id: 'b', code: 'BRAND', name: 'Brand', isActive: true, status: 'ACTIVE', color: '#000' } as Brand;
const kit = { id: 'kit', name: 'Hair Kit', brandCode: 'BRAND', comboPrice: 1500, totalOriginalMrp: 1600, items: [{ productId: 'b', productName: B.name, quantity: 1 }, { productId: 'c', productName: C.name, quantity: 1 }] } as unknown as Combo;
const order: Order = {
  id: 'o1', orderNumber: 'BR-1', brandCode: 'BRAND', orderDateAd: '2026-11-10', orderDateBs: '2083-07-24', platform: 'WhatsApp', customerName: 'Sita', customerPhone: '9800000001',
  province: 'Bagmati', district: 'Kathmandu', address: 'Baneshwor', deliveryMethod: 'Pathao', paymentTerms: 'COD', orderType: 'NEW',
  items: [
    { productId: 'a', productName: A.name, brandCode: 'BRAND', quantity: 3, unitPrice: 700, totalPrice: 2100 },
    { productId: 'kit', productName: kit.name, brandCode: 'BRAND', quantity: 2, unitPrice: 1500, totalPrice: 3000 },
  ],
  totalAmount: 5100, status: 'DELIVERED', source: 'MANUAL', dispatchedDateAd: '2026-11-11', createdAt: '2026-11-10T00:00:00Z',
};
const customer = { id: 'c1', phone: '9800000001', name: 'Sita', totalOrders: 1, totalDelivered: 1, totalReturns: 0, totalDeliveryFailures: 0, totalCancellations: 0, totalComplaints: 0, totalReviews: 0, brandsPurchased: ['BRAND'], karmaScore: 80, activeFlags: [], segment: 'REGULAR' };

function workspace() {
  const db = new DatabaseService({ server: true }); db.replaceBrands([brand]);
  db.hydrateSnapshot({ products: [A, B, C], combos: [kit], orders: [order], customers: [customer], influencers: [] } as any, DEFAULT_SUPER_ADMIN);
  return db;
}
const lines = (returns: ReturnEntry[] = []) => returnableLines(order, [kit], returns);
const key = (name: string) => lines().find((line) => line.productName === name && !line.wholeCombo)!.key;

/** What the form hands to addReturn for a set of ticked lines. */
function logReturn(db: DatabaseService, picks: Record<string, number>) {
  const built = buildReturnLines(lines(db.getReturns('ALL')), picks);
  assert.equal(built.problem, undefined);
  const [first] = built.lines, many = built.lines.length > 1;
  return db.addReturn({
    orderId: order.id, orderNumber: order.orderNumber, brandCode: 'BRAND', productId: first.productId, productName: many ? `${first.productName} +${built.lines.length - 1} more` : first.productName,
    ...(!many && first.comboId ? { comboId: first.comboId, comboName: first.comboName } : {}), ...(many ? { lines: built.lines } : {}),
    customerName: order.customerName, customerPhone: order.customerPhone, dateAd: '2026-11-14', dateBs: '2083-07-28', orderProcessedDateAd: order.orderDateAd, orderProcessedDateBs: order.orderDateBs,
    platform: order.platform, quantity: built.lines.reduce((sum, line) => sum + line.quantity, 0), reasonCategory: 'Damage', orderStatus: 'Pending', valley: 'Inside', issueCategories: [],
  });
}

test('several ticked products become one return with a line each', () => {
  const picks = { a: 2, [key('Shampoo')]: 1 };
  const built = buildReturnLines(lines(), picks);
  assert.equal(built.problem, undefined);
  assert.deepEqual(built.lines.map((line) => [line.productId, line.quantity, line.kind, line.comboName]), [['a', 2, 'BACK', undefined], ['b', 1, 'BACK', 'Hair Kit']]);
  assert.equal(describeReturnLines(built.lines), '2× Body Wash, 1× Shampoo (from Hair Kit)');
});

test('nothing ticked, too many units, or a used-up product is refused with a clear message', () => {
  assert.match(buildReturnLines(lines(), {}).problem!, /Choose which products came back/);
  assert.match(buildReturnLines(lines(), { a: 4 }).problem!, /Body Wash: enter a quantity between 1 and 3/);
  assert.match(buildReturnLines(lines(), { a: 0 }).problem!, /between 1 and 3/);
  const db = workspace();
  logReturn(db, { a: 3 });
  assert.match(buildReturnLines(lines(db.getReturns('ALL')), { a: 1 }).problem!, /already been returned/);
});

test('a whole combo and single products from the same combo cannot be returned together beyond what is left', () => {
  // 2 kits ordered: 2 whole sets would use every Shampoo, so one more Shampoo does not exist.
  assert.match(buildReturnLines(lines(), { kit: 2, [key('Shampoo')]: 1 }).problem!, /Return the whole combo or the single products, not both/);
  // 1 set + 1 loose Shampoo from the second kit is fine.
  assert.equal(buildReturnLines(lines(), { kit: 1, [key('Shampoo')]: 1 }).problem, undefined);
});

test('one return, many products: one ticket, one karma event, metrics see every product, and what is left to return updates', () => {
  const db = workspace();
  const saved = logReturn(db, { a: 2, [key('Shampoo')]: 1, [key('Conditioner')]: 1 });
  assert.equal(db.getOrderIssues('ALL').length, 1, 'one ticket');
  assert.equal(saved.quantity, 4);
  assert.equal(saved.productName, 'Body Wash +2 more');
  assert.equal(linesComingBack(saved).length, 3);
  assert.match(saved.timeline![0].note, /2× Body Wash, 1× Shampoo, 1× Conditioner/);
  const owner = db.getCustomerByPhone('9800000001')!;
  assert.equal(owner.totalReturns, 1, 'one return is one karma event, however many products');
  const single = workspace(); logReturn(single, { a: 1 });
  assert.equal(owner.karmaScore, single.getCustomerByPhone('9800000001')!.karmaScore, 'karma drops the same as for a one-product return');
  assert.ok(owner.karmaScore < 80, 'and it does drop');
  const rows = db.getReturns('ALL');
  assert.deepEqual(rows.map((row) => [row.productId, row.quantity, row.comboId || '']), [['a', 2, ''], ['b', 1, 'kit'], ['c', 1, 'kit']]);
  assert.equal(rows[0].id, saved.id);
  const left = lines(rows);
  assert.equal(left.find((line) => line.key === 'a')!.remaining, 1);
  assert.equal(left.find((line) => line.key === key('Shampoo'))!.remaining, 1);
  assert.equal(left.find((line) => line.key === 'kit')!.remaining, 1, 'one complete kit is still returnable');
});

test('a single ticked product is saved exactly as before: no lines, same shape', () => {
  const db = workspace();
  const saved = logReturn(db, { a: 1 });
  assert.equal(saved.lines, undefined);
  assert.equal(saved.productName, 'Body Wash');
  assert.equal(db.getReturns('ALL').length, 1);
  const part = logReturn(db, { [key('Shampoo')]: 1 });
  assert.equal(part.comboId, 'kit');
  assert.equal(part.comboName, 'Hair Kit');
});

test('the exchange for a multi-product return can be linked to the one ticket', () => {
  const db = workspace();
  const saved = logReturn(db, { a: 1, [key('Shampoo')]: 1 });
  const replacement: Order = { ...order, id: 'o2', orderNumber: 'BR-2', exchangeRequested: true, items: [{ productId: 'a', productName: A.name, brandCode: 'BRAND', quantity: 1, unitPrice: 0, totalPrice: 0 }], totalAmount: 0, status: 'PENDING' } as Order;
  db.hydrateSnapshot({ products: [A, B, C], combos: [kit], orders: [order, replacement], customers: [customer], influencers: [], returns: [saved] } as any, DEFAULT_SUPER_ADMIN);
  const linked = db.linkExchangeOrder(saved.id, 'o2');
  assert.equal(linked.orderStatus, 'Exchanged');
  assert.equal(linked.exchangeOrderId, 'o2');
  assert.equal(db.getOrderIssues('ALL').length, 1);
});
