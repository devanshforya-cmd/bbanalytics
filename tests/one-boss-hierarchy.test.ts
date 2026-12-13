import test from 'node:test';
import assert from 'node:assert/strict';
import { FIELD_SALES_OFFICER_TEMPLATE, getScope } from '../src/lib/permissions.ts';
import { bossOf, leadsPeople, withTeamLead, teamIdsOf, reportingTeamOf, makesLoop } from '../src/lib/team.ts';
import { buildHierarchy, planHierarchyChange, seenBy } from '../src/lib/hierarchy.ts';
import { staffPatch } from '../src/lib/staff-validation.ts';
import { canReadWorkspaceRecord, type StoredWorkspaceRecord } from '../src/lib/db/workspace-policy.ts';

// The real chart after the one-boss clean-up (13 people). Each person has exactly one boss, or nobody.
const person = (id: string, fullName: string, boss: string | null, extra: object = {}): any => ({
  id, fullName, email: '', phone: '', role: 'STAFF', active: true, assignedBrands: ['ALL'],
  customPermissions: { ...FIELD_SALES_OFFICER_TEMPLATE }, reportsToId: boss, reportsToIds: boss ? [boss] : [], ...extra,
});
const devansh = person('devansh', 'Devansh Agarwal', null, { isSuperAdmin: true });
const bikram = person('bikram', 'Bikram Dahal', null, { isSuperAdmin: true });
const yamini = person('yamini', 'Yamini Kedia', null, { isSuperAdmin: true });
const arpit = person('arpit', 'Arpit Goel', 'devansh', { isSuperAdmin: true });
const rajat = person('rajat', 'Rajat Sarawgi', 'devansh', { isSuperAdmin: true });
const aayush = person('aayush', 'Aayush Thami', 'rajat');
const krishna = person('krishna', 'Krishna Budhathoki', 'aayush');
const parthak = person('parthak', 'Parthak', 'aayush');
const bikramN = person('bikramn', 'Bikram Nepali', 'aayush');
const devaki = person('devaki', 'Devaki Budhathoki', 'krishna');
const sapana = person('sapana', 'Sapana Magrati', 'krishna');
const salina = person('salina', 'Salina Gautam', 'yamini');
const sanskriti = person('sanskriti', 'Sanskriti Adhikari', 'yamini');
const everyone = [devansh, bikram, yamini, arpit, rajat, aayush, krishna, parthak, bikramN, devaki, sapana, salina, sanskriti].map((p) => withTeamLead(p, [devansh, bikram, yamini, arpit, rajat, aayush, krishna, parthak, bikramN, devaki, sapana, salina, sanskriti]));

const stop = (officerId: string): StoredWorkspaceRecord => ({ collection: 'beatItems', id: `stop_${officerId}`, data: { id: `stop_${officerId}`, officerId } as any, created_by: officerId, version: 1 });
const stops = everyone.map((p) => stop(p.id));
const sees = (viewer: any) => stops.filter((row) => canReadWorkspaceRecord(viewer, row, everyone, stops)).map((row) => (row.data as any).officerId).sort();
const byId = (id: string) => everyone.find((p) => p.id === id);

test('everyone has exactly one boss and the chart has no loop', () => {
  for (const p of everyone) assert.ok(bossOf(p) === null || typeof bossOf(p) === 'string');
  assert.equal(bossOf(devaki), 'krishna');
  assert.equal(bossOf(devansh), null);
  for (const p of everyone) assert.equal(makesLoop(p.id, bossOf(p) ? [bossOf(p)!] : [], everyone), false, p.fullName);
});

test('a boss sees everyone under them at every level, a person with nobody under them sees only themselves', () => {
  assert.deepEqual(sees(byId('krishna')), ['devaki', 'krishna', 'sapana']);
  assert.deepEqual(sees(byId('aayush')), ['aayush', 'bikramn', 'devaki', 'krishna', 'parthak', 'sapana']);
  assert.deepEqual([...teamIdsOf('rajat', everyone)].sort(), ['aayush', 'bikramn', 'devaki', 'krishna', 'parthak', 'rajat', 'sapana'], 'the chart line under Rajat');
  assert.deepEqual(sees(byId('devaki')), ['devaki']);
  assert.deepEqual(sees(byId('salina')), ['salina'], 'nobody under her');
  assert.deepEqual(sees(byId('parthak')), ['parthak']);
});

test('Super Admins see every record whatever the chart says', () => {
  const all = everyone.map((p) => p.id).sort();
  for (const admin of [devansh, arpit, rajat, yamini, bikram]) assert.deepEqual(sees(admin), all, admin.fullName);
});

