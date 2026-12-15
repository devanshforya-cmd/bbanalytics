import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import * as owntracks from '../src/lib/owntracks';

type Saved = { user: any; fix: any; status: string; battery?: number; meta: any };

function loadRoute(options: { auth?: (identifier: string) => any; working?: boolean; user?: any; save?: (call: Saved) => Promise<unknown> | void } = {}) {
  const saved: Saved[] = [];
  const identifiers: string[] = [];
  const user = options.user || { id: 'user_1', fullName: 'Ram Rai', dutyStatus: 'IN_FIELD' };
  const source = readFileSync(new URL('../src/app/api/gps/owntracks/route.ts', import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  const module = { exports: {} as Record<string, (...args: any[]) => Promise<Response>> };
  const dependencies: Record<string, unknown> = {
    'next/server': { NextResponse: { json: (body: unknown, init: ResponseInit = {}) => new Response(JSON.stringify(body), { ...init, headers: { 'Content-Type': 'application/json', ...(init.headers as Record<string, string>) } }) } },
    '@/lib/db/workspace-reset-server': { readWorkspaceResetState: async () => ({ resetting: false }) },
    '@/lib/gps-device': { authenticateDevice: async (identifier: string) => { identifiers.push(identifier); return (options.auth || (() => ({ ok: true, user })))(identifier); } },
    '@/lib/gps-server': {
      inServerWorkHours: async () => options.working ?? true,
      saveTrustedGps: async (u: any, fix: any, status: string, _store: unknown, battery: number | undefined, meta: any) => { const call = { user: u, fix, status, battery, meta }; saved.push(call); await options.save?.(call); return { saved: true }; },
    },
    '@/lib/owntracks': owntracks,
    '@/lib/staff-roles': { isFieldOfficer: () => true },
  };
  new Function('require', 'module', 'exports', compiled)((name: string) => { if (!(name in dependencies)) throw new Error(`Unexpected dependency ${name}`); return dependencies[name]; }, module, module.exports);
  return { route: module.exports, saved, identifiers };
}

const TOKEN = 'T'.repeat(43);
const basic = (username = 'user_1', password = TOKEN) => `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`;
const post = (body: unknown, headers: Record<string, string> = { Authorization: basic() }) => new Request('https://example.test/api/gps/owntracks', { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
const now = () => Math.floor(Date.now() / 1000);
const location = (offset = 0, extra: Record<string, unknown> = {}) => ({ _type: 'location', lat: 27.7061, lon: 85.3364, tst: now() + offset, acc: 14, batt: 66, vel: 12, t: 'p', conn: 'm', tid: 'RR', ...extra });

test('a phone location is saved with its accuracy, speed, battery and source, and acknowledged with []', async () => {
  const { route, saved, identifiers } = loadRoute();
  const response = await route.POST(post(location(-5)));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), []);
  assert.equal(identifiers[0], `user_1.${TOKEN}`);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].user.id, 'user_1');
  assert.equal(saved[0].fix.accuracy, 14);
  assert.equal(saved[0].battery, 66);
  assert.deepEqual(saved[0].meta, { source: 'owntracks', speedKmh: 12, trigger: 'p', conn: 'm' });
});

test('a missing or wrong key is refused, asking for Basic credentials', async () => {
  const none = loadRoute({ auth: () => ({ ok: false, status: 401, message: 'Unknown device' }) });
  const response = await none.route.POST(post(location(), {}));
  assert.equal(response.status, 401);
  assert.match(response.headers.get('WWW-Authenticate') || '', /^Basic realm=/);
  assert.equal(none.saved.length, 0);
  const revoked = loadRoute({ auth: () => ({ ok: false, status: 403, message: 'Device access revoked' }) });
  assert.equal((await revoked.route.POST(post(location()))).status, 403);
});

test('a batch sent after the phone was offline is saved oldest first; non-location messages are ignored', async () => {
  const { route, saved } = loadRoute();
  const response = await route.POST(post([location(-10), { _type: 'transition', event: 'enter' }, location(-300), location(-120), { _type: 'location', lat: 999, lon: 1, tst: now() }]));
  assert.equal(response.status, 200);
  assert.deepEqual(saved.map((call) => call.fix.capturedAt), [...saved.map((call) => call.fix.capturedAt)].sort());
  assert.equal(saved.length, 3);
});

test('only unusable messages is an error the phone can see; other cases are acknowledged', async () => {
  const { route, saved } = loadRoute();
  assert.equal((await route.POST(post({ _type: 'location', lat: 'x', lon: 1, tst: now() }))).status, 400);
  assert.equal((await route.POST(post({ _type: 'waypoint', desc: 'Home' }))).status, 200);
  assert.equal((await route.POST(post('not json'))).status, 400);
  assert.equal(saved.length, 0);
});

test('while off duty or on leave, nothing is kept but the phone is told it was received', async () => {
  const { route, saved } = loadRoute({ working: false, user: { id: 'user_1', fullName: 'Ram', dutyStatus: 'OFFLINE' } });
  const response = await route.POST(post(location()));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), []);
  assert.equal(saved.length, 0);
  const onBreak = loadRoute({ working: false, user: { id: 'user_1', fullName: 'Ram', dutyStatus: 'ON_BREAK' } });
  await onBreak.route.POST(post(location()));
  assert.equal(onBreak.saved[0].status, 'IDLE');
});

test('hopelessly inaccurate fixes are not stored but are acknowledged so the phone does not retry them', async () => {
  const { route, saved } = loadRoute();
  const response = await route.POST(post([location(-20, { acc: 4000 }), location(-10, { acc: 20 })]));
  assert.equal(response.status, 200);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].fix.accuracy, 20);
});

test('a storage failure is reported so the phone keeps the fix and retries', async () => {
  const { route } = loadRoute({ save: async () => { throw new Error('db down'); } });
  assert.equal((await route.POST(post(location()))).status, 503);
});

test('oversized requests are refused and GET only reports that the endpoint is alive', async () => {
  const { route } = loadRoute();
  assert.equal((await route.POST(new Request('https://example.test/api/gps/owntracks', { method: 'POST', headers: { Authorization: basic(), 'content-length': '999999' }, body: '{}' }))).status, 413);
  const alive = await route.GET();
  assert.equal(alive.status, 200);
  assert.equal((await alive.json()).ok, true);
});

test('the Brand Bucket Field Android app is told apart from OwnTracks by its User-Agent and saved as source "app"', async () => {
  const { route, saved } = loadRoute();
  const app = await route.POST(post(location(-5), { Authorization: basic(), 'User-Agent': 'BrandBucketField/1.0.0 (Android 14)' }));
  assert.equal(app.status, 200);
  assert.equal(saved[0].meta.source, 'app');
  const other = await route.POST(post(location(-2), { Authorization: basic(), 'User-Agent': 'OwnTracks/2.5.0 (Android)' }));
  assert.equal(other.status, 200);
  assert.equal(saved[1].meta.source, 'owntracks');
  // someone merely mentioning the name later in the string is not the app
  await route.POST(post(location(-1), { Authorization: basic(), 'User-Agent': 'curl BrandBucketField/1.0' }));
  assert.equal(saved[2].meta.source, 'owntracks');
});
