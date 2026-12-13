import type { Brand, Dispatch, Product } from './types';
import { productLabel, subBrandName } from './sub-brands';
import { destinationName, dispatchStatus, statusLabel } from './dispatch-flow';
import { adToBs } from './nepali-calendar';

/** One product line on the challan, already worded for the page and the PDF. */
export interface ChallanRow {
  no: number;
  name: string;
  detail: string;
  /** "—" when the carton size is not known. */
  cartons: string;
  loose: string;
  units: string;
  rate: string;
  amount: string;
}

/** Everything the challan shows, as plain text, so the screen, the print and the PDF can never disagree. */
export interface ChallanModel {
  dispatchNumber: string;
  storeOrder: string;
  to: string;
  toBranchOf: string;
  address: string;
  contact: string;
  details: { label: string; value: string }[];
  withMoney: boolean;
  rows: ChallanRow[];
  totalLabel: string;
  totalUnits: string;
  totalValue: string;
  note: string;
  fileName: string;
}

interface StoreLike { address?: string; contactName?: string; contactPhone?: string }

/** A file name that is safe on phones, Windows and WhatsApp. */
export function challanFileName(dispatchNumber: string | undefined, to: string): string {
  const clean = (text: string) => text.normalize('NFKD').replace(/[^\w\s.-]/g, '').trim().replace(/\s+/g, '-').slice(0, 40);
  const parts = [clean(dispatchNumber || ''), clean(to)].filter(Boolean);
  return `Challan-${parts.join('-') || 'order'}.pdf`;
}

export function buildChallanModel(input: {
  dispatch: Dispatch;
  products: Product[];
  brands: Brand[];
  store?: StoreLike | null;
  withMoney: boolean;
  today?: string;
}): ChallanModel {
  const { dispatch, products, brands, store, withMoney } = input;
  const lines = dispatch.items.map((item) => {
    const product = products.find((p) => p.id === item.productId);
    const size = item.unitsPerCarton || product?.caseSize || 0;
    return { item, product, size, cartons: size ? Math.floor(item.quantity / size) : 0, loose: size ? item.quantity % size : item.quantity };
  }).sort((a, b) => (a.item.brandCode + productLabel(a.product, a.item.productName)).localeCompare(b.item.brandCode + productLabel(b.product, b.item.productName)));

  const units = dispatch.items.reduce((sum, item) => sum + item.quantity, 0);
  const value = dispatch.items.reduce((sum, item) => sum + item.quantity * (item.unitPrice || 0), 0);
  const today = input.today || new Date().toISOString().slice(0, 10);
  const day = dispatch.dispatchDateAd || dispatch.orderDateAd || dispatch.createdAt?.slice(0, 10) || today;
  const to = destinationName(dispatch);

  const details: { label: string; value: string }[] = [
    { label: 'Date', value: `${day} (${adToBs(`${day}T12:00:00`).formatted})` },
    { label: 'Status', value: statusLabel(dispatchStatus(dispatch)) },
    { label: 'Delivered by', value: dispatch.fulfilledBy === 'DISTRIBUTOR' ? dispatch.fulfillerName || 'Distributor' : 'Brand Bucket warehouse' },
  ];
  if (dispatch.paymentTerms) details.push({ label: 'Payment', value: `${dispatch.paymentTerms}${dispatch.paymentDueDateAd ? `, due ${dispatch.paymentDueDateAd}` : ''}` });

  return {
    dispatchNumber: dispatch.dispatchNumber || '—',
    storeOrder: dispatch.orderNumber || '',
    to,
    toBranchOf: dispatch.branchName && dispatch.distributorName !== dispatch.branchName ? dispatch.distributorName : '',
    address: store?.address || '',
    contact: [store?.contactName, store?.contactPhone].filter(Boolean).join(', '),
    details,
    withMoney,
    rows: lines.map(({ item, product, size, cartons, loose }, index) => ({
      no: index + 1,
      name: productLabel(product, item.productName),
      detail: [product?.alias ? item.productName : '', product?.sku, subBrandName(brands, item.subBrandId || product?.subBrandId), size ? `${size}/carton` : ''].filter(Boolean).join(' · '),
      cartons: size ? String(cartons) : '—',
      loose: String(loose),
      units: String(item.quantity),
      rate: item.unitPrice ? item.unitPrice.toLocaleString() : '',
      amount: item.unitPrice ? (item.unitPrice * item.quantity).toLocaleString() : '',
    })),
    totalLabel: `Total (${dispatch.items.length} ${dispatch.items.length === 1 ? 'product' : 'products'})`,
    totalUnits: units.toLocaleString(),
    totalValue: value ? `NPR ${value.toLocaleString()}` : '',
    note: dispatch.notes || '',
    fileName: challanFileName(dispatch.dispatchNumber, to),
  };
}