test('Arpit is a Super Admin who is not above Aayush on the chart; he still sees him', () => {
  assert.equal(teamIdsOf('arpit', everyone).has('aayush'), false);
  assert.equal(sees(arpit).includes('aayush'), true);
});

test('leads are found from the one-boss line, and a lead\'s role scope rises from Own to Team', () => {
  assert.equal(leadsPeople('krishna', everyone), true);
  assert.equal(leadsPeople('yamini', everyone), true);
  assert.equal(leadsPeople('devaki', everyone), false);
  assert.equal(getScope(byId('krishna'), 'beat_plans'), 'TEAM');
  assert.equal(getScope(byId('devaki'), 'beat_plans'), 'OWN');
});

test('a deactivated boss in the middle does not hide the people under them from the boss above', () => {
  const people = everyone.map((p) => (p.id === 'krishna' ? { ...p, active: false } : p));
  const team = reportingTeamOf('aayush', people);
  assert.ok(team.has('devaki') && team.has('sapana'), 'still counted for Aayush');
  const tree = buildHierarchy(people);
  const find = (nodes: any[], id: string): any => { for (const n of nodes) { if (n.person.id === id) return n; const hit = find(n.children, id); if (hit) return hit; } return null; };
  const underAayush = find(tree.roots, 'aayush').children.map((n: any) => n.person.id);
  assert.ok(underAayush.includes('devaki') && underAayush.includes('sapana'), 'shown under the next active boss');
});

test('the chart puts Super Admins first and shows each person once', () => {
  const tree = buildHierarchy(everyone);
  assert.deepEqual(tree.roots.map((n) => n.person.id), ['bikram', 'devansh', 'yamini'], 'Super Admins on top, by name');
  const ids: string[] = [];
  const walk = (nodes: any[]) => { for (const n of nodes) { ids.push(n.person.id); walk(n.children); } };
  walk(tree.roots);
  assert.equal(ids.length, 13);
  assert.equal(new Set(ids).size, 13);
});

test('a second boss, a self boss and a circle are all refused when moving people on the chart', () => {
  assert.throws(() => planHierarchyChange(everyone, { devaki: ['krishna', 'aayush'] }), /one person only/);
  assert.throws(() => planHierarchyChange(everyone, { devaki: ['devaki'] }), /themselves/);
  assert.throws(() => planHierarchyChange(everyone, { aayush: ['devaki'] }), /above themselves/);
  assert.throws(() => planHierarchyChange(everyone, { krishna: ['sapana'], sapana: ['krishna'] }), /above themselves/);
  // a legal move
  assert.deepEqual(planHierarchyChange(everyone, { devaki: ['aayush'] }), [{ id: 'devaki', reportsToIds: ['aayush'] }]);
  assert.deepEqual(planHierarchyChange(everyone, { aayush: ['arpit'] }), [{ id: 'aayush', reportsToIds: ['arpit'] }]);
});

test('the staff form and API accept one boss and refuse a second one', () => {
  assert.deepEqual(staffPatch({ reportsToIds: ['krishna'] }, false).reports_to_ids, ['krishna']);
  assert.equal(staffPatch({ reportsToIds: ['krishna'] }, false).reports_to_id, 'krishna');
  assert.deepEqual(staffPatch({ reportsToIds: [] }, false).reports_to_ids, []);
  assert.equal(staffPatch({ reportsToIds: [] }, false).reports_to_id, null);
  assert.deepEqual(staffPatch({ reportsToId: 'aayush' }, false).reports_to_ids, ['aayush']);
  assert.throws(() => staffPatch({ reportsToIds: ['krishna', 'aayush'] }, false), /one manager only/);
  assert.throws(() => staffPatch({ reportsToIds: ['bad id!'] }, false), /valid manager/);
  // the same person listed twice is still one boss
  assert.deepEqual(staffPatch({ reportsToIds: ['krishna', 'krishna'] }, false).reports_to_ids, ['krishna']);
});

test('named teams never change who sees whose records', () => {
  const withTeam = everyone.map((p) => ({ ...p, teamIds: ['t1'] }));
  assert.deepEqual([...teamIdsOf('devaki', withTeam)], ['devaki']);
  assert.deepEqual([...teamIdsOf('krishna', withTeam)].sort(), ['devaki', 'krishna', 'sapana']);
  assert.deepEqual(seenBy('aayush', withTeam).sort(), ['bikramn', 'devaki', 'krishna', 'parthak', 'sapana']);
});
