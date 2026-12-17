import test from 'node:test';
import assert from 'node:assert/strict';
import { FakeDatabase } from './fake-supabase.ts';
import { setTestDatabaseClient } from '../src/lib/db/supabase-server.ts';
import { saveWorkspaceMutation } from '../src/lib/db/server-workspace.ts';
import { canReadWorkspaceRecord, canWriteWorkspaceRecord } from '../src/lib/db/workspace-policy.ts';
import { DatabaseService } from '../src/lib/db/db-service.ts';
import { DEFAULT_RETURN_REASONS } from '../src/lib/return-reasons.ts';
import { DEFAULT_SUPER_ADMIN } from './fixtures.ts';
import type { Order, Product, ReturnEntry } from '../src/lib/types.ts';

const admin: any = { id: 'admin', fullName: 'Devansh', email: '', phone: '', role: 'SUPER_ADMIN', isSuperAdmin: true, active: true, assignedBrands: ['ALL'], permissions: {}, customPermissions: {} };
const reviewer: any = { id: 'rv', fullName: 'Reviews Staff', email: '', phone: '', role: 'CUSTOM', active: true, assignedBrands: ['ALL'], permissions: {}, customPermissions: { reviews: { access: 'FULL', scope: 'ALL', actions: ['VIEW', 'CREATE', 'EDIT'] } } };
const deskStaff: any = { id: 'od', fullName: 'Order Desk', email: '', phone: '', role: 'CUSTOM', active: true, assignedBrands: ['ALL'], permissions: {}, customPermissions: { order_desk: { access: 'FULL', scope: 'ALL', actions: ['VIEW', 'CREATE', 'EDIT'] } } };
const marketer: any = { id: 'mk', fullName: 'Marketing', email: '', phone: '', role: 'CUSTOM', active: true, assignedBrands: ['ALL'], permissions: {}, customPermissions: { marketing: { access: 'FULL', scope: 'ALL', actions: ['VIEW', 'CREATE', 'EDIT'] } } };
const userRow = (user: any) => ({ id: user.id, full_name: user.fullName, role: user.role, is_super_admin: !!user.isSuperAdmin, is_active: true, assigned_brands: user.assignedBrands, custom_permissions: user.customPermissions, permissions: {} });
const mutation = (collection: string, data: any, expectedVersion = 0) => ({ collection, id: data.id, operation: 'upsert' as const, data, expectedVersion, mutationId: `m_${Math.random().toString(36).slice(2)}_${Date.now()}` });

const product = { id: 'a', name: 'Body Wash', mrp: 700, brandId: 'b', brandCode: 'BRAND', sku: 'A', category: 'Care', unitPrice: 700, thresholdQty: 0, keywords: [], active: true } as Product;
const order = { id: 'o1', orderNumber: 'BR-1', brandCode: 'BRAND', orderDateAd: '2026-11-10', orderDateBs: '', platform: 'WhatsApp', customerName: 'Sita', customerPhone: '9800000001', items: [{ productId: 'a', productName: 'Body Wash', brandCode: 'BRAND', quantity: 2, unitPrice: 700, totalPrice: 1400 }], totalAmount: 1400, status: 'DELIVERED', createdAt: '2026-11-10T00:00:00Z' } as unknown as Order;

function workspace(returns: Partial<ReturnEntry>[] = []) {
  const db = new DatabaseService({ server: true });
  db.hydrateSnapshot({ products: [product], combos: [], orders: [order], customers: [], influencers: [], returns } as any, DEFAULT_SUPER_ADMIN);
  return db;
}
function database() {
  const db = new FakeDatabase();
  db.tables.users = [userRow(admin), userRow(reviewer), userRow(deskStaff), userRow(marketer)];
  db.tables.brands = [{ id: 'b1', code: 'FORYA', name: 'Forya', is_active: true }];
  setTestDatabaseClient(db as any);
  return db;
}

test('the standard reasons are always offered, in their usual order', () => {
  const db = workspace();
  assert.deepEqual(db.getReturnReasons().map((row) => row.name), DEFAULT_RETURN_REASONS);
});

test('a reason typed on the form is saved: trimmed, offered after the standard ones, and not duplicated ignoring case', () => {
  const db = workspace();
  const made = db.addReturnReason('  Leaked   in transit ');
  assert.equal(made.name, 'Leaked in transit');
  assert.equal(db.getReturnReasons().at(-1)!.name, 'Leaked in transit');
  assert.equal(db.addReturnReason('LEAKED IN TRANSIT').id, made.id, 'the same reason again gives the same entry');
  assert.equal(db.addReturnReason('damage').name, 'Damage', 'a standard reason typed in lower case picks the standard one');
  assert.equal(db.getReturnReasons().length, DEFAULT_RETURN_REASONS.length + 1);
  assert.throws(() => db.addReturnReason('   '), /Enter a name/);
  assert.throws(() => db.addReturnReason('x'.repeat(61)), /at most 60/);
});

