import test from 'node:test';
import assert from 'node:assert/strict';
import { FakeDatabase } from './fake-supabase.ts';
import { setTestDatabaseClient } from '../src/lib/db/supabase-server.ts';
import { saveWorkspaceMutation } from '../src/lib/db/server-workspace.ts';
import { DatabaseService } from '../src/lib/db/db-service.ts';
import { contentSummary } from '../src/lib/marketing.ts';

const admin: any = { id: 'admin', fullName: 'Devansh', email: '', phone: '', role: 'SUPER_ADMIN', isSuperAdmin: true, active: true, assignedBrands: ['ALL'], permissions: {}, customPermissions: {} };
const userRow = (user: any) => ({ id: user.id, full_name: user.fullName, role: user.role, is_super_admin: !!user.isSuperAdmin, is_active: true, assigned_brands: user.assignedBrands, custom_permissions: user.customPermissions, permissions: {} });
const product = { id: 'p1', name: 'Roll-On Peach', sku: 'ROP', brandCode: 'FORYA', mrp: 500, active: true };
const influencer = (id: string, name: string) => ({ id, name, platforms: [], qualityRating: 'NOT_RATED', totalSends: 0, totalContent: 0, isActive: true, createdAt: '' });
const sendInput = (influencerId: string, sentDateAd: string) => ({ influencerId, brandCodes: ['FORYA'], reachOutPlatform: 'WhatsApp', responsibleId: 'admin', sentDateAd, sentDateBs: '',
  items: [{ productId: 'p1', productName: product.name, brandCode: 'FORYA', quantity: 1 }], deliveryChannel: 'Pathao' });
const piece = (influencerId: string, day: string, extra: Record<string, unknown> = {}) => ({ influencerId, contentType: 'REEL' as const, links: [{ platform: 'Instagram', url: `https://www.instagram.com/reel/${day}` }], datePostedAd: day, ...extra });

function device() {
  const db = new DatabaseService({ server: true });
  db.replaceBrands([{ id: 'b1', code: 'FORYA', name: 'Forya', color: '#000', description: '' } as any]); db.replaceUsers([admin]);
  db.hydrateSnapshot({ products: [product] as any, influencers: [influencer('inf1', 'Aashika'), influencer('inf2', 'Binita')] as any }, admin);
  return db;
}

test('linking content to a send from either side keeps the send status right', () => {
  const db = device();
  const send = db.createMarketingSend(sendInput('inf1', '2026-12-01'));
  const reel = db.saveInfluencerContent(piece('inf1', '2026-12-05'));
  assert.equal(db.getMarketingSendById(send.id)!.status, 'SENT', 'content added on its own does not touch the send');

  db.linkContentToSend(reel.id, send.id);
  assert.equal(db.getInfluencerContent().find((row) => row.id === reel.id)!.sendId, send.id);
  assert.equal(db.getMarketingSendById(send.id)!.status, 'CONTENT_RECEIVED');

  db.linkContentToSend(reel.id, undefined);
  assert.equal('sendId' in db.getInfluencerContent().find((row) => row.id === reel.id)!, false);
  assert.equal(db.getMarketingSendById(send.id)!.status, 'SENT', 'unlinking puts the send back to awaiting content');

  // Moving content from one send to another updates both.
  const second = db.createMarketingSend(sendInput('inf1', '2026-12-10'));
  db.linkContentToSend(reel.id, send.id); db.linkContentToSend(reel.id, second.id);
  assert.equal(db.getMarketingSendById(send.id)!.status, 'SENT');
  assert.equal(db.getMarketingSendById(second.id)!.status, 'CONTENT_RECEIVED');
});

test('content can only be linked to a live send of the same influencer', () => {
  const db = device();
  const mine = db.createMarketingSend(sendInput('inf1', '2026-12-01'));
  const theirs = db.createMarketingSend(sendInput('inf2', '2026-12-01'));
  const reel = db.saveInfluencerContent(piece('inf1', '2026-12-05'));
  assert.throws(() => db.linkContentToSend(reel.id, theirs.id), /different influencer/);
  assert.throws(() => db.linkContentToSend(reel.id, 'missing'), /no longer exists/);
  assert.throws(() => db.linkContentToSend('missing', mine.id), /no longer exists/);
  db.cancelMarketingSend(mine.id);
  assert.throws(() => db.linkContentToSend(reel.id, mine.id), /cancelled/);
  assert.equal(db.getInfluencerContent().find((row) => row.id === reel.id)!.sendId, undefined, 'a refused link changes nothing');
});

