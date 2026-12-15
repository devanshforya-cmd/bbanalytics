import type { DatabaseService } from './db-service';
import type { Order, OrderItem } from '../types';
import { canAccessBrand } from '../permissions';
import { activeOrderOptionNames } from '../order-options';
import { adToBs } from '../nepali-calendar';
import { nepalDateOf } from '../order-auto-flow';
import { analyseWebsiteOrders, MAX_CSV_CHARS, parseWebsiteCsv, WEBSITE_CHANNEL, type AnalysedOrder, type WebsiteAnalysis } from '../website-orders';

export class WebsiteImportError extends Error { constructor(message: string, public status = 400, public details?: Record<string, unknown>) { super(message); } }

export const MAX_COMMIT_ORDERS = 100;
const money = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;

interface Workspace { db: DatabaseService; commit(): Promise<void | Record<string, string>>; allOrders?: () => Order[] }

export interface WebsiteImportInput {
  csv?: unknown; orderDateAd?: unknown; platform?: unknown; deliveryMethod?: unknown; assignedToId?: unknown;
  productMap?: unknown; phoneFixes?: unknown; include?: unknown; confirm?: unknown;
}

const text = (value: unknown, label: string, max: number) => {
  if (typeof value !== 'string' || value.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) throw new WebsiteImportError(`${label} is not valid.`);
  return value;
};
function stringMap(value: unknown, label: string, maxEntries: number, maxKey: number, maxValue: number): Record<string, string> {
  if (value == null) return {};
  if (typeof value !== 'object' || Array.isArray(value)) throw new WebsiteImportError(`${label} is not valid.`);
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length > maxEntries) throw new WebsiteImportError(`${label} has too many entries.`);
  const result: Record<string, string> = {};
  for (const [key, entry] of entries) {
    if (key.length > maxKey || typeof entry !== 'string' || entry.length > maxValue || key === '__proto__') throw new WebsiteImportError(`${label} is not valid.`);
    result[key] = entry;
  }
  return result;
}
function stringList(value: unknown, label: string, max: number): string[] {
  if (value == null) return [];
  if (!Array.isArray(value) || value.length > max || value.some(entry => typeof entry !== 'string' || entry.length > 60)) throw new WebsiteImportError(`${label} is not valid.`);
  return [...new Set((value as string[]).map(entry => entry.trim().toUpperCase()))];
}

