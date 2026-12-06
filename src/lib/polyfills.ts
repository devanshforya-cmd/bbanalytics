/**
 * Older Android phones and browsers (Chrome or WebView from before 2022) are missing a few
 * functions the app uses. The worst one is crypto.randomUUID: every save asks for one, so
 * without it nothing saves. This adds the missing functions, small and only when absent.
 *
 * It runs before the app starts (see instrumentation-client.ts). Written in plain, older-friendly
 * JavaScript on purpose: it must run on the phones it is helping.
 */

type AnyObject = Record<string, any>;

function define(target: AnyObject | undefined, name: string, value: unknown) {
  if (!target || target[name] !== undefined) return;
  try { Object.defineProperty(target, name, { value, writable: true, configurable: true, enumerable: false }); }
  catch { try { target[name] = value; } catch { /* a frozen object: nothing to add */ } }
}

const hex = (n: number) => (n < 16 ? '0' : '') + n.toString(16);

/** A version 4 UUID from the browser's random numbers (Math.random only where there are none). */
export function makeUuid(cryptoLike?: { getRandomValues?: (bytes: Uint8Array) => Uint8Array }): string {
  const bytes = new Uint8Array(16);
  if (cryptoLike && typeof cryptoLike.getRandomValues === 'function') cryptoLike.getRandomValues(bytes);
  else for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const h: string[] = [];
  for (let i = 0; i < 16; i++) h.push(hex(bytes[i]));
  return `${h.slice(0, 4).join('')}-${h.slice(4, 6).join('')}-${h.slice(6, 8).join('')}-${h.slice(8, 10).join('')}-${h.slice(10).join('')}`;
}

