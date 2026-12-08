// Rules for passwords an admin sets for staff. Length (16–72 bytes) is checked with the rest of the
// staff details; these catch the long-but-guessable choices that length alone lets through.
const COMMON_WORDS = [
  'password', 'passw0rd', 'qwerty', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm', 'letmein', 'welcome', 'iloveyou', 'admin', 'administrator',
  'changeme', 'default', 'secret', 'monkey', 'dragon', 'football', 'login',
  'brandbucket', 'brandbucketnepal', 'bucket', 'forya', 'foryanepal', 'teora', 'ihita', 'nepal', 'kathmandu', 'namaste',
];

export interface PasswordPerson { email?: string | null; phone?: string | null; fullName?: string | null }

const squash = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, '');

function hasRun(password: string, length: number): boolean {
  const codes = [...password.toLowerCase()].map((char) => char.codePointAt(0) || 0);
  let same = 1, up = 1, down = 1;
  for (let i = 1; i < codes.length; i++) {
    const step = codes[i] - codes[i - 1];
    same = step === 0 ? same + 1 : 1;
    up = step === 1 ? up + 1 : 1;
    down = step === -1 ? down + 1 : 1;
    if (same >= length || up >= length || down >= length) return true;
  }
  return false;
}

/** Returns a plain-English reason the password is not allowed, or null when it is fine. */
export function passwordPolicyError(password: unknown, person: PasswordPerson = {}): string | null {
  if (typeof password !== 'string') return 'Enter a password.';
  if (password !== password.trim()) return 'The password cannot start or end with a space.';
  const bytes = Buffer.byteLength(password);
  if (bytes < 16 || bytes > 72) return 'Passwords must contain 16–72 bytes.';
  if (new Set([...password.toLowerCase()]).size < 6) return 'That password repeats too few different characters. Mix it up or use a few unrelated words.';
  if (hasRun(password, 6)) return 'That password has an obvious run like 123456 or aaaaaa in it. Use a few unrelated words instead.';

  const letters = password.toLowerCase().replace(/[^a-z]/g, '');
  if (COMMON_WORDS.some((word) => letters === word || (letters.length > 0 && letters.length % word.length === 0 && word.repeat(letters.length / word.length) === letters))) {
    return 'That password is built from a very common word. Use a few unrelated words instead.';
  }

  const normalized = squash(password);
  const email = squash(String(person.email || '').split('@')[0]);
  const name = squash(String(person.fullName || ''));
  const phoneDigits = String(person.phone || '').replace(/\D/g, '').slice(-10);
  if ((email.length >= 4 && normalized.includes(email)) || (name.length >= 4 && normalized.includes(name)) || (phoneDigits.length >= 8 && normalized.includes(phoneDigits))) {
    return 'The password cannot contain the person’s name, email or mobile number.';
  }
  return null;
}
