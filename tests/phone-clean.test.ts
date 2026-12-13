import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cleanContactPhone, cleanStorePhones } from '../src/lib/phone';

test('pasted Nepal numbers lose +977, dashes, spaces and brackets', () => {
  assert.equal(cleanContactPhone('+977-980-0000000'), '9800000000');
  assert.equal(cleanContactPhone('+977 9800000000'), '9800000000');
  assert.equal(cleanContactPhone('977-9800000000'), '9800000000');
  assert.equal(cleanContactPhone('00977 98-0000-0000'), '9800000000');
  assert.equal(cleanContactPhone('(980) 000-0000'), '9800000000');
  assert.equal(cleanContactPhone('  9800000000  '), '9800000000');
});

test('landlines keep their leading zero and other country codes keep their plus', () => {
  assert.equal(cleanContactPhone('01-4412345'), '014412345');
  assert.equal(cleanContactPhone('+91 98765 43210'), '+919876543210');
});

test('a number that starts with 977 but is short is left alone, and non-numbers stay as typed', () => {
  assert.equal(cleanContactPhone('9771234'), '9771234');
  assert.equal(cleanContactPhone('9800000000 / 9811111111'), '9800000000 / 9811111111');
  assert.equal(cleanContactPhone('ask for Ram'), 'ask for Ram');
  assert.equal(cleanContactPhone(''), '');
  assert.equal(cleanContactPhone(undefined), '');
});

test('every phone on a store record is cleaned and other fields are untouched', () => {
  const record = cleanStorePhones({ name: 'Shop', contactPhone: '+977-980-0000000', contacts: [{ phone: '+977-981-1111111', alternatePhone: '+977 982-2222222', name: 'A' }] });
  assert.equal(record.contactPhone, '9800000000');
  assert.equal(record.contacts[0].phone, '9811111111');
  assert.equal(record.contacts[0].alternatePhone, '9822222222');
  assert.equal(record.contacts[0].name, 'A');
  assert.equal(record.name, 'Shop');
  const bare: { name: string; contactPhone?: string } = { name: 'No phones' };
  assert.deepEqual(cleanStorePhones(bare), { name: 'No phones' });
});
