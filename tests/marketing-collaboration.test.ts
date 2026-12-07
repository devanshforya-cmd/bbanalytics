import test from 'node:test';
import assert from 'node:assert/strict';
import { FakeDatabase } from './fake-supabase.ts';
import { setTestDatabaseClient } from '../src/lib/db/supabase-server.ts';
import { saveWorkspaceMutation, validateWorkspaceMutation } from '../src/lib/db/server-workspace.ts';
import { DatabaseService } from '../src/lib/db/db-service.ts';
import { redactRecord, restoreRedacted } from '../src/lib/sensitive-data.ts';
import { collaborationCounts, collaborationProblem, matchesCollaborationFilter } from '../src/lib/marketing.ts';

const admin: any = { id: 'admin', fullName: 'Devansh', email: '', phone: '', role: 'SUPER_ADMIN', isSuperAdmin: true, active: true, assignedBrands: ['ALL'], permissions: {}, customPermissions: {} };
const marketingAccess = { access: 'FULL', scope: 'ALL', actions: ['VIEW', 'CREATE', 'EDIT'] };
// An older-style account: influencer and money details stay visible.
const marketer: any = { id: 'mk', fullName: 'Marketing Staff', email: '', phone: '', role: 'CUSTOM', active: true, assignedBrands: ['ALL'], permissions: {}, customPermissions: { marketing: marketingAccess } };
// A page-access account with Marketing but no Money line: money is hidden from it.
const noMoney: any = { id: 'nm', fullName: 'No Money', email: '', phone: '', role: 'CUSTOM', active: true, assignedBrands: ['ALL'], permissions: {}, customPermissions: { _v: 2, marketing: marketingAccess } };
const userRow = (user: any) => ({ id: user.id, full_name: user.fullName, role: user.role, is_super_admin: !!user.isSuperAdmin, is_active: true, assigned_brands: user.assignedBrands, custom_permissions: user.customPermissions, permissions: {} });
const product = { id: 'p1', name: 'Roll-On Peach', sku: 'ROP', brandCode: 'FORYA', mrp: 500, active: true };
const mutation = (collection: string, data: any, expectedVersion = 0) => ({ collection, id: data.id, operation: 'upsert' as const, data, expectedVersion, mutationId: `mutation_${Math.random().toString(36).slice(2)}_${Date.now()}` });

function database() {
  const db = new FakeDatabase();
  db.tables.users = [userRow(admin), userRow(marketer), userRow(noMoney)];
  db.tables.brands = [{ id: 'b1', code: 'FORYA', name: 'Forya', is_active: true }];
  db.seed('products', product);
  db.seed('influencers', { id: 'inf1', name: 'Aashika', isActive: true });
  setTestDatabaseClient(db as any);
  return db;
}

const stored = (id: string, extra: Record<string, unknown> = {}) => ({ id, sendNumber: 'PENDING-X', influencerId: 'inf1', brandCodes: ['FORYA'], reachOutPlatform: 'WhatsApp', responsibleId: 'admin',
  sentDateAd: '2026-11-17', sentDateBs: '', items: [{ productId: 'p1', productName: 'x', brandCode: 'FORYA', quantity: 1 }], deliveryChannel: 'Pathao', status: 'SENT', createdAt: '2026-11-17T05:00:00Z', ...extra });

const row = (id: string, extra: Record<string, unknown> = {}) => ({ id, influencerId: 'inf1', sentDateAd: '2026-11-01', status: 'SENT', ...extra }) as any;

test('PR package and paid content: what a send may carry', () => {
  assert.equal(collaborationProblem(undefined, undefined), null, 'an older send has no type and is fine');
  assert.equal(collaborationProblem('PR', undefined), null);
  assert.equal(collaborationProblem('PR', 0), null);
  assert.match(collaborationProblem('PR', 500)!, /no fee/);
  assert.match(collaborationProblem(undefined, 500)!, /only be recorded together with Paid/);
  assert.equal(collaborationProblem('PAID', 5000), null);
  for (const fee of [undefined, 0, -5, Number.NaN, Number.POSITIVE_INFINITY, '5000']) assert.match(collaborationProblem('PAID', fee)!, /amount you paid|too large/, `fee ${String(fee)}`);
  assert.match(collaborationProblem('PAID', 99_999_999_999)!, /too large/);
  assert.match(collaborationProblem('GIFT', undefined)!, /Choose PR package or Paid content/);
});

