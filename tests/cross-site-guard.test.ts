import test from 'node:test';
import assert from 'node:assert/strict';
import { NextRequest } from 'next/server';
import { middleware, config } from '../src/middleware.ts';

const SITE = 'https://bbanalytics-three.vercel.app';
const call = (method: string, headers: Record<string, string> = {}, path = '/api/orders') =>
  middleware(new NextRequest(`${SITE}${path}`, { method, headers: { host: 'bbanalytics-three.vercel.app', ...headers } }));
const passes = (response: Response) => response.headers.get('x-middleware-next') === '1';

test('Changes asked for by this site’s own pages go through', () => {
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) assert.ok(passes(call(method, { origin: SITE })), method);
});

test('Changes asked for by another website are refused with a clear message', async () => {
  for (const origin of ['https://evil.example', 'http://bbanalytics-three.vercel.app', 'https://bbanalytics-three.vercel.app.evil.example', 'https://sub.bbanalytics-three.vercel.app', 'null']) {
    const response = call('POST', { origin });
    assert.equal(response.status, 403, origin);
    assert.equal((await response.json()).success, false);
    assert.equal(response.headers.get('cache-control'), 'no-store');
  }
  assert.equal(call('DELETE', { origin: 'https://evil.example' }).status, 403);
  assert.equal(call('PATCH', { origin: 'https://evil.example' }, '/api/users').status, 403);
});

test('Reading data is never blocked here; reading is guarded by the session and the routes themselves', () => {
  assert.ok(passes(call('GET', { origin: 'https://evil.example' })));
  assert.ok(passes(call('HEAD', { origin: 'https://evil.example' })));
  assert.ok(passes(call('OPTIONS', { origin: 'https://evil.example' })));
});

test('Phone tracking apps and scheduled jobs, which send no Origin, are unaffected', () => {
  assert.ok(passes(call('POST', { authorization: 'Basic dXNlcjp0b2tlbg==' }, '/api/gps/owntracks')));
  assert.ok(passes(call('POST', {}, '/api/gps/native')));
});

test('The check only runs on API paths and only when the request names an origin', () => {
  assert.deepEqual(config.matcher, [{ source: '/api/:path*', has: [{ type: 'header', key: 'origin' }] }]);
});

test('The development server and other hosts are judged by the address the browser actually used', () => {
  const local = middleware(new NextRequest('http://localhost:3000/api/orders', { method: 'POST', headers: { host: 'localhost:3000', origin: 'http://localhost:3000' } }));
  assert.ok(passes(local));
  const spoof = middleware(new NextRequest('https://bbanalytics-three.vercel.app/api/orders', { method: 'POST', headers: { host: 'localhost:3000', origin: SITE } }));
  assert.equal(spoof.status, 403);
});
