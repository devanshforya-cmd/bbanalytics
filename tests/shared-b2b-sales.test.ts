import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseService } from '../src/lib/db/db-service';
import { projectSharedPortal, sharedB2BSales } from '../src/app/api/shared/[token]/projection';
import type { Brand, SharedAccessLink } from '../src/lib/types';

const brands = [
  { id: 'p', code: 'PEE', name: 'Pee Safe', status: 'ACTIVE', subBrands: [{ id: 'sb_pee_furr', name: 'FURR', isActive: true }] },
  { id: 'd', code: 'DOM', name: 'Domina', status: 'ACTIVE' },
] as unknown as Brand[];
const products = [
  { id: 'p1', name: 'Liners 20N', brandCode: 'PEE', sku: 'p1', category: 'Care', mrp: 100, unitPrice: 100 },
  { id: 'p2', name: 'Patches', brandCode: 'PEE', sku: 'p2', category: 'Care', mrp: 100, unitPrice: 100, subBrandId: 'sb_pee_furr' },
  { id: 'p3', name: 'Domina wash', brandCode: 'DOM', sku: 'p3', category: 'Care', mrp: 100, unitPrice: 100 },
];
const sale = (id: string, storeId: string, date: string, lines: [string, string, number][]) => ({ id, entityType: 'BRANCH', entityId: storeId, storeName: storeId, officerId: 'o1', officerName: 'Sushreeya', dateAd: date, dateBs: '', mode: 'SALES', createdAt: `${date}T10:00:00Z`, items: lines.map(([p, b, q]) => ({ productId: p, productName: p, brandCode: b, soldQty: q, shelfQty: 0, previousQty: 0, flaggedDrop: false })) });
const dispatch = (id: string, storeId: string, date: string, lines: [string, string, number][]) => ({ id, storeId, distributorId: 'bb', distributorName: 'x', dispatchDateAd: date, deliveredDateAd: date, status: 'DELIVERED', items: lines.map(([p, b, q]) => ({ productId: p, productName: p, brandCode: b, quantity: q, quantityPcs: q })), createdAt: `${date}T05:00:00Z` });

function service() {
  const db = new DatabaseService({ server: true });
  db.replaceBrands(brands);
  const everyStore = ['b1', 'b2', 'b3', 'r1'];
  db.hydrateSnapshot({
    products: products as any,
    distributors: [{ id: 'bb', name: 'Bhatbhateni', type: 'Retail Chain', city: 'Kathmandu' }, { id: 'ot', name: 'Secret Chain', type: 'Retail Chain', city: 'Pokhara' }] as any,
    branches: [{ id: 'b1', name: 'Boudha', distributorId: 'bb', assignedOfficerName: 'Anju' }, { id: 'b2', name: 'Naxal', distributorId: 'bb' }, { id: 'b3', name: 'Pokhara Lakeside', distributorId: 'ot' }] as any,
    retailers: [{ id: 'r1', name: 'Corner Pharmacy' }] as any,
    dispatches: everyStore.map((id) => dispatch(`dp_${id}`, id, '2026-12-01', [['p1', 'PEE', 100], ['p2', 'PEE', 50], ['p3', 'DOM', 20]])) as any,
    stockCounts: [
      sale('s1', 'b1', '2026-12-04', [['p1', 'PEE', 10], ['p2', 'PEE', 3], ['p3', 'DOM', 1]]),
      sale('s2', 'b2', '2026-12-05', [['p1', 'PEE', 7]]),
      sale('s3', 'b3', '2026-12-05', [['p1', 'PEE', 99]]),
      sale('s4', 'r1', '2026-12-06', [['p1', 'PEE', 55]]),
    ] as any,
    secondaryOrders: [{ id: 'so1', orderNumber: 'SO-1', entityType: 'BRANCH', entityId: 'b1', storeName: 'Boudha', orderDateAd: '2026-12-08', status: 'PENDING_DISPATCH', items: [{ productId: 'p1', productName: 'x', brandCode: 'PEE', cases: 1, unitsPerCase: 50, totalUnits: 50, unitPrice: 80, totalAmount: 4000 }], totalAmount: 4000, totalUnits: 50, createdAt: '2026-12-08T01:00:00Z' }] as any,
  } as any);
  return db;
}
const link = (extra: Partial<SharedAccessLink> = {}): SharedAccessLink => ({ id: 'l', token: 'bb_x', name: 'Pee Safe principal', brandScope: 'ALL', brandFilter: [], allowedPages: ['b2b-monthly-sales'], showCustomerDetails: false, showStaffDetails: false, showOrderRows: false, showProductNames: true, showComboDetails: false, dateRangeType: 'LIVE', isActive: true, accessCount: 0, createdAt: '2026-12-01T00:00:00Z', ...extra } as SharedAccessLink);
const query = (extra: Record<string, string> = {}) => ({ b2bMonth: '2026-12', ...extra });

