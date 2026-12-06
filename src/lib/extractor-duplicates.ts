import type { Order } from './types';
import { normalizePhoneNumber } from './auth-utils';

/** One message from the extractor that would become a new order. */
export interface DuplicateCandidate {
  index: number;
  clientId: string;
  phone: string;
  dateAd: string;
  brandCode: string;
  items: { productId: string; quantity: number }[];
  /** The person already said "create it anyway", so it is not checked again. */
  confirmed?: boolean;
}

/** An order that already exists (or comes earlier in the same batch) for the same customer, day, brand and items. */
export interface DuplicateHit {
  index: number;
  clientId: string;
  orderId: string;
  orderNumber: string;
  orderDateAd: string;
  status: string;
  totalAmount: number;
  items: string;
  /** True when the match is another message in the batch being saved, not an order already saved. */
  sameBatch: boolean;
}

export const DUPLICATE_ORDER_CODE = 'DUPLICATE_ORDER';

const itemsKey = (items: { productId: string; quantity: number }[]) => items.map(item => `${item.productId}x${item.quantity}`).sort().join('|');
const describe = (items: { productName?: string; productId: string; quantity: number }[]) => items.map(item => `${item.quantity}× ${item.productName || item.productId}`).join(', ');

/**
 * Finds extractor messages that look like an order already pushed: same customer phone, same brand, same order
 * date and the same products and quantities. Cancelled orders do not count (the order can be made again), and
 * neither do marketing sends or exchange replacements. Gifts added by offers are ignored on saved orders.
 * A message never matches the order it already created (a retry after a dropped connection).
 */
export function findDuplicateOrders(candidates: DuplicateCandidate[], existing: Order[]): DuplicateHit[] {
  const hits: DuplicateHit[] = [];
  const saved = existing.filter(order => order.status !== 'CANCELLED' && !order.isMarketing && !order.exchangeRequested && !order.exchangeReturnId);
  for (const [position, candidate] of candidates.entries()) {
    if (candidate.confirmed || !candidate.items.length) continue;
    const key = itemsKey(candidate.items);
    const phone = normalizePhoneNumber(candidate.phone);
    const selfId = `ord_${candidate.clientId}`;
    const found = saved.find(order => order.id !== selfId && normalizePhoneNumber(order.customerPhone) === phone && order.brandCode === candidate.brandCode
      && order.orderDateAd === candidate.dateAd && itemsKey(order.items.filter(item => !item.isGift)) === key);
    if (found) {
      hits.push({ index: candidate.index, clientId: candidate.clientId, orderId: found.id, orderNumber: found.orderNumber, orderDateAd: found.orderDateAd, status: found.status,
        totalAmount: found.totalAmount, items: describe(found.items.filter(item => !item.isGift)), sameBatch: false });
      continue;
    }
    const earlier = candidates.slice(0, position).find(other => normalizePhoneNumber(other.phone) === phone && other.brandCode === candidate.brandCode && other.dateAd === candidate.dateAd && itemsKey(other.items) === key);
    if (earlier) hits.push({ index: candidate.index, clientId: candidate.clientId, orderId: `ord_${earlier.clientId}`, orderNumber: `message ${earlier.index + 1} in this batch`, orderDateAd: candidate.dateAd, status: 'PENDING', totalAmount: 0, items: describe(candidate.items), sameBatch: true });
  }
  return hits;
}
