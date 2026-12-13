import test from 'node:test';
import assert from 'node:assert/strict';
import { buildB2BMonthlyReport, b2bCsv, datesBetween, type B2BReportInput, type B2BStore } from '../src/lib/b2b-monthly-report';
import { balanceSheet } from '../src/lib/store-stock';
import { buildStoreTree, coveredStores, pruneTree } from '../src/lib/store-tree';

const product = (id: string, brandCode: string, name: string, subBrandId?: string) => ({ id, name, brandCode, brandId: brandCode, sku: id, category: 'Care', mrp: 100, unitPrice: 100, thresholdQty: 0, subBrandId } as any);
const products = [product('p1', 'PEE', 'Liners 20N'), product('p2', 'PEE', 'Cup SM'), product('p3', 'FUR', 'Patches', 'sb_fur')];
const store = (id: string, name: string, chainName?: string): B2BStore => ({ id, name, kind: 'BRANCH', chainName, place: 'Kathmandu', officerName: 'Anju' });
const stores = [store('b1', 'Boudha', 'Bhatbhateni'), store('b2', 'Naxal', 'Bhatbhateni')];
const item = (productId: string, brandCode: string, qty: number) => ({ productId, productName: productId, brandCode, quantity: qty, quantityPcs: qty });
const dispatch = (id: string, storeId: string, date: string, lines: [string, string, number][]) => ({ id, storeId, distributorId: 'd', distributorName: 'D', dispatchDateAd: date, deliveredDateAd: date, status: 'DELIVERED', items: lines.map(([p, b, q]) => item(p, b, q)), createdAt: `${date}T05:00:00Z` } as any);
const sales = (id: string, storeId: string, date: string, lines: [string, string, number][]) => ({ id, entityType: 'BRANCH', entityId: storeId, storeName: storeId, officerId: 'o', officerName: 'Anju', dateAd: date, dateBs: '', mode: 'SALES', createdAt: `${date}T10:00:00Z`, items: lines.map(([p, b, q]) => ({ productId: p, productName: p, brandCode: b, soldQty: q, shelfQty: 0, previousQty: 0, flaggedDrop: false })) } as any);
const count = (id: string, storeId: string, date: string, lines: [string, string, number][]) => ({ id, entityType: 'BRANCH', entityId: storeId, storeName: storeId, officerId: 'o', officerName: 'Anju', dateAd: date, dateBs: '', mode: 'COUNT', createdAt: `${date}T18:00:00Z`, items: lines.map(([p, b, q]) => ({ productId: p, productName: p, brandCode: b, shelfQty: q, previousQty: 0, flaggedDrop: false })) } as any);
const order = (id: string, storeId: string, date: string, status: string, lines: [string, string, number, number][]) => ({ id, orderNumber: id, entityType: 'BRANCH', entityId: storeId, storeName: storeId, orderDateAd: date, status, items: lines.map(([p, b, units, amount]) => ({ productId: p, productName: p, brandCode: b, cases: 1, unitsPerCase: units, totalUnits: units, unitPrice: amount / units, totalAmount: amount })), totalAmount: lines.reduce((s, l) => s + l[3], 0), totalUnits: 0, createdAt: `${date}T01:00:00Z` } as any);