test('setSendContent: ticked pieces are linked, unticked ones released, others moved over', () => {
  const db = device();
  const first = db.createMarketingSend(sendInput('inf1', '2026-12-01'));
  const second = db.createMarketingSend(sendInput('inf1', '2026-12-08'));
  const a = db.saveInfluencerContent(piece('inf1', '2026-12-05', { sendId: first.id }));
  const b = db.saveInfluencerContent(piece('inf1', '2026-12-06'));
  const c = db.saveInfluencerContent(piece('inf1', '2026-12-07', { sendId: second.id }));
  const other = db.saveInfluencerContent(piece('inf2', '2026-12-07'));
  assert.equal(db.getMarketingSendById(first.id)!.status, 'CONTENT_RECEIVED');

  const result = db.setSendContent(first.id, [b.id, c.id]);
  assert.deepEqual(result, { linked: 2, unlinked: 1 });
  const sendOf = (id: string) => db.getInfluencerContent().find((row) => row.id === id)!.sendId;
  assert.equal(sendOf(a.id), undefined); assert.equal(sendOf(b.id), first.id); assert.equal(sendOf(c.id), first.id);
  assert.equal(db.getMarketingSendById(first.id)!.status, 'CONTENT_RECEIVED');
  assert.equal(db.getMarketingSendById(second.id)!.status, 'SENT', 'the send that lost its only piece is awaiting content again');

  assert.throws(() => db.setSendContent(first.id, [other.id]), /different influencer/);
  assert.deepEqual(db.setSendContent(first.id, []), { linked: 0, unlinked: 2 });
  assert.equal(db.getMarketingSendById(first.id)!.status, 'SENT');
});

test('deleting a send keeps its content, unlinks it and works the totals out again', () => {
  const db = device();
  const early = db.createMarketingSend(sendInput('inf1', '2026-12-01'));
  const late = db.createMarketingSend(sendInput('inf1', '2026-12-09'));
  const reel = db.saveInfluencerContent(piece('inf1', '2026-12-10', { sendId: late.id }));
  assert.equal(db.getInfluencerById('inf1')!.totalSends, 2);
  assert.equal(db.getInfluencerById('inf1')!.lastSendDate, '2026-12-09');

  assert.deepEqual(db.deleteMarketingSend(late.id), { unlinked: 1 });
  assert.equal(db.getMarketingSendById(late.id), undefined);
  assert.equal(db.getInfluencerContent().length, 1, 'the content stays');
  assert.equal(db.getInfluencerContent().find((row) => row.id === reel.id)!.sendId, undefined);
  assert.equal(db.getInfluencerById('inf1')!.totalSends, 1);
  assert.equal(db.getInfluencerById('inf1')!.lastSendDate, '2026-12-01');

  db.deleteMarketingSend(early.id);
  assert.equal(db.getInfluencerById('inf1')!.totalSends, 0);
  assert.equal(db.getInfluencerById('inf1')!.lastSendDate, undefined);
  assert.equal(db.deleteMarketingSend('missing'), undefined);
});

test('a wrong-influencer mix-up can be fixed: delete the send and record it on the right profile', () => {
  const db = device();
  const wrong = db.createMarketingSend(sendInput('inf2', '2026-12-03'));
  db.deleteMarketingSend(wrong.id);
  const right = db.createMarketingSend(sendInput('inf1', '2026-12-03'));
  assert.equal(db.getMarketingSends({ influencerId: 'inf2' }).length, 0);
  assert.equal(db.getMarketingSends({ influencerId: 'inf1' })[0].id, right.id);
  assert.equal(db.getInfluencerById('inf2')!.totalSends, 0);
  assert.equal(db.getInfluencerById('inf1')!.totalSends, 1);
});

test('content summary names the type and each platform once', () => {
  const both = { ...piece('inf1', '2026-12-05'), links: [{ platform: 'Instagram', url: 'https://a.example' }, { platform: 'TikTok', url: 'https://b.example' }, { platform: 'Instagram', url: 'https://c.example' }] } as any;
  assert.equal(contentSummary(both), 'Reel · Instagram + TikTok');
  assert.equal(contentSummary({ ...piece('inf1', '2026-12-05'), contentType: 'POST', links: [] } as any), 'Feed post');
});

// ---------------------------------------------------------------- server

