import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseService } from '../src/lib/db/db-service.ts';
import {
  clearShelfDraft, clearStockDraft, flushVisitDrafts, hasEntries, loadShelfDraft, loadStockDraft, pendingDraftActions,
  saveShelfDraft, saveStockDraft, saveVisitShelf, saveVisitStock, savedQuantities, visitStockSheet, type VisitStop,
} from '../src/lib/visit-drafts.ts';

const rider: any = { id: 'rider1', fullName: 'Rider One', email: '', phone: '', role: 'SUPER_ADMIN', isSuperAdmin: true, active: true, assignedBrands: ['ALL'], permissions: {}, customPermissions: {} };
const product = (id: string, name: string) => ({ id, name, mrp: 100, brandId: 'b', brandCode: 'BRAND', sku: `SKU-${id}`, category: 'Care', unitPrice: 100, thresholdQty: 0, keywords: [], active: true });
const earlier = { id: 'sc0', officerId: 'rider1', officerName: 'Rider One', entityType: 'RETAILER', entityId: 'r1', storeName: 'Shop', dateAd: '2026-11-20', dateBs: '', createdAt: '2026-11-20T05:00:00Z', mode: 'COUNT',
  items: ['p1', 'p2', 'p3'].map((productId) => ({ productId, productName: productId, brandCode: 'BRAND', shelfQty: 10, previousQty: 0, flaggedDrop: false })) };
const stop: VisitStop = { id: 'beat1', entityId: 'r1', entityType: 'RETAILER', storeName: 'Shop', dateAd: '2026-12-06', dateBs: '2083-08-21' };

function workspace() {
  const db = new DatabaseService({ server: true });
  db.replaceUsers([rider]);
  db.hydrateSnapshot({ products: [product('p1', 'Body Wash'), product('p2', 'Shampoo'), product('p3', 'Roll-on')], combos: [], stockCounts: [earlier], shelfPhotos: [] } as any, rider);
  return db;
}
function fakeStorage() {
  const map = new Map<string, string>();
  return { map, getItem: (k: string) => (map.has(k) ? map.get(k)! : null), setItem: (k: string, v: string) => { map.set(k, v); }, removeItem: (k: string) => { map.delete(k); } };
}
const photo = (n: number) => `/api/drive/files/photo${String(n).padStart(10, '0')}`;

test('numbers typed but not saved are kept for the visit and come back as they were', () => {
  const store = fakeStorage();
  assert.equal(loadStockDraft('rider1', 'beat1', store), null);
  saveStockDraft('rider1', 'beat1', { mode: 'COUNT', quantities: { COUNT: { p1: 4, p2: null }, SALES: {} }, extraIds: ['p9'] }, store);
  const draft = loadStockDraft('rider1', 'beat1', store)!;
  assert.deepEqual(draft.quantities.COUNT, { p1: 4 }, 'an empty box is not stored');
  assert.deepEqual(draft.extraIds, ['p9']);
  assert.ok(hasEntries(draft));
  // Another visit, or another person on the same phone, does not see it.
  assert.equal(loadStockDraft('rider1', 'beat2', store), null);
  assert.equal(loadStockDraft('rider2', 'beat1', store), null);
  clearStockDraft('rider1', 'beat1', store);
  assert.equal(loadStockDraft('rider1', 'beat1', store), null);
});

test('a draft with nothing entered is not kept, and storage that is blocked never breaks the form', () => {
  const store = fakeStorage();
  saveStockDraft('rider1', 'beat1', { mode: 'COUNT', quantities: { COUNT: { p1: 2 }, SALES: {} }, extraIds: [] }, store);
  saveStockDraft('rider1', 'beat1', { mode: 'COUNT', quantities: { COUNT: {}, SALES: {} }, extraIds: [] }, store);
  assert.equal(store.map.size, 0);
  const broken = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('full'); }, removeItem: () => { throw new Error('blocked'); } };
  assert.doesNotThrow(() => saveStockDraft('rider1', 'beat1', { mode: 'COUNT', quantities: { COUNT: { p1: 2 }, SALES: {} }, extraIds: [] }, broken));
  assert.equal(loadStockDraft('rider1', 'beat1', broken), null);
  assert.doesNotThrow(() => saveShelfDraft('rider1', 'beat1', { rackSection: 'A', before: [photo(1)], after: [] }, broken));
  assert.deepEqual([...pendingDraftActions('rider1', 'beat1', broken)], []);
  store.map.set('bb-draft-stock:rider1:beat1', '{not json');
  assert.equal(loadStockDraft('rider1', 'beat1', store), null);
});

