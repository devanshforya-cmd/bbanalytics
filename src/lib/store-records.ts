/**
 * Which field records belong to a store. A record saved with a store id belongs only to that
 * store; matching by name is kept for older records saved without one, since two stores can
 * share a name (chain branches, same-named shops in different areas).
 */
export function belongsToStore(record: { entityId?: string; storeName?: string }, store: { id: string; name: string }): boolean {
  if (record.entityId) return record.entityId === store.id;
  return !!record.storeName && record.storeName.trim().toLowerCase() === store.name.trim().toLowerCase();
}

/** Typical days between a store's orders (median gap), or null with fewer than two order days. */
export function orderCadenceDays(dates: string[]): number | null {
  const days = [...new Set(dates.map((date) => (date || '').slice(0, 10)).filter((date) => /^\d{4}-\d{2}-\d{2}$/.test(date)))].sort();
  if (days.length < 2) return null;
  const gaps: number[] = [];
  for (let i = 1; i < days.length; i += 1) gaps.push(Math.round((Date.parse(`${days[i]}T00:00:00Z`) - Date.parse(`${days[i - 1]}T00:00:00Z`)) / 86400000));
  gaps.sort((a, b) => a - b);
  const middle = Math.floor(gaps.length / 2);
  const median = gaps.length % 2 ? gaps[middle] : (gaps[middle - 1] + gaps[middle]) / 2;
  return Math.max(1, Math.round(median));
}

export interface ShelfForecastRow {
  productId: string;
  productName: string;
  brandCode: string;
  shelfQty: number;
  countedOn: string;
  /** Units a day, from the last two counts and what the store ordered between them; null until there are two counts. */
  perDay: number | null;
  daysLeft: number | null;
  status: 'OUT' | 'CRITICAL' | 'LOW' | 'OK' | 'UNKNOWN';
}

/**
 * How fast each product leaves this store's shelf: between the last two counts that include it,
 * units sold = earlier count + units ordered in between − later count.
 */
export function shelfForecast(
  counts: { dateAd: string; createdAt: string; items: { productId: string; productName: string; brandCode: string; shelfQty: number; restockedQty?: number; damagedQty?: number }[] }[],
  orders: { status: string; orderDateAd: string; items: { productId: string; totalUnits: number }[] }[],
): ShelfForecastRow[] {
  const sorted = [...counts].sort((a, b) => (a.dateAd || a.createdAt).localeCompare(b.dateAd || b.createdAt));
  const productIds = new Set(sorted.flatMap((count) => count.items.map((item) => item.productId)));
  const rows: ShelfForecastRow[] = [];
  for (const productId of productIds) {
    const seen = sorted.filter((count) => count.items.some((item) => item.productId === productId));
    const last = seen[seen.length - 1];
    const lastItem = last.items.find((item) => item.productId === productId)!;
    const prev = seen.length > 1 ? seen[seen.length - 2] : null;
    let perDay: number | null = null;
    if (prev) {
      const prevItem = prev.items.find((item) => item.productId === productId)!;
      const from = (prev.dateAd || prev.createdAt).slice(0, 10), to = (last.dateAd || last.createdAt).slice(0, 10);
      const days = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);
      if (days > 0) {
        const ordered = orders
          .filter((order) => order.status !== 'CANCELLED' && order.orderDateAd > from && order.orderDateAd <= to)
          .reduce((sum, order) => sum + order.items.filter((item) => item.productId === productId).reduce((acc, item) => acc + (item.totalUnits || 0), 0), 0);
        const sold = (prevItem.shelfQty || 0) + ordered - (lastItem.shelfQty || 0) - (lastItem.damagedQty || 0);
        perDay = Math.max(0, Math.round((sold / days) * 10) / 10);
      }
    }
    const shelfQty = lastItem.shelfQty || 0;
    const daysLeft = perDay && perDay > 0 ? Math.round((shelfQty / perDay) * 10) / 10 : null;
    const status: ShelfForecastRow['status'] = shelfQty === 0 ? 'OUT' : daysLeft === null ? 'UNKNOWN' : daysLeft <= 3 ? 'CRITICAL' : daysLeft <= 10 ? 'LOW' : 'OK';
    rows.push({ productId, productName: lastItem.productName, brandCode: lastItem.brandCode, shelfQty, countedOn: (last.dateAd || last.createdAt).slice(0, 10), perDay, daysLeft, status });
  }
  const rank = { OUT: 0, CRITICAL: 1, LOW: 2, UNKNOWN: 3, OK: 4 } as const;
  return rows.sort((a, b) => rank[a.status] - rank[b.status] || (a.daysLeft ?? 999) - (b.daysLeft ?? 999));
}

