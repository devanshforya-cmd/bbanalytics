import test from 'node:test';
import assert from 'node:assert/strict';
import { isInNamedTeam, makesLoop, managerIdsOf, reportingTeamOf, teamIdsByPerson, teamIdsOf } from '../src/lib/team.ts';

const people = [
  { id: 'boss' },
  { id: 'a', reportsToIds: ['boss'] },
  { id: 'b', reportsToIds: ['a'] },
  { id: 'c' },
  { id: 'd' },
  { id: 'e' },
];

test('reporting lines alone give the same team as before', () => {
  assert.deepEqual([...teamIdsOf('boss', people)].sort(), ['a', 'b', 'boss']);
  assert.deepEqual([...teamIdsOf('c', people)], ['c']);
});

test('named teams no longer share records: only the reporting line decides who sees whose work', () => {
  const withTeams = people.map((p) => ({ ...p, teamIds: p.id === 'c' || p.id === 'd' ? ['team_valley'] : p.id === 'e' ? ['team_other'] : undefined }));
  assert.deepEqual([...teamIdsOf('c', withTeams)], ['c'], 'a team-mate is not shown');
  assert.deepEqual([...teamIdsOf('d', withTeams)], ['d']);
  assert.deepEqual([...teamIdsOf('boss', withTeams)].sort(), ['a', 'b', 'boss']);
});

test('a manager who is also in a named team keeps only their reports', () => {
  const withTeams = people.map((p) => ({ ...p, teamIds: p.id === 'a' || p.id === 'c' ? ['team_x'] : undefined }));
  assert.deepEqual([...teamIdsOf('a', withTeams)].sort(), ['a', 'b']);
  assert.deepEqual([...teamIdsOf('c', withTeams)], ['c']);
});

test('a person has one boss: a leftover list of managers counts its first entry only', () => {
  assert.deepEqual(managerIdsOf({ id: 'x', reportsToIds: ['m1', 'm2'] }), ['m1']);
  assert.deepEqual(managerIdsOf({ id: 'x', reportsToId: 'm2', reportsToIds: ['m1', 'm2'] }), ['m2'], 'the saved single boss wins');
  assert.deepEqual(managerIdsOf({ id: 'x', reportsToIds: ['x'] }), [], 'never their own boss');
  assert.deepEqual(managerIdsOf({ id: 'x' }), []);
  assert.deepEqual(teamIdsOf('m2', [{ id: 'm1' }, { id: 'm2' }, { id: 'x', reportsToIds: ['m1', 'm2'] }]).has('x'), false, 'the second manager does not see them');
});

test('named teams never count as reporting lines (so they cannot make a manager loop)', () => {
  const withTeams = people.map((p) => ({ ...p, teamIds: p.id === 'boss' || p.id === 'b' ? ['team_x'] : undefined }));
  assert.deepEqual([...reportingTeamOf('boss', withTeams)].sort(), ['a', 'b', 'boss']);
  assert.equal(makesLoop('boss', ['b'], withTeams), true, 'boss under their own report is still a loop');
  assert.equal(makesLoop('c', ['boss'], withTeams), false);
});

test('team rows turn into each person\'s list of teams', () => {
  const map = teamIdsByPerson([{ id: 't1', memberIds: ['p', 'q'] }, { id: 't2', memberIds: ['p'] }]);
  assert.deepEqual(map.get('p'), ['t1', 't2']);
  assert.deepEqual(map.get('q'), ['t1']);
  assert.equal(map.get('z'), undefined);
});

import { d2cAssignees, getTeamMemberIds } from '../src/lib/permissions.ts';

const desk = (id: string, scope: 'OWN' | 'TEAM' | 'ALL', extra: object = {}): any => ({ id, role: 'CUSTOM', active: true, assignedBrands: ['ALL'], customPermissions: { _v: 2, orderflow: { access: 'FULL', scope, actions: ['VIEW', 'CREATE', 'EDIT'] } }, ...extra });

test('a team-scope desk can hand D2C orders to themselves and the people under them, not to team-mates', () => {
  const me = desk('me', 'TEAM', { teamIds: ['team_desk'] });
  const mate = desk('mate', 'OWN', { teamIds: ['team_desk'] });
  const stranger = desk('stranger', 'OWN');
  const report = desk('report', 'OWN', { reportsToIds: ['me'] });
  const ids = d2cAssignees(me, [me, mate, stranger, report]).map((u) => u.id).sort();
  assert.deepEqual(ids, ['me', 'report']);
});

test('the drive route\'s team list holds the people under the person, not named team-mates and not the person', async () => {
  const list = await getTeamMemberIds('c', [{ id: 'c', teamIds: ['t'] }, { id: 'd', teamIds: ['t'] }, { id: 'x' }, { id: 'y', reportsToIds: ['c'] }]);
  assert.deepEqual(list.sort(), ['y']);
});

test('isInNamedTeam is true only for members of that exact team', () => {
  assert.equal(isInNamedTeam({ id: 'a', teamIds: ['t1', 't2'] }, 't2'), true);
  assert.equal(isInNamedTeam({ id: 'a', teamIds: ['t1'] }, 't2'), false);
  assert.equal(isInNamedTeam({ id: 'a' }, 't1'), false);
  assert.equal(isInNamedTeam(null, 't1'), false);
});
