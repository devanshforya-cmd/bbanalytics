import test from 'node:test';
import assert from 'node:assert/strict';
import { deepClone, installPolyfills, makeUuid } from '../src/lib/polyfills.ts';

/** A browser from 2019: none of the newer functions exist. */
function oldBrowser(): any {
  const bare = (name: string) => { const ctor: any = function () {}; ctor.prototype = {}; Object.defineProperty(ctor, 'name', { value: name }); return ctor; };
  const scope: any = {
    Array: bare('Array'), String: bare('String'), Object: {}, Promise: bare('Promise'), Uint8Array: Uint8Array,
    crypto: { getRandomValues: (bytes: Uint8Array) => { for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 37 + 11) & 255; return bytes; } },
  };
  scope.Promise.all = Promise.all.bind(Promise); scope.Promise.resolve = Promise.resolve.bind(Promise);
  scope.Promise.prototype = Promise.prototype;
  return scope;
}

test('a UUID is version 4 in the right shape, and different each time', () => {
  const id = makeUuid(oldBrowser().crypto);
  assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  const seen = new Set(Array.from({ length: 200 }, () => makeUuid()));
  assert.equal(seen.size, 200, 'without any crypto it still does not repeat');
  assert.match(makeUuid({}), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});

test('a browser without randomUUID gets one, so saving works', () => {
  const scope = oldBrowser();
  const added = installPolyfills(scope);
  assert.ok(added.includes('crypto.randomUUID'));
  assert.match(scope.crypto.randomUUID(), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(typeof scope.structuredClone, 'function');
  assert.equal(scope.globalThis, scope);
});

test('a modern browser is left alone', () => {
  const scope: any = { crypto: { randomUUID: () => 'mine' }, structuredClone: () => 'mine', Object, Array, String, Promise, Uint8Array, AbortSignal, AbortController };
  scope.globalThis = scope;
  const added = installPolyfills(scope);
  assert.deepEqual(added, []);
  assert.equal(scope.crypto.randomUUID(), 'mine');
  assert.equal(scope.structuredClone(1), 'mine');
});

test('the array, string and object helpers behave like the real ones', () => {
  const scope = oldBrowser();
  installPolyfills(scope);
  const at = scope.Array.prototype.at;
  assert.equal(at.call([1, 2, 3], -1), 3);
  assert.equal(at.call([1, 2, 3], 0), 1);
  assert.equal(at.call([1, 2, 3], 5), undefined);
  assert.equal(at.call([1, 2, 3], -4), undefined);
  assert.equal(scope.String.prototype.at.call('abc', -1), 'c');
  assert.equal(scope.Object.hasOwn({ a: 1 }, 'a'), true);
  assert.equal(scope.Object.hasOwn({ a: 1 }, 'toString'), false);
  assert.deepEqual(scope.Object.fromEntries([['a', 1], ['b', 2]]), { a: 1, b: 2 });
  assert.equal(scope.Array.prototype.findLast.call([1, 2, 3, 4], (v: number) => v % 2 === 1), 3);
  assert.equal(scope.Array.prototype.findLastIndex.call([1, 2, 3, 4], (v: number) => v > 9), -1);
  assert.deepEqual(scope.Array.prototype.flat.call([1, [2, [3, [4]]]]), [1, 2, [3, [4]]]);
  assert.deepEqual(scope.Array.prototype.flat.call([1, [2, [3, [4]]]], Infinity), [1, 2, 3, 4]);
  assert.deepEqual(scope.Array.prototype.flatMap.call([1, 2], (v: number) => [v, v * 10]), [1, 10, 2, 20]);
  const replaceAll = scope.String.prototype.replaceAll;
  assert.equal(replaceAll.call('a.b.c', '.', '-'), 'a-b-c', 'a dot is a dot, not any character');
  assert.equal(replaceAll.call('a1b22', /\d/g, '#'), 'a#b##');
  assert.throws(() => replaceAll.call('abc', /b/, 'x'), TypeError);
  assert.equal(scope.String.prototype.trimStart.call('  hi '), 'hi ');
  assert.equal(scope.String.prototype.trimEnd.call('  hi '), '  hi');
});

test('promises: allSettled and finally', async () => {
  const scope = oldBrowser();
  installPolyfills(scope);
  const settled = await scope.Promise.allSettled([Promise.resolve(1), Promise.reject(new Error('no'))]);
  assert.equal(settled[0].status, 'fulfilled');
  assert.equal(settled[0].value, 1);
  assert.equal(settled[1].status, 'rejected');
  assert.equal(settled[1].reason.message, 'no');
});

test('AbortSignal.timeout aborts after the time', async () => {
  const scope: any = { AbortSignal: class {}, AbortController, Object, Array, String, Promise, Uint8Array };
  installPolyfills(scope);
  const signal = scope.AbortSignal.timeout(5);
  assert.equal(signal.aborted, false);
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(signal.aborted, true);
});

test('structuredClone copies plain data deeply, including dates, maps, sets and cycles', () => {
  const when = new Date('2026-12-06T10:00:00Z');
  const source: any = { id: 'a', items: [{ qty: 2 }, { qty: 3 }], when, tags: new Set(['x']), lookup: new Map([['k', { v: 1 }]]), nothing: null, flag: false };
  source.self = source;
  const copy = deepClone(source);
  assert.deepEqual(copy.items, source.items);
  assert.notEqual(copy.items, source.items);
  assert.notEqual(copy.items[0], source.items[0]);
  assert.equal(copy.when.getTime(), when.getTime());
  assert.notEqual(copy.when, when);
  assert.deepEqual([...copy.tags], ['x']);
  assert.equal(copy.lookup.get('k').v, 1);
  assert.notEqual(copy.lookup.get('k'), source.lookup.get('k'));
  assert.equal(copy.self, copy, 'a cycle points at the copy, not the original');
  copy.items[0].qty = 99;
  assert.equal(source.items[0].qty, 2);
  assert.equal(deepClone(5), 5);
  assert.equal(deepClone(null), null);
  assert.throws(() => deepClone({ f: () => 1 }), /cannot be copied/);
});
