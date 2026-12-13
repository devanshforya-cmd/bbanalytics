import test from 'node:test';
import assert from 'node:assert/strict';
import { FIELD_SALES_OFFICER_TEMPLATE, MANAGER_TEMPLATE } from '../src/lib/permissions.ts';
import { allowedByTeamStores, canReadWorkspaceRecord, canWriteWorkspaceRecord, teamStoreLimit, type StoredWorkspaceRecord } from '../src/lib/db/workspace-policy.ts';
import { storeLimitFor, withAdmins, teamIdsByPerson, type StaffTeam } from '../src/lib/team.ts';
import { adminDivisionOf, DIVISION_ROLE_IDS } from '../src/lib/admin-level.ts';
import { divisionRole, isReservedRoleId } from '../src/lib/division-roles.ts';
import { resolveAccess } from '../src/lib/roles.ts';
import { canPerform, hasAccess, isSuperAdmin } from '../src/lib/permissions.ts';

const base: any = { fullName: 'x', email: '', phone: '', assignedBrands: ['ALL'], active: true };
const root: any = { ...base, id: 'root', isSuperAdmin: true };
const d2cAdmin: any = { ...base, id: 'd2c', role: 'STAFF', customPermissions: { _v: 2, _role: { id: DIVISION_ROLE_IDS.D2C, name: 'D2C Super Admin' }, ...MANAGER_TEMPLATE } };
const b2bAdmin: any = { ...base, id: 'b2b', role: 'STAFF', customPermissions: { _v: 2, _role: { id: DIVISION_ROLE_IDS.B2B, name: 'B2B Super Admin' }, ...MANAGER_TEMPLATE } };
const field = (id: string, extra: any = {}): any => ({ ...base, id, role: 'SALES_OFFICER', customPermissions: { ...FIELD_SALES_OFFICER_TEMPLATE, stores: { access: 'FULL', scope: 'ALL', actions: ['VIEW', 'CREATE', 'EDIT'] }, beat_plans: { access: 'FULL', scope: 'ALL', actions: ['VIEW', 'CREATE', 'EDIT'] }, cheque_tracker: { access: 'FULL', scope: 'ALL', actions: ['VIEW', 'CREATE', 'EDIT'] }, distributors: { access: 'FULL', scope: 'ALL', actions: ['VIEW'] } }, ...extra });
const row = (collection: any, id: string, data: any = {}, creator = 'root'): StoredWorkspaceRecord => ({ collection, id, data: { id, ...data }, created_by: creator, version: 1 });

const records = [
  row('retailers', 's1', { name: 'Store One', distributorId: 'chain' }),
  row('retailers', 's2', { name: 'Store Two' }),
  row('branches', 'b1', { name: 'Outlet One', distributorId: 'chain' }),
  row('distributors', 'chain', { name: 'Chain Co' }),
  row('distributors', 'other', { name: 'Other Co' }),
  row('visits', 'v1', { entityId: 's1', officerId: 'limited' }),
  row('visits', 'v2', { entityId: 's2', officerId: 'limited' }),
  row('cheques', 'c1', { entityId: 'chain', entityType: 'DISTRIBUTOR', officerId: 'limited' }),
  row('cheques', 'c2', { entityId: 's2', officerId: 'limited' }),
  row('cheques', 'c3', { storeName: 'Store Two', officerId: 'limited' }),
  row('tasks', 't1', { title: 'No store', assignedTo: 'limited' }),
  row('documents', 'd1', { entityType: 'GENERAL', entityId: '', storeName: 'Somebody', officerId: 'limited' }),
];
const rec = (id: string) => records.find((r) => r.id === id)!;

test('a person limited to some stores sees only those stores and what belongs to them', () => {
  const limited = field('limited', { storeLimitIds: ['s1'] });
  const users = [root, limited];
  assert.equal(canReadWorkspaceRecord(limited, rec('s1'), users, records), true);
  assert.equal(canReadWorkspaceRecord(limited, rec('s2'), users, records), false);
  assert.equal(canReadWorkspaceRecord(limited, rec('b1'), users, records), false);
  assert.equal(canReadWorkspaceRecord(limited, rec('v1'), users, records), true);
  assert.equal(canReadWorkspaceRecord(limited, rec('v2'), users, records), false);
  assert.equal(canReadWorkspaceRecord(limited, rec('c2'), users, records), false);
  // Records with no store, and general documents, are not store records.
  assert.equal(canReadWorkspaceRecord(limited, rec('t1'), users, records), true);
  assert.equal(canReadWorkspaceRecord(limited, rec('d1'), users, records), true);
});

