import test from 'node:test';
import assert from 'node:assert/strict';
import { FakeDatabase } from './fake-supabase.ts';
import { setTestDatabaseClient } from '../src/lib/db/supabase-server.ts';
import { AUTH_SESSION_COOKIE, createSessionToken, passwordFingerprint, sessionMatchesPassword, verifySessionToken } from '../src/lib/auth-session.ts';
import { requireAuth } from '../src/lib/auth-guard.ts';
import { passwordPolicyError } from '../src/lib/password-policy.ts';

const SECRET = 'session-binding-test-secret-with-32-bytes!';
process.env.AUTH_SESSION_SECRET = SECRET;
process.env.NEXT_PUBLIC_SUPABASE_URL ||= 'https://test.invalid';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'test-key';
const NOW = Date.UTC(2026, 11, 8, 12, 0, 0);

test('A session carries a fingerprint of the password, never the password or its hash', () => {
  const token = createSessionToken('u1', SECRET, NOW, '$2b$12$hash-one');
  const claims = verifySessionToken(token, SECRET, NOW)!;
  assert.equal(claims.sub, 'u1');
  assert.equal(claims.pwd, passwordFingerprint('$2b$12$hash-one', SECRET));
  assert.ok(!Buffer.from(token.split('.')[0], 'base64url').toString().includes('hash-one'));
  assert.notEqual(passwordFingerprint('$2b$12$hash-one', SECRET), passwordFingerprint('$2b$12$hash-two', SECRET));
  assert.notEqual(passwordFingerprint('$2b$12$hash-one', SECRET), passwordFingerprint('$2b$12$hash-one', `${SECRET}-other`));
});

test('A session only matches the password it was opened with', () => {
  const claims = verifySessionToken(createSessionToken('u1', SECRET, NOW, '$2b$12$hash-one'), SECRET, NOW)!;
  assert.equal(sessionMatchesPassword(claims, '$2b$12$hash-one', SECRET), true);
  assert.equal(sessionMatchesPassword(claims, '$2b$12$hash-two', SECRET), false);
  assert.equal(sessionMatchesPassword(claims, null, SECRET), false);
});

test('A forged or altered fingerprint is rejected by the signature', () => {
  const [payload, signature] = createSessionToken('u1', SECRET, NOW, 'hash-one').split('.');
  const claims = JSON.parse(Buffer.from(payload, 'base64url').toString());
  const forged = Buffer.from(JSON.stringify({ ...claims, pwd: passwordFingerprint('hash-two', SECRET) })).toString('base64url');
  assert.equal(verifySessionToken(`${forged}.${signature}`, SECRET, NOW), null);
  const oversized = createSessionToken('u1', SECRET, NOW, 'x');
  assert.ok(verifySessionToken(oversized, SECRET, NOW));
});

test('Sessions opened before this change work until they expire, then no more', () => {
  const legacyToday = verifySessionToken(createSessionToken('u1', SECRET, NOW), SECRET, NOW)!;
  assert.equal(legacyToday.pwd, undefined);
  assert.equal(sessionMatchesPassword(legacyToday, 'any-hash', SECRET), true);
  const later = Date.UTC(2026, 11, 20, 12, 0, 0);
  assert.equal(sessionMatchesPassword(verifySessionToken(createSessionToken('u1', SECRET, later), SECRET, later)!, 'any-hash', SECRET), false);
});

function adminRow(passwordHash: string) {
  return { id: 'admin', full_name: 'Devansh', role: 'SUPER_ADMIN', is_super_admin: true, is_active: true, assigned_brands: ['ALL'], custom_permissions: {}, password_hash: passwordHash };
}

async function authenticate(db: FakeDatabase, token: string) {
  setTestDatabaseClient(db as any);
  try {
    const cookie = `${AUTH_SESSION_COOKIE}=${token}`;
    return await requireAuth(new Request('http://localhost/api/sync', { headers: { cookie, 'x-workspace-epoch': 'initial' } }));
  } finally { setTestDatabaseClient(undefined); }
}

test('Changing a password signs out every session opened with the old one', async () => {
  const db = new FakeDatabase();
  db.tables.users = [adminRow('$2b$12$old-password-hash')];
  const oldSession = createSessionToken('admin', SECRET, Date.now(), '$2b$12$old-password-hash');
  assert.ok((await authenticate(db, oldSession)).user, 'works before the change');

  db.tables.users = [adminRow('$2b$12$new-password-hash')];
  const afterChange = await authenticate(db, oldSession);
  assert.equal(afterChange.response?.status, 401);
  assert.equal(afterChange.user, undefined);

  const newSession = createSessionToken('admin', SECRET, Date.now(), '$2b$12$new-password-hash');
  assert.ok((await authenticate(db, newSession)).user, 'a fresh sign-in works');
});

test('A deactivated account still gets its own message, but only with a valid session', async () => {
  const db = new FakeDatabase();
  db.tables.users = [{ ...adminRow('hash-a'), is_active: false }];
  assert.equal((await authenticate(db, createSessionToken('admin', SECRET, Date.now(), 'hash-a'))).response?.status, 403);
  assert.equal((await authenticate(db, createSessionToken('admin', SECRET, Date.now(), 'hash-b'))).response?.status, 401);
});

