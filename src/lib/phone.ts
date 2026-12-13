/**
 * Phone numbers kept on stores, branches and distributors are saved plain: no +977, no dashes, spaces or brackets.
 * "+977-980-0000000" is stored as "9800000000". Other country codes keep their "+" and digits, and anything that is
 * not a number (a note, two numbers in one box, an extension) is left as typed.
 */
export function cleanContactPhone(input: unknown): string {
  if (typeof input !== 'string') return '';
  const text = input.trim();
  if (!text) return '';
  // Only a plain number is reformatted; text with letters or separators between several numbers stays as typed.
  if (!/^\+?[\d\s\-().]+$/.test(text)) return text;
  const plus = text.startsWith('+');
  let digits = text.replace(/\D/g, '');
  if (!digits) return text;
  if (digits.startsWith('00977')) digits = digits.slice(5);
  else if (plus && digits.startsWith('977')) digits = digits.slice(3);
  else if (!plus && digits.startsWith('977') && digits.length >= 12) digits = digits.slice(3);
  else if (plus) return `+${digits}`;
  return digits;
}

interface WithContacts { contactPhone?: string; contacts?: { phone?: string; alternatePhone?: string }[] }

/** Clean every phone number on a store, branch or distributor record (only the fields that are present). */
export function cleanStorePhones<T extends WithContacts>(record: T): T {
  const next: T = { ...record };
  if (typeof next.contactPhone === 'string') next.contactPhone = cleanContactPhone(next.contactPhone);
  if (Array.isArray(next.contacts)) {
    next.contacts = next.contacts.map((contact) => ({
      ...contact,
      ...(typeof contact.phone === 'string' ? { phone: cleanContactPhone(contact.phone) } : {}),
      ...(typeof contact.alternatePhone === 'string' ? { alternatePhone: cleanContactPhone(contact.alternatePhone) } : {}),
    }));
  }
  return next;
}
