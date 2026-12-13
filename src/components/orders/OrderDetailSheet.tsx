'use client';

import React from 'react';
import Link from '@/components/common/AccessLink';
import { ExternalLink } from 'lucide-react';
import SlideOverPanel from '@/components/common/SlideOverPanel';
import Money from '@/components/common/Money';
import StatusBadge from '@/components/common/StatusBadge';
import PagedList from '@/components/common/PagedList';
import { bsLabel } from '@/components/common/DualDateField';
import { displayDocumentId } from '@/lib/document-ids';
import type { Order } from '@/lib/types';

const Row = ({ label, children }: { label: string; children?: React.ReactNode }) => children === undefined || children === null || children === '' ? null : (
  <div className="flex items-start justify-between gap-4 py-1.5 text-xs">
    <dt className="text-slate-500 shrink-0">{label}</dt>
    <dd className="text-slate-900 font-medium text-right break-words min-w-0">{children}</dd>
  </div>
);

const Section = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <section className="px-5 py-4 border-b border-slate-100 last:border-0">
    <h3 className="text-[11px] font-bold uppercase tracking-wide text-slate-500 mb-1.5">{title}</h3>
    {children}
  </section>
);

const dateText = (ad?: string) => ad ? `${ad}${bsLabel(ad) ? ` (${bsLabel(ad)})` : ''}` : undefined;

/**
 * Everything saved on an order, read-only, opened from a customer's order history so the details
 * can be checked without leaving the customer. Editing stays on the full order page.
 */
