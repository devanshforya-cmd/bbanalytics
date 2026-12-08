import test from 'node:test';
import assert from 'node:assert/strict';
import { NextRequest } from 'next/server';
import { setTestDatabaseClient } from '../src/lib/db/supabase-server.ts';
import { hashPassword, verifyPassword } from '../src/lib/password-utils.ts';
import { rateLimitReset } from '../src/lib/rate-limit.ts';
import { accountFailureKey, ipFailureKey, recordFailure, failureLimitStatus, ACCOUNT_FAILURE_LIMIT, IP_FAILURE_LIMIT } from '../src/lib/login-throttle.ts';

const SECRET = 'login-protection-test-secret-32-bytes!!';
const PASSWORD = 'Correct-Horse-Battery-9';
const EMAIL = 'rider@example.com';

// In-memory stand-in for the database: users plus the same counter rules as the SQL functions.
function fakeDatabase(users: Record<string, unknown>[], options: { failRateLimit?: boolean } = {}) {
  const counters = new Map<string, number>();
  const cap = (key: string, limit: number) => (counters.get(key) || 0) >= limit;
  const rpc = async (name: string, args: Record<string, unknown>) => {
    if (options.failRateLimit) return { data: null, error: { message: 'database unavailable' } };
    const key = String(args.p_key);
    if (name === 'take_login_attempt') {
      const next = (counters.get(`attempt:${key}`) || 0) + 1;
      counters.set(`attempt:${key}`, next);
      return { data: { allowed: next <= 5, retryAfterSeconds: next <= 5 ? 0 : 600 }, error: null };
    }
    if (name === 'rate_limit_status') return { data: { allowed: !cap(key, Number(args.p_limit)), retryAfterSeconds: cap(key, Number(args.p_limit)) ? 600 : 0 }, error: null };
    if (name === 'rate_limit_record') { counters.set(key, (counters.get(key) || 0) + 1); return { data: null, error: null }; }
    return { data: null, error: { message: `unknown function ${name}` } };
  };
  const from = (table: string) => {
    if (table === 'login_rate_limits') return { delete: () => ({ eq: async (_c: string, key: string) => { counters.delete(`attempt:${key}`); return { error: null }; } }) };
    if (table === 'users') {
      const query: any = {
        select: () => query,
        eq: (_column: string, value: string) => ({ limit: async () => ({ data: users.filter((u) => u.email === value), error: null }) }),
        ilike: () => ({ limit: async () => ({ data: [], error: null }) }),
      };
      return query;
    }
    throw new Error(`Unexpected table ${table}`);
  };
  return { rpc, from, counters };
}

async function withLogin<T>(users: Record<string, unknown>[], run: (login: (ip: string, email: string, password: string) => Promise<Response>, db: ReturnType<typeof fakeDatabase>) => Promise<T>, options: { failRateLimit?: boolean } = {}) {
  const saved = { secret: process.env.AUTH_SESSION_SECRET, url: process.env.NEXT_PUBLIC_SUPABASE_URL, key: process.env.SUPABASE_SERVICE_ROLE_KEY, preview: process.env.LOCAL_PREVIEW_AUTH };
  process.env.AUTH_SESSION_SECRET = SECRET;
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://127.0.0.1:9';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';
  delete process.env.LOCAL_PREVIEW_AUTH;
  const db = fakeDatabase(users, options);
  setTestDatabaseClient(db as any);
  try {
    const { POST } = await import('../src/app/api/auth/login/route.ts');
    // The per-process limiter is separate from the shared database counters; clear it so each request is judged by the database ones.
    return await run((ip, email, password) => {
      rateLimitReset(`login:${ip}`);
      return POST(new NextRequest('http://localhost/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-real-ip': ip }, body: JSON.stringify({ identifier: email, password }) }));
    }, db);
  } finally {
    setTestDatabaseClient(undefined);
    for (const [name, value] of [['AUTH_SESSION_SECRET', saved.secret], ['NEXT_PUBLIC_SUPABASE_URL', saved.url], ['SUPABASE_SERVICE_ROLE_KEY', saved.key], ['LOCAL_PREVIEW_AUTH', saved.preview]] as const) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
}

async function riderRow() {
  return { id: 'rider-1', email: EMAIL, full_name: 'Rider', role: 'SALES_OFFICER', is_active: true, password_hash: await hashPassword(PASSWORD) };
}

