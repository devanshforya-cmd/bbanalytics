import test from 'node:test';
import assert from 'node:assert/strict';
import { FakeDatabase } from './fake-supabase.ts';
import { setTestDatabaseClient } from '../src/lib/db/supabase-server.ts';
import { saveWorkspaceMutation } from '../src/lib/db/server-workspace.ts';
import { canReadWorkspaceRecord, canWriteWorkspaceRecord } from '../src/lib/db/workspace-policy.ts';
import { DatabaseService } from '../src/lib/db/db-service.ts';
import { customerLookupError, isCustomerLookupBlank, EMPTY_CUSTOMER_LOOKUP } from '../src/components/common/CustomerLookup.tsx';
import { DEFAULT_PURCHASE_PLATFORMS } from '../src/lib/purchase-platforms.ts';

const admin: any = { id: 'admin', fullName: 'Devansh', email: '', phone: '', role: 'SUPER_ADMIN', isSuperAdmin: true, active: true, assignedBrands: ['ALL'], permissions: {}, customPermissions: {} };
const reviewer: any = { id: 'rv', fullName: 'Reviews Staff', email: '', phone: '', role: 'CUSTOM', active: true, assignedBrands: ['ALL'], permissions: {}, customPermissions: { reviews: { access: 'FULL', scope: 'ALL', actions: ['VIEW', 'CREATE', 'EDIT'] } } };
const marketer: any = { id: 'mk', fullName: 'Marketing', email: '', phone: '', role: 'CUSTOM', active: true, assignedBrands: ['ALL'], permissions: {}, customPermissions: { marketing: { access: 'FULL', scope: 'ALL', actions: ['VIEW', 'CREATE', 'EDIT'] } } };
const userRow = (user: any) => ({ id: user.id, full_name: user.fullName, role: user.role, is_super_admin: !!user.isSuperAdmin, is_active: true, assigned_brands: user.assignedBrands, custom_permissions: user.customPermissions, permissions: {} });
const mutation = (collection: string, data: any, expectedVersion = 0) => ({ collection, id: data.id, operation: 'upsert' as const, data, expectedVersion, mutationId: `m_${Math.random().toString(36).slice(2)}_${Date.now()}` });
const entry = (id: string, extra: Record<string, unknown> = {}) => ({ id, customerName: '', customerPhone: '', customerLink: 'UNLINKED', brandCode: 'FORYA', productId: '', productName: 'Roll-On', type: 'REVIEW', channel: 'Instagram DM',
  dateReceivedAd: '2026-12-13', dateReceivedBs: '', fullText: 'Loved it', screenshotUrls: [], issueCategories: [], sentiment: 'POSITIVE', hasScreenshot: false, usedInDesign: false, postedOnWebsite: false, ...extra });

function database() {
  const db = new FakeDatabase();
  db.tables.users = [userRow(admin), userRow(reviewer), userRow(marketer)];
  db.tables.brands = [{ id: 'b1', code: 'FORYA', name: 'Forya', is_active: true }];
  setTestDatabaseClient(db as any);
  return db;
}

test('customer details are optional on a review: empty is fine, half-typed is still checked', () => {
  assert.equal(isCustomerLookupBlank(EMPTY_CUSTOMER_LOOKUP), true);
  assert.equal(customerLookupError(EMPTY_CUSTOMER_LOOKUP, { allowNoPhone: true, optional: true }), null);
  assert.equal(customerLookupError({ phone: '', name: '', handle: '', link: 'UNLINKED' }, { allowNoPhone: true, optional: true }), null, 'the "only a name or handle" box left empty');
  assert.match(customerLookupError({ phone: '98412', name: '', link: null }, { allowNoPhone: true, optional: true }) || '', /full 10-digit/);
  assert.equal(customerLookupError({ phone: '', name: 'Sita', handle: 'Sita', link: 'UNLINKED' }, { allowNoPhone: true, optional: true }), null);
  assert.match(customerLookupError({ phone: '9841234567', name: '', link: 'NEW' }, { allowNoPhone: true, optional: true }) || '', /name for the new profile/);
  // The other forms (returns, delivery failures) still need the customer.
  assert.match(customerLookupError(EMPTY_CUSTOMER_LOOKUP, { allowNoPhone: true }) || '', /phone number/);
});

