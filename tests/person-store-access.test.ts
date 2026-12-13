import test from 'node:test';
import assert from 'node:assert/strict';
import { storeLimitFor, type StaffTeam } from '../src/lib/team.ts';
import { assignedTo, buildStoreTree, officerTargets, planOfficerChange } from '../src/lib/store-tree.ts';

const base: any = { fullName: 'x', email: '', phone: '', assignedBrands: ['ALL'], active: true };
const teams: StaffTeam[] = [
  { id: 'team_north', name: 'North', description: '', color: '#000000', memberIds: ['p', 'q'], storeAccess: { mode: 'SELECTED', ids: ['s1'] } },
  { id: 'team_open', name: 'Open', description: '', color: '#000000', memberIds: ['p', 'r'], storeAccess: { mode: 'ALL' } },
];
const person = (id: string, extra: any = {}): any => ({ ...base, id, ...extra });

test('a personal store list limits the person even when a team they are in covers every store', () => {
  const people = [person('p', { storeAccess: { mode: 'SELECTED', ids: ['s9'] } }), person('q'), person('r')];
  // Without a personal list, being in an "All stores" team lifts the limit, as before.
  assert.equal(storeLimitFor('p', teams, [person('p'), person('q'), person('r')]), null);
  // With one, they see their own list plus what their limited teams cover, and the open team does not lift it.
  assert.deepEqual(storeLimitFor('p', teams, people)!.sort(), ['s1', 's9']);
  // Someone in no team at all is limited by their personal list alone.
  assert.deepEqual(storeLimitFor('z', teams, [person('z', { storeAccess: { mode: 'SELECTED', ids: ['s2'] } })]), ['s2']);
  // A team-only limit still works for people without a personal list.
  assert.deepEqual(storeLimitFor('q', teams, people), ['s1']);
  assert.equal(storeLimitFor('r', teams, people), null);
});

test('a personal store list set to All, or empty, limits nobody; administrators are never limited', () => {
  assert.equal(storeLimitFor('z', teams, [person('z', { storeAccess: { mode: 'ALL' } })]), null);
  assert.equal(storeLimitFor('z', teams, [person('z', { storeAccess: { mode: 'SELECTED', ids: [] } })]), null);
  assert.equal(storeLimitFor('z', teams, [person('z', { isSuperAdmin: true, storeAccess: { mode: 'SELECTED', ids: ['s2'] } })]), null);
});

const distributors = [
  { id: 'chain', name: 'Chain Co', type: 'Retail Chain', city: 'KTM' },
  { id: 'sub', name: 'Sub Chain', parentDistributorId: 'chain' },
];
const branches = [
  { id: 'b1', name: 'Outlet One', distributorId: 'chain', assignedOfficerId: 'old', assignedOfficerName: 'Old Officer' },
  { id: 'b2', name: 'Outlet Two', distributorId: 'sub' },
];
const retailers = [
  { id: 's1', name: 'Store One', distributorId: 'chain', assignedOfficerId: 'p', assignedOfficerName: 'P' },
  { id: 's2', name: 'Store Two' },
  { id: 's3', name: 'Store Three', assignedOfficerId: 'p', assignedOfficerName: 'P' },
];
const tree = buildStoreTree(distributors, branches, retailers);

test('picking a chain covers every branch and store under it, including sub-chains; chains themselves are not assigned', () => {
  const targets = officerTargets(['chain'], tree);
  assert.deepEqual(targets.branchIds.sort(), ['b1', 'b2']);
  assert.deepEqual(targets.retailerIds, ['s1']);
  assert.deepEqual(officerTargets(['s2', 'b2'], tree), { branchIds: ['b2'], retailerIds: ['s2'] });
  assert.deepEqual(officerTargets(['sub', 'b2'], tree).branchIds, ['b2']);
});

test('the plan assigns what is newly picked, counts takeovers, and releases what is no longer picked', () => {
  assert.deepEqual(assignedTo('p', tree).sort(), ['s1', 's3']);
  const plan = planOfficerChange('p', ['chain', 's2'], tree);
  assert.deepEqual(plan.assignBranchIds.sort(), ['b1', 'b2']);
  assert.deepEqual(plan.assignRetailerIds, ['s2']);          // s1 is already theirs
  assert.equal(plan.takenFromOthers, 1);                      // b1 was Old Officer's
  assert.deepEqual(plan.releaseIds, ['s3']);                  // no longer picked
  const nothing = planOfficerChange('p', [], tree);
  assert.deepEqual(nothing.releaseIds.sort(), ['s1', 's3']);
  assert.equal(nothing.assignBranchIds.length + nothing.assignRetailerIds.length, 0);
});

test('a store that sits under a chain which is not in the data still shows as its own entry', () => {
  const lonely = buildStoreTree([], [{ id: 'bx', name: 'Orphan', distributorId: 'gone' }], [{ id: 'rx', name: 'Loose', distributorId: 'gone' }]);
  assert.equal(lonely.total, 2);
  assert.deepEqual(lonely.chains.map((n) => n.id), ['bx']);
  assert.deepEqual(lonely.independent.map((n) => n.id), ['rx']);
});
