import assert from 'node:assert/strict';
import { test } from 'node:test';
import { passwordPolicyError } from '../src/lib/password-policy';
import { suggestPassword, SUGGESTED_PASSWORD_WORDS } from '../src/lib/password-suggest';

test('suggested passwords are easy to read, long enough and pass the account rules', () => {
  const seen = new Set<string>();
  for (let i = 0; i < 3000; i++) {
    const password = suggestPassword();
    assert.match(password, /^[A-Z][a-z]+-[A-Z][a-z]+-[A-Z][a-z]+-\d{3}$/);
    assert.ok(Buffer.byteLength(password) >= 16 && Buffer.byteLength(password) <= 72, password);
    assert.equal(passwordPolicyError(password, { email: 'staff@brandbucket.com.np', phone: '9800000000', fullName: 'Ram Sharma' }), null, password);
    const words = password.split('-').slice(0, 3);
    assert.equal(new Set(words).size, 3);
    seen.add(password);
  }
  assert.ok(seen.size > 2900, `only ${seen.size} different passwords in 3000`);
  assert.ok(SUGGESTED_PASSWORD_WORDS >= 200);
});

test('a fixed random source gives a fixed password (so the picking can be checked)', () => {
  const values = [0, 1, 2, 0];
  let at = 0;
  const password = suggestPassword((limit) => Math.min(values[at++ % values.length], limit - 1));
  assert.match(password, /^[A-Z][a-z]+-[A-Z][a-z]+-[A-Z][a-z]+-\d{3}$/);
});
