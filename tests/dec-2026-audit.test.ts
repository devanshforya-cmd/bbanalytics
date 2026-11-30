import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeRecord } from '../src/lib/record-merge.ts';
import { inWorkHours, nepalClock, validateWorkHours } from '../src/lib/work-hours.ts';
import { DatabaseService } from '../src/lib/db/db-service.ts';
import { DEFAULT_SUPER_ADMIN } from './fixtures.ts';

test('changes to different details merge on their own; only the same detail changed both ways is a conflict', () => {
  const base = { id: 'x', status: 'PACKED', notes: 'a', paymentTerms: '30 days', items: [1] };
  const mine = { ...base, notes: 'mine', paymentTerms: '15 days' };
  const theirs = { ...base, status: 'DISPATCHED', paymentTerms: '45 days' };
  const result = mergeRecord(base, mine, theirs);
  assert.deepEqual(result.conflicts, ['paymentTerms']);
  assert.equal(result.merged.status, 'DISPATCHED', 'their change kept');
  assert.equal(result.merged.notes, 'mine', 'my change kept');
  assert.equal(mergeRecord(base, mine, { ...base, status: 'DISPATCHED' }).conflicts.length, 0);
  assert.equal(mergeRecord(base, { ...base, updatedAt: '1' }, { ...base, updatedAt: '2' }).conflicts.length, 0, 'timestamps never conflict');
});

test('location is shared by itself 10:00–18:00 Nepal time, not on Saturdays or holidays', () => {
  const hours = validateWorkHours({});
  assert.deepEqual([hours.start, hours.end, hours.offDays, hours.holidaysOff, hours.autoTracking], ['10:00', '18:00', [6], true, true]);
  const at = (iso: string) => new Date(iso);
  assert.equal(nepalClock(at('2026-11-30T04:15:00Z')).time, '10:00');
  assert.equal(inWorkHours(hours, new Set(), at('2026-11-30T04:15:00Z')), true, 'Monday 10:00');
  assert.equal(inWorkHours(hours, new Set(), at('2026-11-30T04:14:00Z')), false, '09:59');
  assert.equal(inWorkHours(hours, new Set(), at('2026-11-30T12:15:00Z')), false, '18:00 is the end');
  assert.equal(inWorkHours(hours, new Set(), at('2026-11-28T06:00:00Z')), false, 'Saturday');
  assert.equal(inWorkHours(hours, new Set(['2026-11-30']), at('2026-11-30T06:00:00Z')), false, 'holiday');
  assert.equal(inWorkHours({ ...hours, autoTracking: false }, new Set(), at('2026-11-30T06:00:00Z')), false);
  assert.equal(validateWorkHours({ start: '19:00', end: '09:00' }).end > '19:00', true, 'end always after start');
});

test('leave is a record: who is away, until when, who covers; only stops on those days move', () => {
  const db = new DatabaseService({ server: true });
  db.hydrateSnapshot({ beatItems: [
    { id: 'b1', officerId: 'p', dateAd: '2026-12-02', status: 'PENDING', entityId: 's1' },
    { id: 'b2', officerId: 'p', dateAd: '2026-12-10', status: 'PENDING', entityId: 's2' },
  ] as any, tasks: [{ id: 't1', assignedTo: 'p', status: 'PENDING', dueDateAd: '2026-12-02', title: 'x' }] as any }, DEFAULT_SUPER_ADMIN as any);
  db.replaceUsers([DEFAULT_SUPER_ADMIN as any, { id: 'p', fullName: 'Parthak', active: true } as any, { id: 'c', fullName: 'Cover', active: true } as any]);
  const { movedStops, movedTasks } = db.addStaffLeave({ officerId: 'p', fromAd: '2026-12-01', toAd: '2026-12-03', reason: 'Sick leave', coveringOfficerId: 'c' });
  assert.equal(movedStops, 1, 'the stop after the leave stays');
  assert.equal(movedTasks, 1);
  assert.equal(db.leaveOn('p', '2026-12-02')?.reason, 'Sick leave');
  assert.equal(db.leaveOn('p', '2026-12-04'), undefined);
  assert.throws(() => db.addStaffLeave({ officerId: 'p', fromAd: '2026-12-03', toAd: '2026-12-05', reason: 'x' }), /already on leave/);
  assert.equal(db.getBeatItems().find((b) => b.id === 'b2')!.officerId, 'p');
});