test('counts: PR, paid and not marked; cancelled sends are left out', () => {
  const counts = collaborationCounts([
    row('a', { collaborationType: 'PR', sentDateAd: '2026-10-01' }),
    row('b', { collaborationType: 'PR', sentDateAd: '2026-11-05' }),
    row('c', { collaborationType: 'PAID', creatorFee: 3000, sentDateAd: '2026-11-10' }),
    row('d', { collaborationType: 'PAID', creatorFee: 2000, sentDateAd: '2026-09-10' }),
    row('e'),
    row('f', { collaborationType: 'PAID', creatorFee: 9000, status: 'CANCELLED' }),
  ]);
  assert.deepEqual(counts, { pr: 2, paid: 2, unmarked: 1, lastPrDateAd: '2026-11-05', lastPaidDateAd: '2026-11-10', paidTotal: 5000 });
  assert.deepEqual(collaborationCounts([]), { pr: 0, paid: 0, unmarked: 0, paidTotal: 0 });
});

test('directory filter: has done, never done, and sends still to be marked', () => {
  const prOnly = { pr: 2, paid: 0, unmarked: 0, paidTotal: 0 };
  const both = { pr: 1, paid: 1, unmarked: 0, paidTotal: 1000 };
  const nothing = { pr: 0, paid: 0, unmarked: 0, paidTotal: 0 };
  const older = { pr: 0, paid: 0, unmarked: 3, paidTotal: 0 };
  const any = { paid: 'ANY', pr: 'ANY' } as const;
  for (const counts of [prOnly, both, nothing, older]) assert.equal(matchesCollaborationFilter(counts, any), true);
  // "Done PR, never paid": the people to approach for a first paid collaboration.
  const toApproach = { paid: 'NONE', pr: 'HAS' } as const;
  assert.deepEqual([prOnly, both, nothing, older].map((counts) => matchesCollaborationFilter(counts, toApproach)), [true, false, false, false]);
  assert.deepEqual([prOnly, both, nothing, older].map((counts) => matchesCollaborationFilter(counts, { paid: 'HAS', pr: 'ANY' })), [false, true, false, false]);
  assert.deepEqual([prOnly, both, nothing, older].map((counts) => matchesCollaborationFilter(counts, { paid: 'HAS', pr: 'HAS' })), [false, true, false, false]);
  assert.deepEqual([prOnly, both, nothing, older].map((counts) => matchesCollaborationFilter(counts, { ...any, unmarkedOnly: true })), [false, false, false, true]);
});

test('recording a send on the device: PR has no fee, Paid needs one, older style still works', () => {
  const db = new DatabaseService({ server: true });
  db.replaceBrands([{ id: 'b1', code: 'FORYA', name: 'Forya', color: '#000', description: '' } as any]); db.replaceUsers([admin]);
  db.hydrateSnapshot({ products: [product] as any, influencers: [{ id: 'inf1', name: 'Aashika', platforms: [], qualityRating: 'NOT_RATED', totalSends: 0, totalContent: 0, isActive: true, createdAt: '' }] as any }, admin);
  const input = { influencerId: 'inf1', brandCodes: ['FORYA'], reachOutPlatform: 'Instagram DM', responsibleId: 'admin', sentDateAd: '2026-11-17', sentDateBs: 'Mangsir 1, 2083',
    items: [{ productId: 'p1', productName: product.name, brandCode: 'FORYA', quantity: 1 }], deliveryChannel: 'Pathao' };

  const paid = db.createMarketingSend({ ...input, collaborationType: 'PAID', creatorFee: 4500 });
  assert.equal(paid.collaborationType, 'PAID'); assert.equal(paid.creatorFee, 4500);
  const pr = db.createMarketingSend({ ...input, collaborationType: 'PR' });
  assert.equal(pr.collaborationType, 'PR'); assert.equal('creatorFee' in pr, false);
  assert.throws(() => db.createMarketingSend({ ...input, collaborationType: 'PR', creatorFee: 100 }), /no fee/);
  assert.throws(() => db.createMarketingSend({ ...input, collaborationType: 'PAID' }), /amount you paid/);
  assert.throws(() => db.createMarketingSend({ ...input, collaborationType: 'PAID', creatorFee: 0 }), /amount you paid/);
  const older = db.createMarketingSend(input);
  assert.equal(older.collaborationType, undefined);
  assert.equal(db.getMarketingSends().length, 3, 'the refused sends were not saved');

  // An older send gets its type afterwards; PR clears any fee; a cancelled send cannot change.
  assert.equal(db.setMarketingSendCollaboration(older.id, 'PAID', 2500)!.creatorFee, 2500);
  const changed = db.setMarketingSendCollaboration(older.id, 'PR')!;
  assert.equal(changed.collaborationType, 'PR'); assert.equal('creatorFee' in changed, false);
  assert.throws(() => db.setMarketingSendCollaboration(older.id, 'PAID'), /amount you paid/);
  db.cancelMarketingSend(older.id);
  assert.throws(() => db.setMarketingSendCollaboration(older.id, 'PR'), /cancelled/);
  assert.equal(db.getOrders('ALL').length, 0, 'a fee paid to a creator is never an order or a sale');
});

