import test from 'node:test';
import assert from 'node:assert/strict';
import { makesLoop, managerIdsOf, teamIdsOf } from '../src/lib/team.ts';
import { deliveryRiders, isFieldOfficer, jobAssignees, roleLabel } from '../src/lib/staff-roles.ts';
import { canReadWorkspaceRecord, canWriteWorkspaceRecord } from '../src/lib/db/workspace-policy.ts';
import { dayPlan } from '../src/lib/weekly-beat.ts';
import { linesChanged, orderFromDispatch, repriceDispatch } from '../src/lib/dispatch-flow.ts';
import { canSetMargins, paymentReminders, validateOrderControls } from '../src/lib/order-controls.ts';
import { collectedIn, urgentCheques } from '../src/lib/cheque-dates.ts';
import { countSheet } from '../src/lib/stock-count-sheet.ts';
import { balanceSheet } from '../src/lib/store-stock.ts';

const perms = (features: Record<string, { scope: string; actions?: string[] }>, role?: { id: string; name: string }) => ({
  _v: 2, ...(role ? { _role: role } : {}),
  ...Object.fromEntries(Object.entries(features).map(([key, value]) => [key, { access: true, scope: value.scope, actions: value.actions || ['VIEW', 'CREATE', 'EDIT'] }])),
});
const person = (id: string, extra: Record<string, unknown> = {}) => ({ id, fullName: id, email: `${id}@x.com`, role: 'STAFF', active: true, brandCodes: ['ALL'], ...extra }) as any;

test('a person has one boss; teams follow the reporting line at every level, without loops', () => {
  const aayush = person('aayush');
  const jai = person('jai');
  const parthak = person('parthak', { reportsToIds: ['aayush'], reportsToId: 'aayush' });
  const ram = person('ram', { reportsToId: 'parthak' });
  const people = [aayush, jai, parthak, ram];
  assert.deepEqual(managerIdsOf(parthak), ['aayush']);
  assert.deepEqual(managerIdsOf(person('x', { reportsToIds: ['x', 'a'], reportsToId: 'a' })), ['a'], 'never yourself');
  assert.deepEqual([...teamIdsOf('aayush', people)].sort(), ['aayush', 'parthak', 'ram']);
  assert.deepEqual([...teamIdsOf('jai', people)], ['jai'], 'someone who is nobody\'s boss sees only themselves');
  assert.equal(makesLoop('aayush', ['ram'], people), true, 'Aayush cannot report to someone under him');
  assert.equal(makesLoop('ram', ['jai'], people), false);
});

test('field officers are found by what they can do, not their saved role; custom titles show', () => {
  const officer = person('p', { customPermissions: perms({ beat_plans: { scope: 'OWN' } }, { id: 'r1', name: 'Area sales rep' }) });
  const planner = person('m', { customPermissions: perms({ beat_plans: { scope: 'ALL' } }) });
  assert.equal(isFieldOfficer(officer), true);
  assert.equal(isFieldOfficer(planner), false, 'planning everyone’s routes is not field work');
  assert.equal(isFieldOfficer({ ...planner, fieldOfficer: true }), true, 'the server flag wins');
  assert.equal(isFieldOfficer({ ...officer, active: false }), false);
  assert.equal(roleLabel(officer), 'Area sales rep');
  assert.equal(roleLabel({ ...officer, jobTitle: 'Senior rep, Lalitpur' }), 'Senior rep, Lalitpur');
  assert.deepEqual(deliveryRiders([officer, planner, person('admin', { isSuperAdmin: true })]).map((u) => u.id), ['m', 'p']);
});

test('a manager with team scope reads the scorecards and beats of people under him, at any level', () => {
  const aayush = person('aayush', { customPermissions: perms({ beat_plans: { scope: 'TEAM' }, staff_scorecards: { scope: 'TEAM' }, gps_tracking: { scope: 'TEAM' } }) });
  const parthak = person('parthak', { reportsToIds: ['ram'], reportsToId: 'ram', customPermissions: perms({ beat_plans: { scope: 'OWN' } }) });
  const ram = person('ram', { reportsToId: 'aayush', reportsToIds: ['aayush'] });
  const stranger = person('s', { customPermissions: perms({ beat_plans: { scope: 'OWN' } }) });
  const users = [aayush, parthak, ram, stranger, person('jai')];
  const beat = (officerId: string) => ({ collection: 'beatItems', id: `b_${officerId}`, data: { id: `b_${officerId}`, officerId }, created_by: officerId, version: 1 }) as any;
  assert.equal(canReadWorkspaceRecord(aayush, beat('parthak'), users, []), true);
  assert.equal(canReadWorkspaceRecord(aayush, beat('s'), users, []), false);
  assert.equal(canWriteWorkspaceRecord(aayush, beat('parthak'), 'CREATE', users, []), true, 'he can plan routes for his team');
  assert.equal(canReadWorkspaceRecord(person('jai', { customPermissions: perms({ beat_plans: { scope: 'TEAM' } }) }), beat('parthak'), users, []), false, 'a person who is not above him does not');
});