/** A deep copy of plain data: objects, arrays, dates, maps, sets and typed arrays. Cycles are kept. */
export function deepClone<T>(value: T, seen: WeakMap<object, unknown> = new WeakMap()): T {
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'function' || typeof value === 'symbol') throw new Error('This value cannot be copied.');
    return value;
  }
  const source = value as unknown as AnyObject;
  if (seen.has(source)) return seen.get(source) as T;
  if (source instanceof Date) return new Date(source.getTime()) as unknown as T;
  if (source instanceof RegExp) return new RegExp(source.source, source.flags) as unknown as T;
  if (source instanceof Map) { const copy = new Map(); seen.set(source, copy); source.forEach((v: unknown, k: unknown) => copy.set(deepClone(k, seen), deepClone(v, seen))); return copy as unknown as T; }
  if (source instanceof Set) { const copy = new Set(); seen.set(source, copy); source.forEach((v: unknown) => copy.add(deepClone(v, seen))); return copy as unknown as T; }
  if (ArrayBuffer.isView(source)) return (source as unknown as { slice: () => unknown }).slice() as T;
  if (Array.isArray(source)) { const copy: unknown[] = []; seen.set(source, copy); for (let i = 0; i < source.length; i++) copy[i] = deepClone(source[i], seen); return copy as unknown as T; }
  const copy: AnyObject = {};
  seen.set(source, copy);
  for (const key of Object.keys(source)) copy[key] = deepClone(source[key], seen);
  return copy as T;
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Add whatever this browser is missing. `scope` is the global object (a parameter so it can be tested). */
export function installPolyfills(scope: AnyObject = (typeof self !== 'undefined' ? self : (typeof window !== 'undefined' ? window : {})) as AnyObject): string[] {
  const added: string[] = [];
  const add = (label: string, target: AnyObject | undefined, name: string, value: unknown) => {
    if (target && target[name] === undefined) { define(target, name, value); added.push(label); }
  };

  if (typeof scope.globalThis === 'undefined') { scope.globalThis = scope; added.push('globalThis'); }

  // Chrome 92+, and only on secure pages: every save needs one.
  if (scope.crypto) add('crypto.randomUUID', scope.crypto, 'randomUUID', function randomUUID(this: unknown) { return makeUuid(scope.crypto); });
  add('structuredClone', scope, 'structuredClone', (value: unknown) => deepClone(value));

  const ObjectCtor = scope.Object as AnyObject | undefined;
  add('Object.hasOwn', ObjectCtor, 'hasOwn', (object: object, key: PropertyKey) => Object.prototype.hasOwnProperty.call(Object(object), key));
  add('Object.fromEntries', ObjectCtor, 'fromEntries', (entries: Iterable<[PropertyKey, unknown]>) => {
    const out: AnyObject = {};
    for (const entry of Array.from(entries)) out[entry[0] as string] = entry[1];
    return out;
  });

  const at = function (this: ArrayLike<unknown> | string, index: number) {
    const length = (this as ArrayLike<unknown>).length;
    const n = Math.trunc(Number(index)) || 0;
    const i = n < 0 ? length + n : n;
    return i < 0 || i >= length ? undefined : (this as AnyObject)[i];
  };
  add('Array.at', scope.Array?.prototype, 'at', at);
  add('String.at', scope.String?.prototype, 'at', at);
  if (scope.Uint8Array?.prototype && !('at' in scope.Uint8Array.prototype)) add('TypedArray.at', Object.getPrototypeOf(scope.Uint8Array.prototype), 'at', at);

  add('Array.findLast', scope.Array?.prototype, 'findLast', function (this: unknown[], test: (v: unknown, i: number, a: unknown[]) => boolean, thisArg?: unknown) {
    for (let i = this.length - 1; i >= 0; i--) if (test.call(thisArg, this[i], i, this)) return this[i];
    return undefined;
  });
  add('Array.findLastIndex', scope.Array?.prototype, 'findLastIndex', function (this: unknown[], test: (v: unknown, i: number, a: unknown[]) => boolean, thisArg?: unknown) {
    for (let i = this.length - 1; i >= 0; i--) if (test.call(thisArg, this[i], i, this)) return i;
    return -1;
  });
  add('Array.flat', scope.Array?.prototype, 'flat', function flat(this: unknown[], depth = 1): unknown[] {
    const out: unknown[] = [];
    const walk = (list: unknown[], level: number) => { for (const item of list) { if (Array.isArray(item) && level > 0) walk(item, level - 1); else out.push(item); } };
    walk(this, Math.floor(Number(depth)) || 0);
    return out;
  });
  add('Array.flatMap', scope.Array?.prototype, 'flatMap', function flatMap(this: unknown[], map: (v: unknown, i: number, a: unknown[]) => unknown, thisArg?: unknown): unknown[] {
    const out: unknown[] = [];
    for (let i = 0; i < this.length; i++) { const value = map.call(thisArg, this[i], i, this); if (Array.isArray(value)) for (const item of value) out.push(item); else out.push(value); }
    return out;
  });

  add('String.replaceAll', scope.String?.prototype, 'replaceAll', function replaceAll(this: string, search: string | RegExp, replacement: string | ((...args: string[]) => string)) {
    if (search instanceof RegExp) {
      if (!search.global) throw new TypeError('replaceAll must be called with a global RegExp');
      return String(this).replace(search, replacement as string);
    }
    return String(this).replace(new RegExp(escapeRegExp(String(search)), 'g'), replacement as string);
  });
  add('String.trimStart', scope.String?.prototype, 'trimStart', function trimStart(this: string) { return String(this).replace(/^\s+/, ''); });
  add('String.trimEnd', scope.String?.prototype, 'trimEnd', function trimEnd(this: string) { return String(this).replace(/\s+$/, ''); });

  const PromiseCtor = scope.Promise as AnyObject | undefined;
  add('Promise.allSettled', PromiseCtor, 'allSettled', (items: Iterable<unknown>) => (scope.Promise as PromiseConstructor).all(Array.from(items).map((item) => (scope.Promise as PromiseConstructor).resolve(item).then(
    (value) => ({ status: 'fulfilled', value }), (reason) => ({ status: 'rejected', reason })))));
  add('Promise.finally', PromiseCtor?.prototype, 'finally', function (this: Promise<unknown>, done?: () => unknown) {
    const P = scope.Promise as PromiseConstructor;
    return this.then((value) => P.resolve(done && done()).then(() => value), (reason) => P.resolve(done && done()).then(() => { throw reason; }));
  });

  // Chrome 103+.
  if (scope.AbortSignal && scope.AbortController) {
    add('AbortSignal.timeout', scope.AbortSignal, 'timeout', (ms: number) => { const controller = new scope.AbortController(); setTimeout(() => controller.abort(), ms); return controller.signal; });
  }
  return added;
}