test('the purchase platform list: own channels, the usual outside places, names already used, no repeats', () => {
  const db = new DatabaseService({ server: true });
  const names = db.getPurchasePlatforms().map((row) => row.name);
  for (const own of ['WhatsApp', 'Instagram', 'Website']) assert.ok(names.includes(own), `${own} is one of our own channels`);
  for (const place of DEFAULT_PURCHASE_PLATFORMS) assert.ok(names.includes(place));
  const added = db.addPurchasePlatform('  Sasto   Deal ');
  assert.equal(added.name, 'Sasto Deal');
  assert.equal(db.addPurchasePlatform('sasto deal').id, added.id, 'the same name in other letters is not added twice');
  assert.equal(db.getPurchasePlatforms().filter((row) => row.name.toLowerCase() === 'sasto deal').length, 1);
  assert.throws(() => db.addPurchasePlatform('   '), /Enter a name/);
  assert.deepEqual([...names].sort((a, b) => a.localeCompare(b)), names, 'A to Z');
  db.setLookupArchived('purchasePlatforms', added.id, true);
  assert.equal(db.getPurchasePlatforms().some((row) => row.id === added.id), false);
  assert.equal(db.getPurchasePlatforms(true).some((row) => row.id === added.id), true);
  db.renameLookup('purchasePlatforms', added.id, 'Sastodeal');
  assert.equal(db.getPurchasePlatforms(true).find((row) => row.id === added.id)?.name, 'Sastodeal');
});

test('a feedback entry with no customer and a purchase platform is saved without creating any customer', () => {
  const db = new DatabaseService({ server: true });
  const saved = db.addFeedback(entry('fb_x', { purchasePlatform: 'Daraz' }) as any);
  assert.equal(saved.customerPhone, ''); assert.equal(saved.purchasePlatform, 'Daraz');
  assert.equal(db.getCustomers().length, 0);
  assert.ok(db.getPurchasePlatforms().some((row) => row.name === 'Daraz'));
  db.addFeedback(entry('fb_y', { purchasePlatform: 'Khaalti Mart' }) as any);
  assert.ok(db.getPurchasePlatforms().some((row) => row.name === 'Khaalti Mart'), 'a place used on an entry stays in the list');
});

test('the server saves a review with no name, number or handle, and keeps the cleaned purchase platform', async () => {
  const db = database();
  await saveWorkspaceMutation(reviewer, mutation('feedbackEntries', entry('fb1', { purchasePlatform: '  Daraz\u0007  ' })));
  assert.equal(db.records('feedbackEntries').find((row) => row.id === 'fb1')!.data.purchasePlatform, 'Daraz');
  assert.equal(db.records('customers').length, 0, 'no profile is made without a number');
  await saveWorkspaceMutation(reviewer, mutation('feedbackEntries', entry('fb2', { purchasePlatform: '   ' })));
  assert.equal('purchasePlatform' in db.records('feedbackEntries').find((row) => row.id === 'fb2')!.data, false, 'empty means not known');
  await assert.rejects(saveWorkspaceMutation(reviewer, mutation('feedbackEntries', entry('fb3', { purchasePlatform: 'x'.repeat(61) }))), /at most 60/);
});

test('staff who work reviews can add a platform; renaming is for Settings; marketing cannot add one', () => {
  const row = { collection: 'purchasePlatforms' as const, id: 'platform_x', data: { id: 'platform_x', name: 'X' }, created_by: 'a', version: 1 };
  assert.equal(canWriteWorkspaceRecord(reviewer, row, 'CREATE', [], []), true);
  assert.equal(canWriteWorkspaceRecord(reviewer, row, 'EDIT', [], []), false);
  assert.equal(canWriteWorkspaceRecord(marketer, row, 'CREATE', [], []), false);
  assert.equal(canReadWorkspaceRecord(reviewer, row, [], []), true);
});

test('a platform added on the server is unique ignoring case', async () => {
  const db = database();
  await saveWorkspaceMutation(reviewer, mutation('purchasePlatforms', { id: 'platform_daraz', name: ' Daraz ' }));
  assert.equal(db.records('purchasePlatforms')[0].data.name, 'Daraz');
  await assert.rejects(saveWorkspaceMutation(reviewer, mutation('purchasePlatforms', { id: 'platform_daraz2', name: 'DARAZ' })), /already exists/);
});