function prepare(input: WebsiteImportInput, workspace: Workspace) {
  const { db } = workspace;
  const actor = db.getCurrentUser();
  const csv = text(input.csv, 'The file', MAX_CSV_CHARS);
  const dateAd = text(input.orderDateAd, 'The order date', 10);
  const parsedDate = new Date(`${dateAd}T12:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateAd) || !Number.isFinite(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== dateAd) throw new WebsiteImportError('Choose the date these orders were placed.');
  if (dateAd > nepalDateOf(Date.now())) throw new WebsiteImportError('The order date cannot be in the future.');
  if (dateAd < '2020-01-01') throw new WebsiteImportError('The order date is too far back.');

  const options = db.getOrderOptions();
  const channels = activeOrderOptionNames(options, 'channels'), methods = activeOrderOptionNames(options, 'deliveryMethods');
  const platform = input.platform == null || input.platform === '' ? (channels.find(name => name === WEBSITE_CHANNEL) || '') : text(input.platform, 'The sales channel', 100);
  if (!platform || !channels.includes(platform)) throw new WebsiteImportError('Choose an active sales channel for these orders (Settings > Order options).');
  const deliveryMethod = input.deliveryMethod == null || input.deliveryMethod === '' ? (methods.find(name => name.toLowerCase() === 'daraz') || methods[0] || '') : text(input.deliveryMethod, 'The delivery method', 100);
  if (!deliveryMethod || !methods.includes(deliveryMethod)) throw new WebsiteImportError('Choose an active delivery method for these orders (Settings > Order options).');
  const assignedToId = input.assignedToId == null || input.assignedToId === '' ? actor.id : text(input.assignedToId, 'The responsible person', 120);

  const parsed = parseWebsiteCsv(csv);
  const productMap = stringMap(input.productMap, 'The product choices', 200, 240, 120);
  const phoneFixes = stringMap(input.phoneFixes, 'The phone fixes', 400, 60, 30);
  const products = db.getProducts(), combos = db.getCombos();
  const analysis = analyseWebsiteOrders(parsed, {
    products, combos, customers: db.getCustomers(), orders: [...(workspace.allOrders?.() || db.getOrders('ALL'))], dateAd, productMap, phoneFixes,
    canUseBrand: code => canAccessBrand(actor, code),
  });
  return { analysis, dateAd, platform, deliveryMethod, assignedToId, actor };
}

export function previewWebsiteOrders(input: WebsiteImportInput, workspace: Workspace) {
  const { analysis, dateAd, platform, deliveryMethod, assignedToId } = prepare(input, workspace);
  return { analysis, options: { dateAd, dateBs: bsLabel(dateAd), platform, deliveryMethod, assignedToId } };
}

const bsLabel = (dateAd: string) => { const bs = adToBs(new Date(`${dateAd}T12:00:00Z`)); return `${bs.monthName} ${bs.day}, ${bs.year}`; };
const slug = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);

function itemsOf(order: AnalysedOrder): OrderItem[] {
  return order.lines.map(line => {
    const match = line.match!;
    const catalogUnitPrice = Math.max(match.catalogPrice > 0 ? match.catalogPrice : line.unitPrice, line.unitPrice);
    return { productId: match.id, productName: match.name, brandCode: match.brandCode as Order['brandCode'], quantity: line.quantity, unitPrice: line.unitPrice,
      totalPrice: money(line.unitPrice * line.quantity), catalogUnitPrice,
      ...(line.unitPrice < catalogUnitPrice ? { discountAmount: money((catalogUnitPrice - line.unitPrice) * line.quantity) } : {}) };
  });
}

export async function saveWebsiteOrders(input: WebsiteImportInput, workspace: Workspace) {
  const { analysis, dateAd, platform, deliveryMethod, assignedToId } = prepare(input, workspace);
  const include = stringList(input.include, 'The selection', MAX_COMMIT_ORDERS);
  const confirm = new Set(stringList(input.confirm, 'The confirmations', MAX_COMMIT_ORDERS));
  if (!include.length) throw new WebsiteImportError('Select at least one order to import.');
  const byNumber = new Map(analysis.orders.map(order => [order.number, order]));
  const chosen: AnalysedOrder[] = [];
  for (const number of include) {
    const order = byNumber.get(number);
    if (!order) throw new WebsiteImportError(`${number} is not in this file.`);
    if (!order.selectable) throw new WebsiteImportError(`${number} cannot be imported: ${order.flags.find(flag => flag.level === 'block')?.text || 'it needs fixing first.'}`, 409);
    if (order.needsConfirm && !confirm.has(number)) throw new WebsiteImportError(`${number} looks like an order that already exists. Confirm it to import it anyway.`, 409);
    chosen.push(order);
  }
  const { db } = workspace;
  const dateBs = bsLabel(dateAd);
  const ids: { number: string; id: string; customer: AnalysedOrder['customer']['status'] }[] = [];
  for (const order of chosen) {
    const note = [`Website order ${order.number}, imported from the website shipping CSV.`, order.note ? `Delivery note: ${order.note}` : ''].filter(Boolean).join(' ').slice(0, 500);
    const saved = db.addOrder({
      id: `ord_web_${slug(order.number)}`, orderNumber: order.number, websiteOrderNumber: order.number, brandCode: order.brandCode as Order['brandCode'],
      orderDateAd: dateAd, orderDateBs: dateBs, platform, customerName: order.recipient, customerPhone: order.phone,
      province: order.province, district: order.district, address: order.address, deliveryMethod, assignedToId,
      paymentTerms: order.paymentTerms, orderType: 'NEW', items: itemsOf(order), totalAmount: order.total, status: 'PENDING', source: 'WEBSITE_CSV', notes: note,
    });
    ids.push({ number: order.number, id: saved.id, customer: order.customer.status });
  }
  const assigned = await workspace.commit() || {};
  return { created: ids.map(entry => ({ websiteNumber: entry.number, orderId: entry.id, orderNumber: assigned[entry.id] || byNumber.get(entry.number)!.number, customer: entry.customer === 'EXISTING' ? 'existing' : 'new' })), dateAd };
}

export type { WebsiteAnalysis };