test('a link for Bhatbhateni shows its branches and nothing else', () => {
  const data = projectSharedPortal(service(), link({ storeScope: { mode: 'SELECTED', ids: ['bb'] } }), query());
  assert.deepEqual(data.link.allowedPages, ['b2b-monthly-sales']);
  const sheet = data.b2bSales!;
  assert.deepEqual(sheet.report.stores.map((row) => row.name).sort(), ['Boudha', 'Naxal']);
  assert.equal(sheet.report.totals.sold, 10 + 3 + 1 + 7);
  assert.deepEqual(sheet.tree.chains.map((node) => node.name), ['Bhatbhateni']);
  assert.deepEqual(sheet.tree.independent, []);
  // Nothing about the rest of the network is in the response.
  const json = JSON.stringify(data);
  for (const secret of ['Secret Chain', 'Pokhara', 'Corner Pharmacy', 'b3', 'r1', 'dp_b3']) assert.ok(!json.includes(secret), secret);
  assert.equal(sheet.report.stores.find((row) => row.name === 'Boudha')!.chain, 'Bhatbhateni');
});

test('a branch added to the chain later is covered without changing the link', () => {
  const db = service();
  db.hydrateSnapshot({ ...(db.exportSnapshot() as any), branches: [...db.getBranches(), { id: 'b9', name: 'Bhaktapur', distributorId: 'bb' } as any] } as any);
  const data = projectSharedPortal(db, link({ storeScope: { mode: 'SELECTED', ids: ['bb'] } }), query());
  assert.deepEqual(data.b2bSales!.report.stores.map((row) => row.name).sort(), ['Bhaktapur', 'Boudha', 'Naxal']);
});

test('what the viewer picks can only narrow the link, never widen it', () => {
  const db = service();
  const scoped = link({ storeScope: { mode: 'SELECTED', ids: ['bb'] } });
  const one = projectSharedPortal(db, scoped, query({ stores: 'b2' })).b2bSales!;
  assert.deepEqual(one.report.stores.map((row) => row.name), ['Naxal']); assert.deepEqual(one.picked, ['b2']);
  // A store outside the link is ignored; with nothing valid left, the whole link shows.
  const outside = projectSharedPortal(db, scoped, query({ stores: 'b3,r1,ot' })).b2bSales!;
  assert.deepEqual(outside.report.stores.map((row) => row.name).sort(), ['Boudha', 'Naxal']); assert.deepEqual(outside.picked, []);
  const mixed = projectSharedPortal(db, scoped, query({ stores: 'b1,b3' })).b2bSales!;
  assert.deepEqual(mixed.report.stores.map((row) => row.name), ['Boudha']);
});

test('a link for one branch, or a branch and a store, hides the chain above and the others', () => {
  const data = projectSharedPortal(service(), link({ storeScope: { mode: 'SELECTED', ids: ['b1', 'r1'] } }), query());
  const sheet = data.b2bSales!;
  assert.deepEqual(sheet.report.stores.map((row) => row.name).sort(), ['Boudha', 'Corner Pharmacy']);
  assert.equal(sheet.report.stores.find((row) => row.name === 'Boudha')!.chain, '');
  assert.ok(!JSON.stringify(data).includes('Bhatbhateni'));
  assert.ok(!JSON.stringify(data).includes('Naxal'));
});

test('no store scope means every store', () => {
  const sheet = projectSharedPortal(service(), link(), query()).b2bSales!;
  assert.equal(sheet.report.stores.length, 4);
  assert.equal(sheet.report.totals.sold, 10 + 3 + 1 + 7 + 99 + 55);
});

test('brands: the link limits them, the viewer narrows them, and sub-brands are offered', () => {
  const db = service();
  const only = projectSharedPortal(db, link({ brandScope: ['PEE'], brandFilter: ['PEE'] }), query()).b2bSales!;
  assert.deepEqual(only.brandOptions.map((option) => option.value), ['PEE', 'PEE/sb_pee_furr']);
  assert.ok(only.report.columns.every((column) => column.brandCode === 'PEE'));
  assert.ok(!JSON.stringify(only).includes('Domina'));
  const furr = projectSharedPortal(db, link({ brandScope: ['PEE'], brandFilter: ['PEE'], storeScope: { mode: 'SELECTED', ids: ['b1'] } }), query({ b2bBrand: 'PEE/sb_pee_furr' })).b2bSales!;
  assert.deepEqual(furr.report.columns.map((column) => column.id), ['p2']); assert.equal(furr.report.totals.sold, 3);
  // A brand outside the link falls back to what the link allows.
  assert.equal(projectSharedPortal(db, link({ brandScope: ['PEE'], brandFilter: ['PEE'] }), query({ b2bBrand: 'DOM' })).b2bSales!.brand, 'PEE');
  const all = projectSharedPortal(db, link(), query()).b2bSales!;
  assert.equal(all.brandOptions[0].value, 'ALL');
});

