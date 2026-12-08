import bcrypt from 'bcryptjs';

const SALT_ROUNDS = 12;

export function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, SALT_ROUNDS);
}

// A real cost-12 hash of a throwaway string. Checking against it when an account is missing,
// inactive or has no usable hash keeps the response time the same, so timing cannot reveal
// which email addresses or phone numbers are registered.
const TIMING_EQUALISER_HASH = '$2b$12$pEzipw5/Oa.x2MLPN7aVOOfUu.juy8ddDJLU.wXy7jQ4icBUAzzi.';

export async function verifyPassword(password: string, passwordHash?: string): Promise<boolean> {
  if (!password) return false;
  if (!passwordHash || !/^\$2[aby]\$/.test(passwordHash)) {
    try { await bcrypt.compare(password, TIMING_EQUALISER_HASH); } catch { /* same outcome either way */ }
    return false;
  }
  try {
    return await bcrypt.compare(password, passwordHash);
  } catch {
    return false;
  }
}