test('One account guessed from many addresses is locked after 15 failures, even for the right password', async () => {
  const rider = await riderRow();
  await withLogin([rider], async (login, db) => {
    db.counters.set(accountFailureKey(EMAIL, SECRET), ACCOUNT_FAILURE_LIMIT - 1);
    assert.equal((await login('203.0.113.10', EMAIL, 'wrong-guess-1')).status, 401); // 15th failure
    const blocked = await login('203.0.113.99', EMAIL, PASSWORD); // a brand-new address with the correct password
    assert.equal(blocked.status, 429);
    assert.ok(Number(blocked.headers.get('Retry-After')) >= 1);
    const body = await blocked.json();
    assert.equal(body.locked, true);
    assert.equal(body.retryAfterSeconds, Number(blocked.headers.get('Retry-After')));
    assert.doesNotMatch(body.error, /password|account exists|rider@/i);
    assert.equal(blocked.headers.get('set-cookie'), null);
  });
});

test('One address trying many accounts is blocked after 60 failures', async () => {
  const rider = await riderRow();
  await withLogin([rider], async (login, db) => {
    db.counters.set(ipFailureKey('198.51.100.7', SECRET), IP_FAILURE_LIMIT - 1);
    assert.equal((await login('198.51.100.7', 'nobody@example.com', 'x-wrong-password')).status, 401); // 60th failure
    assert.equal((await login('198.51.100.7', EMAIL, PASSWORD)).status, 429);
    // A different address is unaffected.
    assert.equal((await login('198.51.100.8', EMAIL, PASSWORD)).status, 200);
  });
});

test('Unknown accounts count towards the same limits and get the same answer as wrong passwords', async () => {
  const rider = await riderRow();
  await withLogin([rider], async (login, db) => {
    const unknown = await login('203.0.113.20', 'ghost@example.com', 'anything-at-all');
    const wrong = await login('203.0.113.21', EMAIL, 'anything-at-all');
    assert.equal(unknown.status, 401);
    assert.equal(wrong.status, 401);
    assert.deepEqual(await unknown.json(), await wrong.json());
    assert.equal(db.counters.get(accountFailureKey('ghost@example.com', SECRET)), 1);
    assert.equal(db.counters.get(accountFailureKey(EMAIL, SECRET)), 1);
  });
});

test('A correct sign-in works, sets the cookie and does not count as a failure', async () => {
  const rider = await riderRow();
  await withLogin([rider], async (login, db) => {
    const ok = await login('203.0.113.30', EMAIL, PASSWORD);
    assert.equal(ok.status, 200);
    assert.match(ok.headers.get('set-cookie') || '', /bb_session=.+HttpOnly/i);
    assert.equal(db.counters.get(accountFailureKey(EMAIL, SECRET)), undefined);
    assert.equal(db.counters.get(ipFailureKey('203.0.113.30', SECRET)), undefined);
  });
});

test('Sign-in refuses to continue when the protection database is unavailable', async () => {
  const rider = await riderRow();
  await withLogin([rider], async (login) => {
    assert.equal((await login('203.0.113.40', EMAIL, PASSWORD)).status, 503);
  }, { failRateLimit: true });
});

test('Failure counters are stored under keyed hashes, never the raw email or address', async () => {
  assert.match(accountFailureKey(EMAIL, SECRET), /^[a-f0-9]{64}$/);
  assert.match(ipFailureKey('203.0.113.1', SECRET), /^[a-f0-9]{64}$/);
  assert.notEqual(accountFailureKey(EMAIL, SECRET), accountFailureKey('other@example.com', SECRET));
  assert.equal(accountFailureKey(EMAIL.toUpperCase(), SECRET), accountFailureKey(EMAIL, SECRET));
  assert.notEqual(accountFailureKey('203.0.113.1', SECRET), ipFailureKey('203.0.113.1', SECRET));
});

test('Failure helpers read and write through the database functions', async () => {
  const db = fakeDatabase([]);
  setTestDatabaseClient(db as any);
  try {
    const key = accountFailureKey(EMAIL, SECRET);
    assert.deepEqual(await failureLimitStatus(key, 2), { allowed: true, retryAfterSeconds: 0 });
    await recordFailure(key); await recordFailure(key);
    assert.equal((await failureLimitStatus(key, 2)).allowed, false);
  } finally { setTestDatabaseClient(undefined); }
});

test('Password checks take the same time whether or not the account has a usable password', async () => {
  const started = performance.now();
  assert.equal(await verifyPassword(PASSWORD, undefined), false);
  assert.equal(await verifyPassword(PASSWORD, 'not-a-bcrypt-hash'), false);
  const elapsed = performance.now() - started;
  assert.ok(elapsed > 60, `expected two real password checks, took only ${Math.round(elapsed)}ms`);
  assert.equal(await verifyPassword('', await hashPassword(PASSWORD)), false);
  assert.equal(await verifyPassword(PASSWORD, await hashPassword(PASSWORD)), true);
});
