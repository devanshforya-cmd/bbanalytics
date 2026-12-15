import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { blobToBase64 } from '../src/lib/native-downloads';

test('blobToBase64 returns the file bytes without the data: prefix', async () => {
  const blob = new Blob(['hello pdf'], { type: 'application/pdf' });
  const encoded = await blobToBase64(blob);
  assert.equal(Buffer.from(encoded, 'base64').toString('utf8'), 'hello pdf');
  assert.ok(!encoded.includes('data:'));
});

test('blobToBase64 handles an empty file', async () => {
  assert.equal(await blobToBase64(new Blob([], { type: 'text/csv' })), '');
});