test('writing follows the same limit', () => {
  const limited = field('limited', { storeLimitIds: ['s1'] });
  const users = [root, limited];
  assert.equal(canWriteWorkspaceRecord(limited, rec('v1'), 'EDIT', users, records), true);
  assert.equal(canWriteWorkspaceRecord(limited, rec('v2'), 'EDIT', users, records), false);
  assert.equal(canWriteWorkspaceRecord(limited, rec('s2'), 'EDIT', users, records), false);
});

test('older records saved with only a store name follow the named store', () => {
  const limited = field('limited', { storeLimitIds: ['s1'] });
  const users = [root, limited];
  assert.equal(canReadWorkspaceRecord(limited, rec('c3'), users, records), false);
  const other = field('limited', { storeLimitIds: ['s2'] });
  assert.equal(canReadWorkspaceRecord(other, rec('c3'), [root, other], records), true);
});

test('a chain stays visible while one of its stores or outlets is allowed, and not otherwise', () => {
  const viaOutlet = field('limited', { storeLimitIds: ['b1'] });
  assert.equal(canReadWorkspaceRecord(viaOutlet, rec('chain'), [root, viaOutlet], records), true);
  assert.equal(canReadWorkspaceRecord(viaOutlet, rec('other'), [root, viaOutlet], records), false);
  // Chain-level cheques need the chain itself to be allowed.
  assert.equal(canReadWorkspaceRecord(viaOutlet, rec('c1'), [root, viaOutlet], records), false);
  const wholeChain = field('limited', { storeLimitIds: ['chain'] });
  assert.equal(canReadWorkspaceRecord(wholeChain, rec('c1'), [root, wholeChain], records), true);
  // Picking the chain covers its outlets and the stores it supplies.
  for (const id of ['b1', 's1', 'v1']) assert.equal(canReadWorkspaceRecord(wholeChain, rec(id), [root, wholeChain], records), true);
  for (const id of ['s2', 'other', 'v2']) assert.equal(canReadWorkspaceRecord(wholeChain, rec(id), [root, wholeChain], records), false);
});

test('nobody is limited without a team limit, and administrators never are', () => {
  const free = field('limited');
  assert.equal(teamStoreLimit(free, [root, free], records), null);
  assert.equal(canReadWorkspaceRecord(free, rec('s2'), [root, free], records), true);
  for (const admin of [root, d2cAdmin, b2bAdmin]) {
    const limitedAdmin = { ...admin, storeLimitIds: ['s1'] };
    assert.equal(teamStoreLimit(limitedAdmin, [limitedAdmin], records), null);
    assert.equal(allowedByTeamStores(limitedAdmin, rec('s2'), [limitedAdmin], records), true);
  }
});

test('stores the person created stay theirs, and records for stores that do not exist yet are not blocked', () => {
  const limited = field('limited', { storeLimitIds: ['s1'] });
  const mine = row('retailers', 'mine', { name: 'Mine' }, 'limited');
  const all = [...records, mine, row('visits', 'v3', { entityId: 'mine', officerId: 'limited' }), row('visits', 'v4', { entityId: 'brand-new', officerId: 'limited' })];
  const users = [root, limited];
  assert.equal(canReadWorkspaceRecord(limited, mine, users, all), true);
  assert.equal(canReadWorkspaceRecord(limited, all.find((r) => r.id === 'v3')!, users, all), true);
  assert.equal(canReadWorkspaceRecord(limited, all.find((r) => r.id === 'v4')!, users, all), true);
  assert.equal(canWriteWorkspaceRecord(limited, row('retailers', 'fresh', { name: 'Fresh' }, 'limited'), 'CREATE', users, all), true);
});

