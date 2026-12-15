import { parseCSV } from './csv';
import { normalizePhoneNumber } from './auth-utils';
import { phoneDigits } from './customer-lookup';
import { findDuplicateOrders, type DuplicateCandidate } from './extractor-duplicates';
import type { Combo, Customer, Order, Product } from './types';

/**
 * Website orders arrive as the shipping CSV the courier portal exports (one row per product, no order date).
 * Everything here is pure: the page shows the result of `analyseWebsiteOrders`, and the server runs the very same
 * function again before it saves anything, so what the person reviewed is what gets saved.
 */

export const WEBSITE_CHANNEL = 'Website';
export const MAX_CSV_CHARS = 600_000;
export const MAX_ORDERS_PER_FILE = 400;

// ───────────────────────────── reading the file ─────────────────────────────

export interface WebsiteLine { name: string; key: string; unitPrice: number; quantity: number }

export interface WebsiteOrderRow {
  number: string;
  recipient: string;
  phone: string;
  /** Why the number could not be read (a spreadsheet program turned it into 9.8E+09). */
  phoneProblem?: string;
  province: string;
  districtRaw: string;
  district: string;
  ward: string;
  street: string;
  address: string;
  lines: WebsiteLine[];
  cod: boolean;
  codAmount: number | null;
  note: string;
  total: number;
  /** Things in the file itself that look wrong (rows of one order that disagree, a number turned into 9.8E+09…). */
  problems: string[];
}

export interface ParsedWebsiteCsv {
  orders: WebsiteOrderRow[];
  rowCount: number;
  /** The file cannot be used at all (a column is missing, nothing to read). */
  fileProblems: string[];
  /** Order numbers missing from the run of numbers in the file (for example FN-4208 between FN-4207 and FN-4209). */
  missingNumbers: string[];
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—' };
/** The portal writes &amp; and friends into names and addresses. */
export function decodeEntities(value: string): string {
  let text = String(value ?? '');
  for (let pass = 0; pass < 2; pass++) {
    text = text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
      if (code[0] === '#') {
        const point = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
        return Number.isFinite(point) && point > 0 && point < 0x10ffff ? String.fromCodePoint(point) : whole;
      }
      return ENTITIES[code.toLowerCase()] ?? whole;
    });
  }
  return text;
}

const clean = (value: unknown) => decodeEntities(String(value ?? '')).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
const headerKey = (value: string) => value.replace(/^﻿/, '').toLowerCase().replace(/[^a-z0-9]/g, '');

const COLUMNS: Record<string, string[]> = {
  number: ['ordernumber', 'orderno', 'ordernum', 'orderid', 'order'],
  name: ['recipientsname', 'recipientname', 'customername', 'name'],
  phone: ['recipientphonenumber', 'recipientphone', 'phonenumber', 'phone', 'mobile'],
  province: ['province'],
  city: ['cityasdistrict', 'city', 'district'],
  ward: ['areaaswards', 'area', 'ward', 'wards'],
  street: ['specificaddress', 'address', 'streetaddress'],
  product: ['productsname', 'productname', 'product', 'item'],
  price: ['unitprice', 'price'],
  quantity: ['quantity', 'qty'],
  cod: ['cod'],
  codAmount: ['codamountcollectedonbehalf', 'codamount'],
  note: ['deliverynote', 'note', 'notes'],
};
const REQUIRED = ['number', 'name', 'phone', 'product', 'price', 'quantity'] as const;
const LABEL: Record<string, string> = { number: 'Order number', name: "Recipient's name", phone: 'Recipient phone number', product: "Product's name", price: 'Unit price', quantity: 'Quantity' };

export function toNumber(value: unknown): number {
  const text = String(value ?? '').replace(/[,\s]/g, '').replace(/^(?:npr|rs\.?)/i, '');
  return text && /^-?\d+(\.\d+)?$/.test(text) ? Number(text) : NaN;
}
const money = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;