test('shelf photo drafts keep the section, hold 15 a side, and say which actions are waiting', () => {
  const store = fakeStorage();
  const many = Array.from({ length: 20 }, (_, i) => photo(i));
  saveShelfDraft('rider1', 'beat1', { rackSection: 'Cosmetic bay', before: many, after: [photo(30)] }, store);
  const draft = loadShelfDraft('rider1', 'beat1', store)!;
  assert.equal(draft.rackSection, 'Cosmetic bay');
  assert.equal(draft.before.length, 15);
  assert.deepEqual(draft.after, [photo(30)]);
  assert.deepEqual([...pendingDraftActions('rider1', 'beat1', store)], ['SHELF_PHOTOS']);
  saveStockDraft('rider1', 'beat1', { mode: 'COUNT', quantities: { COUNT: { p1: 1 }, SALES: {} }, extraIds: [] }, store);
  assert.deepEqual([...pendingDraftActions('rider1', 'beat1', store)].sort(), ['SHELF_PHOTOS', 'STOCK_COUNT']);
  clearShelfDraft('rider1', 'beat1', store);
  assert.deepEqual([...pendingDraftActions('rider1', 'beat1', store)], ['STOCK_COUNT']);
});

test('saving a visit’s stock count twice updates it; the rider can change the numbers until check-out', () => {
  const db = workspace();
  const first = saveVisitStock(stop, 'COUNT', { p1: 6, p2: 3 }, [], db)!;
  assert.equal(first.visitId, 'beat1');
  assert.deepEqual(first.items.map((i) => [i.productId, i.shelfQty]).sort(), [['p1', 6], ['p2', 3]]);
  // The shelf holds products from another section: count them and save again.
  const second = saveVisitStock(stop, 'COUNT', { p1: 6, p2: 3, p3: 8 }, [], db)!;
  assert.equal(second.id, first.id, 'the same record, not a second count');
  assert.equal(db.getStockCounts().filter((c) => c.visitId === 'beat1').length, 1);
  assert.deepEqual(second.items.map((i) => [i.productId, i.shelfQty]).sort(), [['p1', 6], ['p2', 3], ['p3', 8]]);
  // Changing a number after the first save.
  const third = saveVisitStock(stop, 'COUNT', { p1: 9, p2: 3, p3: 8 }, [], db)!;
  assert.equal(third.items.find((i) => i.productId === 'p1')!.shelfQty, 9);
  assert.equal(db.getStockCounts().filter((c) => c.visitId === 'beat1').length, 1);
});

test('the count is compared with the previous visit, never with itself, and reopens with what was saved', () => {
  const db = workspace();
  saveVisitStock(stop, 'COUNT', { p1: 2 }, [], db);
  const sheet = visitStockSheet(stop, 'COUNT', db);
  const row = sheet.sheet.rows.find((r) => r.productId === 'p1')!;
  assert.equal(row.lastQty, 10, 'last count is the earlier visit’s 10, not this visit’s 2');
  assert.deepEqual(savedQuantities(sheet.existing, 'COUNT'), { p1: 2 });
  // Nothing saved for the other kind of entry yet.
  assert.equal(visitStockSheet(stop, 'SALES', db).existing, undefined);
  assert.deepEqual(savedQuantities(undefined, 'COUNT'), {});
});

test('“sold today” is amended from the stock before it, so a second save does not take the units off twice', () => {
  const db = workspace();
  const first = saveVisitStock(stop, 'SALES', { p1: 3 }, [], db)!;
  assert.equal(first.items[0].shelfQty, 7);
  const again = saveVisitStock(stop, 'SALES', { p1: 4 }, [], db)!;
  assert.equal(again.id, first.id);
  assert.equal(again.items[0].soldQty, 4);
  assert.equal(again.items[0].previousQty, 10, 'stock before the sale is still 10');
  assert.equal(again.items[0].shelfQty, 6);
});

test('a count and a sales entry on the same visit are two records, each kept separately', () => {
  const db = workspace();
  const count = saveVisitStock(stop, 'COUNT', { p1: 5 }, [], db)!;
  const sold = saveVisitStock(stop, 'SALES', { p1: 1 }, [], db)!;
  assert.notEqual(count.id, sold.id);
  assert.equal(db.getVisitStockCount('beat1', 'COUNT')!.id, count.id);
  assert.equal(db.getVisitStockCount('beat1', 'SALES')!.id, sold.id);
});

test('nothing entered saves nothing', () => {
  const db = workspace();
  assert.equal(saveVisitStock(stop, 'COUNT', {}, [], db), null);
  assert.equal(saveVisitStock(stop, 'COUNT', { p1: null }, [], db), null);
  assert.equal(db.getVisitStockCount('beat1'), undefined);
});

