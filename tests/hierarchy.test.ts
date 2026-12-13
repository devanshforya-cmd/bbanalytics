import test from 'node:test';
import assert from 'node:assert/strict';
import { buildHierarchy, managerInTeam, planReportingChange, reachesSelf, type OrgPerson } from '../src/lib/hierarchy.ts';

const p = (id: string, managers: string[] = [], extra: Partial<OrgPerson> = {}): OrgPerson => ({ id, fullName: id.toUpperCase(), active: true, reportsToIds: managers, reportsToId: managers[0] ?? null, ...extra });
const names = (nodes: { person: OrgPerson }[]) => nodes.map((n) => n.person.id);

test('the tree puts each person under their manager, Super Admins first, and counts everyone under', () => {
  const tree = buildHierarchy([p('boss', [], { isSuperAdmin: true }), p('m1', ['boss']), p('m2', ['boss']), p('a', ['m1']), p('b', ['m1']), p('c', ['a']), p('solo')]);
  assert.deepEqual(names(tree.roots), ['boss', 'solo']);
  const boss = tree.roots[0];
  assert.deepEqual(names(boss.children), ['m1', 'm2']);
  assert.equal(boss.totalUnder, 5);
  assert.equal(boss.children[0].totalUnder, 3);
  assert.equal(tree.total, 7);
});

test('a person with two managers is shown in full once and as a pointer under the other', () => {
  const tree = buildHierarchy([p('boss'), p('m1', ['boss']), p('m2', ['boss']), p('x', ['m1', 'm2'])]);
  const boss = tree.roots[0];
  const under1 = boss.children[0].children;
  const under2 = boss.children[1].children;
  assert.equal(under1[0].person.id, 'x');
  assert.equal(under1[0].duplicate, false);
  assert.equal(under2[0].duplicate, true);
  assert.equal(boss.totalUnder, 3);
});

test('deactivated people and managers are left out of the tree unless asked for', () => {
  const people = [p('boss'), p('gone', ['boss'], { active: false }), p('kid', ['gone'])];
  const tree = buildHierarchy(people);
  // Their manager is deactivated, so they stand at the top rather than vanish.
  assert.deepEqual(names(tree.roots), ['boss', 'kid']);
  assert.deepEqual(names(buildHierarchy(people, { includeInactive: true }).roots), ['boss']);
});

test('a reporting loop is flagged and still shown', () => {
  const tree = buildHierarchy([p('a', ['b']), p('b', ['a']), p('top')]);
  assert.equal(tree.total, 3);
  const flagged = tree.roots.filter((n) => n.inLoop);
  assert.equal(flagged.length, 1);
  assert.ok(names(tree.roots).includes('top'));
  assert.equal(reachesSelf('a', [p('a', ['b']), p('b', ['a'])]), true);
  assert.equal(reachesSelf('a', [p('a', ['b']), p('b')]), false);
});

const team = ['boss', 'm1', 'a', 'b'];
const people = [p('boss'), p('m1', ['outside']), p('a', ['outside', 'boss']), p('b'), p('outside'), p('c')];

test('a team choice replaces only the managers who are in the team and keeps the ones outside', () => {
  const changes = planReportingChange(people, team, { a: 'm1', b: 'a' });
  assert.deepEqual(changes.find((c) => c.id === 'a')!.reportsToIds, ['outside', 'm1']);
  assert.deepEqual(changes.find((c) => c.id === 'b')!.reportsToIds, ['a']);
  // Choosing no one in the team drops the in-team manager only.
  assert.deepEqual(planReportingChange(people, team, { a: null })[0].reportsToIds, ['outside']);
  // Nothing changes when the choice is what it already is.
  assert.deepEqual(planReportingChange(people, team, { a: 'boss', m1: null }), []);
  assert.equal(managerInTeam(people[2], team), 'boss');
  assert.equal(managerInTeam(people[3], team), null);
});

