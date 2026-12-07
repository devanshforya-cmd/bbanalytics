import test from 'node:test';
import assert from 'node:assert/strict';
import { buildComboItems, comboLinesMrp, newComboLine, productsForLine, type ComboLine } from '../src/lib/combo-form';
import { matchingCatalogCombo } from '../src/lib/product-catalog';
import type { Combo, Product } from '../src/lib/types';

const product = (n: number, over: Partial<Product> = {}) => ({ id: `p${n}`, name: `Product ${n}`, sku: `SKU-${n}`, brandCode: 'FOR', mrp: 100 + n, active: true, ...over }) as unknown as Product;
const products = Array.from({ length: 12 }, (_, i) => product(i + 1));
const line = (productId: string, quantity = 1): ComboLine => ({ ...newComboLine(), productId, quantity });

test('a combo can hold far more than three products', () => {
  const lines = products.slice(0, 9).map((p, i) => line(p.id, i + 1));
  const built = buildComboItems(lines, products, 'FOR');
  assert.equal(built.ok, true);
  if (!built.ok) return;
  assert.equal(built.items.length, 9);
  assert.deepEqual(built.componentProductIds, products.slice(0, 9).map((p) => p.id));
  assert.equal(built.items[8].quantity, 9);
  const expected = products.slice(0, 9).reduce((sum, p, i) => sum + p.mrp * (i + 1), 0);
  assert.equal(built.originalMrp, expected);
  assert.equal(comboLinesMrp(lines, products), expected, 'the live total on the form matches what is saved');
});

test('empty lines are ignored, but at least one product is needed', () => {
  const built = buildComboItems([line(''), line('p2', 3), line('')], products, 'FOR');
  assert.equal(built.ok && built.items.length, 1);
  const none = buildComboItems([line(''), line('')], products, 'FOR');
  assert.deepEqual(none, { ok: false, error: 'Add at least one product to the combo.' });
});

test('the same product twice, a bad quantity, or a product from another brand is explained, not saved', () => {
  const twice = buildComboItems([line('p1'), line('p2'), line('p1', 2)], products, 'FOR');
  assert.equal(twice.ok, false);
  assert.match(!twice.ok ? twice.error : '', /Product 1 is in the combo twice/);
  for (const quantity of [0, -2, 1.5, NaN]) {
    const bad = buildComboItems([line('p1', quantity)], products, 'FOR');
    assert.equal(bad.ok, false, `quantity ${quantity}`);
  }
  const other = [...products, product(99, { brandCode: 'ABC' })];
  assert.equal(buildComboItems([line('p99')], other, 'FOR').ok, false);
  const archived = [product(1, { active: false })];
  assert.equal(buildComboItems([line('p1')], archived, 'FOR').ok, false);
});

test('each row only offers products that are not already on another row', () => {
  const lines = [line('p1'), line('p2'), line('')];
  const forThird = productsForLine(lines, lines[2].id, products, 'FOR').map((p) => p.id);
  assert.ok(!forThird.includes('p1') && !forThird.includes('p2'));
  assert.equal(forThird.length, 10);
  const forFirst = productsForLine(lines, lines[0].id, products, 'FOR').map((p) => p.id);
  assert.ok(forFirst.includes('p1'), 'a row keeps its own choice');
  assert.ok(!forFirst.includes('p2'));
  assert.equal(productsForLine(lines, lines[0].id, [product(1, { active: false }), product(2, { brandCode: 'ABC' })], 'FOR').length, 0);
});

test('every new row gets its own id so rows stay put when others are removed', () => {
  const ids = new Set(Array.from({ length: 50 }, () => newComboLine().id));
  assert.equal(ids.size, 50);
});

test('a saved combo with many products is offered for exactly that basket', () => {
  const lines = products.slice(0, 6).map((p, i) => line(p.id, 1 + (i % 2)));
  const built = buildComboItems(lines, products, 'FOR');
  assert.ok(built.ok);
  if (!built.ok) return;
  const combo = { id: 'c1', name: 'Big bundle', sku: 'CMB-1', brandCode: 'FOR', items: built.items, componentProductIds: built.componentProductIds, comboPrice: built.originalMrp - 50, active: true } as unknown as Combo;
  const basket = built.items.map((item) => ({ productId: item.productId, quantity: item.quantity }));
  assert.equal(matchingCatalogCombo([combo], products, basket, 'FOR')?.id, 'c1');
  assert.equal(matchingCatalogCombo([combo], products, basket.slice(0, 5), 'FOR'), null, 'one product short is not the combo');
});
