import test from 'node:test';
import assert from 'node:assert/strict';
import { analyseWebsiteOrders, catalogueEntries, dateInFileName, decodeEntities, districtOf, linkCustomer, matchWebsiteProduct, nameRelation, parseWebsiteCsv } from '../src/lib/website-orders';
import { previewWebsiteOrders, saveWebsiteOrders } from '../src/lib/db/website-order-service';
import { DatabaseService } from '../src/lib/db/db-service';
import { DEFAULT_SUPER_ADMIN } from './fixtures';
import { prepareRecordData } from '../src/lib/db/server-workspace';
import { nepalDateOf } from '../src/lib/order-auto-flow';
import type { Brand, Combo, Customer, Order, Product } from '../src/lib/types';

const brand = { id: 'b', code: 'BB_FOR', name: 'Forya', isActive: true, status: 'ACTIVE', color: '#000' } as Brand;
const P = (id: string, name: string, alias: string, mrp: number): Product => ({ id, name, alias, mrp, brandId: 'b', brandCode: 'BB_FOR', sku: id, category: 'Care', unitPrice: mrp, thresholdQty: 0, keywords: [], active: true });
const products = [
  P('acne', 'FORYA Acne Control Body & Face Wash - 250ML', 'Forya Acne Control Body Wash', 719), P('serum', 'FORYA Advanced Hair Growth Serum - 30ML', 'Forya Hair Growth Serum', 1119),
  P('exfo', 'FORYA Exfoliating Body & Face Wash - 250ML', 'Forya Exfoliating Body Wash', 719), P('cond', 'FORYA Rosemary & Biotin Conditioner - 200ML', 'Forya Rosemary Conditioner', 799),
  P('aqua', 'FORYA Underarm Roll On - 40ML - Aqua', 'Forya Aqua Roll On', 399), P('peach', 'FORYA Underarm Roll On - 40ML - Peach', 'Forya Peach Roll On', 399),
];
const K = (id: string, name: string, price: number, ids: string[]): Combo => ({ id, name, brandCode: 'BB_FOR', comboPrice: price, active: true, sku: id, description: '', items: ids.map(productId => ({ productId, productName: productId, quantity: 1, mrp: 0 })), totalOriginalMrp: 0, savingsPct: 0, createdAt: '' } as unknown as Combo);
const combos = [K('revival', 'FORYA - Hair Revival Kit', 1726, ['cond', 'serum']), K('duo', 'Forya "Body Care Duo"', 1366, ['acne', 'exfo'])];

const AQUA = 'Forya Underarm Deodorant Roll On – 40ml (Aqua)';
const ACNE = 'Forya Acne Control Body Wash with Salicylic Acid &amp; Charcoal – 250ml';
const REVIVAL = 'Forya Hair Revival Kit | Conditioner &amp; Hair Growth Serum';
const HEADER = '"Order number","Sender address","Recipient\'s name","Recipient phone number",Province,"City as District","Area as Wards","Specific address","Product\'s name","Unit price",Quantity,Weight,Length,Width,Height,COD,"COD amount collected on behalf","Open box","Fail delivery storage","Delivery note"';
const line = (no: string, name: string, phone: string, product: string, price: string, qty: number, cod: string, codAmount: string, note = '', city = 'Kathmandu Metro 32 - Koteshwor Area') =>
  `${no},"* Maitidevi","${name}",${phone},"Bagmati Province","${city}",Narephat,"House 4, Jadibuti marg","${product}","${price}",${qty},0.5,0.5,0.5,0.5,${cod},${codAmount},,,"${note}"`;
const file = (...rows: string[]) => `﻿${HEADER}\n${rows.join('\n')}\n`;

const customer = (phone: string, name: string, extra: Partial<Customer> = {}): Customer => ({ id: `c_${phone}`, phone, name, city: 'Kathmandu', province: 'Bagmati Province', totalOrders: 1, totalDelivered: 1, totalReturns: 0, totalDeliveryFailures: 0, totalCancellations: 0, totalComplaints: 0, totalReviews: 0, karmaScore: 72, segment: 'NEW', activeFlags: [], brandsPurchased: ['BB_FOR'], ...extra } as Customer);
const savedOrder = (extra: Partial<Order>): Order => ({ id: 'o1', orderNumber: 'FOR-0001', brandCode: 'BB_FOR', orderDateAd: '2025-01-10', orderDateBs: '', platform: 'Website', customerName: 'Sita Rai', customerPhone: '9801110001', province: '', district: 'Kathmandu', address: 'x',
  deliveryMethod: 'Standard', paymentTerms: 'COD', orderType: 'NEW', items: [], totalAmount: 399, status: 'DELIVERED', source: 'MANUAL', ...extra } as Order);