test('choices that are not allowed are refused with a plain reason', () => {
  assert.throws(() => planReportingChange(people, team, { a: 'a' }), /themselves/);
  assert.throws(() => planReportingChange(people, team, { a: 'c' }), /someone in this team/);
  assert.throws(() => planReportingChange(people, team, { c: 'boss' }), /people in this team/);
  assert.throws(() => planReportingChange([...people.filter((x) => x.id !== 'm1'), p('m1', [], { active: false })], team, { a: 'm1' }), /deactivated/);
  // a under b while b is under a would be a circle, even when asked in a single save.
  assert.throws(() => planReportingChange(people, team, { a: 'b', b: 'a' }), /above themselves/);
  // an existing chain makes the reverse step a circle too
  assert.throws(() => planReportingChange(people, team, { boss: 'a' }), /above themselves/);
});

test('moving two people past each other in one save is allowed when the final picture has no circle', () => {
  const chain = [p('boss'), p('x', ['boss']), p('y', ['x'])];
  // y moves up to boss and x moves under y: final picture boss > y > x, no circle.
  const changes = planReportingChange(chain, ['boss', 'x', 'y'], { y: 'boss', x: 'y' });
  assert.equal(changes.length, 2);
});

import { descendantsOf, movedManagers, planHierarchyChange } from '../src/lib/hierarchy.ts';

test('moving a person replaces the manager they sat under, in the same place in their list', () => {
  const x = p('x', ['m1', 'm2']);
  assert.deepEqual(movedManagers(x, 'm1', 'boss'), ['boss', 'm2']);   // still primary under the new manager
  assert.deepEqual(movedManagers(x, 'm2', 'boss'), ['m1', 'boss']);   // the pointer moved, the primary stays
  assert.deepEqual(movedManagers(x, 'm1', 'm2'), ['m2']);              // already reported to the target: no duplicate
  assert.deepEqual(movedManagers(x, 'm1', null), ['m2']);              // taken off one manager only
  assert.deepEqual(movedManagers(p('solo'), null, 'boss'), ['boss']);  // from the top
  assert.deepEqual(movedManagers(p('solo'), null, null), []);
});

test('everyone under a person is found through any number of levels, and never includes the person', () => {
  const chain = [p('boss'), p('a', ['boss']), p('b', ['a']), p('c', ['b']), p('d', ['boss']), p('x')];
  assert.deepEqual([...descendantsOf('a', chain)].sort(), ['b', 'c']);
  assert.deepEqual([...descendantsOf('boss', chain)].sort(), ['a', 'b', 'c', 'd']);
  assert.equal(descendantsOf('x', chain).size, 0);
  // a loop does not run forever and does not list the person
  assert.deepEqual([...descendantsOf('a', [p('a', ['b']), p('b', ['a'])])], ['b']);
});

test('a batch from the hierarchy view is checked against the final picture', () => {
  const org = [p('boss'), p('a', ['boss']), p('b', ['a']), p('c', ['boss'])];
  // moving b to boss and c under b is fine
  const ok = planHierarchyChange(org, { b: ['boss'], c: ['b'] });
  assert.deepEqual(ok.map((c) => c.id).sort(), ['b', 'c']);
  // unchanged people are dropped from the result
  assert.deepEqual(planHierarchyChange(org, { a: ['boss'] }), []);
  // a under b, while b is under a, is a circle
  assert.throws(() => planHierarchyChange(org, { a: ['b'] }), /above themselves/);
  assert.throws(() => planHierarchyChange(org, { boss: ['c'] }), /above themselves/);
  // self, missing and deactivated managers, too many managers
  assert.throws(() => planHierarchyChange(org, { a: ['a'] }), /themselves/);
  assert.throws(() => planHierarchyChange(org, { a: ['ghost'] }), /no longer exists/);
  assert.throws(() => planHierarchyChange(org, { ghost: ['boss'] }), /no longer exists/);
  assert.throws(() => planHierarchyChange([...org, p('off', [], { active: false })], { a: ['off'] }), /deactivated/);
  assert.throws(() => planHierarchyChange(org, { a: Array.from({ length: 11 }, (_, i) => `m${i}`) }), /more than 10/);
  // taking everyone's manager away is fine
  assert.deepEqual(planHierarchyChange(org, { a: [] })[0].reportsToIds, []);
});
