import test from 'node:test';
import assert from 'node:assert/strict';
import { isInNamedTeam, makesLoop, reportingTeamOf, teamIdsByPerson, teamIdsOf } from '../src/lib/team.ts';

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

test('everyone in a named team sees the team together', () => {
  const withTeams = people.map((p) => ({ ...p, teamIds: p.id === 'c' || p.id === 'd' ? ['team_valley'] : p.id === 'e' ? ['team_other'] : undefined }));
  assert.deepEqual([...teamIdsOf('c', withTeams)].sort(), ['c', 'd'], 'a member sees the other members');
  assert.deepEqual([...teamIdsOf('d', withTeams)].sort(), ['c', 'd']);
  assert.deepEqual([...teamIdsOf('e', withTeams)], ['e'], 'another team is not mixed in');
  assert.deepEqual([...teamIdsOf('boss', withTeams)].sort(), ['a', 'b', 'boss'], 'people outside any team are untouched');
});

test('a manager in a named team keeps their reports and gains the team', () => {
  const withTeams = people.map((p) => ({ ...p, teamIds: p.id === 'a' || p.id === 'c' ? ['team_x'] : undefined }));
  assert.deepEqual([...teamIdsOf('a', withTeams)].sort(), ['a', 'b', 'c']);
  assert.deepEqual([...teamIdsOf('c', withTeams)].sort(), ['a', 'c'], 'a team-mate does not inherit the other person\'s reports');
});

test('being in several teams joins them all', () => {
  const withTeams = [{ id: 'p', teamIds: ['t1', 't2'] }, { id: 'q', teamIds: ['t1'] }, { id: 'r', teamIds: ['t2'] }, { id: 's', teamIds: ['t3'] }];
  assert.deepEqual([...teamIdsOf('p', withTeams)].sort(), ['p', 'q', 'r']);
  assert.deepEqual([...teamIdsOf('q', withTeams)].sort(), ['p', 'q']);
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

test('a team-scope desk can hand D2C orders to anyone in their named team', () => {
  const me = desk('me', 'TEAM', { teamIds: ['team_desk'] });
  const mate = desk('mate', 'OWN', { teamIds: ['team_desk'] });
  const stranger = desk('stranger', 'OWN');
  const report = desk('report', 'OWN', { reportsToIds: ['me'] });
  const ids = d2cAssignees(me, [me, mate, stranger, report]).map((u) => u.id).sort();
  assert.deepEqual(ids, ['mate', 'me', 'report']);
});

test('the drive route\'s team list includes named team-mates but not the person themselves', async () => {
  const list = await getTeamMemberIds('c', [{ id: 'c', teamIds: ['t'] }, { id: 'd', teamIds: ['t'] }, { id: 'x' }, { id: 'y', reportsToIds: ['c'] }]);
  assert.deepEqual(list.sort(), ['d', 'y']);
});

test('isInNamedTeam is true only for members of that exact team', () => {
  assert.equal(isInNamedTeam({ id: 'a', teamIds: ['t1', 't2'] }, 't2'), true);
  assert.equal(isInNamedTeam({ id: 'a', teamIds: ['t1'] }, 't2'), false);
  assert.equal(isInNamedTeam({ id: 'a' }, 't1'), false);
  assert.equal(isInNamedTeam(null, 't1'), false);
});