test('the file is read as the courier writes it: byte-order mark, quotes, commas in numbers, HTML entities, one row per product', () => {
  const parsed = parseWebsiteCsv(file(
    line('FN-1', 'sita rai', '9801110001', ACNE, '719.00', 1, 'Y', '719.00'),
    line('FN-1', 'sita rai', '9801110001', AQUA, '399.00', 2, 'Y', '798.00', 'Please call, before coming'),
    line('FN-2', 'RAM KC', '+977 9801110002', REVIVAL, '1,726.00', 1, 'N', ''),
    line('FN-4', 'Gita', '9801110004', AQUA, '399.00', 1, 'Y', '399.00')));
  assert.equal(parsed.rowCount, 4); assert.equal(parsed.orders.length, 3); assert.deepEqual(parsed.fileProblems, []);
  const [one, two] = parsed.orders;
  assert.equal(one.recipient, 'Sita Rai', 'a name typed in small letters is tidied'); assert.equal(two.recipient, 'Ram Kc');
  assert.equal(one.lines.length, 2); assert.equal(one.total, 1517); assert.equal(one.codAmount, 1517, 'the amount to collect adds up the rows');
  assert.equal(one.note, 'Please call, before coming');
  assert.equal(two.phone, '9801110002', '+977 and spaces are removed'); assert.equal(two.lines[0].unitPrice, 1726); assert.equal(two.cod, false);
  assert.match(one.lines[0].name, /Salicylic Acid & Charcoal/, '&amp; becomes &');
  assert.deepEqual(parsed.missingNumbers, ['FN-3']);
  assert.equal(one.district, 'Kathmandu'); assert.match(one.address, /Jadibuti marg, Narephat, Kathmandu Metro 32 - Koteshwor Area/);
});

test('a file with a column missing, or a phone number spoiled by a spreadsheet, is explained', () => {
  const noPhone = `"Order number","Recipient's name","Product's name","Unit price",Quantity\nFN-1,Sita,x,1,1\n`;
  assert.match(parseWebsiteCsv(noPhone).fileProblems[0], /missing the column: Recipient phone number/);
  assert.match(parseWebsiteCsv('').fileProblems[0], /empty/);
  const parsed = parseWebsiteCsv(file(line('FN-1', 'Sita', '9.80111E+09', AQUA, '399', 1, 'Y', '399')));
  const result = analyseWebsiteOrders(parsed, { products, combos, customers: [], orders: [], dateAd: '2025-01-15' });
  assert.equal(result.orders[0].selectable, false); assert.match(result.orders[0].flags[0].text, /turned into a number/);
  const fixed = analyseWebsiteOrders(parsed, { products, combos, customers: [], orders: [], dateAd: '2025-01-15', phoneFixes: { 'FN-1': '9801110001' } });
  assert.equal(fixed.orders[0].selectable, true, 'typing the right number fixes it'); assert.equal(fixed.orders[0].phoneFixed, true);
  assert.deepEqual([decodeEntities('A &amp; B &#39;x&#39; &quot;y&quot; &nbsp;'), districtOf('Lalitpur Outside Ring Road'), districtOf('Kathmandu Metro 7 - Chabahil Area'), districtOf('Butwal'), dateInFileName('shipping-orders-2026-12-10-04-45-11.csv')], ['A & B \'x\' "y"  ', 'Lalitpur', 'Kathmandu', 'Butwal', '2026-12-10']);
});

test('website product names find their catalogue products, and a kit is never taken for a single product in it', () => {
  const catalogue = catalogueEntries(products, combos);
  const by = (name: string, price: number) => matchWebsiteProduct(name, price, catalogue);
  assert.equal(by(AQUA, 399)?.id, 'aqua');
  assert.equal(by('Forya Underarm Deodorant Roll On – 40ml (Peach)', 399)?.id, 'peach');
  assert.equal(by(decodeEntities(ACNE), 719)?.id, 'acne');
  const kit = by(decodeEntities(REVIVAL), 1726);
  assert.equal(kit?.id, 'revival'); assert.equal(kit?.kind, 'combo');
  assert.equal(by('Forya "Body Care Duo" | Acne Control Body Wash & Exfoliating Body Wash', 1337)?.id, 'duo', 'a changed website price still finds the kit');
  assert.equal(by('Some other brand lip balm', 100), null);
  const unsure = by('Forya Underarm Roll On 40ml', 399);
  assert.notEqual(unsure?.confidence, 'HIGH', 'no fragrance named: the person is asked to check, not guessed for');
  assert.equal(matchWebsiteProduct('Some other brand lip balm', 100, catalogue, 'cond')?.id, 'cond', 'a choice made by the person wins');
});