const mutation = (collection: string, data: any, expectedVersion = 0, operation: 'upsert' | 'delete' = 'upsert') => ({ collection, id: data.id, operation, ...(operation === 'upsert' ? { data } : {}), expectedVersion, mutationId: `mutation_${Math.random().toString(36).slice(2)}_${Date.now()}` });
const storedSend = (id: string, influencerId: string, extra: Record<string, unknown> = {}) => ({ id, sendNumber: 'PENDING-X', influencerId, brandCodes: ['FORYA'], reachOutPlatform: 'WhatsApp', responsibleId: 'admin',
  sentDateAd: '2026-12-01', sentDateBs: '', items: [{ productId: 'p1', productName: 'x', brandCode: 'FORYA', quantity: 1 }], deliveryChannel: 'Pathao', status: 'SENT', createdAt: '2026-12-01T05:00:00Z', ...extra });
const storedContent = (id: string, influencerId: string, extra: Record<string, unknown> = {}) => ({ id, influencerId, contentType: 'REEL', links: [{ platform: 'Instagram', url: 'https://www.instagram.com/reel/x' }], datePostedAd: '2026-12-05', createdAt: '2026-12-05T05:00:00Z', ...extra });

function serverDb() {
  const db = new FakeDatabase();
  db.tables.users = [userRow(admin)];
  db.tables.brands = [{ id: 'b1', code: 'FORYA', name: 'Forya', is_active: true }];
  db.seed('products', product);
  db.seed('influencers', { id: 'inf1', name: 'Aashika', isActive: true });
  db.seed('influencers', { id: 'inf2', name: 'Binita', isActive: true });
  setTestDatabaseClient(db as any);
  return db;
}

test('server: content links only to a live send of the same influencer', async () => {
  const db = serverDb();
  await saveWorkspaceMutation(admin, mutation('marketingSends', storedSend('mine', 'inf1')));
  await saveWorkspaceMutation(admin, mutation('marketingSends', storedSend('theirs', 'inf2')));
  await saveWorkspaceMutation(admin, mutation('marketingSends', storedSend('gone', 'inf1', { status: 'CANCELLED' })));
  await assert.rejects(saveWorkspaceMutation(admin, mutation('influencerContent', storedContent('c1', 'inf1', { sendId: 'theirs' }))), /different influencer/);
  await assert.rejects(saveWorkspaceMutation(admin, mutation('influencerContent', storedContent('c1', 'inf1', { sendId: 'gone' }))), /cancelled/);
  await assert.rejects(saveWorkspaceMutation(admin, mutation('influencerContent', storedContent('c1', 'inf1', { sendId: 'nope' }))), /no longer exists/);
  assert.equal(db.records('influencerContent').length, 0, 'refused links save nothing');

  await saveWorkspaceMutation(admin, mutation('influencerContent', storedContent('c1', 'inf1')));
  const saved = db.records('influencerContent')[0];
  await saveWorkspaceMutation(admin, mutation('influencerContent', { ...saved.data, sendId: 'mine' }, saved.version));
  assert.equal(db.records('influencerContent')[0].data.sendId, 'mine', 'content added alone can be linked afterwards');
  const linked = db.records('influencerContent')[0];
  // Editing content whose send was cancelled later is still allowed: the link is not being changed.
  await saveWorkspaceMutation(admin, mutation('influencerContent', { ...linked.data, notes: 'updated' }, linked.version));
  assert.equal(db.records('influencerContent')[0].data.notes, 'updated');
});

test('server: deleting or cancelling a send closes its overdue follow-up task', async () => {
  const db = serverDb();
  for (const id of ['s1', 's2']) {
    await saveWorkspaceMutation(admin, mutation('marketingSends', storedSend(id, 'inf1')));
    db.seed('tasks', { id: `task_send_overdue_${id}`, title: `Follow up ${id}`, status: 'OPEN' });
  }
  const taskStatus = (id: string) => db.records('tasks').find((row) => row.id === `task_send_overdue_${id}`)!.data.status;

  const s1 = db.records('marketingSends').find((row) => row.id === 's1')!;
  await saveWorkspaceMutation(admin, mutation('marketingSends', s1.data, s1.version, 'delete'));
  assert.equal(db.records('marketingSends').some((row) => row.id === 's1'), false, 'the send is gone');
  assert.equal(taskStatus('s1'), 'COMPLETED');

  const s2 = db.records('marketingSends').find((row) => row.id === 's2')!;
  await saveWorkspaceMutation(admin, mutation('marketingSends', { ...s2.data, status: 'CANCELLED' }, s2.version));
  assert.equal(taskStatus('s2'), 'COMPLETED');
});
