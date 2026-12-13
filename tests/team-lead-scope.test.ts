import test from 'node:test';
import assert from 'node:assert/strict';
import { FIELD_SALES_OFFICER_TEMPLATE, getScope, d2cAssignees, isSuperAdmin } from '../src/lib/permissions.ts';
import { leadsPeople, withTeamLead } from '../src/lib/team.ts';
import { canReadWorkspaceRecord, canWriteWorkspaceRecord, type StoredWorkspaceRecord } from '../src/lib/db/workspace-policy.ts';
import { visibleWorkspace } from '../src/lib/db/server-workspace.ts';

// The example from the Hierarchy tab: A is the head, B sits under A, C and D report to B and are linked to A as well.
const officer = (id: string, extra: object = {}): any => ({ id, fullName: id.toUpperCase(), email: '', phone: '', role: 'STAFF', active: true, assignedBrands: ['ALL'], customPermissions: { ...FIELD_SALES_OFFICER_TEMPLATE }, ...extra });
const A = officer('a');
const B = officer('b', { reportsToIds: ['a'], reportsToId: 'a' });
const C = officer('c', { reportsToIds: ['b', 'a'], reportsToId: 'b' });
const D = officer('d', { reportsToIds: ['b', 'a'], reportsToId: 'b' });
const E = officer('e');
const people = [A, B, C, D, E];
const stop = (officerId: string): StoredWorkspaceRecord => ({ collection: 'beatItems', id: `stop_${officerId}`, data: { id: `stop_${officerId}`, officerId } as any, created_by: officerId, version: 1 });
const stops = people.map((p) => stop(p.id));
const sees = (viewer: any, users = people) => stops.filter((row) => canReadWorkspaceRecord(viewer, row, users, stops)).map((row) => (row.data as any).officerId).sort();
const plansFor = (viewer: any, users = people) => stops.filter((row) => canWriteWorkspaceRecord(viewer, row, 'CREATE', users, stops)).map((row) => (row.data as any).officerId).sort();

test('the field officer role shows only their own records, which is what the hierarchy overrides for leads', () => {
  assert.equal(getScope(A, 'beat_plans'), 'OWN', 'without the lead flag the role decides');
});

test('a lead is anyone with an active person reporting to them, directly', () => {
  assert.equal(leadsPeople('a', people), true);
  assert.equal(leadsPeople('b', people), true);
  assert.equal(leadsPeople('c', people), false);
  assert.equal(leadsPeople('e', people), false);
  // A deactivated report does not make anyone a lead, and nobody leads themselves.
  assert.equal(leadsPeople('b', [B, { ...C, active: false }, { ...D, is_active: false }]), false);
  assert.equal(leadsPeople('x', [{ id: 'x', reportsToIds: ['x'] }]), false);
});

test('withTeamLead keeps a flag the server already sent', () => {
  assert.equal(withTeamLead({ ...B, leadsTeam: false }, people).leadsTeam, false);
  assert.equal(withTeamLead({ ...B, leadsTeam: true }, [B]).leadsTeam, true);
  assert.equal(withTeamLead(B, people).leadsTeam, true);
  assert.equal(withTeamLead(C, people).leadsTeam, false);
});

test('a lead whose role shows only their own records covers their whole line instead', () => {
  assert.equal(getScope({ ...A, leadsTeam: true }, 'beat_plans'), 'TEAM');
  assert.equal(getScope({ ...A, leadsTeam: false }, 'beat_plans'), 'OWN');
  assert.equal(getScope({ ...A, leadsTeam: true }, 'p.beat_plan'), 'TEAM', 'the page key follows the same rule');
});

test('the lead rule never widens beyond OWN, never opens a hidden feature and never touches Team, All or administrators', () => {
  const custom = (feature: string, perm: object): any => ({ ...A, leadsTeam: true, customPermissions: { _v: 2, [feature]: perm } });
  assert.equal(getScope(custom('beat_plans', { access: 'FULL', scope: 'ALL', actions: ['VIEW'] }), 'beat_plans'), 'ALL');
  assert.equal(getScope(custom('beat_plans', { access: 'FULL', scope: 'TEAM', actions: ['VIEW'] }), 'beat_plans'), 'TEAM');
  assert.equal(getScope(custom('beat_plans', { access: 'HIDDEN', scope: 'OWN', actions: [] }), 'beat_plans'), 'OWN', 'hidden stays hidden');
  assert.equal(getScope({ ...A, leadsTeam: true, customPermissions: {} }, 'beat_plans'), 'OWN', 'no permission, no widening');
  assert.equal(getScope({ id: 'sa', isSuperAdmin: true, leadsTeam: false } as any, 'beat_plans'), 'ALL');
  assert.equal(isSuperAdmin({ id: 'sa', isSuperAdmin: true } as any), true);
});