/** "Kathmandu Metro 32 - Koteshwor Area" and "Lalitpur Outside Ring Road" both become the district the order lists use. */
export function districtOf(raw: string): string {
  let text = clean(raw);
  text = text.replace(/\s+(?:Metro|Sub-?\s?Metro|Rural Municipality|Municipality)\b.*$/i, '');
  text = text.replace(/\s+(?:Outside|Inside)\s+Ring\s+Road.*$/i, '');
  text = text.replace(/\s+-\s+.*$/, '');
  return text.trim() || clean(raw);
}

/** A name typed all in capitals or all in small letters is tidied; one that already mixes cases is left as written. */
export function tidyName(value: string): string {
  const text = clean(value);
  if (!/[a-z]/i.test(text)) return text;
  if (text !== text.toLowerCase() && text !== text.toUpperCase()) return text;
  return text.toLowerCase().replace(/(^|[\s.'-])([a-z])/g, (_whole, lead: string, letter: string) => lead + letter.toUpperCase());
}

/** Lower-case words for matching names, with sizes written the same way ("40 ml" and "40ml"). */
const STOP_WORDS = new Set(['with', 'and', 'the', 'of', 'for', 'a', 'an', 'in', 'by', 'from']);
export function nameTokens(value: string): string[] {
  const text = decodeEntities(value).toLowerCase()
    .replace(/(\d+)\s*(ml|gm|g|kg|l|pcs|pc|n)\b/g, (_w, digits: string, unit: string) => `${digits}${unit === 'gm' ? 'g' : unit}`)
    .replace(/[^a-z0-9ऀ-ॿ]+/g, ' ');
  return text.split(' ').filter(word => word && !STOP_WORDS.has(word));
}
export const productKey = (name: string) => nameTokens(name).join(' ');

const numberPattern = /^(.*?)(\d+)$/;

export function parseWebsiteCsv(text: string): ParsedWebsiteCsv {
  const result: ParsedWebsiteCsv = { orders: [], rowCount: 0, fileProblems: [], missingNumbers: [] };
  const source = String(text ?? '').replace(/^﻿/, '');
  if (!source.trim()) { result.fileProblems.push('The file is empty.'); return result; }
  const { headers, rows } = parseCSV(source);
  const at: Record<string, string> = {};
  for (const [field, names] of Object.entries(COLUMNS)) {
    const found = headers.find(header => names.includes(headerKey(header)));
    if (found) at[field] = found;
  }
  const missing = REQUIRED.filter(field => !at[field]);
  if (missing.length) { result.fileProblems.push(`The file is missing the column${missing.length === 1 ? '' : 's'}: ${missing.map(field => LABEL[field]).join(', ')}. Download the shipping orders CSV again from the website portal.`); return result; }
  result.rowCount = rows.length;
  const byNumber = new Map<string, WebsiteOrderRow>();
  const codRows = new Map<string, number[]>();
  for (const row of rows) {
    const get = (field: string) => at[field] ? row[at[field]] ?? '' : '';
    const number = clean(get('number')).toUpperCase();
    if (!number) continue;
    const name = clean(get('product'));
    const unitPrice = toNumber(get('price'));
    const quantity = toNumber(get('quantity'));
    const rawPhone = String(get('phone')).trim();
    const phoneProblems: string[] = [];
    const phoneText = rawPhone;
    if (/^\d(\.\d+)?e\+?\d+$/i.test(rawPhone.replace(/\s/g, ''))) phoneProblems.push('The phone number was turned into a number like 9.8E+09 by a spreadsheet program. Download the CSV again and open it as text, or fix the number here.');
    const phone = phoneProblems.length ? '' : normalizePhoneNumber(phoneText.replace(/[^\d+\-\s().]/g, ''));
    let order = byNumber.get(number);
    if (!order) {
      const street = clean(get('street')), ward = clean(get('ward')), districtRaw = clean(get('city'));
      order = {
        number, recipient: tidyName(get('name')), phone, province: clean(get('province')), districtRaw, district: districtOf(districtRaw), ward, street,
        address: [street, ward, districtRaw].filter(Boolean).join(', ').slice(0, 500), lines: [],
        cod: /^(y|yes|true|1)$/i.test(clean(get('cod'))), codAmount: null,
        note: clean(get('note')).slice(0, 300), total: 0, problems: phoneProblems,
      };
      if (phoneProblems.length) order.phoneProblem = phoneProblems[0];
      byNumber.set(number, order);
      result.orders.push(order);
    } else {
      // The courier repeats the delivery note on some rows and leaves it empty on others, so any row's note counts.
      const rowNote = clean(get('note')).slice(0, 300);
      if (rowNote && !order.note.includes(rowNote)) order.note = `${order.note ? `${order.note} / ` : ''}${rowNote}`.slice(0, 300);
      if (phone && order.phone && phone !== order.phone) order.problems.push(`Rows of ${number} show different phone numbers (${order.phone} and ${phone}).`);
      if (clean(get('name')) && tidyName(get('name')) !== order.recipient) order.problems.push(`Rows of ${number} show different names (${order.recipient} and ${tidyName(get('name'))}).`);
    }
    if (!name) { order.problems.push(`A row of ${number} has no product name.`); continue; }
    if (!Number.isFinite(unitPrice) || unitPrice < 0) { order.problems.push(`${name}: the unit price "${get('price')}" is not a number.`); continue; }
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10000) { order.problems.push(`${name}: the quantity "${get('quantity')}" is not a whole number of 1 or more.`); continue; }
    const codValue = toNumber(get('codAmount'));
    if (Number.isFinite(codValue)) codRows.set(number, [...(codRows.get(number) || []), codValue]);
    const key = productKey(name);
    const same = order.lines.find(line => line.key === key && line.unitPrice === unitPrice);
    if (same) same.quantity += quantity; else order.lines.push({ name, key, unitPrice, quantity });
  }
  for (const order of result.orders) {
    order.total = money(order.lines.reduce((sum, line) => sum + line.unitPrice * line.quantity, 0));
    // The courier lists the amount to collect per row; some portals repeat the whole order's amount on every row instead.
    const amounts = codRows.get(order.number) || [];
    if (amounts.length) {
      const sum = money(amounts.reduce((a, b) => a + b, 0));
      order.codAmount = Math.abs(sum - order.total) > 0.5 && amounts.every(value => value === amounts[0]) && Math.abs(amounts[0] - order.total) <= 0.5 ? amounts[0] : sum;
    }
  }
  if (!result.orders.length) result.fileProblems.push('No orders were found in the file.');
  if (result.orders.length > MAX_ORDERS_PER_FILE) result.fileProblems.push(`The file has ${result.orders.length} orders. Upload at most ${MAX_ORDERS_PER_FILE} at a time.`);

  // A gap in a run of order numbers is worth a look: an order that was cancelled, or one the export left out.
  const parts = result.orders.map(order => numberPattern.exec(order.number)).filter((match): match is RegExpExecArray => !!match);
  const prefixes = new Set(parts.map(match => match[1]));
  if (prefixes.size === 1 && parts.length > 1) {
    const prefix = parts[0][1];
    const width = Math.max(...parts.map(match => match[2].length));
    const present = new Set(parts.map(match => Number(match[2])));
    const low = Math.min(...present), high = Math.max(...present);
    if (high - low <= 2000) for (let n = low; n <= high && result.missingNumbers.length < 40; n++) if (!present.has(n)) result.missingNumbers.push(`${prefix}${String(n).padStart(Math.min(width, String(n).length > width ? String(n).length : width), '0')}`);
  }
  return result;
}

/** The export's file name carries the day and time it was made, for example shipping-orders-2026-12-10-04-45-11.csv. */
export function dateInFileName(name: string): string | null {
  const match = /(20\d{2})[-_.](\d{2})[-_.](\d{2})/.exec(name || '');
  if (!match) return null;
  const value = `${match[1]}-${match[2]}-${match[3]}`;
  const date = new Date(`${value}T12:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? value : null;
}

// ───────────────────────────── matching products ─────────────────────────────

export type MatchConfidence = 'EXACT' | 'HIGH' | 'CHECK' | 'CHOSEN';
export interface CatalogueMatch { id: string; kind: 'product' | 'combo'; name: string; brandCode: string; catalogPrice: number; confidence: MatchConfidence; score: number }
export interface CatalogueEntry { id: string; kind: 'product' | 'combo'; name: string; alias?: string; brandCode: string; price: number }

export function catalogueEntries(products: Product[], combos: Combo[]): CatalogueEntry[] {
  const sellable = (combo: Combo) => combo.active !== false && combo.isActive !== false && !!combo.items?.length
    && combo.items.every(item => products.some(product => product.id === item.productId && product.active !== false));
  return [
    ...products.filter(product => product.active !== false).map(product => ({ id: product.id, kind: 'product' as const, name: product.name, alias: product.alias, brandCode: String(product.brandCode), price: product.mrp })),
    ...combos.filter(sellable).map(combo => ({ id: combo.id, kind: 'combo' as const, name: combo.name, brandCode: String(combo.brandCode), price: combo.comboPrice || combo.comboMrp || 0 })),
  ];
}

const cover = (own: string[], web: Set<string>) => own.length ? own.filter(token => web.has(token)).length / own.length : 0;

/**
 * Which catalogue item is this website product? Names differ ("Forya Underarm Deodorant Roll On – 40ml (Aqua)" is
 * "FORYA Underarm Roll On - 40ML - Aqua"), so each item is scored by how many of its own words the website name
 * contains, with a little help from the short name and the price. A kit scores best when its full name is there.
 * A close second place means "check this one" rather than a silent guess.
 */
export function matchWebsiteProduct(name: string, unitPrice: number, catalogue: CatalogueEntry[], chosenId?: string): CatalogueMatch | null {
  if (chosenId) {
    const chosen = catalogue.find(entry => entry.id === chosenId);
    return chosen ? { id: chosen.id, kind: chosen.kind, name: chosen.name, brandCode: chosen.brandCode, catalogPrice: chosen.price, confidence: 'CHOSEN', score: 1 } : null;
  }
  const web = nameTokens(name), webSet = new Set(web), webText = web.join(' ');
  if (!web.length) return null;
  const scored = catalogue.map(entry => {
    const own = nameTokens(entry.name), alias = entry.alias ? nameTokens(entry.alias) : [];
    const exact = webText === own.join(' ') || (alias.length > 0 && webText === alias.join(' '));
    let score = Math.max(cover(own, webSet), alias.length ? cover(alias, webSet) * 0.92 : 0);
    if (entry.kind === 'combo' && score === 1 && own.length >= 3) score += 0.03;
    if (Number.isFinite(unitPrice) && entry.price > 0 && Math.abs(entry.price - unitPrice) < 0.005) score += 0.04;
    if (exact) score = Math.max(score, 2);
    return { entry, score, exact };
  }).sort((a, b) => b.score - a.score);
  const best = scored[0], next = scored[1];
  if (!best || best.score < 0.6) return null;
  const crowded = !!next && next.score >= best.score - 0.03 && next.entry.id !== best.entry.id;
  const confidence: MatchConfidence = best.exact ? 'EXACT' : best.score >= 0.85 && !crowded ? 'HIGH' : 'CHECK';
  return { id: best.entry.id, kind: best.entry.kind, name: best.entry.name, brandCode: best.entry.brandCode, catalogPrice: best.entry.price, confidence, score: Math.min(best.score, 1.07) };
}

// ───────────────────────────── linking to customers ─────────────────────────────

export type NameRelation = 'SAME' | 'SIMILAR' | 'DIFFERENT';
const nameWords = (value: string) => nameTokens(value).filter(word => word.length > 1);
export function nameRelation(a: string, b: string): NameRelation {
  const left = nameWords(a), right = nameWords(b);
  if (!left.length || !right.length) return 'DIFFERENT';
  if ([...left].sort().join(' ') === [...right].sort().join(' ')) return 'SAME';
  // One name inside the other ("Anjila" and "Anjila Poudel", or the words swapped), or the same first name. A shared surname alone is not enough.
  const [short, long] = left.length <= right.length ? [left, right] : [right, left];
  if (short.every(word => long.includes(word))) return 'SIMILAR';
  const first = (words: string[]) => words[0];
  const near = first(left) === first(right) || (first(left).length >= 4 && first(right).length >= 4 && (first(left).startsWith(first(right)) || first(right).startsWith(first(left))));
  return near ? 'SIMILAR' : 'DIFFERENT';
}

export interface CustomerLink {
  /** EXISTING: this number is already a customer. ALTERNATE: it is the second number on an earlier order. POSSIBLE: a customer with the same name and another number. */
  status: 'EXISTING' | 'NEW' | 'ALTERNATE' | 'POSSIBLE' | 'DUPLICATE_PROFILES';
  customerId?: string;
  savedName?: string;
  savedCity?: string;
  previousOrders: number;
  lastOrderDate?: string;
  nameMatch?: NameRelation;
  alternateOf?: { phone: string; name: string };
  possible?: { phone: string; name: string; city: string; orders: number }[];
  /** Other orders in this same file from the same number. */
  sameNumberInFile?: string[];
}

const counts = (order: Order) => order.status !== 'CANCELLED' && !order.isMarketing;

export function linkCustomer(phone: string, name: string, customers: Customer[], orders: Order[]): CustomerLink {
  const digits = phoneDigits(phone);
  const profiles = customers.filter(customer => phoneDigits(customer.phone) === digits);
  const own = orders.filter(order => counts(order) && phoneDigits(order.customerPhone) === digits);
  const last = own.map(order => order.orderDateAd).sort().pop();
  if (profiles.length > 1) return { status: 'DUPLICATE_PROFILES', previousOrders: own.length, lastOrderDate: last };
  if (profiles.length === 1 || own.length) {
    const profile = profiles[0];
    const savedName = profile?.name || own[0]?.customerName || '';
    return { status: 'EXISTING', customerId: profile?.id, savedName, savedCity: profile?.city || own[0]?.district || '', previousOrders: Math.max(own.length, profile?.totalOrders || 0), lastOrderDate: profile?.lastOrderDate && (!last || profile.lastOrderDate > last) ? profile.lastOrderDate : last, nameMatch: nameRelation(name, savedName) };
  }
  const alternate = orders.find(order => counts(order) && order.alternatePhone && phoneDigits(order.alternatePhone) === digits);
  if (alternate) return { status: 'ALTERNATE', previousOrders: 0, alternateOf: { phone: alternate.customerPhone, name: alternate.customerName } };
  // Same name, another number: shown for a person to judge, never merged automatically.
  const target = nameWords(name);
  if (target.length >= 2) {
    const sameName = customers.filter(customer => nameRelation(name, customer.name) === 'SAME' && phoneDigits(customer.phone) !== digits).slice(0, 3);
    if (sameName.length) return { status: 'POSSIBLE', previousOrders: 0, possible: sameName.map(customer => ({ phone: customer.phone, name: customer.name, city: customer.city || '', orders: customer.totalOrders || 0 })) };
  }
  return { status: 'NEW', previousOrders: 0 };
}

// ───────────────────────────── the review ─────────────────────────────

export type FlagLevel = 'block' | 'warn' | 'info';
export interface Flag { level: FlagLevel; code: string; text: string }

export interface AnalysedLine {
  websiteName: string; key: string; quantity: number; unitPrice: number; lineTotal: number;
  match: CatalogueMatch | null;
}

export interface AnalysedOrder {
  number: string; recipient: string; phone: string; phoneFixed: boolean;
  province: string; district: string; address: string; note: string;
  paymentTerms: 'COD' | 'Prepaid'; total: number; codAmount: number | null;
  lines: AnalysedLine[]; brandCode: string | null;
  customer: CustomerLink;
  flags: Flag[];
  /** An order already saved for this website number, or for this customer on this date with the same items. */
  existing?: { orderId: string; orderNumber: string; status: string; dateAd: string; kind: 'IMPORTED' | 'SAME_ITEMS' };
  sameAsInFile?: string;
  /** Can be saved (nothing blocks it). */
  selectable: boolean;
  /** Needs a deliberate "import it anyway" because it looks like an order that exists already. */
  needsConfirm: boolean;
  selectedByDefault: boolean;
}

export interface WebsiteAnalysis {
  dateAd: string;
  orders: AnalysedOrder[];
  fileProblems: string[];
  missingNumbers: string[];
  rowCount: number;
  /** Website product names that no catalogue item matched yet. */
  unmatchedProducts: { key: string; name: string; orders: number }[];
  summary: { orders: number; ready: number; needAttention: number; blocked: number; alreadyImported: number; existingCustomers: number; newCustomers: number; total: number; cod: number; prepaid: number };
}

export interface AnalysisContext {
  products: Product[];
  combos: Combo[];
  customers: Customer[];
  /** Every order in the workspace, whoever may see it: a duplicate is a duplicate wherever it was saved. */
  orders: Order[];
  dateAd: string;
  /** What a person chose for a website product name (key from `productKey`) → catalogue item. */
  productMap?: Record<string, string>;
  /** A corrected phone number for a website order number. */
  phoneFixes?: Record<string, string>;
  canUseBrand?: (brandCode: string) => boolean;
}

export const NEPAL_MOBILE = /^9[678]\d{8}$/;
const numberKey = (value: unknown) => String(value ?? '').trim().toUpperCase();

export function analyseWebsiteOrders(parsed: ParsedWebsiteCsv, context: AnalysisContext): WebsiteAnalysis {
  const catalogue = catalogueEntries(context.products, context.combos);
  const known = new Map<string, Order>();
  for (const order of context.orders) {
    for (const value of [order.websiteOrderNumber, order.legacyOrderNumber, order.orderNumber]) if (value && !known.has(numberKey(value))) known.set(numberKey(value), order);
  }
  const unmatched = new Map<string, { key: string; name: string; orders: Set<string> }>();
  const duplicateCandidates: DuplicateCandidate[] = [];
  const analysed: AnalysedOrder[] = [];
  const firstWithItems = new Map<string, { number: string; recipient: string }>();
  const byPhone = new Map<string, string[]>();

  for (const row of parsed.orders) {
    const flags: Flag[] = [];
    const block = (code: string, text: string) => flags.push({ level: 'block', code, text });
    const warn = (code: string, text: string) => flags.push({ level: 'warn', code, text });
    const info = (code: string, text: string) => flags.push({ level: 'info', code, text });
    const fix = context.phoneFixes?.[row.number];
    for (const problem of row.problems) {
      if (fix && /turned into a number/.test(problem)) continue;
      (/turned into a number/.test(problem) ? block : warn)('FILE', problem);
    }
    const phone = fix ? normalizePhoneNumber(fix) : row.phone;
    if (!phone) { if (!row.phoneProblem || fix) block('PHONE', 'There is no phone number.'); }
    else if (!NEPAL_MOBILE.test(phone)) block('PHONE', `${phone} is not a Nepal mobile number (ten digits starting 96, 97 or 98). Fix the number to continue.`);

    const lines: AnalysedLine[] = row.lines.map(line => {
      const match = matchWebsiteProduct(line.name, line.unitPrice, catalogue, context.productMap?.[line.key]);
      if (!match) {
        const entry = unmatched.get(line.key) || { key: line.key, name: line.name, orders: new Set<string>() };
        entry.orders.add(row.number); unmatched.set(line.key, entry);
      }
      return { websiteName: line.name, key: line.key, quantity: line.quantity, unitPrice: line.unitPrice, lineTotal: money(line.unitPrice * line.quantity), match };
    });
    if (!lines.length) block('NO_ITEMS', 'The order has no usable product rows.');
    for (const line of lines) if (!line.match) block('PRODUCT', `"${line.websiteName}" is not matched to a catalogue product yet. Choose the product below.`);
    const brands = [...new Set(lines.flatMap(line => line.match ? [line.match.brandCode] : []))];
    if (brands.length > 1) block('BRANDS', 'The order mixes more than one brand. Enter it by hand as separate orders.');
    const brandCode = brands.length === 1 ? brands[0] : null;
    if (brandCode && context.canUseBrand && !context.canUseBrand(brandCode)) block('BRAND_ACCESS', 'You do not have access to this brand.');
    for (const line of lines) {
      if (!line.match) continue;
      if (line.match.confidence === 'CHECK') warn('MATCH', `"${line.websiteName}" was matched to ${line.match.name}. Check it is the right one.`);
      if (line.unitPrice > line.match.catalogPrice + 0.005) warn('PRICE_UP', `${line.match.name} was charged NPR ${line.unitPrice.toLocaleString()} on the website, above the catalogue price of NPR ${line.match.catalogPrice.toLocaleString()}.`);
      else if (line.unitPrice < line.match.catalogPrice - 0.005) info('PRICE_DOWN', `${line.match.name} was sold at NPR ${line.unitPrice.toLocaleString()}, NPR ${money(line.match.catalogPrice - line.unitPrice).toLocaleString()} under the catalogue price. The saved order keeps the website price.`);
    }
    if (row.total <= 0 && lines.length) block('ZERO', 'The order total is zero.');
    const paymentTerms = row.cod ? 'COD' : 'Prepaid';
    if (row.cod && row.codAmount != null && Number.isFinite(row.codAmount) && Math.abs(row.codAmount - row.total) > 0.5) warn('COD_AMOUNT', `The courier will collect NPR ${row.codAmount.toLocaleString()}, but the items come to NPR ${row.total.toLocaleString()}.`);
    if (!row.cod && row.codAmount) warn('COD_AMOUNT', `Marked as not COD, yet a COD amount of NPR ${row.codAmount.toLocaleString()} is listed.`);

    // Already imported from an earlier file?
    let existing: AnalysedOrder['existing'];
    const seen = known.get(numberKey(row.number));
    if (seen) {
      existing = { orderId: seen.id, orderNumber: seen.orderNumber, status: seen.status, dateAd: seen.orderDateAd, kind: 'IMPORTED' };
      block('IMPORTED', `Already saved as ${seen.orderNumber} (${seen.orderDateAd}${seen.status === 'CANCELLED' ? ', cancelled' : ''}).`);
    }

    const customer = linkCustomer(phone, row.recipient, context.customers, context.orders);
    if (customer.status === 'DUPLICATE_PROFILES') block('PROFILES', 'More than one customer profile has this number. Merge them in the customer directory first.');
    if (customer.status === 'EXISTING' && customer.nameMatch === 'DIFFERENT') warn('NAME', `This number belongs to ${customer.savedName || 'another name'} in the customer directory, but the order is for ${row.recipient}.`);
    const people = byPhone.get(phone) || []; people.push(row.number); byPhone.set(phone, people);

    if (brandCode && phone && NEPAL_MOBILE.test(phone) && lines.every(line => line.match)) {
      duplicateCandidates.push({ index: analysed.length, clientId: `web_${row.number}`, phone, dateAd: context.dateAd, brandCode,
        items: lines.map(line => ({ productId: line.match!.id, quantity: line.quantity })) });
      const key = `${phone}|${brandCode}|${lines.map(line => `${line.match!.id}x${line.quantity}`).sort().join('|')}`;
      const first = firstWithItems.get(key);
      if (first && nameRelation(first.recipient, row.recipient) !== 'DIFFERENT') warn('DUP_FILE', `Same customer and same items as ${first.number} in this file. It may be an order sent twice.`);
      else if (first) info('SAME_NUMBER', `Same number and items as ${first.number} (${first.recipient}) but another name, so it is treated as a separate order.`);
      else firstWithItems.set(key, { number: row.number, recipient: row.recipient });
    }

    analysed.push({
      number: row.number, recipient: row.recipient, phone, phoneFixed: !!fix, province: row.province, district: row.district, address: row.address, note: row.note,
      paymentTerms, total: row.total, codAmount: row.codAmount, lines, brandCode, customer, flags, ...(existing ? { existing } : {}),
      selectable: false, needsConfirm: false, selectedByDefault: false,
    });
  }

  // The same person, day and items already saved (for example from the WhatsApp extractor).
  const hits = findDuplicateOrders(duplicateCandidates, context.orders);
  for (const hit of hits) {
    if (hit.sameBatch) continue;
    const order = analysed[hit.index];
    if (!order || order.existing) continue;
    order.existing = { orderId: hit.orderId, orderNumber: hit.orderNumber, status: hit.status, dateAd: hit.orderDateAd, kind: 'SAME_ITEMS' };
    order.flags.push({ level: 'warn', code: 'DUP_SAVED', text: `Looks already saved as ${hit.orderNumber}: same customer, date and items (${hit.items}). Import it only if it really is another order.` });
  }
  for (const order of analysed) {
    const sameNumber = (byPhone.get(order.phone) || []).filter(number => number !== order.number);
    if (sameNumber.length) order.customer.sameNumberInFile = sameNumber;
    if (order.existing?.kind !== 'IMPORTED' && !order.existing) {
      const sameDay = context.orders.find(entry => counts(entry) && phoneDigits(entry.customerPhone) === phoneDigits(order.phone) && entry.orderDateAd === context.dateAd);
      if (sameDay) order.flags.push({ level: 'info', code: 'SAME_DAY', text: `This customer also has ${sameDay.orderNumber} on this date.` });
    }
    if (order.customer.status === 'EXISTING') order.flags.push({ level: 'info', code: 'REPEAT', text: `Existing customer: ${order.customer.previousOrders} earlier order${order.customer.previousOrders === 1 ? '' : 's'}${order.customer.lastOrderDate ? `, last on ${order.customer.lastOrderDate}` : ''}.` });
    if (order.customer.status === 'ALTERNATE') order.flags.push({ level: 'info', code: 'ALT', text: `This is the second number of ${order.customer.alternateOf?.name} (${order.customer.alternateOf?.phone}). A new customer will be created for it.` });
    if (order.customer.status === 'POSSIBLE') order.flags.push({ level: 'info', code: 'POSSIBLE', text: `A customer named ${order.customer.possible![0].name} exists with another number (${order.customer.possible![0].phone}). It could be the same person.` });
    if (order.note) order.flags.push({ level: 'info', code: 'NOTE', text: `Delivery note: ${order.note}` });

    const blocked = order.flags.some(flag => flag.level === 'block');
    order.selectable = !blocked;
    order.needsConfirm = !blocked && order.flags.some(flag => flag.code === 'DUP_FILE' || flag.code === 'DUP_SAVED');
    order.selectedByDefault = order.selectable && !order.needsConfirm;
  }

  const summary = {
    orders: analysed.length,
    ready: analysed.filter(order => order.selectedByDefault).length,
    needAttention: analysed.filter(order => order.selectable && order.needsConfirm).length,
    blocked: analysed.filter(order => !order.selectable && order.existing?.kind !== 'IMPORTED').length,
    alreadyImported: analysed.filter(order => order.existing?.kind === 'IMPORTED').length,
    existingCustomers: analysed.filter(order => order.selectable && order.customer.status === 'EXISTING').length,
    newCustomers: analysed.filter(order => order.selectable && order.customer.status !== 'EXISTING' && order.customer.status !== 'DUPLICATE_PROFILES').length,
    total: money(analysed.filter(order => order.selectedByDefault).reduce((sum, order) => sum + order.total, 0)),
    cod: analysed.filter(order => order.selectedByDefault && order.paymentTerms === 'COD').length,
    prepaid: analysed.filter(order => order.selectedByDefault && order.paymentTerms === 'Prepaid').length,
  };
  return {
    dateAd: context.dateAd, orders: analysed, fileProblems: parsed.fileProblems, missingNumbers: parsed.missingNumbers, rowCount: parsed.rowCount,
    unmatchedProducts: [...unmatched.values()].map(entry => ({ key: entry.key, name: entry.name, orders: entry.orders.size })), summary,
  };
}

/** A short title for an order's lines, for lists. */
export const lineSummary = (lines: AnalysedLine[]) => lines.map(line => `${line.quantity}× ${line.match?.name || line.websiteName}`).join(', ');