test('office dispatches while the rider delivers: no conflict, delivered wins, both history lines kept', () => {
  const base = { id: 'd', status: 'PACKED', statusHistory: [{ status: 'PACKED', at: '2026-11-30T10:00:00Z', byName: 'Office' }], riderId: 'r' };
  const office = { ...base, status: 'DISPATCHED', dispatchDateAd: '2026-11-30', statusHistory: [...base.statusHistory, { status: 'DISPATCHED', at: '2026-11-30T10:12:54Z', byName: 'Office' }] };
  const rider = { ...base, status: 'DELIVERED', dispatchDateAd: '2026-11-30', deliveredDateAd: '2026-11-30', documentUrl: 'https://drive/x',
    statusHistory: [...base.statusHistory, { status: 'DISPATCHED', at: '2026-11-30T10:13:30Z', byName: 'Parthak' }, { status: 'DELIVERED', at: '2026-11-30T10:13:31Z', byName: 'Parthak' }] };
  const { merged, conflicts } = mergeRecord(base, rider, office);
  assert.deepEqual(conflicts, []);
  assert.equal(merged.status, 'DELIVERED');
  assert.equal(merged.documentUrl, 'https://drive/x');
  assert.deepEqual((merged.statusHistory as any[]).map((h) => `${h.status}:${h.byName}`), ['PACKED:Office', 'DISPATCHED:Office', 'DISPATCHED:Parthak', 'DELIVERED:Parthak']);
  // Cancelled against delivered is a real decision.
  assert.deepEqual(mergeRecord(base, rider, { ...office, status: 'CANCELLED' }).conflicts, ['status']);
});

test('server: a rider\'s "delivered" from a phone on an older version still lands', async () => {
  const { FakeDatabase } = await import('./fake-supabase.ts');
  const { setTestDatabaseClient } = await import('../src/lib/db/supabase-server.ts');
  const { saveWorkspaceMutation } = await import('../src/lib/db/server-workspace.ts');
  const db = new FakeDatabase();
  const perms = { _v: 2, beat_plans: { scope: 'OWN', access: 'FULL', actions: ['VIEW', 'CREATE', 'EDIT'] }, distributors: { scope: 'ALL', access: 'VIEW_ONLY', actions: ['VIEW'] }, products: { scope: 'ALL', access: 'VIEW_ONLY', actions: ['VIEW'] } };
  db.tables.users = [{ id: 'rider', full_name: 'Parthak', role: 'STAFF', is_super_admin: false, is_active: true, assigned_brands: ['ALL'], custom_permissions: perms, permissions: {} },
    { id: 'office', full_name: 'Aayush', role: 'STAFF', is_super_admin: false, is_active: true, assigned_brands: ['ALL'], custom_permissions: {}, permissions: {} }];
  db.tables.brands = [{ id: 'b', code: 'BB_FOR', name: 'Forya', is_active: true }];
  db.seed('products', { id: 'p1', name: 'Serum', brandCode: 'BB_FOR', active: true });
  db.seed('distributors', { id: 's1', name: 'B.K Marketing', type: 'Distributor', contacts: [] });
  const record = { id: 'd4', dispatchNumber: 'DP-0004', status: 'DISPATCHED', riderId: 'rider', storeId: 's1', entityType: 'DISTRIBUTOR', distributorId: 's1', items: [{ productId: 'p1', productName: 'Serum', brandCode: 'BB_FOR', quantity: 2 }],
    statusHistory: [{ at: '2026-11-30T10:12:40Z', status: 'ORDER_RECEIVED', byName: 'Aayush' }, { at: '2026-11-30T10:12:52Z', status: 'DISPATCHED', byName: 'Aayush' }] };
  (db as any).tables.workspace_records.push({ collection: 'dispatches', id: 'd4', data: record, created_by: 'office', version: 3, last_mutation_id: 'x' });
  setTestDatabaseClient(db as any);
  const rider: any = { id: 'rider', fullName: 'Parthak', role: 'STAFF', active: true, assignedBrands: ['ALL'], customPermissions: perms };
  const mine = { ...record, status: 'DELIVERED', deliveredDateAd: '2026-11-30', statusHistory: [record.statusHistory[0], { at: '2026-11-30T10:14:00Z', status: 'DELIVERED', byName: 'Parthak' }] };
  const result = await saveWorkspaceMutation(rider, { collection: 'dispatches', id: 'd4', operation: 'upsert', data: mine, expectedVersion: 2, mutationId: 'mutation_old_phone_1' } as any);
  assert.equal(result.version, 4);
  const saved = (db as any).tables.workspace_records.find((r: any) => r.collection === 'dispatches' && r.id === 'd4').data;
  assert.equal(saved.status, 'DELIVERED');
  assert.deepEqual(saved.statusHistory.map((h: any) => h.status), ['ORDER_RECEIVED', 'DISPATCHED', 'DELIVERED'], 'the office line is kept');
});