test('Password rules: length, plain runs, common words and the person’s own details are refused', () => {
  const person = { email: 'sita.sharma@brandbucket.com.np', phone: '9841782653', fullName: 'Sita Sharma' };
  assert.equal(passwordPolicyError('river-lamp-orange-stone-42', person), null);
  assert.equal(passwordPolicyError('Tq7!mK2#vR9$xL4@wP', person), null);
  assert.match(passwordPolicyError('short-one', person) || '', /16–72/);
  assert.match(passwordPolicyError('x'.repeat(73), person) || '', /16–72/);
  assert.match(passwordPolicyError(' leading-space-password', person) || '', /space/);
  assert.match(passwordPolicyError('aaaaaaaaaaaaaaaaaaaa', person) || '', /few different|run/);
  assert.match(passwordPolicyError('1234567890123456', person) || '', /run/);
  assert.match(passwordPolicyError('abcdefghijklmnopqr', person) || '', /run/);
  assert.match(passwordPolicyError('Password-Password-1', person) || '', /common word/);
  assert.match(passwordPolicyError('BrandBucket#BrandBucket', person) || '', /common word/);
  assert.match(passwordPolicyError('forya-forya-forya-9', person) || '', /common word/);
  assert.match(passwordPolicyError('sita.sharma-Blue-Table-7', person) || '', /name, email or mobile/);
  assert.match(passwordPolicyError('SitaSharma-Blue-Table-7', person) || '', /name, email or mobile/);
  assert.match(passwordPolicyError('call-9841782653-now-ok', person) || '', /name, email or mobile/);
  assert.equal(passwordPolicyError(undefined as any, person), 'Enter a password.');
  assert.equal(passwordPolicyError(12345678901234567 as any, person), 'Enter a password.');
});

test('Short names and numbers do not trigger the personal-details rule by accident', () => {
  assert.equal(passwordPolicyError('river-lamp-orange-stone-42', { email: 'a@x.com', phone: '98', fullName: 'Al' }), null);
  assert.equal(passwordPolicyError('river-lamp-orange-stone-42', {}), null);
});

test('Staff password changes: weak passwords are refused, and an admin changing their own keeps their session', async () => {
  const db = new FakeDatabase();
  const original = db.rpc.bind(db);
  const row = { ...adminRow('$2b$12$admin-old-hash'), email: 'owner@brandbucket.com.np', phone: '9841782653', name: 'Devansh', created_at: '2026-01-01', updated_at: '2026-01-01' };
  const rider = { ...row, id: 'rider', full_name: 'Sita Sharma', name: 'Sita Sharma', email: 'sita@brandbucket.com.np', phone: '9851782654', role: 'SALES_OFFICER', is_super_admin: false, custom_permissions: {}, password_hash: '$2b$12$rider-old-hash' };
  db.tables.users = [row, rider];
  const updates: any[] = [];
  (db as any).rpc = async (name: string, args: any) => {
    if (name !== 'update_staff_user') return original(name, args);
    updates.push(args);
    const target = db.tables.users.find((user) => user.id === args.p_id)!;
    Object.assign(target, args.p_patch);
    return { data: structuredClone(target), error: null };
  };
  setTestDatabaseClient(db as any);
  try {
    const { PATCH } = await import('../src/app/api/users/route.ts');
    const session = `${AUTH_SESSION_COOKIE}=${createSessionToken('admin', SECRET, Date.now(), '$2b$12$admin-old-hash')}`;
    const patch = (body: Record<string, unknown>) => PATCH(new Request('http://localhost/api/users', {
      method: 'PATCH', headers: { cookie: session, 'x-workspace-epoch': 'initial', 'content-type': 'application/json', origin: 'http://localhost', host: 'localhost' }, body: JSON.stringify(body),
    }));

    const weak = await patch({ id: 'rider', password: 'Password-Password-1' });
    assert.equal(weak.status, 400);
    assert.match((await weak.json()).error, /common word/);
    assert.equal(updates.length, 0, 'a refused password changes nothing');

    const withName = await patch({ id: 'rider', password: 'sita-Blue-Table-Orange-7' });
    assert.equal(withName.status, 400);

    const ok = await patch({ id: 'rider', password: 'river-lamp-orange-stone-42' });
    assert.equal(ok.status, 200, JSON.stringify(await ok.clone().json()));
    assert.equal(ok.headers.get('set-cookie'), null, 'changing someone else’s password does not touch the admin’s cookie');
    assert.notEqual(db.tables.users.find((user) => user.id === 'rider')!.password_hash, '$2b$12$rider-old-hash');
    assert.ok(db.tables.users.find((user) => user.id === 'rider')!.password_hash.startsWith('$2'), 'stored as a bcrypt hash');

    const own = await patch({ id: 'admin', password: 'copper-river-mountain-lamp-9' });
    assert.equal(own.status, 200);
    const newCookie = /bb_session=([^;]+)/.exec(own.headers.get('set-cookie') || '')?.[1];
    assert.ok(newCookie, 'the admin gets a fresh session cookie');
    setTestDatabaseClient(db as any);
    assert.ok((await requireAuth(new Request('http://localhost/api/sync', { headers: { cookie: `${AUTH_SESSION_COOKIE}=${newCookie}`, 'x-workspace-epoch': 'initial' } }))).user, 'the new cookie is accepted');
    assert.equal((await requireAuth(new Request('http://localhost/api/sync', { headers: { cookie: session, 'x-workspace-epoch': 'initial' } }))).response?.status, 401, 'the old cookie is not');
  } finally { setTestDatabaseClient(undefined); }
});