test('customers are linked by phone, whatever the way the number was written', () => {
  const customers = [customer('+977 98-0111-0001', 'Sita Rai'), customer('9801110009', 'Gita Magar')];
  const orders = [savedOrder({ customerPhone: '9801110001', orderDateAd: '2025-01-10' }), savedOrder({ id: 'o2', orderNumber: 'FOR-0002', customerPhone: '9801110001', orderDateAd: '2025-01-12' }), savedOrder({ id: 'o3', orderNumber: 'FOR-0003', status: 'CANCELLED', customerPhone: '9801110001' }),
    savedOrder({ id: 'o4', orderNumber: 'FOR-0004', customerName: 'Maya Gurung', customerPhone: '9801110020', alternatePhone: '9801110021' })];
  const existing = linkCustomer('9801110001', 'Sita Rai', customers, orders);
  assert.equal(existing.status, 'EXISTING'); assert.equal(existing.previousOrders, 2, 'a cancelled order does not count'); assert.equal(existing.lastOrderDate, '2025-01-12'); assert.equal(existing.nameMatch, 'SAME');
  assert.equal(linkCustomer('9801110001', 'Someone Else', customers, orders).nameMatch, 'DIFFERENT');
  assert.equal(linkCustomer('9801110021', 'Maya', customers, orders).status, 'ALTERNATE');
  assert.equal(linkCustomer('9801110099', 'Gita Magar', customers, orders).status, 'POSSIBLE', 'same name, other number: shown, never merged');
  assert.equal(linkCustomer('9801110098', 'New Person', customers, orders).status, 'NEW');
  assert.equal(linkCustomer('9801110001', 'Sita', [customer('9801110001', 'Sita'), customer('+9779801110001', 'Sita R')], []).status, 'DUPLICATE_PROFILES');
  assert.deepEqual(['Anjila', 'Anjila Poudel'].map(name => nameRelation(name, 'Anjila Poudel')), ['SIMILAR', 'SAME']);
  assert.equal(nameRelation('Nana Limbu', 'Ichhingma Limbu'), 'DIFFERENT', 'a shared surname alone is not the same person');
});

test('already imported, sent twice and already saved orders are held back; the rest are ready', () => {
  const parsed = parseWebsiteCsv(file(
    line('FN-10', 'Sita Rai', '9801110001', AQUA, '399.00', 1, 'Y', '399.00'),
    line('FN-11', 'Sita Rai', '9801110001', AQUA, '399.00', 1, 'N', ''),
    line('FN-12', 'Gita Magar', '9801110002', AQUA, '399.00', 1, 'Y', '399.00'),
    line('FN-13', 'Hari Magar', '9801110002', AQUA, '399.00', 1, 'Y', '399.00'),
    line('FN-14', 'Ram Thapa', '9801110003', AQUA, '399.00', 1, 'Y', '399.00'),
    line('FN-15', 'Mina Rana', '9801110004', 'A product nobody sells', '100.00', 1, 'Y', '100.00'),
    line('FN-16', 'Bad Phone', '12345', AQUA, '399.00', 1, 'Y', '399.00'),
    line('FN-17', 'Rita Rai', '9801110005', ACNE, '600.00', 1, 'Y', '600.00')));
  const saved = [savedOrder({ id: 'o9', orderNumber: 'FOR-0009', websiteOrderNumber: 'FN-14', customerPhone: '9801110003', orderDateAd: '2025-01-14' }),
    savedOrder({ id: 'o8', orderNumber: 'FOR-0008', customerPhone: '9801110002', orderDateAd: '2025-01-15', items: [{ productId: 'aqua', productName: 'x', brandCode: 'BB_FOR', quantity: 1, unitPrice: 399, totalPrice: 399 }] })];
  const result = analyseWebsiteOrders(parsed, { products, combos, customers: [], orders: saved, dateAd: '2025-01-15' });
  const get = (number: string) => result.orders.find(order => order.number === number)!;
  const codes = (number: string) => get(number).flags.map(flag => flag.code);
  assert.ok(codes('FN-11').includes('DUP_FILE') && get('FN-11').needsConfirm && !get('FN-11').selectedByDefault, 'the same person and items twice in one file');
  assert.ok(get('FN-10').selectedByDefault);
  assert.ok(codes('FN-12').includes('DUP_SAVED') && get('FN-12').needsConfirm, 'same customer, date and items as a saved order');
  assert.ok(!codes('FN-13').includes('DUP_FILE'), 'another name on the same number is another order');
  assert.equal(get('FN-14').existing?.kind, 'IMPORTED'); assert.equal(get('FN-14').selectable, false); assert.equal(result.summary.alreadyImported, 1);
  assert.ok(codes('FN-15').includes('PRODUCT') && !get('FN-15').selectable); assert.deepEqual(result.unmatchedProducts, [{ key: 'product nobody sells', name: 'A product nobody sells', orders: 1 }]);
  assert.ok(codes('FN-16').includes('PHONE') && !get('FN-16').selectable);
  assert.ok(codes('FN-17').includes('PRICE_DOWN'), 'a website price under the catalogue is noted'); assert.equal(get('FN-17').selectedByDefault, true);
  assert.deepEqual([result.summary.ready, result.summary.needAttention, result.summary.blocked, result.summary.alreadyImported], [2, 3, 2, 1]);
});