function input(extra: Partial<B2BReportInput> = {}): B2BReportInput {
  return {
    stores, products, brand: 'ALL', from: '2026-12-01', to: '2026-12-31', withMoney: true,
    dispatches: [
      dispatch('dp1', 'b1', '2026-11-28', [['p1', 'PEE', 100], ['p3', 'FUR', 40]]),
      dispatch('dp2', 'b1', '2026-12-10', [['p1', 'PEE', 50]]),
      dispatch('dp3', 'b2', '2026-12-02', [['p1', 'PEE', 30], ['p2', 'PEE', 20]]),
    ],
    stockCounts: [
      count('c0', 'b1', '2026-11-29', [['p1', 'PEE', 100], ['p3', 'FUR', 40]]),
      sales('s1', 'b1', '2026-12-03', [['p1', 'PEE', 10], ['p3', 'FUR', 4]]),
      sales('s2', 'b1', '2026-12-04', [['p1', 'PEE', 6]]),
      count('c1', 'b1', '2026-12-12', [['p1', 'PEE', 120]]), // 100 - 16 + 50 = 134 on record, 14 gone by count
      sales('s3', 'b2', '2026-12-05', [['p1', 'PEE', 5], ['p2', 'PEE', 2]]),
    ],
    secondaryOrders: [
      order('so1', 'b1', '2026-12-08', 'PENDING_DISPATCH', [['p1', 'PEE', 50, 4000]]),
      order('so2', 'b1', '2026-12-09', 'CANCELLED', [['p1', 'PEE', 10, 900]]),
      order('so3', 'b2', '2026-11-30', 'DELIVERED', [['p1', 'PEE', 10, 900]]),
    ],
    visits: [
      { id: 'v1', entityId: 'b1', dateAd: '2026-12-03' }, { id: 'v2', entityId: 'b1', dateAd: '2026-12-12' }, { id: 'v3', entityId: 'b2', dateAd: '2026-12-05' },
      { id: 'v4', entityId: 'b1', dateAd: '2026-11-20' },
    ] as any,
    callLogs: [
      { id: 'l1', entityId: 'b1', dateAd: '2026-12-02', outcome: 'Order Received' }, { id: 'l2', entityId: 'b1', dateAd: '2026-12-02', outcome: 'No Outcome' },
      { id: 'l3', entityId: 'b1', dateAd: '2026-12-06', outcome: 'Payment Promised' }, { id: 'l4', entityId: 'b2', dateAd: '2026-12-06', outcome: 'No Outcome' },
    ] as any,
    ...extra,
  };
}