test('the rider a delivery is given to can see and move it, and nobody else gains access', () => {
  const rider = person('rider', { customPermissions: perms({ beat_plans: { scope: 'OWN' } }) });
  const other = person('other', { customPermissions: perms({ beat_plans: { scope: 'OWN' } }) });
  const row = { collection: 'dispatches', id: 'd1', data: { id: 'd1', riderId: 'rider', items: [] }, created_by: 'office', version: 1 } as any;
  assert.equal(canReadWorkspaceRecord(rider, row, [rider, other], []), true);
  assert.equal(canWriteWorkspaceRecord(rider, row, 'EDIT', [rider, other], []), true);
  assert.equal(canWriteWorkspaceRecord(rider, row, 'DELETE', [rider, other], []), false);
  assert.equal(canReadWorkspaceRecord(other, row, [rider, other], []), false);
  const handedOff = { ...row, data: { ...row.data, riderId: 'other' } };
  assert.equal(canWriteWorkspaceRecord(rider, handedOff, 'EDIT', [rider, other], []), false, 'a rider cannot give their delivery to someone else');
});

test('a delivery given to a rider is on their plan wherever their route goes, and off everyone else’s', () => {
  const dispatch = (extra: Record<string, unknown>) => ({ id: 'd1', dispatchNumber: 'DP-0001', storeId: 'far', storeName: 'Far store', status: 'PACKED', items: [{ productId: 'a' }], fulfilledBy: 'WAREHOUSE', ...extra }) as any;
  const base = { dateAd: '2026-11-30', beats: [], tasks: [], cheques: [], documents: [] };
  const mine = dayPlan({ ...base, officerId: 'rider', dispatches: [dispatch({ riderId: 'rider' })] });
  assert.equal(mine.errands.length, 1);
  assert.equal(mine.errands[0].dispatchId, 'd1');
  assert.match(mine.errands[0].detail || '', /pick up/);
  const officer = dayPlan({ ...base, officerId: 'officer', ownStoreIds: new Set(['far']), dispatches: [dispatch({ riderId: 'rider', status: 'DISPATCHED' })] });
  assert.equal(officer.errands.length, 0, 'the store’s officer no longer gets it');
  const unassigned = dayPlan({ ...base, officerId: 'officer', ownStoreIds: new Set(['far']), dispatches: [dispatch({ status: 'DISPATCHED' })] });
  assert.equal(unassigned.errands.length, 1, 'without a rider it stays with the store’s officer');
});

test('correcting a dispatch reprices it and the store order follows, lines, rates, totals and terms', () => {
  const order = { id: 'o1', items: [
    { productId: 'a', productName: 'A', brandCode: 'F', cases: 2, unitsPerCase: 10, totalUnits: 20, unitPrice: 100, totalAmount: 2000 },
    { productId: 'b', productName: 'B', brandCode: 'F', cases: 0, unitsPerCase: 0, totalUnits: 5, unitPrice: 50, totalAmount: 250 },
  ], totalAmount: 2250, totalUnits: 25, paymentTerms: '30 days credit' } as any;
  const dispatch = { items: [
    { productId: 'a', productName: 'A', brandCode: 'F', quantity: 12, unitPrice: 90 },
    { productId: 'c', productName: 'C', brandCode: 'F', quantity: 4, unitPrice: 25 },
  ], paymentTerms: '15 days credit', amountDue: 2250, paymentStatus: 'PENDING', totalAmount: 2250 } as any;
  const priced = repriceDispatch(dispatch);
  assert.equal(priced.totalAmount, 1180);
  assert.equal(priced.amountDue, 1180);
  assert.equal(repriceDispatch({ ...dispatch, paymentStatus: 'PARTIAL' }).amountDue, 2250, 'a part-paid balance is not rewritten');
  const next = orderFromDispatch(order, dispatch);
  assert.deepEqual(next.items.map((i) => [i.productId, i.totalUnits, i.unitPrice, i.totalAmount]), [['a', 12, 90, 1080], ['c', 4, 25, 100]]);
  assert.equal(next.items[0].cases, 1);
  assert.equal(next.totalAmount, 1180);
  assert.equal(next.totalUnits, 16);
  assert.equal(next.paymentTerms, '15 days credit');
  assert.equal(linesChanged(dispatch, dispatch), false);
  assert.equal(linesChanged(dispatch, { ...dispatch, items: [{ ...dispatch.items[0], unitPrice: 91 }, dispatch.items[1]] }), true);
});

