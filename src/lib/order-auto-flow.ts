/**
 * Online (D2C) orders run themselves: an order starts as Dispatched the moment it is entered, and 24
 * hours later it becomes Delivered, so returns and exchanges can be logged without anyone marking each
 * order by hand. A person changing the status at any point takes over and stops the timer.
 */
export const AUTO_DELIVER_HOURS = 24;

type OrderShape = {
  status?: string;
  exchangeRequested?: boolean;
  exchangeReturnId?: string;
  exchangeOfOrderId?: string;
  autoDeliverAt?: string;
};

/** Nepal (UTC+5:45) calendar date of a moment, as YYYY-MM-DD. */
export function nepalDateOf(value: number | string | Date): string {
  return new Date(new Date(value).getTime() + (5 * 60 + 45) * 60000).toISOString().slice(0, 10);
}

/**
 * Does a newly entered order run on the 24-hour timer? Every new order that is Pending or already Dispatched
 * (the entry screens send it as Dispatched), except the ones that are not a normal sale: a replacement sent
 * for an exchange, or an "exchange:" message waiting for its return. Those keep following the exchange steps
 * by hand. An order entered with any other status (Delivered, Cancelled…) keeps it.
 */
export function startsDispatched(order: OrderShape): boolean {
  return (!order.status || order.status === 'PENDING' || order.status === 'DISPATCHED') && !order.exchangeRequested && !order.exchangeReturnId && !order.exchangeOfOrderId;
}

/**
 * Can an "order added" or "order changed" message still change this order? Pending ones, and ones that
 * started Dispatched by themselves and are still inside their 24 hours (nothing has left the shelf yet).
 */
export function canStillBeAmended(order: OrderShape): boolean {
  return order.status === 'PENDING' || (order.status === 'DISPATCHED' && typeof order.autoDeliverAt === 'string' && order.autoDeliverAt !== '');
}

/** When a new order becomes Delivered by itself. */
export function autoDeliverTimeFor(nowMs: number): string {
  return new Date(nowMs + AUTO_DELIVER_HOURS * 3600 * 1000).toISOString();
}

/** Is this order still waiting on its timer, and has the timer run out? */
export function isDueForAutoDelivery(order: OrderShape, nowMs: number): boolean {
  if (order.status !== 'DISPATCHED' || typeof order.autoDeliverAt !== 'string') return false;
  const due = Date.parse(order.autoDeliverAt);
  return Number.isFinite(due) && due <= nowMs;
}

/** The order as the server saves it when its timer runs out. */
export function deliveredByTimer<T extends OrderShape & { dispatchedDateAd?: string; deliveredDateAd?: string; editHistory?: unknown[]; autoDelivered?: boolean }>(order: T, nowMs: number): T {
  const due = Date.parse(order.autoDeliverAt || '');
  const when = Number.isFinite(due) ? due : nowMs;
  const history = Array.isArray(order.editHistory) ? order.editHistory : [];
  const entry = {
    timestamp: new Date(nowMs).toISOString(), changedBy: 'System (automatic)', field: 'status', oldValue: 'DISPATCHED', newValue: 'DELIVERED',
    reason: `Marked Delivered automatically ${AUTO_DELIVER_HOURS} hours after the order came in`,
  };
  const next = { ...order, status: 'DELIVERED', deliveredDateAd: nepalDateOf(when), autoDelivered: true, editHistory: [entry, ...history].slice(0, 300) } as T;
  delete next.autoDeliverAt;
  if (!next.dispatchedDateAd) next.dispatchedDateAd = nepalDateOf(when);
  return next;
}