test('dates between are inclusive and bounded', () => {
  assert.deepEqual(datesBetween('2026-12-30', '2027-01-02'), ['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
  assert.deepEqual(datesBetween('2026-12-05', '2026-12-01'), []);
  assert.equal(datesBetween('2020-01-01', '2026-12-31').length, 366);
});

test('every total matches the store pages and the days add up to the month', () => {
  const data = input();
  const report = buildB2BMonthlyReport(data);
  const sheet = (id: string) => balanceSheet({ storeId: id, dispatches: data.dispatches.filter((d: any) => d.storeId === id), secondaryOrders: data.secondaryOrders.filter((o) => o.entityId === id), stockCounts: data.stockCounts.filter((c) => c.entityId === id) }, '2026-12-01', '2026-12-31');
  for (const row of report.stores) {
    const own = sheet(row.id);
    assert.equal(row.sold, own.totals.sold, `${row.name} sold`);
    assert.equal(row.received, own.totals.received, `${row.name} received`);
    assert.equal(row.closing, own.totals.closing, `${row.name} closing`);
    assert.equal(row.opening, own.totals.opening, `${row.name} opening`);
  }
  const daySold = report.days.reduce((sum, day) => sum + day.sold, 0);
  const dayReceived = report.days.reduce((sum, day) => sum + day.received, 0);
  assert.equal(daySold, report.totals.sold);
  assert.equal(dayReceived, report.totals.received);
  for (const column of report.columns) assert.equal(report.days.reduce((sum, day) => sum + (day.soldByProduct[column.id] || 0), 0), report.soldByProduct[column.id] || 0, column.name);
  // Boudha: 16 sold + 4 FUR + the count found 14 more Liners gone; Naxal: 5 + 2.
  assert.equal(report.stores.find((row) => row.id === 'b1')!.sold, 10 + 4 + 6 + 14);
  assert.equal(report.stores.find((row) => row.id === 'b2')!.sold, 7);
  assert.equal(report.totals.sold, 41);
  // Each store's products add up to the store.
  for (const row of report.stores) assert.equal(Object.values(row.soldByProduct).reduce((a, b) => a + b, 0), row.sold);
});

test('orders skip cancelled and out-of-month ones; calls and visits count only inside the dates', () => {
  const report = buildB2BMonthlyReport(input());
  const boudha = report.stores.find((row) => row.id === 'b1')!;
  assert.equal(boudha.orders, 1); assert.equal(boudha.orderUnits, 50); assert.equal(boudha.orderCents, 400000);
  assert.equal(report.stores.find((row) => row.id === 'b2')!.orders, 0);
  assert.equal(boudha.visits, 2); assert.equal(boudha.calls, 3); assert.equal(boudha.productiveCalls, 2); assert.equal(boudha.productivePct, 66.7);
  // Days worked: visits and stock entries (3, 4, 12 Dec) for Boudha.
  assert.equal(boudha.activeDays, 3);
  assert.equal(boudha.unitsPerDay, Math.round((34 / 3) * 100) / 100);
  assert.equal(boudha.unitsPerProductiveCall, 17);
  assert.equal(report.totals.calls, 4); assert.equal(report.totals.productivePct, 50);
});

test('brand and sub-brand filters leave out other products everywhere', () => {
  const peesafe = buildB2BMonthlyReport(input({ brand: 'PEE' }));
  assert.deepEqual(peesafe.columns.map((c) => c.id), ['p2', 'p1']); // by name: Cup SM, Liners 20N
  assert.equal(peesafe.totals.sold, 10 + 6 + 14 + 5 + 2);
  const furr = buildB2BMonthlyReport(input({ brand: 'FUR/sb_fur' }));
  assert.deepEqual(furr.columns.map((c) => c.id), ['p3']);
  assert.equal(furr.totals.sold, 4);
  assert.equal(furr.totals.orders, 0);
  // A viewer limited to FUR never sees PEE, even when the filter asks for everything.
  const limited = buildB2BMonthlyReport(input({ allowedBrands: ['FUR'] }));
  assert.deepEqual(limited.columns.map((c) => c.id), ['p3']);
  assert.equal(limited.totals.sold, 4);
});

test('without money no rupee amount is worked out or written', () => {
  const report = buildB2BMonthlyReport(input({ withMoney: false }));
  assert.equal(report.totals.orderCents, 0);
  assert.ok(report.stores.every((row) => row.orderCents === 0)); assert.ok(report.products.every((row) => row.orderCents === 0));
  for (const view of ['stores', 'days', 'products'] as const) assert.ok(!/NPR/.test(b2bCsv(report, view, { showMoney: true, showStaff: false })), view);
  const withMoney = b2bCsv(buildB2BMonthlyReport(input()), 'stores', { showMoney: true, showStaff: false });
  assert.ok(/Order value \(NPR\)/.test(withMoney)); assert.ok(withMoney.includes('4000'));
});

test('staff names are written only when allowed, and formulas are defused', () => {
  const report = buildB2BMonthlyReport(input({ stores: [{ ...stores[0], name: '=HYPERLINK("x")' }, stores[1]] }));
  const hidden = b2bCsv(report, 'stores', { showMoney: false, showStaff: false });
  assert.ok(!hidden.includes('Anju')); assert.ok(!hidden.includes('Officer'));
  assert.ok(b2bCsv(report, 'stores', { showMoney: false, showStaff: true }).includes('Anju'));
  assert.ok(hidden.includes(`"'=HYPERLINK`));
  assert.ok(b2bCsv(report, 'days', { showMoney: false, showStaff: false }).includes('Stock at the end'));
  assert.ok(b2bCsv(report, 'matrix', { showMoney: false, showStaff: false, measure: 'closing' }).split('\n').length >= 3);
});

test('a chain covers every branch under it, including new ones; a branch covers only itself', () => {
  const tree = buildStoreTree(
    [{ id: 'bb', name: 'Bhatbhateni', type: 'Chain' }, { id: 'ot', name: 'Other chain', type: 'Chain' }],
    [{ id: 'b1', name: 'Boudha', distributorId: 'bb' }, { id: 'b2', name: 'Naxal', distributorId: 'bb' }, { id: 'b3', name: 'Thamel', distributorId: 'ot' }],
    [{ id: 'r1', name: 'Corner shop' }, { id: 'r2', name: 'Chain store', distributorId: 'bb' }],
  );
  assert.deepEqual(coveredStores(tree, ['bb']).map((s) => s.id).sort(), ['b1', 'b2', 'r2']);
  assert.deepEqual(coveredStores(tree, ['bb'])[0].parentName, 'Bhatbhateni');
  assert.deepEqual(coveredStores(tree, ['b3', 'r1']).map((s) => s.id).sort(), ['b3', 'r1']);
  assert.equal(coveredStores(tree, 'ALL').length, 5);
  assert.deepEqual(coveredStores(tree, ['bb', 'b1']).map((s) => s.id).sort(), ['b1', 'b2', 'r2']);
  // The pruned tree holds only what was picked: no other chain, and no chain above a picked branch.
  const pruned = pruneTree(tree, ['bb', 'b3']);
  assert.deepEqual(pruned.chains.map((n) => n.name), ['Bhatbhateni']);
  assert.deepEqual(pruned.independent.map((n) => n.name), ['Thamel']);
  assert.ok(!JSON.stringify(pruned).includes('Other chain'));
  assert.equal(pruned.total, 5);
});
