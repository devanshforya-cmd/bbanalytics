import test from 'node:test';
import assert from 'node:assert/strict';
import { clusterHtml, clusterSize, kindChipHtml, PLACE_COLOR, stackPopupHtml, storePinHtml, storePopupHtml } from '../src/components/gps/store-icons';

test('every kind of place gets its own colour and its own drawing', () => {
  const kinds = ['RETAILER', 'BRANCH', 'DISTRIBUTOR', 'OFFICE'] as const;
  assert.equal(new Set(kinds.map((kind) => PLACE_COLOR[kind])).size, 4);
  assert.equal(new Set(kinds.map((kind) => storePinHtml({ kind }).match(/<svg x="9"[^>]*>([\s\S]*?)<\/svg>/)?.[1])).size, 4);
});

test('the pin carries the kind colour, the state badge and the stop number', () => {
  const html = storePinHtml({ kind: 'DISTRIBUTOR', state: 'VISITED', number: 3, label: 'Sunrise Mart' });
  assert.match(html, new RegExp(PLACE_COLOR.DISTRIBUTOR));
  assert.match(html, /bb-store-state/);
  assert.match(html, /bb-store-num">3</);
  assert.match(html, />Sunrise Mart</);
  assert.doesNotMatch(storePinHtml({ kind: 'RETAILER' }), /bb-store-state|bb-store-num|bb-store-label/);
});

test('store names are escaped everywhere they are written into the map', () => {
  const nasty = '<img src=x onerror=alert(1)>"&\'';
  for (const html of [storePinHtml({ kind: 'RETAILER', label: nasty }), storePopupHtml({ name: nasty, kind: 'RETAILER' }), stackPopupHtml([{ name: nasty, kind: 'BRANCH' }])]) {
    assert.doesNotMatch(html, /<img/);
    assert.match(html, /&lt;img/);
  }
});

test('labels are always shown for emphasised or labelled pins, otherwise only when zoomed in', () => {
  assert.match(storePinHtml({ kind: 'RETAILER', label: 'A' }), /data-label="zoom"/);
  assert.match(storePinHtml({ kind: 'RETAILER', label: 'A', showLabel: true }), /data-label="always"/);
  assert.match(storePinHtml({ kind: 'RETAILER', label: 'A', emphasis: true }), /data-label="always"/);
});

test('a stop number is always a plain whole number', () => {
  assert.match(storePinHtml({ kind: 'RETAILER', number: 2.9 }), /bb-store-num">2</);
  assert.match(storePopupHtml({ name: 'X', kind: 'RETAILER', number: 2.9 }), /2\. X/);
});

test('count bubbles grow slowly and stop growing', () => {
  assert.ok(clusterSize(2) < clusterSize(20));
  assert.equal(clusterSize(100000), 54);
  assert.match(clusterHtml(7, 'BRANCH'), />7</);
});

test('a pile of stores at one spot lists them and says how many are hidden', () => {
  const many = Array.from({ length: 15 }, (_, i) => ({ name: `Store ${i}`, kind: 'RETAILER' as const }));
  const html = stackPopupHtml(many);
  assert.match(html, /15 places pinned at this spot/);
  assert.match(html, /and 3 more/);
  assert.match(kindChipHtml('OFFICE'), /<svg/);
});