test('shelf photos: saving the same section again adds to it; a different section is its own record', () => {
  const db = workspace();
  const first = saveVisitShelf(stop, { rackSection: 'Main rack', before: [photo(1)], after: [] }, db)!;
  assert.equal(first.visitId, 'beat1');
  // After clicking Save, the rider comes back and adds the after photos and one more before photo.
  const more = saveVisitShelf(stop, { rackSection: ' main rack ', before: [photo(1), photo(2)], after: [photo(3), photo(4)] }, db)!;
  assert.equal(more.id, first.id, 'same section: the same record');
  assert.equal(db.getVisitShelfPhotos('beat1').length, 1);
  assert.deepEqual(more.beforePhotoUrls, [photo(1), photo(2)]);
  assert.deepEqual(more.afterPhotoUrls, [photo(3), photo(4)]);
  const other = saveVisitShelf(stop, { rackSection: 'Cosmetic bay', before: [photo(5)], after: [] }, db)!;
  assert.notEqual(other.id, first.id);
  assert.equal(db.getVisitShelfPhotos('beat1').length, 2);
  // A photo can also be taken away again.
  const fewer = saveVisitShelf(stop, { rackSection: 'Main rack', before: [photo(2)], after: [photo(3)] }, db)!;
  assert.deepEqual(fewer.beforePhotoUrls, [photo(2)]);
  assert.equal(db.getVisitShelfPhotos('beat1').length, 2);
});

test('shelf photos stay at 15 a side when a section is saved again', () => {
  const db = workspace();
  const many = Array.from({ length: 20 }, (_, i) => photo(i));
  saveVisitShelf(stop, { rackSection: 'Main rack', before: many.slice(0, 5), after: [] }, db);
  const full = saveVisitShelf(stop, { rackSection: 'Main rack', before: many, after: many }, db)!;
  assert.equal(full.beforePhotoUrls.length, 15);
  assert.equal(full.afterPhotoUrls.length, 15);
});

test('a form with no photos saves nothing', () => {
  const db = workspace();
  assert.equal(saveVisitShelf(stop, { rackSection: 'Main rack', before: [], after: [] }, db), null);
  assert.equal(db.getVisitShelfPhotos('beat1').length, 0);
});

test('a visit’s photos are only the rider’s own and only for that visit', () => {
  const db = workspace();
  saveVisitShelf(stop, { rackSection: 'Main rack', before: [photo(1)], after: [] }, db);
  saveVisitShelf({ ...stop, id: 'beat2' }, { rackSection: 'Main rack', before: [photo(2)], after: [] }, db);
  assert.equal(db.getVisitShelfPhotos('beat1').length, 1);
  assert.equal(db.getVisitShelfPhotos('beat2')[0].beforePhotoUrls[0], photo(2));
  assert.equal(db.getVisitShelfPhotos('beat1', 'someone-else').length, 0);
});

test('check-out saves whatever is still unsaved, and clears the drafts', () => {
  const db = workspace();
  const store = fakeStorage();
  saveStockDraft('rider1', 'beat1', { mode: 'COUNT', quantities: { COUNT: { p1: 7, p2: 2 }, SALES: { p3: 1 } }, extraIds: [] }, store);
  saveShelfDraft('rider1', 'beat1', { rackSection: 'Main rack', before: [photo(1)], after: [photo(2)] }, store);
  const done = flushVisitDrafts('rider1', stop, store, db);
  assert.deepEqual(done, { stock: 2, shelf: 1 });
  assert.equal(db.getVisitStockCount('beat1', 'COUNT')!.items.length, 2);
  assert.equal(db.getVisitStockCount('beat1', 'SALES')!.items[0].soldQty, 1);
  assert.deepEqual(db.getVisitShelfPhotos('beat1')[0].afterPhotoUrls, [photo(2)]);
  assert.equal(store.map.size, 0, 'drafts are cleared once saved');
  // Nothing waiting: nothing happens.
  assert.deepEqual(flushVisitDrafts('rider1', stop, store, db), { stock: 0, shelf: 0 });
  assert.equal(db.getStockCounts().filter((c) => c.visitId === 'beat1').length, 2);
});

test('check-out adds the unsaved numbers to what was already saved, without a second record', () => {
  const db = workspace();
  const store = fakeStorage();
  const saved = saveVisitStock(stop, 'COUNT', { p1: 6 }, [], db)!;
  // The rider moved to another section, typed its numbers (form still shows the saved ones too), and checked out without saving.
  saveStockDraft('rider1', 'beat1', { mode: 'COUNT', quantities: { COUNT: { p1: 6, p3: 4 }, SALES: {} }, extraIds: [] }, store);
  flushVisitDrafts('rider1', stop, store, db);
  const counts = db.getStockCounts().filter((c) => c.visitId === 'beat1');
  assert.equal(counts.length, 1);
  assert.equal(counts[0].id, saved.id);
  assert.deepEqual(counts[0].items.map((i) => [i.productId, i.shelfQty]).sort(), [['p1', 6], ['p3', 4]]);
});
