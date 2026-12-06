import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { BOOT_GUARD_SCRIPT } from '../src/lib/boot-guard.ts';

/** A tiny page: enough of the DOM for the guard to draw its message. */
function page(options: { missing?: string[]; ready?: boolean } = {}) {
  const added: Record<string, any> = {};
  const listeners: Record<string, Function[]> = {};
  const timers: Array<{ ms: number; fn: Function }> = [];
  const makeEl = (tag: string): any => ({
    tag, children: [] as any[], attrs: {} as Record<string, string>, id: '', innerHTML: '',
    setAttribute(k: string, v: string) { this.attrs[k] = v; },
    appendChild(child: any) { this.children.push(child); if (child.id) added[child.id] = child; return child; },
    get firstChild() { return { childNodes: [makeEl('title'), makeEl('body')] }; },
  });
  const body = makeEl('body');
  const documentElement = { getAttribute: (name: string) => (name === 'data-app-ready' && options.ready ? '1' : null) };
  const doc = {
    body, documentElement,
    createElement: makeEl, createTextNode: (text: string) => ({ text }),
    getElementById: (id: string) => added[id] || null,
    addEventListener() {},
  };
  const win: any = {
    Promise, fetch: () => {}, Symbol, Map, Set, document: doc,
    addEventListener: (type: string, fn: Function) => { (listeners[type] ||= []).push(fn); },
    setTimeout: (fn: Function, ms: number) => { timers.push({ ms, fn }); return timers.length; },
    location: { reload() {} },
  };
  for (const name of options.missing || []) delete win[name];
  const context: any = { window: win, document: doc, Object, Array, String };
  for (const name of options.missing || []) context[name] = undefined;
  context.Promise = win.Promise; context.Map = win.Map; context.Set = win.Set; context.Symbol = win.Symbol;
  for (const name of options.missing || []) context[name] = undefined;
  vm.runInNewContext(BOOT_GUARD_SCRIPT, { ...context, window: win }, { timeout: 1000 });
  return { added, listeners, timers, win };
}

test('a capable browser sees nothing', () => {
  const { added, timers } = page({ ready: true });
  assert.equal(added['bb-boot-message'], undefined);
  assert.equal(timers.length, 1, 'only the 20 second check is waiting');
  assert.equal(timers[0].ms, 20000);
});

test('a browser without Promise gets a clear message', () => {
  const { added } = page({ missing: ['Promise'] });
  assert.ok(added['bb-boot-message'], 'the message is on the page');
  assert.match(added['bb-boot-message'].innerHTML, /Play Store/);
});

test('a browser without fetch gets the message too', () => {
  const { added } = page({ missing: ['fetch'] });
  assert.ok(added['bb-boot-message']);
});

test('after 20 seconds with a failed script and no start, the message shows', () => {
  const { added, listeners, timers } = page();
  for (const fn of listeners.error || []) fn({ filename: 'https://app.example.com/_next/static/chunks/main.js' });
  timers[0].fn();
  assert.ok(added['bb-boot-message']);
});

test('a slow start with no failed script shows nothing', () => {
  const { added, timers } = page();
  timers[0].fn();
  assert.equal(added['bb-boot-message'], undefined, 'a slow network is not an error');
});

test('failures in a browser extension are not counted', () => {
  const { added, listeners, timers } = page();
  for (const fn of listeners.error || []) fn({ filename: 'chrome-extension://abc/content.js' });
  timers[0].fn();
  assert.equal(added['bb-boot-message'], undefined);
});

test('a start that succeeded is left alone even after a failed script', () => {
  const { added, listeners, timers } = page({ ready: true });
  for (const fn of listeners.error || []) fn({ filename: '/_next/static/chunks/x.js' });
  timers[0].fn();
  assert.equal(added['bb-boot-message'], undefined);
});

test('the guard is plain old JavaScript, no arrow functions, let, const or template strings', () => {
  assert.doesNotMatch(BOOT_GUARD_SCRIPT, /=>|\blet\b|\bconst\b|`/);
});
