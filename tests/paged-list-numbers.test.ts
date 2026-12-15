import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { pageNumbers } from '../src/components/common/PagedList';

test('few pages: every number shows', () => {
  assert.deepEqual(pageNumbers(1, 3), [1, 2, 3]);
  assert.deepEqual(pageNumbers(4, 7), [1, 2, 3, 4, 5, 6, 7]);
});

test('many pages: ends, current and its neighbours, with gaps', () => {
  assert.deepEqual(pageNumbers(1, 20), [1, 2, 0, 20]);
  assert.deepEqual(pageNumbers(10, 20), [1, 0, 9, 10, 11, 0, 20]);
  assert.deepEqual(pageNumbers(20, 20), [1, 0, 19, 20]);
});

test('phone: at most five slots, never more', () => {
  assert.deepEqual(pageNumbers(1, 5, true), [1, 2, 3, 4, 5]);
  assert.deepEqual(pageNumbers(1, 7, true), [1, 2, 0, 7]);
  assert.deepEqual(pageNumbers(4, 7, true), [1, 0, 4, 0, 7]);
  assert.deepEqual(pageNumbers(7, 7, true), [1, 0, 6, 7]);
  assert.deepEqual(pageNumbers(2, 7, true), [1, 2, 0, 7]);
  for (let pages = 1; pages <= 60; pages++) for (let cur = 1; cur <= pages; cur++) {
    const out = pageNumbers(cur, pages, true);
    assert.ok(out.length <= 5, `pages ${pages} current ${cur} -> ${out}`);
    assert.ok(out.includes(cur) && out.includes(1) && out.includes(pages));
  }
});