/** A dispatch belongs to a store when it was sent to it: by store id, else by the store's name for older ones. */
export function dispatchBelongsToStore(dispatch: { storeId?: string; branchId?: string; distributorId?: string; entityType?: string; storeName?: string; branchName?: string; distributorName?: string }, store: { id: string; name: string }): boolean {
  const id = dispatch.storeId || dispatch.branchId || (dispatch.entityType === 'DISTRIBUTOR' || !dispatch.entityType ? dispatch.distributorId : undefined);
  if (id) return id === store.id;
  const name = (dispatch.storeName || dispatch.branchName || dispatch.distributorName || '').trim().toLowerCase();
  return !!name && name === store.name.trim().toLowerCase();
}

type DispatchLike = {
  id: string; dispatchNumber?: string; status?: string; orderId?: string; storeId?: string; storeName?: string; entityType?: string;
  distributorId: string; distributorName: string; branchId?: string; branchName?: string; orderDateAd?: string; dispatchDateAd: string; dispatchDateBs: string;
  totalAmount?: number; paymentTerms?: string; notes?: string; documentUrl?: string; documentUrls?: string[]; createdBy: string; createdAt: string;
  items: { productId: string; productName: string; brandCode: string; quantity: number; quantityPcs?: number; unitPrice?: number; unitsPerCarton?: number }[];
};

/**
 * Orders made straight in Orders & dispatch have no store order behind them. Shown as one on the
 * store page so the store's order history, counts and stock forecast include them.
 */
export function dispatchAsStoreOrder<T extends DispatchLike>(d: T) {
  const items = (d.items || []).map((it) => {
    const units = it.quantityPcs ?? it.quantity ?? 0;
    const per = it.unitsPerCarton || 0;
    const price = it.unitPrice || 0;
    return { productId: it.productId, productName: it.productName, brandCode: it.brandCode, cases: per ? Math.round((units / per) * 10) / 10 : 0, unitsPerCase: per, totalUnits: units, unitPrice: price, totalAmount: Math.round(units * price) };
  });
  const status = d.status === 'CANCELLED' ? 'CANCELLED' : d.status === 'DELIVERED' ? 'DELIVERED' : d.status === 'DISPATCHED' || !d.status ? 'DISPATCHED' : 'PENDING_DISPATCH';
  return {
    id: `dispatch:${d.id}`, orderNumber: d.dispatchNumber || 'Awaiting ID', officerId: d.createdBy, officerName: d.createdBy,
    entityType: (d.entityType || 'DISTRIBUTOR') as 'BRANCH' | 'RETAILER', entityId: d.storeId || d.branchId || d.distributorId,
    storeName: d.storeName || d.branchName || d.distributorName, contactName: '', contactPhone: '',
    orderDateAd: d.orderDateAd || d.dispatchDateAd || d.createdAt.slice(0, 10), orderDateBs: d.dispatchDateBs || '',
    items, totalAmount: d.totalAmount ?? items.reduce((s, it) => s + it.totalAmount, 0), totalUnits: items.reduce((s, it) => s + it.totalUnits, 0),
    status: status as 'PENDING_DISPATCH' | 'DISPATCHED' | 'DELIVERED' | 'CANCELLED', distributorId: d.distributorId, distributorName: d.distributorName,
    paymentTerms: d.paymentTerms, notes: d.notes, dispatchId: d.id, dispatchNumber: d.dispatchNumber, createdAt: d.createdAt,
  };
}

/** A store's orders: its store orders plus dispatches made for it without one, newest first. */
export function storeOrdersWithDispatches<O extends { id: string; dispatchId?: string; orderDateAd: string; createdAt: string }, D extends DispatchLike>(orders: O[], dispatches: D[], belongs: (d: D) => boolean): (O | ReturnType<typeof dispatchAsStoreOrder<D>>)[] {
  const orderIds = new Set(orders.map((o) => o.id));
  const linked = new Set(orders.map((o) => o.dispatchId).filter(Boolean));
  const direct = dispatches.filter((d) => belongs(d) && !(d.orderId && orderIds.has(d.orderId)) && !linked.has(d.id)).map(dispatchAsStoreOrder);
  return [...orders, ...direct].sort((a, b) => (b.orderDateAd || b.createdAt).localeCompare(a.orderDateAd || a.createdAt) || b.createdAt.localeCompare(a.createdAt));
}