// ───────────────────────────── saving ─────────────────────────────

function workspace(customers: Customer[] = [], orders: Order[] = []) {
  const db = new DatabaseService({ server: true }); db.replaceBrands([brand]);
  db.hydrateSnapshot({ products, combos, orders, customers, influencers: [] }, DEFAULT_SUPER_ADMIN);
  return { db, commit: async () => ({} as Record<string, string>) };
}
const input = (csv: string, extra: Record<string, unknown> = {}) => ({ csv, orderDateAd: '2025-01-15', ...extra });

test('the saved orders carry the chosen date, the website number, the courier price and the right customer', async () => {
  const ws = workspace([customer('9801110001', 'Sita Rai', { totalOrders: 3 })]);
  const csv = file(
    line('FN-20', 'Sita Rai', '9801110001', AQUA, '399.00', 2, 'Y', '798.00', 'Call first'),
    line('FN-21', 'New Person', '9801110008', 'Forya "Body Care Duo" | Acne Control Body Wash &amp; Exfoliating Body Wash', '1,337.00', 1, 'N', ''),
    line('FN-22', 'Another', '9801110009', AQUA, '399.00', 1, 'Y', '399.00'));
  const preview = previewWebsiteOrders(input(csv), ws);
  assert.equal(preview.options.platform, 'Website'); assert.equal(preview.analysis.summary.ready, 3);
  const result = await saveWebsiteOrders(input(csv, { include: ['FN-20', 'FN-21'] }), ws);
  assert.equal(result.created.length, 2);
  const orders = ws.db.getOrders();
  assert.equal(orders.length, 2);
  const first = orders.find(order => order.websiteOrderNumber === 'FN-20')!;
  assert.equal(first.orderDateAd, '2025-01-15'); assert.equal(first.source, 'WEBSITE_CSV'); assert.equal(first.platform, 'Website'); assert.equal(first.paymentTerms, 'COD');
  assert.equal(first.customerPhone, '9801110001'); assert.equal(first.totalAmount, 798); assert.equal(first.orderNumber, 'FN-20', 'the server gives the short ID when it saves; the website number stays searchable');
  assert.match(first.notes || '', /Website order FN-20.*Delivery note: Call first/);
  assert.deepEqual(first.items.map(item => [item.productId, item.quantity, item.unitPrice]), [['aqua', 2, 399]]);
  const duo = orders.find(order => order.websiteOrderNumber === 'FN-21')!;
  assert.equal(duo.paymentTerms, 'Prepaid'); assert.equal(duo.totalAmount, 1337, 'the price the customer paid on the website is kept');
  assert.equal(duo.items[0].catalogUnitPrice, 1366); assert.equal(duo.items[0].discountAmount, 29); assert.equal(duo.items[0].productId, 'duo');
  const sita = ws.db.getCustomers().find(entry => entry.phone === '9801110001')!;
  assert.equal(sita.totalOrders, 4, 'the existing customer was linked, not duplicated'); assert.equal(ws.db.getCustomers().filter(entry => entry.phone === '9801110001').length, 1);
  assert.ok(ws.db.getCustomers().some(entry => entry.phone === '9801110008' && entry.name === 'New Person'), 'a new number makes a new customer');
  assert.equal(ws.db.getCustomers().length, 2);
  assert.ok(!ws.db.getCustomers().some(entry => entry.phone === '9801110009'), 'an order that was not selected creates nothing');
});

