import test from 'node:test';
import assert from 'node:assert/strict';
import { NextRequest } from 'next/server';
import { buildContentSecurityPolicy, createNonce } from '../src/lib/csp.ts';
import { middleware } from '../src/middleware.ts';

const directives = (policy: string) => Object.fromEntries(policy.split('; ').map((part) => { const [name, ...values] = part.split(' '); return [name, values]; }));

test('Pages only run scripts and style blocks that carry the page’s one-time code', () => {
  const policy = directives(buildContentSecurityPolicy('abc123'));
  assert.deepEqual(policy['script-src'], ["'self'", "'nonce-abc123'", "'strict-dynamic'"]);
  assert.ok(policy['style-src'].includes("'nonce-abc123'"));
  for (const name of ['script-src', 'style-src']) assert.ok(!policy[name].includes("'unsafe-inline'"), `${name} must not allow any inline code`);
  assert.ok(!policy['script-src'].includes("'unsafe-eval'"));
  assert.deepEqual(policy['style-src-attr'], ["'unsafe-inline'"]);
});

test('No directive uses a wildcard or a whole-scheme source', () => {
  const policy = buildContentSecurityPolicy('abc123');
  assert.doesNotMatch(policy, /(^|\s)\*(\s|;|$)/);
  assert.doesNotMatch(policy, /\shttps?:(\s|;|$)/);
  const images = directives(policy)['img-src'];
  assert.ok(images.includes('https://tile.openstreetmap.org') && images.includes('https://server.arcgisonline.com'));
  assert.ok(images.includes("'self'") && images.includes('data:') && images.includes('blob:'));
});

test('Everything else stays locked to this site', () => {
  const policy = directives(buildContentSecurityPolicy('abc123'));
  assert.deepEqual(policy['default-src'], ["'self'"]);
  assert.deepEqual(policy['connect-src'], ["'self'"]);
  assert.deepEqual(policy['worker-src'], ["'self'"]);
  assert.deepEqual(policy['object-src'], ["'none'"]);
  assert.deepEqual(policy['frame-ancestors'], ["'self'"]);
  assert.deepEqual(policy['base-uri'], ["'self'"]);
  assert.deepEqual(policy['form-action'], ["'self'"]);
});

test('The development server keeps the relaxed policy it needs for hot reloading', () => {
  const policy = directives(buildContentSecurityPolicy('abc123', true));
  assert.ok(policy['script-src'].includes("'unsafe-eval'") && policy['script-src'].includes("'unsafe-inline'"));
});

test('Each page load gets a new unguessable code', () => {
  const codes = new Set(Array.from({ length: 200 }, () => createNonce()));
  assert.equal(codes.size, 200);
  for (const code of codes) assert.match(code, /^[A-Za-z0-9+/=]{40,}$/);
});

test('The middleware stamps the same policy on the response and on the request Next reads the code from', async () => {
  const env = process.env as Record<string, string | undefined>;
  const before = env.NODE_ENV;
  env.NODE_ENV = 'production';
  try {
    const page = () => middleware(new NextRequest('https://bbanalytics-three.vercel.app/dashboard', { headers: { host: 'bbanalytics-three.vercel.app' } }));
    const response = page();
    const policy = response.headers.get('content-security-policy')!;
    const nonce = /'nonce-([^']+)'/.exec(policy)![1];
    assert.equal(response.headers.get('x-middleware-request-x-nonce'), nonce);
    assert.equal(response.headers.get('x-middleware-request-content-security-policy'), policy);
    assert.notEqual(/'nonce-([^']+)'/.exec(page().headers.get('content-security-policy')!)![1], nonce);
  } finally {
    if (before === undefined) delete env.NODE_ENV; else env.NODE_ENV = before;
  }
});
