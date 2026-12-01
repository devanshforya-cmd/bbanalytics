import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import DispatchLineRow from '../src/app/offline-sales/dispatch/components/DispatchLineRow';

// The test runner compiles JSX the classic way, so components expect React as a global.
(globalThis as { React?: typeof React }).React = React;

const noop = () => {};
const render = (over: Record<string, unknown> = {}) => renderToStaticMarkup(React.createElement('ul', null, React.createElement(DispatchLineRow, {
  index: 0, line: { productId: 'p1', cartons: 2, units: 3 }, options: [{ value: 'p1', label: 'Soap 100 g' }], usual: 24, size: 24, totalUnits: 51, unitPrice: 10, showMoney: true,
  onProduct: noop, onCartonSize: noop, onCartons: noop, onUnits: noop, onRemove: noop, ...over,
})));

test('on a phone the product picker has a row of its own instead of sharing one with the number boxes', () => {
  const html = render();
  // Phone layout: three equal number columns plus the remove button; the picker spans all four.
  assert.match(html, /grid-cols-\[repeat\(3,minmax\(0,1fr\)\)_32px\]/);
  assert.match(html, /col-span-4 sm:col-span-1/);
  // The five-in-a-row layout (fixed 64 px boxes) only applies from the sm breakpoint up.
  assert.match(html, /sm:grid-cols-\[minmax\(0,1fr\)_64px_64px_64px_32px\]/);
  assert.doesNotMatch(html.replace(/sm:grid-cols-\[[^\]]*\]/g, ''), /grid-cols-\[minmax\(0,1fr\)_64px/);
});

test('every field of the line is there and labelled', () => {
  const html = render();
  for (const text of ['Product 1', 'Per carton', 'Cartons', 'Units', 'Remove product 1']) assert.ok(html.includes(text), text);
  assert.match(html, /51 units × 10 = NPR 510/);
});

test('the money part of the total is left out when the person cannot see money', () => {
  const html = render({ showMoney: false });
  assert.match(html, /51 units/);
  assert.doesNotMatch(html, /NPR/);
});

test('carton boxes are locked until a product is chosen, but Units is always open', () => {
  const html = render({ line: { productId: '', cartons: 0, units: 0 }, size: 0, usual: 0, totalUnits: 0 });
  const inputs = [...html.matchAll(/<input[^>]*type="number"[^>]*>/g)].map((m) => m[0]);
  assert.equal(inputs.length, 3);
  assert.match(inputs[0], /disabled/);
  assert.match(inputs[1], /disabled/);
  assert.doesNotMatch(inputs[2], /disabled/);
});

test('a carton size changed from the usual one is flagged in amber', () => {
  assert.match(render({ line: { productId: 'p1', cartons: 1, units: 0, cartonSize: 12 }, size: 12 }), /border-amber-400/);
  assert.doesNotMatch(render(), /border-amber-400/);
});