test('an order cannot be imported twice, and held-back or blocked orders need the right step first', async () => {
  const csv = file(
    line('FN-30', 'Sita Rai', '9801110001', AQUA, '399.00', 1, 'Y', '399.00'),
    line('FN-31', 'Sita Rai', '9801110001', AQUA, '399.00', 1, 'Y', '399.00'),
    line('FN-32', 'Bad', '123', AQUA, '399.00', 1, 'Y', '399.00'));
  const ws = workspace();
  await assert.rejects(saveWebsiteOrders(input(csv, { include: ['FN-31'] }), ws), /looks like an order that already exists/);
  await assert.rejects(saveWebsiteOrders(input(csv, { include: ['FN-32'] }), ws), /cannot be imported.*not a Nepal mobile number/);
  await assert.rejects(saveWebsiteOrders(input(csv, { include: ['FN-99'] }), ws), /not in this file/);
  await assert.rejects(saveWebsiteOrders(input(csv, { include: [] }), ws), /Select at least one/);
  assert.equal(ws.db.getOrders().length, 0, 'nothing was saved by the refusals');
  await saveWebsiteOrders(input(csv, { include: ['FN-30', 'FN-31'], confirm: ['FN-31'] }), ws);
  assert.equal(ws.db.getOrders().length, 2, 'confirming imports the order that looked like a repeat');
  await assert.rejects(saveWebsiteOrders(input(csv, { include: ['FN-30'] }), ws), /Already saved as/);
  assert.equal(ws.db.getOrders().length, 2, 'the same file again saves nothing twice');
});

test('the date, channel and delivery choices are checked by the server', async () => {
  const csv = file(line('FN-40', 'Sita Rai', '9801110001', AQUA, '399.00', 1, 'Y', '399.00'));
  const ws = workspace();
  assert.throws(() => previewWebsiteOrders({ csv, orderDateAd: '2999-01-01' }, ws), /cannot be in the future/);
  assert.throws(() => previewWebsiteOrders({ csv, orderDateAd: '2025-02-30' }, ws), /Choose the date/);
  assert.throws(() => previewWebsiteOrders({ csv, orderDateAd: '2025-01-15', platform: 'Nonsense' }, ws), /active sales channel/);
  assert.throws(() => previewWebsiteOrders({ csv, orderDateAd: '2025-01-15', deliveryMethod: 'Nonsense' }, ws), /active delivery method/);
  assert.throws(() => previewWebsiteOrders({ csv: 123, orderDateAd: '2025-01-15' }, ws), /file is not valid/);
  assert.throws(() => previewWebsiteOrders({ csv, orderDateAd: '2025-01-15', productMap: { __proto__: 'x', a: 5 } }, ws), /not valid/);
});

test('a website order for an earlier day settles as delivered at once; one for today waits its 24 hours', () => {
  const admin: any = { id: 'admin', fullName: 'Admin', email: '', phone: '', isSuperAdmin: true, assignedBrands: ['ALL'] };
  const context: any = { users: [admin], brands: [{ code: 'BB_FOR' }], records: [] };
  const create = (orderDateAd: string, source = 'WEBSITE_CSV') => {
    const mutation: any = { collection: 'orders', id: 'o1', operation: 'upsert', data: { id: 'o1', orderNumber: 'FN-1', brandCode: 'BB_FOR', platform: 'WhatsApp', deliveryMethod: 'Pathao', orderDateAd, customerPhone: '9801110001', customerName: 'Sita', items: [], totalAmount: 0, status: 'PENDING', source } };
    prepareRecordData(admin, mutation, null, context);
    return mutation.data;
  };
  const old = create('2025-01-15');
  assert.equal(old.status, 'DISPATCHED'); assert.equal(old.dispatchedDateAd, '2025-01-15');
  assert.ok(Date.parse(old.autoDeliverAt) < Date.now(), 'its timer ran out long ago, so the next sync delivers it');
  assert.equal(nepalDateOf(Date.parse(old.autoDeliverAt)), '2025-01-16', 'the delivered date is the order date plus one day');
  const today = create(nepalDateOf(Date.now()));
  assert.ok(Date.parse(today.autoDeliverAt) > Date.now() + 23 * 3600 * 1000, 'an order for today waits the usual 24 hours');
  const manual = create('2025-01-15', 'MANUAL');
  assert.ok(Date.parse(manual.autoDeliverAt) > Date.now() + 23 * 3600 * 1000, 'only website imports are backdated');
});