const teams: StaffTeam[] = [
  { id: 'team_north', name: 'North', description: '', color: '#000000', memberIds: ['a'], storeAccess: { mode: 'SELECTED', ids: ['s1'] } },
  { id: 'team_south', name: 'South', description: '', color: '#000000', memberIds: ['b', 'a'], storeAccess: { mode: 'SELECTED', ids: ['s2', 's1'] } },
  { id: 'team_open', name: 'Open', description: '', color: '#000000', memberIds: ['c', 'b'], storeAccess: { mode: 'ALL' } },
  { id: 'team_d2c', name: 'Online', description: '', color: '#000000', memberIds: ['e'], division: 'D2C', removedAdminIds: [] },
  { id: 'team_b2b', name: 'Field', description: '', color: '#000000', memberIds: [], division: 'B2B', removedAdminIds: ['b2b'] },
];
const people: any[] = [root, d2cAdmin, b2bAdmin, { ...base, id: 'a' }, { ...base, id: 'b' }, { ...base, id: 'c' }, { ...base, id: 'e' }];

test('store limits add up across limited teams and stop as soon as one team covers every store', () => {
  assert.deepEqual(storeLimitFor('a', teams, people)!.sort(), ['s1', 's2']);
  assert.equal(storeLimitFor('b', teams, people), null);
  assert.equal(storeLimitFor('c', teams, people), null);
  assert.equal(storeLimitFor('e', teams, people), null);
  assert.equal(storeLimitFor('nobody', teams, people), null);
});

test('administrators are in every team they cover until removed, and are never store-limited', () => {
  const effective = withAdmins(teams, people);
  const members = (id: string) => effective.find((team) => team.id === id)!.memberIds.sort();
  assert.deepEqual(members('team_north'), ['a', 'b2b', 'd2c', 'root']);
  // The D2C team has the full and the D2C administrator, not the B2B one.
  assert.deepEqual(members('team_d2c'), ['d2c', 'e', 'root']);
  // The B2B administrator was taken out of the field team by hand.
  assert.deepEqual(members('team_b2b'), ['root']);
  const byPerson = teamIdsByPerson(effective);
  assert.ok(byPerson.get('root')!.includes('team_north'));
  assert.equal(storeLimitFor('root', teams, people), null);
  assert.equal(storeLimitFor('d2c', teams, people), null);
});

test('who counts as which kind of administrator', () => {
  assert.equal(adminDivisionOf(root), 'ALL');
  assert.equal(adminDivisionOf(d2cAdmin), 'D2C');
  assert.equal(adminDivisionOf(b2bAdmin), 'B2B');
  assert.equal(adminDivisionOf(field('x')), null);
  assert.equal(adminDivisionOf(null), null);
});


test('D2C and B2B Super Admins get their division plus the shared pages, and nothing else', () => {
  const asUser = (division: 'D2C' | 'B2B'): any => {
    const role = divisionRole(division);
    return { ...base, id: division, role: 'STAFF', customPermissions: resolveAccess(role.permissions, {}, { id: role.id, name: role.name }) };
  };
  const d2c = asUser('D2C');
  const b2b = asUser('B2B');
  assert.equal(adminDivisionOf(d2c), 'D2C');
  assert.equal(adminDivisionOf(b2b), 'B2B');
  assert.equal(isSuperAdmin(d2c), false);
  assert.ok(isReservedRoleId(divisionRole('D2C').id) && isReservedRoleId(divisionRole('B2B').id) && !isReservedRoleId('role_abcdef'));

  for (const key of ['p.orders_all', 'p.customers', 'p.influencers', 'p.dashboard', 'p.tasks', 'p.settings_channels']) assert.equal(hasAccess(d2c, key as any), true, `D2C ${key}`);
  for (const key of ['p.stores', 'p.cheques', 'p.beat_plan', 'p.settings_google', 'p.settings_upgrade']) assert.equal(hasAccess(d2c, key as any), false, `D2C not ${key}`);
  for (const key of ['p.stores', 'p.cheques', 'p.beat_plan', 'p.dashboard', 'p.tasks', 'p.settings_beats']) assert.equal(hasAccess(b2b, key as any), true, `B2B ${key}`);
  for (const key of ['p.orders_all', 'p.customers', 'p.influencers', 'p.settings_google']) assert.equal(hasAccess(b2b, key as any), false, `B2B not ${key}`);
  assert.equal(canPerform(d2c, 'p.orders_all' as any, 'DELETE'), true);
  assert.equal(canPerform(b2b, 'p.stores' as any, 'DELETE'), true);
});