export default function OrderDetailSheet({ order, onClose }: { order: Order | null; onClose: () => void }) {
  if (!order) return null;
  const lines = order.items || [];
  const paid = lines.filter((item) => !item.isGift);
  const gifts = lines.filter((item) => item.isGift);
  const offers = order.appliedOffers || [];
  const history = [...(order.editHistory || [])].reverse();
  return (
    <SlideOverPanel isOpen onClose={onClose} width="lg" title={`Order ${displayDocumentId(order.orderNumber)}`}
      subtitle={`${order.brandCode} · ${order.orderDateAd}${order.orderTime ? ` ${order.orderTime}` : ''}`}
      footer={<Link href={`/orderflow/orders/${encodeURIComponent(order.id)}`} className="inline-flex items-center gap-1.5 text-xs font-bold text-blue-600 hover:text-blue-800 hover:underline">
        Open full order to edit or change status <ExternalLink className="h-3.5 w-3.5" /></Link>}>
      <div data-testid="order-detail-sheet">
        <Section title="Status">
          <div className="flex items-center gap-2 flex-wrap">
            <StatusBadge status={order.status} />
            {order.exchangeRequested || order.exchangeReturnId ? <span className="text-[11px] font-semibold text-purple-700 bg-purple-50 border border-purple-200 rounded-full px-2 py-0.5">Exchange</span> : null}
            <span className="text-[11px] text-slate-500">{order.orderType === 'REPEAT' ? 'Repeat order' : 'First order'}</span>
          </div>
          <dl className="mt-1">
            <Row label="Order date">{dateText(order.orderDateAd)}</Row>
            <Row label="Dispatched">{dateText(order.dispatchedDateAd)}</Row>
            <Row label="Delivered">{dateText(order.deliveredDateAd)}</Row>
            <Row label="Cancelled">{dateText(order.cancelledDateAd)}</Row>
          </dl>
        </Section>

        <Section title="Customer and delivery">
          <dl>
            <Row label="Customer">{order.customerName}</Row>
            <Row label="Phone">{order.customerPhone}</Row>
            <Row label="Alternate phone">{order.alternatePhone}</Row>
            <Row label="Address">{[order.address, order.district, order.province].filter(Boolean).join(', ')}</Row>
            <Row label="Logistics">{order.deliveryMethod}</Row>
            <Row label="Sales channel">{order.platform}</Row>
            <Row label="Payment">{order.paymentTerms}</Row>
            <Row label="Responsible">{order.assignedToName}</Row>
          </dl>
        </Section>

        <Section title={`Items (${paid.reduce((sum, item) => sum + item.quantity, 0)})`}>
          <ul className="divide-y divide-slate-100 text-xs">
            {paid.map((item, index) => (
              <li key={`${item.productId}-${index}`} className="py-2 flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <Link href={`/products/${item.productId || encodeURIComponent(item.productName)}`} className="font-semibold text-slate-900 hover:text-blue-600 hover:underline">{item.productName}</Link>
                  <p className="text-[11px] text-slate-500">{item.quantity} × <Money>{item.unitPrice.toLocaleString()}</Money>
                    {item.catalogUnitPrice && item.catalogUnitPrice !== item.unitPrice ? <> (MRP <Money>{item.catalogUnitPrice.toLocaleString()}</Money>)</> : null}</p>
                </div>
                <span className="font-semibold text-slate-900 shrink-0"><Money>{item.totalPrice.toLocaleString()}</Money></span>
              </li>
            ))}
            {gifts.map((item, index) => (
              <li key={`gift-${item.productId}-${index}`} className="py-2 flex items-center justify-between gap-3 text-slate-600">
                <span>{item.productName} × {item.quantity}</span>
                <span className="text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-full px-2 py-0.5">Free gift</span>
              </li>
            ))}
          </ul>
          <dl className="mt-2 border-t border-slate-200 pt-2">
            {offers.map((offer) => <Row key={`${offer.offerId}-${offer.campaignId}`} label={`Offer: ${offer.offerName}`}>{offer.amount ? <>− <Money>{offer.amount.toLocaleString()}</Money></> : offer.freeDelivery ? 'Free delivery' : 'Applied'}</Row>)}
            {order.customerDiscount ? <Row label={`Customer discount${order.customerDiscountReason ? ` (${order.customerDiscountReason})` : ''}`}>− <Money>{order.customerDiscount.toLocaleString()}</Money></Row> : null}
            <div className="flex items-center justify-between pt-1 text-sm font-bold text-slate-900"><dt>Total</dt><dd><Money>{order.totalAmount.toLocaleString()}</Money></dd></div>
          </dl>
        </Section>

        {order.deliveryProof ? (
          <Section title="Delivery">
            <dl>
              <Row label="Delivered by">{order.deliveryProof.deliveredBy}</Row>
              <Row label="Received by">{order.deliveryProof.recipientName}</Row>
              <Row label="Date">{dateText(order.deliveryProof.deliveryDateAd)}{order.deliveryProof.deliveryTime ? ` ${order.deliveryProof.deliveryTime}` : ''}</Row>
              <Row label="Note">{order.deliveryProof.notes}</Row>
            </dl>
          </Section>
        ) : null}

        {order.notes ? <Section title="Notes"><p className="text-xs text-slate-700 whitespace-pre-wrap break-words">{order.notes}</p></Section> : null}

        {history.length ? (
          <Section title={`Change history (${history.length})`}>
            <ul className="text-xs space-y-2">
              <PagedList items={history} label="changes" pageSize={5} asItem render={(page) => page.map((entry, index) => (
                <li key={`${entry.timestamp}-${index}`} className="rounded-lg bg-slate-50 border border-slate-100 p-2">
                  <p className="font-semibold text-slate-800">{entry.field ? `${entry.field}: ` : ''}{entry.field ? <><span className="text-slate-500 line-through">{entry.oldValue || '—'}</span> → {entry.newValue || '—'}</> : entry.note}</p>
                  <p className="text-[11px] text-slate-500 mt-0.5">{entry.changedBy} · {new Date(entry.timestamp).toLocaleString()}{entry.reason ? ` · ${entry.reason}` : ''}</p>
                </li>
              ))} />
            </ul>
          </Section>
        ) : null}
      </div>
    </SlideOverPanel>
  );
}
