import test from 'node:test';
import assert from 'node:assert/strict';
import { editProduct, editCombo } from '../src/lib/catalog-edit';
import type { Product, Combo } from '../src/lib/types';

const first: Product = { id:'p1', brandId:'b', brandCode:'BB', name:'Wash', sku:'P1', category:'Care', unitPrice:100, mrp:100, thresholdQty:0, keywords:[], active:true };
const second: Product = { ...first, id:'p2', sku:'P2', name:'Serum', mrp:200, unitPrice:150 };
const combo: Combo = { id:'c1', brandCode:'BB', name:'Care Duo', sku:'C1', description:'', items:[{productId:'p1',productName:'Wash',quantity:1,mrp:100},{productId:'p2',productName:'Serum',quantity:1,mrp:200}], totalOriginalMrp:300, comboPrice:250, savingsPct:16.7, active:true, createdAt:'2026-01-01' };
const productUpdates = { name:'Wash New', sku:'P1', category:'Care', mrp:120, caseSize:'', thresholdQty:0, orderUnitMode:'BOTH', keywords:[], extractorKeywords:['wash'] };
const comboUpdates = { name:'Care Duo', sku:'C1', description:'', items:[{productId:'p1',quantity:2},{productId:'p2',quantity:1}], comboPrice:350, extractorKeywords:['care duo'], priceDetectionEnabled:true };

test('product MRP changes without mutating prior catalogue objects', () => {
  const updated = editProduct(first, productUpdates, [first, second, combo]);
  assert.equal(updated.mrp,120); assert.equal(updated.unitPrice,120); assert.equal(first.mrp,100);
  assert.equal(editProduct(second, {...productUpdates,sku:'P2'}, [first,second,combo]).unitPrice,150);
  assert.throws(() => editProduct(first, {...productUpdates,mrp:0}, [first]));
  assert.throws(() => editProduct(first, {...productUpdates,sku:'P2'}, [first,second]));
});

test('combo editing uses current product prices, recalculates its discount and retains history', () => {
  const edited = editCombo(combo,comboUpdates,[{...first,mrp:120},second],[first,second,combo],'Admin');
  assert.equal(edited.totalOriginalMrp,440); assert.equal(edited.comboPrice,350); assert.equal(edited.savingsPct,20.5);
  assert.deepEqual(edited.items.map(item => item.mrp),[120,200]); assert.equal(combo.comboPrice,250); assert.equal(edited.editHistory?.[0].previousMrp,250);
  assert.throws(() => editCombo(combo,{...comboUpdates,comboPrice:500},[first,second],[first,second,combo],'Admin'));
  assert.throws(() => editCombo(combo,{...comboUpdates,items:[{productId:'p1',quantity:1},{productId:'p1',quantity:1}]},[first,second],[first,second,combo],'Admin'));
  assert.throws(() => editCombo(combo,comboUpdates,[{...first,active:false},second],[first,second,combo],'Admin'));
  assert.throws(() => editCombo(combo,comboUpdates,[{...first,brandCode:'OTHER'},second],[first,second,combo],'Admin'));
});

// Real shape of the combos made from pasted product titles: a 246-character name and a match phrase equal to
// the whole name. The editor refused every save of these (name over 120, phrase over 100).
const longName = 'FORYA - Essentials Kit / Bhai Tika Combo (Acne Control Body & Face Wash - 250ml [ Microbead Charcoal Cleanse ] + Exfoliating Body & Face Wash - 250ml [ Encapsulated Exfoliating Beads ] + Advanced Hair Growth Serum - 30ml (Triple Action Formula) )';
const legacy: Combo = { ...combo, name: longName, extractorKeywords: [longName.toLowerCase(), 'essentials kit'], description: 'Imported combo' };
const legacyUpdates = { ...comboUpdates, name: longName, comboPrice: 280, extractorKeywords: [longName.toLowerCase(), 'essentials kit'], description: 'Imported combo' };

test('a combo saved with a long name and long phrase can still be edited, and keeps both', () => {
  assert.ok(longName.length > 200);
  const edited = editCombo(legacy, legacyUpdates, [first, second], [first, second, legacy], 'Admin');
  assert.equal(edited.name, longName); assert.equal(edited.comboPrice, 280);
  assert.deepEqual(edited.extractorKeywords, [longName.toLowerCase(), 'essentials kit']);
  // Every product name is written onto the combo from the catalogue, not left to the form.
  assert.deepEqual(edited.items.map(item => item.productName), ['Wash', 'Serum']);
});

test('a product renamed in the catalogue is saved under its new name when the combo is edited', () => {
  const edited = editCombo(combo, comboUpdates, [{ ...first, name: 'Wash Renamed' }, second], [first, second, combo], 'Admin');
  assert.deepEqual(edited.items.map(item => item.productName), ['Wash Renamed', 'Serum']);
});

test('a new or changed value is still limited, and the message says which field and how long', () => {
  assert.throws(() => editCombo(legacy, { ...legacyUpdates, name: longName + 'x'.repeat(100) }, [first, second], [first, second, legacy], 'Admin'), /Combo name is too long: \d+ characters, and the most allowed is 300/);
  assert.throws(() => editCombo(legacy, { ...legacyUpdates, extractorKeywords: ['y'.repeat(301)] }, [first, second], [first, second, legacy], 'Admin'), /Keyword “y{40}…” is too long/);
  assert.throws(() => editCombo(legacy, { ...legacyUpdates, name: '   ' }, [first, second], [first, second, legacy], 'Admin'), /Combo name is required/);
  assert.throws(() => editCombo(legacy, { ...legacyUpdates, name: 'Line\nbreak' }, [first, second], [first, second, legacy], 'Admin'), /line breaks/);
});

test('a product with a long saved name and phrase can be edited the same way', () => {
  const old: Product = { ...first, name: longName, keywords: [longName.toLowerCase()], extractorKeywords: [longName.toLowerCase()] };
  const saved = editProduct(old, { ...productUpdates, name: longName, mrp: 130, keywords: [longName.toLowerCase()], extractorKeywords: [longName.toLowerCase()] }, [old, second]);
  assert.equal(saved.name, longName); assert.equal(saved.mrp, 130);
});
