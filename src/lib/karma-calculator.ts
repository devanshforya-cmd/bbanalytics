import { Customer, CustomerSegment, KarmaEvent } from './types';

export const KARMA_RULES = {
  STARTING_SCORE: 70,
  ORDER_PLACED: 2,
  ORDER_DELIVERED: 1,
  PREPAID_PAYMENT: 1,
  REVIEW_GIVEN: 3,
  POSITIVE_REVIEW_BONUS: 2,
  ACTUAL_RETURN: -3,
  DELIVERY_FAILURE: -5,
  ORDER_CANCELLATION: -5,
  COD_REFUSAL: -8,
  COMPLAINT_FILED: -2,
  FIVE_CLEAN_ORDERS_BONUS: 10,
};

export function calculateCustomerSegment(
  karmaScore: number,
  totalOrders: number,
  totalDelivered: number,
  totalReturns: number
): CustomerSegment {
  if (karmaScore < 20) return 'BLACKLISTED';
  if (karmaScore < 40) return 'AT_RISK';
  if (totalDelivered >= 10 && karmaScore >= 85 && totalReturns === 0) return 'VIP';
  if (totalOrders >= 5 && karmaScore >= 75) return 'LOYAL';
  if (totalOrders >= 2 && karmaScore >= 55) return 'REGULAR';
  return 'NEW';
}

export function evaluateCustomerFlags(
  totalReturns: number,
  totalDeliveryFailures: number,
  totalCancellations: number
): string[] {
  const flags: string[] = [];
  if (totalReturns >= 3) {
    flags.push('Serial Returner');
  }
  if (totalDeliveryFailures >= 2) {
    flags.push('Non-Receiver');
  }
  if (totalCancellations >= 3) {
    flags.push('Order Canceller');
  }
  return flags;
}

export function applyKarmaEvent(
  customer: Customer,
  eventType: string,
  pointsDelta: number,
  notes?: string
): { updatedCustomer: Customer; event: KarmaEvent } {
  const newScore = Math.max(0, Math.min(100, customer.karmaScore + pointsDelta));
  const newSegment = calculateCustomerSegment(
    newScore,
    customer.totalOrders,
    customer.totalDelivered,
    customer.totalReturns
  );
  const newFlags = evaluateCustomerFlags(
    customer.totalReturns,
    customer.totalDeliveryFailures,
    customer.totalCancellations
  );

  const updatedCustomer: Customer = {
    ...customer,
    karmaScore: newScore,
    segment: newSegment,
    activeFlags: newFlags,
  };

  const event: KarmaEvent = {
    id: `ke_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
    customerPhone: customer.phone,
    eventType,
    points: pointsDelta,
    balanceAfter: newScore,
    notes,
    createdAt: new Date().toISOString(),
  };

  return { updatedCustomer, event };
}

/**
 * Undo what a deleted order did to its customer: the order count is recounted elsewhere, so this
 * takes back the karma it earned (or the penalty it cost) and the delivered / cancelled counts.
 * Mirrors addOrder and setOrderStatus, so deleting an order leaves the customer as if it never existed.
 */
export function reverseDeletedOrder(
  customer: Customer,
  order: { orderNumber?: string; status?: string; exchangeReturnId?: string; exchangeRequested?: boolean }
): Customer {
  const ref = `Order #${order.orderNumber || ''}`.trim();
  let next = customer;
  if (order.status === 'DELIVERED') {
    next = { ...next, totalDelivered: Math.max(0, (next.totalDelivered || 0) - 1) };
    next = applyKarmaEvent(next, 'CORRECTION', -KARMA_RULES.ORDER_DELIVERED, `Order deleted, delivery undone: ${ref}`).updatedCustomer;
  }
  if (order.status === 'CANCELLED') {
    next = { ...next, totalCancellations: Math.max(0, (next.totalCancellations || 0) - 1) };
    next = applyKarmaEvent(next, 'CORRECTION', -KARMA_RULES.ORDER_CANCELLATION, `Order deleted, cancellation undone: ${ref}`).updatedCustomer;
  }
  // A replacement for an exchange never earned order karma, so there is nothing to take back.
  if (!order.exchangeReturnId && !order.exchangeRequested) {
    next = applyKarmaEvent(next, 'CORRECTION', -KARMA_RULES.ORDER_PLACED, `Order deleted: ${ref}`).updatedCustomer;
  }
  return next;
}