test('server: field staff can pin a store or chain they can only view; nothing else about it changes', async () => {
  const { FakeDatabase } = await import('./fake-supabase.ts');
  const { setTestDatabaseClient } = await import('../src/lib/db/supabase-server.ts');
  const { saveWorkspaceMutation } = await import('../src/lib/db/server-workspace.ts');
  const db = new FakeDatabase();
  const perms = { _v: 2, beat_plans: { scope: 'OWN', access: 'FULL', actions: ['VIEW', 'CREATE', 'EDIT'] }, distributors: { scope: 'ALL', access: 'VIEW_ONLY', actions: ['VIEW'] } };
  db.tables.users = [{ id: 'rider', full_name: 'Parthak', role: 'STAFF', is_super_admin: false, is_active: true, assigned_brands: ['ALL'], custom_permissions: perms, permissions: {} }];
  db.tables.brands = [{ id: 'b', code: 'BB_FOR', name: 'Forya', is_active: true }];
  const chain = { id: 'dist1', name: 'B.K Marketing', type: 'Distributor', contacts: [], lat: 0, lng: 0, creditTerms: '90-day credit' };
  (db as any).tables.workspace_records.push({ collection: 'distributors', id: 'dist1', data: chain, created_by: 'office', version: 5, last_mutation_id: 'x' });
  setTestDatabaseClient(db as any);
  const rider: any = { id: 'rider', fullName: 'Parthak', role: 'STAFF', active: true, assignedBrands: ['ALL'], customPermissions: perms };
  // Pin only, from an older copy (version 3): accepted.
  await saveWorkspaceMutation(rider, { collection: 'distributors', id: 'dist1', operation: 'upsert', data: { ...chain, lat: 27.7, lng: 85.33 }, expectedVersion: 3, mutationId: 'mutation_pin_1' } as any);
  const saved = (db as any).tables.workspace_records.find((r: any) => r.id === 'dist1').data;
  assert.deepEqual([saved.lat, saved.lng, saved.creditTerms, saved.locationSetBy], [27.7, 85.33, '90-day credit', 'Parthak']);
  // Anything beyond the pin still needs edit rights.
  await assert.rejects(saveWorkspaceMutation(rider, { collection: 'distributors', id: 'dist1', operation: 'upsert', data: { ...saved, creditTerms: 'Cash' }, expectedVersion: 6, mutationId: 'mutation_terms_1' } as any), /outside your permitted/);
});

test('the live map knows which mapped store someone is at', async () => {
  const { pinnedStores, storeAt } = await import('../src/lib/store-presence.ts');
  const stores = pinnedStores([{ id: 'r1', name: 'Kirana', lat: 27.7, lng: 85.33 }, { id: 'r0', name: 'No pin', lat: 0, lng: 0 }], [], [{ id: 'd1', name: 'B.K Marketing', lat: 27.7061, lng: 85.3362 }]);
  assert.deepEqual(stores.map((s) => s.id), ['r1', 'd1'], 'stores without a pin are left out');
  assert.equal(storeAt({ lat: 27.7062, lng: 85.3363 }, stores)?.store.name, 'B.K Marketing');
  assert.equal(storeAt({ lat: 27.72, lng: 85.36 }, stores), null, 'nowhere near a store');
});
