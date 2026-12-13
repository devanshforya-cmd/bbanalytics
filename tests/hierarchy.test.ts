import test from 'node:test';
import assert from 'node:assert/strict';
import { buildHierarchy, reachesSelf, seenBy, type OrgPerson } from '../src/lib/hierarchy.ts';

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

test('a person with a leftover second manager is shown once, under the first only', () => {
  const tree = buildHierarchy([p('boss'), p('m1', ['boss']), p('m2', ['boss']), p('x', ['m1', 'm2'])]);
  const boss = tree.roots[0];
  assert.equal(boss.children[0].children[0].person.id, 'x');
  assert.equal(boss.children[1].children.length, 0, 'not repeated under the second');
  assert.equal(boss.totalUnder, 3);
  assert.ok(!JSON.stringify(tree.roots).includes('"duplicate":true'));
});

test('deactivated people and managers are left out of the tree unless asked for', () => {
  const people = [p('boss'), p('gone', ['boss'], { active: false }), p('kid', ['gone'])];
  const tree = buildHierarchy(people);
  // Their boss is deactivated, so they are shown under the next boss above rather than vanish.
  assert.deepEqual(names(tree.roots), ['boss']);
  assert.deepEqual(names(tree.roots[0].children), ['kid']);
  // With nobody above the deactivated boss, they stand at the top.
  assert.deepEqual(names(buildHierarchy([p('gone2', [], { active: false }), p('kid2', ['gone2'])]).roots), ['kid2']);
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

import { descendantsOf, movedManagers, planHierarchyChange } from '../src/lib/hierarchy.ts';

test('moving a person gives them the one new boss, or nobody', () => {
  const x = p('x', ['m1']);
  assert.deepEqual(movedManagers(x, 'm1', 'boss'), ['boss']);
  assert.deepEqual(movedManagers(x, 'm1', null), []);
  assert.deepEqual(movedManagers(p('solo'), null, 'boss'), ['boss']);
  assert.deepEqual(movedManagers(p('solo'), null, null), []);
  // a leftover second manager is not carried along
  assert.deepEqual(movedManagers(p('y', ['m1', 'm2']), 'm1', 'boss'), ['boss']);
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
  assert.throws(() => planHierarchyChange(org, { a: ['boss', 'c'] }), /one person only/);
  assert.throws(() => planHierarchyChange(org, { c: ['a', 'b'] }), /C can report to one person only/);
  // taking everyone's manager away is fine
  assert.deepEqual(planHierarchyChange(org, { a: [] })[0].reportsToIds, []);
});

test('seenBy lists everyone under a person at every level, and nobody for a person with no reports', () => {
  const org = [p('arpit'), p('aayush', ['arpit']), p('krishna', ['aayush']), p('devaki', ['krishna']), p('sapana', ['krishna']), p('yamini'), p('salina', ['yamini'])];
  assert.deepEqual(seenBy('arpit', org).sort(), ['aayush', 'devaki', 'krishna', 'sapana']);
  assert.deepEqual(seenBy('krishna', org).sort(), ['devaki', 'sapana']);
  assert.deepEqual(seenBy('devaki', org), []);
  assert.deepEqual(seenBy('yamini', org), ['salina']);
});

test('the A, B, C, D example: A sees everyone through B, C and D see only themselves', () => {
  const org = [p('a'), p('b', ['a']), p('c', ['b']), p('d', ['b'])];
  assert.deepEqual(seenBy('a', org).sort(), ['b', 'c', 'd']);
  assert.deepEqual(seenBy('b', org).sort(), ['c', 'd']);
  assert.deepEqual(seenBy('c', org), []);
  assert.deepEqual(seenBy('d', org), []);
});