test('the return keeps the typed reason as its own text, and the reason stays on the list', () => {
  const db = workspace();
  const made = db.addReturnReason('Leaked in transit');
  const saved = db.addReturn({ orderId: 'o1', orderNumber: 'BR-1', brandCode: 'BRAND', productId: 'a', productName: 'Body Wash', customerName: 'Sita', customerPhone: '9800000001', dateAd: '2026-11-14', dateBs: '',
    platform: 'WhatsApp', quantity: 1, reasonCategory: made.name, orderStatus: 'Pending', valley: 'Inside', issueCategories: [] } as any);
  assert.equal(saved.reasonCategory, 'Leaked in transit');
  assert.equal(db.getReturns('ALL')[0].reasonCategory, 'Leaked in transit');
});

test('admins can rename and archive reasons; saved returns keep their text and an archived reason still filters', () => {
  const db = workspace();
  const made = db.addReturnReason('Leaked in transit');
  db.renameLookup('returnReasons', made.id, 'Leaked in the parcel');
  assert.ok(db.getReturnReasons().some((row) => row.name === 'Leaked in the parcel'));
  assert.throws(() => db.renameLookup('returnReasons', made.id, 'damage'), /already exists/);
  db.setLookupArchived('returnReasons', 'return-reason_changed-mind', true);
  assert.equal(db.getReturnReasons().some((row) => row.name === 'Changed mind'), false);
  assert.equal(db.getReturnReasons(true).some((row) => row.name === 'Changed mind' && row.isArchived), true);
  assert.equal(db.getReturnReasons(true).filter((row) => row.name === 'Changed mind').length, 1, 'archiving a standard reason does not add a second copy');
  db.setLookupArchived('returnReasons', 'return-reason_changed-mind', false);
  assert.equal(db.getReturnReasons().some((row) => row.name === 'Changed mind'), true);
  assert.throws(() => db.addReturnReason('Leaked in the parcel '.trim()) && db.setLookupArchived('returnReasons', 'nope', true), /no longer exists/);
});

test('a reason already on a saved return stays on the list even if it was never added (imports, older rows)', () => {
  const db = workspace([{ id: 'r1', orderId: 'o1', brandCode: 'BRAND', productId: 'a', productName: 'Body Wash', customerName: 'Sita', customerPhone: '9800000001', dateAd: '2026-11-14', dateBs: '', platform: 'WhatsApp', quantity: 1, reasonCategory: 'Pump jammed', orderStatus: 'Returned', valley: 'Inside', issueCategories: [] }]);
  assert.ok(db.getReturnReasons().some((row) => row.name === 'Pump jammed'));
});

test('our own packing-error tickets do not add reasons to the customer list', () => {
  const db = workspace();
  db.addOrderIssue({ type: 'SHORT_SHIPPED', order: db.getOrderById('o1')!, lines: [{ productId: 'a', productName: 'Body Wash', brandCode: 'BRAND', kind: 'MISSING', quantity: 1 }], dateAd: '2026-11-12', dateBs: '' });
  assert.equal(db.getReturnReasons().some((row) => row.name === 'Short shipped'), false);
});

test('staff who log returns can add a reason; renaming is for Settings; marketing cannot add one', () => {
  const row = { collection: 'returnReasons' as const, id: 'return-reason_x', data: { id: 'return-reason_x', name: 'X' }, created_by: 'a', version: 1 };
  assert.equal(canWriteWorkspaceRecord(reviewer, row, 'CREATE', [], []), true);
  assert.equal(canWriteWorkspaceRecord(deskStaff, row, 'CREATE', [], []), true, 'the Order Desk can log a return, so it can add a reason');
  assert.equal(canWriteWorkspaceRecord(reviewer, row, 'EDIT', [], []), false);
  assert.equal(canWriteWorkspaceRecord(marketer, row, 'CREATE', [], []), false);
  assert.equal(canReadWorkspaceRecord(reviewer, row, [], []), true);
  assert.equal(canReadWorkspaceRecord(deskStaff, row, [], []), true);
});

test('a reason added on the server is unique ignoring case and cleaned', async () => {
  const db = database();
  await saveWorkspaceMutation(reviewer, mutation('returnReasons', { id: 'return-reason_leaked', name: ' Leaked in transit ' }));
  assert.equal(db.records('returnReasons')[0].data.name, 'Leaked in transit');
  await assert.rejects(saveWorkspaceMutation(deskStaff, mutation('returnReasons', { id: 'return-reason_leaked-2', name: 'LEAKED IN TRANSIT' })), /already exists/);
  await assert.rejects(saveWorkspaceMutation(reviewer, mutation('returnReasons', { id: 'return-reason_long', name: 'x'.repeat(61) })), /at most 60/);
  await assert.rejects(saveWorkspaceMutation(marketer, mutation('returnReasons', { id: 'return-reason_other', name: 'Other thing' })), /outside your permitted features/);
});