test('server: type and fee are checked, and money fields on a send are still refused', () => {
  const send = { id: 's', influencerId: 'inf1', brandCodes: ['FORYA'], reachOutPlatform: 'WhatsApp', deliveryChannel: 'Pathao', sentDateAd: '2026-11-17', status: 'SENT', items: [{ productId: 'p1', quantity: 1 }] };
  assert.doesNotThrow(() => validateWorkspaceMutation(mutation('marketingSends', send)));
  assert.doesNotThrow(() => validateWorkspaceMutation(mutation('marketingSends', { ...send, collaborationType: 'PR' })));
  assert.doesNotThrow(() => validateWorkspaceMutation(mutation('marketingSends', { ...send, collaborationType: 'PAID', creatorFee: 4500 })));
  // A role without money sends the fee as 0; the stored amount is put back before it is judged.
  assert.doesNotThrow(() => validateWorkspaceMutation(mutation('marketingSends', { ...send, collaborationType: 'PAID', creatorFee: 0 })));
  assert.throws(() => validateWorkspaceMutation(mutation('marketingSends', { ...send, collaborationType: 'FREE' })), /PR package or Paid content/);
  assert.throws(() => validateWorkspaceMutation(mutation('marketingSends', { ...send, collaborationType: 'PR', creatorFee: 500 })), /only be recorded on Paid/);
  assert.throws(() => validateWorkspaceMutation(mutation('marketingSends', { ...send, creatorFee: 500 })), /only be recorded on Paid/);
  assert.throws(() => validateWorkspaceMutation(mutation('marketingSends', { ...send, collaborationType: 'PAID', creatorFee: -1 })), /number from zero up/);
  assert.throws(() => validateWorkspaceMutation(mutation('marketingSends', { ...send, collaborationType: 'PAID', creatorFee: '4500' })), /number from zero up/);
  assert.throws(() => validateWorkspaceMutation(mutation('marketingSends', { ...send, collaborationType: 'PAID', amount: 4500 })), /price, payment or order/);
  assert.throws(() => validateWorkspaceMutation(mutation('marketingSends', { ...send, totalAmount: 0 })), /price, payment or order/);
});

test('server: Paid must carry its amount, PR drops any, and the fee is hidden from a role without money', async () => {
  const db = database();
  await assert.rejects(saveWorkspaceMutation(marketer, mutation('marketingSends', stored('no_fee', { collaborationType: 'PAID' }))), /amount you paid/);
  await saveWorkspaceMutation(marketer, mutation('marketingSends', stored('paid1', { collaborationType: 'PAID', creatorFee: 4500 })));
  await saveWorkspaceMutation(marketer, mutation('marketingSends', stored('older')));
  assert.equal(db.records('marketingSends').find((entry) => entry.id === 'paid1')!.data.creatorFee, 4500);
  assert.equal(db.records('marketingSends').find((entry) => entry.id === 'older')!.data.collaborationType, undefined, 'sends without a type still save');

  // What a role without money receives: the type, but no amount.
  const record = db.records('marketingSends').find((entry) => entry.id === 'paid1')!.data;
  const seen = redactRecord('marketingSends', record, noMoney);
  assert.equal(seen.collaborationType, 'PAID'); assert.equal(seen.creatorFee, 0);
  assert.equal(redactRecord('marketingSends', record, marketer).creatorFee, 4500);
  // Cancelling it from that role puts the stored amount back instead of saving 0.
  const restored = restoreRedacted('marketingSends', { ...seen, status: 'CANCELLED' }, record, noMoney);
  assert.equal(restored.creatorFee, 4500); assert.equal(restored.status, 'CANCELLED'); assert.equal('_hidden' in restored, false);

  // That role can still record a paid send (what it types is kept) but cannot attach an amount to an existing one.
  await saveWorkspaceMutation(noMoney, mutation('marketingSends', stored('paid2', { collaborationType: 'PAID', creatorFee: 2500 })));
  assert.equal(db.records('marketingSends').find((entry) => entry.id === 'paid2')!.data.creatorFee, 2500);
  const older = db.records('marketingSends').find((entry) => entry.id === 'older')!;
  await assert.rejects(saveWorkspaceMutation(noMoney, mutation('marketingSends', { ...older.data, collaborationType: 'PAID', creatorFee: 1000 }, older.version)), /amount you paid/);
  // Marking an existing send as PR needs no amount, and nothing is lost.
  await saveWorkspaceMutation(noMoney, mutation('marketingSends', { ...older.data, collaborationType: 'PR' }, older.version));
  assert.equal(db.records('marketingSends').find((entry) => entry.id === 'older')!.data.collaborationType, 'PR');

  // A PR package never keeps a stray fee.
  await assert.rejects(saveWorkspaceMutation(marketer, mutation('marketingSends', stored('pr_fee', { collaborationType: 'PR', creatorFee: 500 }))), /only be recorded on Paid/);
});