test('A sees and plans for B, C and D; B for C and D; C and D only for themselves', () => {
  assert.deepEqual(sees(A), ['a', 'b', 'c', 'd']);
  assert.deepEqual(sees(B), ['b', 'c', 'd']);
  assert.deepEqual(sees(C), ['c']);
  assert.deepEqual(sees(D), ['d']);
  assert.deepEqual(plansFor(A), ['a', 'b', 'c', 'd']);
  assert.deepEqual(plansFor(B), ['b', 'c', 'd']);
  assert.deepEqual(plansFor(C), ['c']);
  assert.deepEqual(sees(E), ['e'], 'someone outside the line is not pulled in');
});

test('the same holds when only the server-sent flag is known (a partial staff list on the phone)', () => {
  const partial = [{ ...B, leadsTeam: true }, C, D];
  assert.deepEqual(sees(partial[0], partial), ['b', 'c', 'd']);
});

test('moving a person in the hierarchy moves what everyone sees, with nothing else to set', () => {
  const moved = people.map((p) => (p.id === 'd' ? { ...p, reportsToIds: ['e'], reportsToId: 'e' } : p));
  assert.deepEqual(sees(B, moved), ['b', 'c']);
  assert.deepEqual(sees(E, moved), ['d', 'e']);
  assert.deepEqual(sees(A, moved), ['a', 'b', 'c']);
});

test('the staff list sent to a lead holds their whole line, and marks who leads', () => {
  const context: any = { users: people, brands: [], records: [], teams: [] };
  const ids = (viewer: any) => visibleWorkspace(viewer, context).data.users.map((u: any) => u.id).sort();
  assert.deepEqual(ids(B), ['b', 'c', 'd']);
  assert.deepEqual(ids(A), ['a', 'b', 'c', 'd']);
  assert.deepEqual(ids(C), ['c']);
  const sent: any[] = visibleWorkspace(A, context).data.users;
  assert.equal(sent.find((u) => u.id === 'b').leadsTeam, true);
  assert.equal(sent.find((u) => u.id === 'c').leadsTeam, false);
  assert.equal(sent.find((u) => u.id === 'a').fieldOfficer, true, 'a lead who rides is still a rider');
});

test('online order assignment follows the same line', () => {
  const desk = (p: any): any => ({ ...p, customPermissions: { _v: 2, orderflow: { access: 'FULL', scope: 'OWN', actions: ['VIEW', 'CREATE', 'EDIT'] } } });
  const staff = people.map(desk);
  const lead = { ...staff[1], leadsTeam: true };
  assert.deepEqual(d2cAssignees(lead, staff).map((u: any) => u.id).sort(), ['b', 'c', 'd']);
  assert.deepEqual(d2cAssignees(staff[2], staff).map((u: any) => u.id), ['c']);
});

test('the server limits live GPS, day reports and summaries to the same line', async () => {
  const { scopeOfficerIds } = await import('../src/app/api/_workspace.ts');
  const gps = (p: any): any => ({ ...p, customPermissions: { _v: 2, gps_tracking: { access: 'FULL', scope: 'OWN', actions: ['VIEW'] } } });
  const staff = people.map(gps);
  const db: any = { getUsers: () => staff };
  const ids = (viewer: any) => { const set = scopeOfficerIds(db, viewer, 'gps_tracking'); return set === null ? null : [...set].sort(); };
  assert.deepEqual(ids({ ...staff[1], leadsTeam: true }), ['b', 'c', 'd']);
  assert.deepEqual(ids({ ...staff[0], leadsTeam: true }), ['a', 'b', 'c', 'd']);
  assert.deepEqual(ids({ ...staff[2], leadsTeam: false }), ['c']);
});
