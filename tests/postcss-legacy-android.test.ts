import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const postcss = require('postcss');
const legacy = require('../postcss-legacy-android.js');
const layers = require('@csstools/postcss-cascade-layers');
const oklab = require('@csstools/postcss-oklab-function');

const run = async (css: string, withOthers = false): Promise<string> => {
  const plugins = withOthers ? [oklab({ preserve: false }), layers(), legacy()] : [legacy()];
  return (await postcss(plugins).process(css, { from: undefined })).css;
};
const flat = (css: string) => css.replace(/\s+/g, ' ').trim();

test('dvh gets a vh line before it, so an old browser still has a height', async () => {
  const out = flat(await run('.h-dvh{height:100dvh}.m{max-height:calc(100dvh - 14rem)}'));
  assert.match(out, /\.h-dvh\{height:100vh;height:100dvh\}/);
  assert.match(out, /max-height:calc\(100vh - 14rem\);max-height:calc\(100dvh - 14rem\)/);
});

test('padding, margin and inset shorthands get left/right/top/bottom lines first', async () => {
  const out = flat(await run('.a{padding-inline:1rem}.b{margin-block:2px 3px}.c{inset:0}.d{inset-inline:0}.e{margin-inline:auto}.f{padding-inline-start:4px}'));
  assert.match(out, /padding-left:1rem;padding-right:1rem;padding-inline:1rem/);
  assert.match(out, /margin-top:2px;margin-bottom:3px;margin-block:2px 3px/);
  assert.match(out, /top:0;right:0;bottom:0;left:0;inset:0/);
  assert.match(out, /left:0;right:0;inset-inline:0/);
  assert.match(out, /margin-left:auto;margin-right:auto;margin-inline:auto/);
  assert.match(out, /padding-left:4px;padding-inline-start:4px/);
});

test('single sides of the logical properties map too (what space-y and border-s use)', async () => {
  const out = flat(await run('.a{margin-block-start:4px;margin-block-end:8px}.b{padding-inline-end:2px}.c{border-inline-start-width:1px}.d{border-block-end-color:red}'));
  assert.match(out, /margin-top:4px;margin-block-start:4px;margin-bottom:8px;margin-block-end:8px/);
  assert.match(out, /padding-right:2px;padding-inline-end:2px/);
  assert.match(out, /border-left-width:1px;border-inline-start-width:1px/);
  assert.match(out, /border-bottom-color:red;border-block-end-color:red/);
});

test('inset with four values maps each side', async () => {
  const out = flat(await run('.x{inset:1px 2px 3px 4px}.y{inset:1px 2px}'));
  assert.match(out, /top:1px;right:2px;bottom:3px;left:4px;inset:1px 2px 3px 4px/);
  assert.match(out, /top:1px;right:2px;bottom:1px;left:2px;inset:1px 2px/);
});

test('translate, scale and rotate get a transform version that only applies where they are missing', async () => {
  const out = flat(await run('.t{--tw-translate-x:-50%}.t,.u{translate:var(--tw-translate-x) var(--tw-translate-y)}.r{rotate:90deg}.s{--tw-scale-x:90%;--tw-scale-y:90%}.s{scale:var(--tw-scale-x) var(--tw-scale-y)}'));
  assert.match(out, /@supports not \(translate:1px\)\{\.t,\.u\{transform:translate\(var\(--tw-translate-x,0px\),var\(--tw-translate-y,0px\)\)\}\}/);
  assert.match(out, /@supports not \(translate:1px\)\{\.r\{transform:rotate\(90deg\)\}\}/);
  assert.match(out, /--tw-scale-x:90%;--tw-scale-x-fallback:0\.9;--tw-scale-y:90%;--tw-scale-y-fallback:0\.9/, 'percent kept as a number beside it');
  assert.match(out, /\.s\{transform:scale\(var\(--tw-scale-x-fallback,1\),var\(--tw-scale-y-fallback,1\)\)\}/);
  // the transform lines must never sit directly in the rule, or a modern browser would apply both
  assert.doesNotMatch(out, /\.t,\.u\{translate:[^}]*transform:/);
});

test('a literal scale becomes a plain number', async () => {
  const out = flat(await run('.z{scale:105%}'));
  assert.match(out, /\.z\{transform:scale\(1\.05,1\.05\)\}/);
});

test('custom properties and ordinary declarations are left alone', async () => {
  const css = '.a{color:red;--x:100dvh;width:50%}';
  assert.equal(flat(await run(css)), css);
});

test('running it twice changes nothing more than the first run', async () => {
  const once = await run('.h{height:100dvh;padding-inline:1px}');
  const twice = await run(once);
  assert.equal(flat(twice).split('height:100vh').length, 3, 'a second pass only repeats what is already there');
});

test('the whole chain: layers are flattened, oklch becomes rgb, and the fallbacks survive', async () => {
  const css = `@layer theme, base, utilities;
@layer theme{:root{--c:oklch(45.2% .211 324.591)}}
@layer base{button{color:var(--c)}}
@layer utilities{.h-dvh{height:100dvh}.px-4{padding-inline:1rem}.rotate-90{rotate:90deg}}
.unlayered{color:blue}`;
  const out = await run(css, true);
  assert.doesNotMatch(out, /@layer/);
  assert.doesNotMatch(out, /oklch/);
  assert.match(out, /rgb\(/);
  assert.match(flat(out), /height:100vh;height:100dvh/);
  assert.match(flat(out), /padding-left:1rem;padding-right:1rem;padding-inline:1rem/);
  assert.match(flat(out), /@supports not \(translate:1px\)/);
});
