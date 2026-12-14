import { supabaseAdmin } from './supabase-server';
import { applyKarmaEvent, KARMA_RULES } from '../karma-calculator';
import { phoneDigits } from '../customer-lookup';
import { deliveredByTimer, isDueForAutoDelivery } from '../order-auto-flow';
import type { Customer } from '../types';

type Row = { id: string; data: Record<string, any>; version: number };

/** What the customer's profile gains when an order is delivered: the same count and karma as marking it Delivered by hand. */
export function customerAfterDelivery(customer: Record<string, any>, orderNumber: string): Record<string, any> {
  const next = { ...customer, totalDelivered: (Number(customer.totalDelivered) || 0) + 1 } as unknown as Customer;
  return applyKarmaEvent(next, 'ORDER_DELIVERED', KARMA_RULES.ORDER_DELIVERED, `Delivered: Order #${orderNumber}`).updatedCustomer as unknown as Record<string, any>;
}

const MIN_GAP_MS = 60_000;
/** Orders settled per run, so a large backlog is cleared a batch a minute and no single request is held up for long. */
export const SETTLE_BATCH = 40;
let lastRun = 0;
let running: Promise<number> | null = null;

/**
 * Marks every online order whose 24-hour timer has run out as Delivered. Safe to call often: it looks at
 * the database at most once a minute per server, only touches orders still Dispatched with a timer, and
 * each order is saved against the version that was read, so two servers never settle the same order twice.
 */
export function settleDueDeliveries(nowMs: number = Date.now()): Promise<number> {
  if (running) return running;
  if (nowMs - lastRun < MIN_GAP_MS) return Promise.resolve(0);
  lastRun = nowMs;
  running = settleWith(supabaseAdmin, nowMs).catch((error) => { console.error('[Orders] Automatic delivery failed:', error instanceof Error ? error.message : 'unknown'); return 0; }).finally(() => { running = null; });
  return running;
}

/** The database steps, with the client passed in so they can be run against a stand-in. */
export async function settleWith(supabaseAdmin: typeof import('./supabase-server').supabaseAdmin, nowMs: number): Promise<number> {
  const due = await supabaseAdmin.from('workspace_records').select('id,data,version').eq('collection', 'orders').eq('data->>status', 'DISPATCHED')
    .not('data->>autoDeliverAt', 'is', null).lte('data->>autoDeliverAt', new Date(nowMs).toISOString()).limit(SETTLE_BATCH);
  if (due.error) throw due.error;
  const rows = ((due.data || []) as Row[]).filter((row) => isDueForAutoDelivery(row.data, nowMs));
  if (!rows.length) return 0;

  let customers: { id: string; data: Record<string, any>; version: number }[] | null = null;
  let settled = 0;
  for (const row of rows) {
    const next = deliveredByTimer(row.data, nowMs);
    const saved = await supabaseAdmin.from('workspace_records').update({ data: next, version: row.version + 1, last_mutation_id: `auto_deliver_${row.id}`, updated_at: new Date(nowMs).toISOString() })
      .eq('collection', 'orders').eq('id', row.id).eq('version', row.version).select('id');
    if (saved.error) { console.error('[Orders] Could not mark an order delivered:', saved.error.code); continue; }
    if (!saved.data?.length) continue; // someone else changed or settled it first
    settled += 1;

    // The customer's delivered count and karma follow, as they do for a hand-marked delivery.
    const digits = phoneDigits(String(row.data.customerPhone || ''));
    if (!digits || row.data.isMarketing) continue;
    if (!customers) {
      customers = [];
      for (let offset = 0; ; offset += 1000) {
        const page = await supabaseAdmin.from('workspace_records').select('id,data,version').eq('collection', 'customers').order('id').range(offset, offset + 999);
        if (page.error) { customers = []; break; }
        customers.push(...((page.data || []) as { id: string; data: Record<string, any>; version: number }[]));
        if (!page.data || page.data.length < 1000) break;
      }
    }
    const customer = customers.find((entry) => phoneDigits(String(entry.data.phone || '')) === digits);
    if (!customer) continue;
    const updated = customerAfterDelivery(customer.data, String(row.data.orderNumber || row.id));
    const result = await supabaseAdmin.from('workspace_records').update({ data: updated, version: customer.version + 1, last_mutation_id: `auto_deliver_customer_${row.id}`, updated_at: new Date(nowMs).toISOString() })
      .eq('collection', 'customers').eq('id', customer.id).eq('version', customer.version).select('id,data,version');
    if (result.error) console.error('[Orders] Customer count could not be updated:', result.error.code);
    else if (result.data?.[0]) { customer.data = result.data[0].data; customer.version = result.data[0].version; }
    else { const fresh = await supabaseAdmin.from('workspace_records').select('id,data,version').eq('collection', 'customers').eq('id', customer.id).maybeSingle();
      if (fresh.data) { customer.data = fresh.data.data; customer.version = fresh.data.version;
        const retry = await supabaseAdmin.from('workspace_records').update({ data: customerAfterDelivery(customer.data, String(row.data.orderNumber || row.id)), version: customer.version + 1, last_mutation_id: `auto_deliver_customer_${row.id}`, updated_at: new Date(nowMs).toISOString() })
          .eq('collection', 'customers').eq('id', customer.id).eq('version', customer.version).select('id,data,version');
        if (retry.data?.[0]) { customer.data = retry.data[0].data; customer.version = retry.data[0].version; } } }
  }
  return settled;
}