test('order controls: locked staff, and a payment reminder N days after delivery whatever the terms', () => {
  const controls = validateOrderControls({ lockedMarginIds: ['p', 'p', 7], reminderDays: 30, reminderUserIds: ['acc'] });
  assert.deepEqual(controls.lockedMarginIds, ['p']);
  assert.equal(canSetMargins(controls, 'p'), false);
  assert.equal(canSetMargins(controls, 'q'), true);
  assert.equal(validateOrderControls({ reminderDays: 0 }).reminderDays, 30);
  const d = (id: string, deliveredDateAd: string, extra: Record<string, unknown> = {}) => ({ id, status: 'DELIVERED', deliveredDateAd, paymentStatus: 'PENDING', paymentTerms: '90 days credit', items: [], ...extra }) as any;
  const due = paymentReminders([d('a', '2026-10-31'), d('b', '2026-11-15'), d('c', '2026-10-01', { paymentStatus: 'COLLECTED' }), d('old', '2025-01-01')], controls, '2026-11-30');
  assert.deepEqual(due.map((r) => r.dispatch.id), ['a'], '30 days on, even with 90 days credit; paid and years-old orders are left out');
  assert.equal(due[0].daysSince, 30);
});

test('cheques: urgent first by bank day, and the collected-date filter', () => {
  const c = (id: string, cashDateAd: string, extra: Record<string, unknown> = {}) => ({ id, cashDateAd, receivedDateAd: '2026-11-10', status: 'HANDED_OVER_AT_OFFICE', amount: 100, ...extra }) as any;
  const list = urgentCheques([c('late', '2026-11-28'), c('today', '2026-11-30'), c('soon', '2026-12-02'), c('later', '2026-12-10'), c('done', '2026-11-01', { status: 'CASHED' }), c('moved', '2026-11-20', { status: 'DELAYED', newExpectedDate: '2026-12-20' })], '2026-11-30');
  assert.deepEqual(list.map((r) => [r.cheque.id, r.urgency]), [['late', 'OVERDUE'], ['today', 'TODAY'], ['soon', 'SOON']]);
  assert.equal(collectedIn(c('x', '2026-12-01'), 'THIS_MONTH', '2026-11-30'), true);
  assert.equal(collectedIn(c('x', '2026-12-01', { receivedDateAd: '2026-10-31' }), 'THIS_MONTH', '2026-11-30'), false);
  assert.equal(collectedIn(c('x', '2026-12-01', { receivedDateAd: '2026-10-31' }), 'LAST_30', '2026-11-30'), false);
  assert.equal(collectedIn(c('x', '2026-12-01', { receivedDateAd: '2026-10-31' }), 'ALL', '2026-11-30'), true);
});

test('a product counted at zero leaves the count list until it is billed again', () => {
  const products = [{ id: 'a', name: 'A', brandCode: 'F', active: true }, { id: 'b', name: 'B', brandCode: 'F', active: true }] as any[];
  const order = (date: string, productId: string) => ({ entityId: 's1', status: 'DELIVERED', orderDateAd: date, items: [{ productId, totalUnits: 10 }] }) as any;
  const count = { entityId: 's1', dateAd: '2026-11-20', createdAt: '2026-11-20', items: [{ productId: 'a', shelfQty: 0 }, { productId: 'b', shelfQty: 3 }] } as any;
  const before = countSheet({ storeId: 's1', products, secondaryOrders: [order('2026-11-01', 'a'), order('2026-11-01', 'b')], stockCounts: [count], todayAd: '2026-11-25' });
  assert.deepEqual(before.rows.map((r) => r.productId), ['b']);
  assert.equal(before.hiddenAtZero, 1);
  assert.ok(before.others.some((p) => p.id === 'a'), 'still addable by hand');
  const after = countSheet({ storeId: 's1', products, secondaryOrders: [order('2026-11-01', 'a'), order('2026-11-01', 'b'), order('2026-11-22', 'a')], stockCounts: [count], todayAd: '2026-11-25' });
  assert.deepEqual(after.rows.map((r) => r.productId).sort(), ['a', 'b'], 'a new order brings it back');
});