test('money, staff and product names stay home unless the link allows them', () => {
  const db = service();
  const closed = projectSharedPortal(db, link({ storeScope: { mode: 'SELECTED', ids: ['b1'] }, showProductNames: false }), query()).b2bSales!;
  assert.equal(closed.showMoney, false); assert.equal(closed.showStaff, false);
  const json = JSON.stringify(closed);
  assert.ok(!/"orderCents":[1-9]/.test(json), 'no rupees'); assert.ok(!json.includes('Anju') && !json.includes('Sushreeya'), 'no staff names');
  assert.ok(closed.report.columns.every((column) => /^Product \d+$/.test(column.name))); assert.ok(!json.includes('Liners'));
  const open = projectSharedPortal(db, link({ storeScope: { mode: 'SELECTED', ids: ['b1'] }, showSalesAmounts: true, showStaffDetails: true }), query()).b2bSales!;
  assert.equal(open.report.totals.orderCents, 400000); assert.equal(open.report.stores[0].officer, 'Anju'); assert.ok(open.report.columns.some((column) => column.name === 'Liners 20N'));
});

test('a fixed-date link keeps the B2B sheet inside its dates', () => {
  const sheet = projectSharedPortal(service(), link({ dateRangeType: 'FIXED', dateFrom: '2026-12-05', dateTo: '2026-12-20' }), query({ b2bMonth: '2026-11' })).b2bSales!;
  assert.equal(sheet.month, '2026-12'); assert.equal(sheet.from, '2026-12-05'); assert.equal(sheet.to, '2026-12-20');
  // The 4 Dec sale is before the link's first day.
  assert.equal(sheet.report.days.length, 16);
  assert.equal(sheet.report.stores.find((row) => row.name === 'Boudha')!.sold, 0);
});

test('the viewer can pick any dates the link allows, and nothing beyond them', () => {
  const today = '2026-12-15';
  const rows = (from: string, to: string, extra: Record<string, string> = {}, l = link()) => sharedB2BSales(service(), l, 'ALL', { from, to, ...extra }, today);
  // Two days: only the sales on those days count.
  const first = rows('2026-12-04', '2026-12-04');
  assert.equal(first.from, '2026-12-04'); assert.equal(first.to, '2026-12-04'); assert.equal(first.report.days.length, 1);
  assert.equal(first.report.stores.find((row) => row.name === 'Boudha')!.sold, 14);
  assert.equal(first.report.stores.find((row) => row.name === 'Naxal')!.sold, 0);
  const second = rows('2026-12-05', '2026-12-05');
  assert.equal(second.report.stores.find((row) => row.name === 'Naxal')!.sold, 7);
  // It works across brand and store filters too, and the month label follows the start date.
  const narrowed = rows('2026-12-03', '2026-12-06', { brand: 'PEE', stores: 'b1' });
  assert.equal(narrowed.report.days.length, 4); assert.equal(narrowed.month, '2026-12'); assert.deepEqual(narrowed.report.stores.map((row) => row.name), ['Boudha']);
  assert.equal(narrowed.report.stores[0].sold, 13);
  // A range typed the wrong way round is put right; half a range or nonsense falls back to the month.
  assert.equal(rows('2026-12-06', '2026-12-03').from, '2026-12-03');
  assert.equal(sharedB2BSales(service(), link(), 'ALL', { month: '2026-12', from: '2026-12-04' }, today).from, '2026-12-01');
  assert.equal(sharedB2BSales(service(), link(), 'ALL', { month: '2026-12', from: 'nope', to: '2026-13-45' }, today).from, '2026-12-01');
});

test('a viewer cannot reach past today, past the look-back, past a year, or outside a fixed link', () => {
  const today = '2026-12-15';
  const live = sharedB2BSales(service(), link(), 'ALL', { from: '2026-01-01', to: '2027-06-01' }, today);
  assert.equal(live.to, today); assert.equal(live.maxDate, today); assert.equal(live.minDate, '2025-01-01'); assert.equal(live.maxDays, 366);
  assert.equal(live.report.days.length, 349);
  // Far too long: 366 days at most, counted from the start date.
  const long = sharedB2BSales(service(), link(), 'ALL', { from: '2025-01-01', to: '2026-12-15' }, today);
  assert.equal(long.from, '2025-01-01'); assert.equal(long.to, '2026-01-01'); assert.equal(long.report.days.length, 366);
  // Before the 24-month look-back of a link with no end date.
  assert.equal(sharedB2BSales(service(), link(), 'ALL', { from: '2019-01-01', to: '2019-01-20' }, today).from, '2025-01-01');
  // A fixed link keeps its dates, and the 4 Dec sale before them stays out.
  const fixed = sharedB2BSales(service(), link({ dateRangeType: 'FIXED', dateFrom: '2026-12-05', dateTo: '2026-12-20' }), 'ALL', { from: '2026-12-01', to: '2026-12-30' }, today);
  assert.equal(fixed.from, '2026-12-05'); assert.equal(fixed.to, '2026-12-15'); assert.equal(fixed.minDate, '2026-12-05');
  assert.equal(fixed.report.stores.find((row) => row.name === 'Boudha')!.sold, 0);
  const ended = sharedB2BSales(service(), link({ dateRangeType: 'FIXED', dateFrom: '2026-12-05', dateTo: '2026-12-10' }), 'ALL', { from: '2026-12-01', to: '2026-12-30' }, today);
  assert.equal(ended.to, '2026-12-10'); assert.equal(ended.maxDate, '2026-12-10');
});
