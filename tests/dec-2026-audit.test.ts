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