test('the balance sheet tells opening stock, stock billed through the system, and stock that appeared later without an order', () => {
  const sheet = balanceSheet({
    storeId: 's1', secondaryOrders: [],
    dispatches: [{ id: 'd1', dispatchNumber: 'DP-1', storeId: 's1', status: 'DELIVERED', deliveredDateAd: '2026-11-10', dispatchDateAd: '2026-11-09', items: [{ productId: 'a', productName: 'A', brandCode: 'F', quantity: 10 }] } as any],
    stockCounts: [
      { entityId: 's1', dateAd: '2026-11-01', createdAt: '2026-11-01', items: [{ productId: 'b', productName: 'B', brandCode: 'F', shelfQty: 6 }, { productId: 'c', productName: 'C', brandCode: 'F', shelfQty: 2 }] } as any,
      { entityId: 's1', dateAd: '2026-11-20', createdAt: '2026-11-20', items: [{ productId: 'a', productName: 'A', brandCode: 'F', shelfQty: 12 }] } as any,
    ],
  }, '2026-11-01', '2026-11-30');
  const row = (id: string) => sheet.rows.find((r) => r.productId === id)!;
  assert.equal(row('a').billedToDate, 10);
  assert.equal(row('a').notBilledToDate, 2, 'counted 12 after 10 were delivered');
  assert.equal(row('a').source, 'MIXED');
  assert.equal(row('b').source, 'OPENING', 'a first count is opening stock, wherever it came from');
  assert.equal(row('b').openingToDate, 6);
  assert.equal(row('b').opening, 6);
  assert.equal(row('b').notBilledToDate, 0);
});

test('giving a rider a job lists every sales person on the beat plan, not only those limited to their own stores', () => {
  const field = { id: 'r1', name: 'Field sales officer' };
  const bikram = person('Bikram Nepali', { customPermissions: perms({ beat_plans: { scope: 'OWN' } }, field) });
  const parthak = person('Parthak', { customPermissions: perms({ beat_plans: { scope: 'OWN' } }, field) });
  // Same role, but his own beat plan access was set to "all": he counts as a route planner, yet still works the field.
  const krishna = person('Krishna Budhathoki', { customPermissions: perms({ beat_plans: { scope: 'ALL' } }, field) });
  const manager = person('Aayush Thami', { customPermissions: perms({ beat_plans: { scope: 'ALL' } }, { id: 'r2', name: 'Manager' }) });
  const d2c = person('Salina Gautam', { customPermissions: { _v: 2, beat_plans: { access: 'HIDDEN', scope: null, actions: [] } } });
  const admin = person('Devansh', { isSuperAdmin: true, role: 'SUPER_ADMIN' });
  const gone = person('Left', { active: false, customPermissions: perms({ beat_plans: { scope: 'OWN' } }) });
  const everyone = [admin, parthak, d2c, krishna, bikram, manager, gone];
  assert.deepEqual(jobAssignees(everyone).map((u) => u.id), ['Aayush Thami', 'Bikram Nepali', 'Krishna Budhathoki', 'Parthak'], 'sorted by name; no admins, D2C staff without a beat plan, or people who left');
  // The old list (field officers only) was what showed just two.
  assert.deepEqual(everyone.filter((u) => isFieldOfficer(u)).map((u) => u.id), ['Parthak', 'Bikram Nepali']);
  // A manager who only sees their team can only give jobs inside it.
  assert.deepEqual(jobAssignees(everyone, new Set(['Parthak', 'Krishna Budhathoki'])).map((u) => u.id), ['Krishna Budhathoki', 'Parthak']);
  assert.deepEqual(jobAssignees(everyone, null).length, 4);
});
