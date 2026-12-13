'use client';

import NumberInput from '@/components/common/NumberInput';
import PagedList from '@/components/common/PagedList';
import Portal from '@/components/common/Portal';
import Money from '@/components/common/Money';
import SearchSelect from '@/components/common/SearchSelect';
import { productLabel } from '@/lib/sub-brands';
import ProgressRing, { ButtonRing } from '@/components/common/ProgressRing';
import InfoTip from '@/components/common/InfoTip';
import React, { useState, useEffect, useMemo } from 'react';
import Link from '@/components/common/AccessLink';
import { isSellableCombo } from '@/lib/product-catalog';
import { db } from '@/lib/db/db-service';
import NepalLocationFields from '@/components/common/NepalLocationFields';
import { canPerform, d2cAssignees } from '@/lib/permissions';
import { canDownload } from '@/lib/download-access';
import { useOrderOptions } from '@/hooks/useOrderOptions';
import { extractorCSV, followUpDates } from '@/lib/extractor-export';
import { downloadCSV } from '@/lib/csv';
import { activeOrderOptionNames, assertActiveOrderOption } from '@/lib/order-options';
import {
  extractOrdersDynamically,
  validateExtractedOrder,
  extractedOrderTotal,
  extractedDiscount,
  splitMessageBlocks,
  ExtractedOrderResult,
  ExtractedProductItem,
  Confidence,
  extractSingleOrder,
} from '@/lib/whatsapp-extractor';
import { getTodayAd } from '@/lib/nepali-calendar';
import type { BrandCode, Order } from '@/lib/types';
import { findAddOnTarget, findChangeTarget, itemSummary, type ExtractedEntryKind } from '@/lib/order-merge';
import { priceTrail } from '@/lib/order-pricing';
import { offerUsageFrom } from '@/lib/offers';
import { phoneDigits } from '@/lib/customer-lookup';
import { DUPLICATE_ORDER_CODE, type DuplicateHit } from '@/lib/extractor-duplicates';

const DISCOUNT_REASONS = ['Loyal customer', 'Bulk order', 'Compensation', 'Friend or influencer', 'Staff', 'Other'];
import { displayDocumentId } from '@/lib/document-ids';
import Breadcrumbs from '@/components/common/Breadcrumbs';
import { toast } from '@/components/common/Toast';
import {
  ScanText,
  Pencil,
  CheckCircle,
  AlertCircle,
  XCircle,
  Trash2,
  ExternalLink,
  Plus,
  Minus,
  ArrowRight,
  RefreshCw,
  Clock,
  UserCheck,
  ShoppingBag,
  Check,
  X,
  Calendar,
  Layers,
  ChevronDown,
  ChevronUp,
  HelpCircle,
  AlertTriangle,
  Info,
} from 'lucide-react';
import PageGuard from '@/components/common/PageGuard';
import EmptyState from '@/components/common/EmptyState';
import { useSubmitGuard } from '@/hooks/useSubmitGuard';

export interface ExtractionHistoryItem {
  id: string;
  timestamp: string;
  customerName: string;
  customerPhone: string;
  brandCode: BrandCode;
  productSummary: string;
  totalAmount: number;
  status: 'PUSHED' | 'DISCARDED';
  orderNumber?: string;
  rawText?: string;
}

const BRAND_COLORS: Record<string, { bg: string; text: string; border: string }> = {
  ALL: { bg: 'bg-blue-50', text: 'text-blue-700', border: 'border-blue-200' },
};

export default function ExtractorPage() {
  const orderOptions = useOrderOptions();
  const channels = activeOrderOptionNames(orderOptions, 'channels');
  const deliveryMethods = activeOrderOptionNames(orderOptions, 'deliveryMethods');
  const sourceChannel = channels.find(channel => channel.toLowerCase() === 'instagram') || '';
  const { isSubmitting, guardedSubmit } = useSubmitGuard();
  const [chatText, setChatText] = useState('');
  const [extractedOrders, setExtractedOrders] = useState<ExtractedOrderResult[]>([]);
  const [selectedOrderIds, setSelectedOrderIds] = useState<Set<string>>(new Set());

  // Date controls (Fix 67h)
  const [dateMode, setDateMode] = useState<'AUTO' | 'OVERRIDE'>('AUTO');
  const [overrideDateAd, setOverrideDateAd] = useState(getTodayAd());

  // Template toggle (Fix 67i)
  const [showTemplate, setShowTemplate] = useState(false);

  const [catalogRevision, setCatalogRevision] = useState(0);
  const catalogStatus = useMemo(() => ({ brands: db.getBrands('ACTIVE').length }), [catalogRevision]);

  const [activeCatalogProducts, setActiveCatalogProducts] = useState(db.getProducts().filter((p) => p.active !== false));
  const [activeCatalogCombos, setActiveCatalogCombos] = useState(db.getCombos().filter(combo => isSellableCombo(combo, db.getProducts())));
  // Typed search for adding a line: product short name, full name, SKU or brand.
  const addOptions = useMemo(() => {
    const brandName = (code: string) => db.getBrands('ALL').find((b) => b.code === code)?.name || code;
    return [
      ...activeCatalogProducts.map((p) => ({ value: `product:${p.id}`, label: productLabel(p), hint: [brandName(p.brandCode), p.name !== productLabel(p) ? p.name : '', p.sku, `Rs. ${(p.mrp || 0).toLocaleString()}`].filter(Boolean).join(' · '), group: 'Products' })),
      ...activeCatalogCombos.map((c) => ({ value: `combo:${c.id}`, label: c.name, hint: [brandName(c.brandCode), `Rs. ${(c.comboPrice || c.comboMrp || 0).toLocaleString()}`].join(' · '), group: 'Combos' })),
    ];
  }, [activeCatalogProducts, activeCatalogCombos]);

  // Push confirmation modal
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [pushMode, setPushMode] = useState<'ALL' | 'SELECTED'>('ALL');
  const [pushedSummary, setPushedSummary] = useState<{ count: number; orderNumbers: string[] } | null>(null);
  // Messages that look like orders already pushed: the person decides to skip them or create them again.
  const [duplicatePrompt, setDuplicatePrompt] = useState<{ orders: ExtractedOrderResult[]; hits: DuplicateHit[] } | null>(null);

  // Extraction History
  const currentUser = db.getCurrentUser();
  const canCreateOrders = canPerform(currentUser, 'orderflow', 'CREATE');
  const historyKey = `bb_wa_extraction_history_v3:${currentUser.id}`;
  const [history, setHistory] = useState<ExtractionHistoryItem[]>([]);

  useEffect(() => {
    const refreshCatalog = () => {
      const products = db.getProducts().filter(product => product.active !== false);
      setActiveCatalogProducts(products); setActiveCatalogCombos(db.getCombos().filter(combo => isSellableCombo(combo, products)));
      setCatalogRevision(value => value + 1);
    };
    refreshCatalog(); window.addEventListener('bb-db-updated', refreshCatalog);
    void db.syncWithSupabase().catch(() => {});
    try {
      setHistory([]);
      const saved = currentUser.id ? localStorage.getItem(historyKey) : null;
      if (saved) { const parsed = JSON.parse(saved); if (Array.isArray(parsed)) setHistory(parsed); }
    } catch { /* Ignore malformed local history. */ }
    return () => window.removeEventListener('bb-db-updated', refreshCatalog);
  }, [currentUser.id, historyKey]);

  const saveHistory = (items: ExtractionHistoryItem[]) => {
    setHistory(items);
    try {
      if (currentUser.id) localStorage.setItem(historyKey, JSON.stringify(items));
    } catch {
      // ignore
    }
  };

  /** Extraction progress: refreshing the catalogue (time-based), then one step per message (real). */
  const [extractProgress, setExtractProgress] = useState<{ label: string; detail: string; value: number | null; done: boolean } | null>(null);
  const handleExtract = async () => {
    if (!chatText.trim() || extractProgress) return;
    const blocks = splitMessageBlocks(chatText);
    if (chatText.length > 150000 || blocks.length > 50) { toast.error('Extract up to 50 messages or 150,000 characters at a time.'); return; }
    const results: ExtractedOrderResult[] = [];
    try {
      // Prices and offers must be current. A copy fetched in the last 90 seconds is current enough, so skip the wait.
      if (!db.isFresh(90_000)) {
        setExtractProgress({ label: 'Getting the latest prices', detail: 'Products, combos and offers', value: null, done: false });
        const sync = await db.syncWithSupabase();
        if (!sync.success) toast.info('Using the catalogue saved on this device. Reconnect before saving orders.');
      }
      const products = db.getProducts().filter((p) => p.active !== false);
      const combos = db.getCombos().filter((c) => isSellableCombo(c, products));
      const options = { products, combos, brands: db.getBrands('ACTIVE'), channels, deliveryMethods, dateOverride: dateMode === 'OVERRIDE' ? overrideDateAd : undefined };
      for (const [index, block] of blocks.entries()) {
        setExtractProgress({ label: 'Reading messages', detail: `${index + 1} of ${blocks.length}`, value: 0.3 + 0.7 * ((index + 1) / blocks.length), done: false });
        results.push(extractSingleOrder(block, options));
        // Let the ring paint between messages; a long paste never freezes the page.
        await new Promise((resolve) => window.setTimeout(resolve, 0));
      }
    } finally {
      setExtractProgress((current) => current ? { ...current, done: true } : current);
      window.setTimeout(() => setExtractProgress(null), 350);
    }

    for (const result of results) {
      if (result.salesChannel && !channels.includes(result.salesChannel)) { result.flags.push(`The detected ${result.salesChannel} channel is unavailable; choose an active channel.`); result.salesChannel = ''; }
      if (result.deliveryMethod.value && !deliveryMethods.includes(result.deliveryMethod.value)) { result.flags.push(`The detected ${result.deliveryMethod.value} logistics option is unavailable; choose an active option.`); result.deliveryMethod.value = ''; }
    }
    const priced = results.map((result) => { const order = withPricing(result); order.totalAmount = { ...order.totalAmount, value: extractedOrderTotal(order) }; order.extractionErrors = validateExtractedOrder(order); return order; });
    setExtractedOrders(priced);
    setSelectedOrderIds(new Set(priced.map((r) => r.id)));
    setPushedSummary(null);

    const totalErrors = results.reduce((sum, r) => sum + (r.extractionErrors?.length || 0), 0);
    const ordersWithErrors = results.filter((r) => (r.extractionErrors?.length || 0) > 0);

    if (ordersWithErrors.length > 0) {
      toast.error(
        `${ordersWithErrors.length} order(s) have missing details`,
        `Review the red alert banners: check for missing phone, catalog products, or delivery address.`
      );
    } else if (results.length === 1) {
      toast.success('Extracted 1 order');
    } else {
      toast.success(`Extracted ${results.length} orders`);
    }
  };

  /** Price the order with the live sales and offers: MRP → offers → written price → net. */
  const withPricing = (order: ExtractedOrderResult): ExtractedOrderResult => {
    const brandCode = order.brandCode.value;
    if (!order.products.length || order.products.some(item => !item.productId) || !brandCode || brandCode === 'ALL') return { ...order, trail: undefined };
    const catalogueProducts = db.getProducts('ALL'); const orders = db.getOrders('ALL'); const phone = phoneDigits(order.customerPhone.value);
    // The order an "order changed" message replaces is not this customer's earlier order.
    const replacing = order.entryKind === 'CHANGE' ? findChangeTarget(orders, { phone, dateAd: order.orderDateAd.value, brandCode }).order?.id : undefined;
    const own = orders.filter(entry => entry.id !== replacing && phoneDigits(entry.customerPhone) === phone && entry.status !== 'CANCELLED' && !entry.exchangeRequested && !entry.exchangeReturnId);
    const trail = priceTrail({ kind: order.entryKind ?? 'ORDER', stated: order.statedPrice.provided ? order.statedPrice.value : null, percent: order.discountPercent?.provided ? order.discountPercent.value : null,
      lines: order.products.map(item => ({ itemId: item.productId!, name: item.name, quantity: item.quantity, mrp: item.unitPrice, isCombo: !!item.isCombo,
        category: catalogueProducts.find(product => product.id === item.productId)?.category, ...(item.saleUnitPrice !== undefined ? { writtenUnitPrice: item.saleUnitPrice } : {}) })),
      offers: { brandCode, channel: order.salesChannel ?? sourceChannel ?? '', dateAd: order.orderDateAd.value, time: order.orderTime, customerPhone: phone, isFirstOrder: !own.length,
        text: order.rawText, campaigns: db.getCampaigns(), disabledOfferIds: order.disabledOfferIds, usage: offerUsageFrom(orders.filter(entry => entry.id !== replacing), phone),
        catalogue: { name: id => catalogueProducts.find(product => product.id === id)?.name, price: id => { const product = catalogueProducts.find(entry => entry.id === id && entry.active !== false && entry.brandCode === brandCode); return product ? product.mrp : undefined; } } } });
    return { ...order, trail };
  };
  const toggleOffer = (orderId: string, offerId: string) => setExtractedOrders(previous => previous.map(order => {
    if (order.id !== orderId) return order;
    const off = new Set(order.disabledOfferIds || []); if (off.has(offerId)) off.delete(offerId); else off.add(offerId);
    return refreshOrder({ ...order, disabledOfferIds: [...off] });
  }));
  const refreshOrder = (order: ExtractedOrderResult): ExtractedOrderResult => {
    const catalogTotal = order.products.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0);
    const brandCodes = [...new Set(order.products.map(item => item.brandCode))];
    const combos = order.products.filter(item => item.isCombo).map(item => item.name);
    const shaped = withPricing({ ...order, brandCode: { ...order.brandCode, value: brandCodes.length === 1 ? brandCodes[0] : 'ALL' } });
    const amount = extractedOrderTotal(shaped);
    const updated = { ...shaped,
      combo: { ...order.combo, value: combos.join(', ') || 'None (Standard SKU)' }, totalAmount: { ...order.totalAmount, value: amount },
      flags: order.flags.filter(flag => !flag.startsWith('Stated total NPR') && !flag.startsWith('No catalogue item recognized') && !(order.statedPrice.value > 0 && flag.startsWith('The message states a zero total'))) };
    return { ...updated, extractionErrors: validateExtractedOrder(updated) };
  };
  /** Where an "order added" or "order changed" message will go: an order already saved, or a new order earlier in this batch. */
  const addOnTarget = (ord: ExtractedOrderResult) => {
    if (ord.entryKind !== 'ADD_ON' && ord.entryKind !== 'CHANGE') return null;
    const position = extractedOrders.findIndex(order => order.id === ord.id);
    const earlier = extractedOrders.slice(0, Math.max(0, position)).flatMap((order, index) => (order.entryKind ?? 'ORDER') === 'ORDER' ? [{
      id: order.id, orderNumber: `#${index + 1} above (not saved yet)`, customerPhone: order.customerPhone.value, orderDateAd: order.orderDateAd.value,
      brandCode: order.brandCode.value, status: 'PENDING', items: order.products.map(item => ({ productName: item.name, quantity: item.quantity })), totalAmount: order.totalAmount.value, createdAt: '9999',
    } as unknown as Order] : []);
    const input = { phone: ord.customerPhone.value, dateAd: ord.orderDateAd.value, brandCode: ord.brandCode.value };
    return ord.entryKind === 'CHANGE' ? findChangeTarget([...earlier, ...db.getOrders('ALL')], input) : findAddOnTarget([...earlier, ...db.getOrders('ALL')], input);
  };
  const setEntryKind = (orderId: string, entryKind: ExtractedEntryKind) => setExtractedOrders(previous => previous.map(order => order.id !== orderId ? order
    : refreshOrder({ ...order, entryKind, ...(entryKind === 'EXCHANGE' ? { discountPercent: { value: 0, provided: false, confidence: 'REVIEW' as Confidence } } : {}) })));
  const handleUpdateOrderField = (orderId: string, field: string, value: any) => {
    setExtractedOrders(previous => previous.map(order => {
      if (order.id !== orderId) return order;
      const current = order[field as keyof ExtractedOrderResult];
      return refreshOrder({ ...order, [field]: current && typeof current === 'object' && 'value' in current ? { ...current, value } : value });
    }));
  };
  const handleUpdateItemQty = (orderId: string, itemIdx: number, newQty: number) => {
    if (newQty < 1 || newQty > 10000) return;
    setExtractedOrders(previous => previous.map(order => {
      if (order.id !== orderId) return order;
      const items = [...order.products]; items[itemIdx] = { ...items[itemIdx], quantity: newQty, totalPrice: (items[itemIdx].saleUnitPrice ?? items[itemIdx].unitPrice) * newQty };
      return refreshOrder({ ...order, products: items });
    }));
  };
  const handleUpdateItemPrice = (orderId: string, itemIdx: number, value: string) => setExtractedOrders(previous => previous.map(order => {
    if (order.id !== orderId) return order;
    const items = [...order.products]; const item = items[itemIdx]; const saleUnitPrice = value === '' ? undefined : Number(value);
    items[itemIdx] = { ...item, saleUnitPrice, totalPrice: (saleUnitPrice ?? item.unitPrice) * item.quantity };
    return refreshOrder({ ...order, products: items });
  }));
  const handleRemoveItem = (orderId: string, itemIdx: number) => setExtractedOrders(previous => previous.map(order => order.id === orderId ? refreshOrder({ ...order, products: order.products.filter((_, index) => index !== itemIdx) }) : order));
  const handleAddItemToOrder = (orderId: string, value: string) => {
    const [kind, productId] = value.split(':');
    const product = kind === 'product' ? activeCatalogProducts.find(item => item.id === productId) : undefined;
    const combo = kind === 'combo' ? activeCatalogCombos.find(item => item.id === productId) : undefined;
    const selected = product || combo; if (!selected) return;
    const price = product ? product.mrp : combo!.comboPrice || combo!.comboMrp || 0;
    setExtractedOrders(previous => previous.map(order => {
      if (order.id !== orderId) return order;
      const existing = order.products.find(item => item.productId === productId);
      const products = existing ? order.products.map(item => item.productId === productId ? { ...item, quantity: Math.min(item.quantity + 1, 10000), totalPrice: (item.saleUnitPrice ?? item.unitPrice) * Math.min(item.quantity + 1, 10000) } : item)
        : [...order.products, { productId, name: selected.name, brandCode: selected.brandCode, quantity: 1, unitPrice: price, totalPrice: price, confidence: 'HIGH' as Confidence, ...(combo ? { isCombo: true } : {}) }];
      return refreshOrder({ ...order, products });
    }));
  };

  // Discard single or batch
  const handleDiscardOrder = (orderId: string) => {
    const target = extractedOrders.find((o) => o.id === orderId);
    if (target) {
      const discarded: ExtractionHistoryItem = {
        id: `eh_${Date.now()}`,
        timestamp: 'Just now',
        customerName: target.customerName.value || 'Unidentified Customer',
        customerPhone: target.customerPhone.value || 'No Phone',
        brandCode: target.brandCode.value,
        productSummary: target.products.map((p) => `${p.name} (${p.quantity})`).join(', ') || 'No items',
        totalAmount: target.totalAmount.value,
        status: 'DISCARDED',
      };
      saveHistory([discarded, ...history.slice(0, 19)]);
    }
    setExtractedOrders((prev) => prev.filter((o) => o.id !== orderId));
    setSelectedOrderIds(previous => { const next = new Set(previous); next.delete(orderId); return next; });
  };

  const handleDiscardAll = () => {
    const discarded: ExtractionHistoryItem[] = extractedOrders.map((order, index) => ({ id: `eh_${Date.now()}_${index}`, timestamp: 'Just now', customerName: order.customerName.value || 'Unidentified Customer', customerPhone: order.customerPhone.value || 'No Phone', brandCode: order.brandCode.value, productSummary: order.products.map(item => `${item.name} (${item.quantity})`).join(', ') || 'No items', totalAmount: order.totalAmount.value, status: 'DISCARDED' }));
    saveHistory([...discarded, ...history].slice(0, 20)); setExtractedOrders([]); setSelectedOrderIds(new Set()); toast.info('Discarded extracted orders.');
  };

  const executePushOrders = (ordersToPush: ExtractedOrderResult[], confirmedNew: ReadonlySet<string> = new Set()) => {
    if (!ordersToPush.length) return;
    const invalid = ordersToPush.map(order => ({ order, errors: validateExtractedOrder(order) })).find(item => item.errors.length);
    if (invalid) { toast.error('Review the order before saving', invalid.errors[0]); return; }
    try {
      for (const order of ordersToPush) {
        assertActiveOrderOption(db.getOrderOptions(), 'channels', order.salesChannel ?? sourceChannel);
        assertActiveOrderOption(db.getOrderOptions(), 'deliveryMethods', order.deliveryMethod.value || deliveryMethods[0]);
      }
    } catch (error) { toast.error(error instanceof Error ? error.message : 'Choose an active channel and delivery method.'); return; }
    void guardedSubmit(async () => {
      try {
        const response = await fetch('/api/extractor/orders', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Workspace-User': currentUser.id }, body: JSON.stringify({ orders: ordersToPush.map(order => ({
          clientId: order.id, entryKind: order.entryKind ?? 'ORDER', ...(confirmedNew.has(order.id) ? { confirmNew: true } : {}), orderTime: order.orderTime, disabledOfferIds: order.disabledOfferIds || [], messageText: order.rawText.slice(0, 5000),
          expectedTotal: order.totalAmount.value, customerDiscountReason: order.customerDiscountReason || '', customerName: order.customerName.value, customerPhone: order.customerPhone.value, alternatePhone: order.alternatePhone.value,
          city: order.city.value, province: order.province.value, address: order.address.value, orderDateAd: order.orderDateAd.value,
          platform: order.salesChannel ?? sourceChannel, deliveryMethod: order.deliveryMethod.value || deliveryMethods[0], paymentTerms: order.paymentTerms.value, assignedToId: order.assignedToId || currentUser.id,
          statedPrice: order.statedPrice.provided ? order.statedPrice.value : null, discountPercent: order.discountPercent?.provided ? order.discountPercent.value : null,
          items: order.products.map(item => ({ productId: item.productId, quantity: item.quantity, expectedUnitPrice: item.unitPrice, ...(item.saleUnitPrice !== undefined ? { saleUnitPrice: item.saleUnitPrice } : {}) })),
        })) }) });
        const result = await response.json().catch(() => null);
        if (response.status === 409 && result?.code === DUPLICATE_ORDER_CODE && Array.isArray(result.duplicates) && result.duplicates.length) {
          // Nothing was saved. Ask first, so the same order is never created twice by accident.
          setShowConfirmModal(false); setDuplicatePrompt({ orders: ordersToPush, hits: result.duplicates as DuplicateHit[] });
          return;
        }
        if (!response.ok || !result?.success || !Array.isArray(result.orderNumbers)) throw new Error(result?.error || 'Could not save orders. Your review stays here for retry.');
        const numbers = result.orderNumbers as string[];
        const addedTo = (Array.isArray(result.addedTo) ? result.addedTo : []) as (string | null)[];
        const entries: ExtractionHistoryItem[] = ordersToPush.map((order, index) => ({ id: `eh_${order.id}`, timestamp: 'Just now', customerName: order.customerName.value, customerPhone: order.customerPhone.value, brandCode: order.brandCode.value, productSummary: order.products.map(item => `${item.name} (${item.quantity})`).join(', '), totalAmount: order.totalAmount.value, status: 'PUSHED', orderNumber: numbers[index] }));
        saveHistory([...entries, ...history].slice(0, 20)); setPushedSummary({ count: numbers.length, orderNumbers: numbers });
        setExtractedOrders(previous => previous.filter(order => !ordersToPush.some(saved => saved.id === order.id)));
        setSelectedOrderIds(new Set()); setShowConfirmModal(false);
        // The messages are now orders: empty the box for the next paste.
        setChatText('');
        const sync = await db.syncWithSupabase();
        const merged = addedTo.filter(Boolean) as string[];
        const changedOrders = ((Array.isArray(result.changedOrders) ? result.changedOrders : []) as (string | null)[]).filter(Boolean) as string[];
        const fresh = numbers.length - merged.length - changedOrders.length;
        toast.success([fresh ? `${fresh} order${fresh === 1 ? '' : 's'} saved` : '', merged.length ? `items added to ${[...new Set(merged)].map(displayDocumentId).join(', ')}` : '',
          changedOrders.length ? `updated ${[...new Set(changedOrders)].map(displayDocumentId).join(', ')}` : ''].filter(Boolean).join(' · '));
        if (!sync.success) toast.info('Orders were saved. Refresh the app to see the latest data.');
      } catch (error) { toast.error(error instanceof Error ? error.message : 'Orders could not be saved.'); }
    });
  };

  const createDuplicatesAnyway = () => {
    if (!duplicatePrompt) return;
    const { orders, hits } = duplicatePrompt;
    setDuplicatePrompt(null);
    executePushOrders(orders, new Set(hits.map(hit => hit.clientId)));
  };
  const skipDuplicates = () => {
    if (!duplicatePrompt) return;
    const skip = new Set(duplicatePrompt.hits.map(hit => hit.clientId));
    const skipped = duplicatePrompt.orders.filter(order => skip.has(order.id));
    const rest = duplicatePrompt.orders.filter(order => !skip.has(order.id));
    saveHistory([...skipped.map((order, index): ExtractionHistoryItem => ({ id: `eh_${Date.now()}_${index}`, timestamp: 'Just now', customerName: order.customerName.value || 'Unidentified Customer',
      customerPhone: order.customerPhone.value || 'No Phone', brandCode: order.brandCode.value, productSummary: order.products.map(item => `${item.name} (${item.quantity})`).join(', ') || 'No items',
      totalAmount: order.totalAmount.value, status: 'DISCARDED' })), ...history].slice(0, 20));
    setExtractedOrders(previous => previous.filter(order => !skip.has(order.id)));
    setSelectedOrderIds(previous => { const next = new Set(previous); skip.forEach(id => next.delete(id)); return next; });
    setDuplicatePrompt(null);
    if (rest.length) executePushOrders(rest); else toast.info('Skipped', 'Nothing new to save.');
  };

  const renderConfidenceBadge = (confidence?: Confidence) => {
    switch (confidence) {
      case 'HIGH':
      case 'AUTO':
        return (
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 border border-emerald-200">
            Confident
          </span>
        );
      case 'REVIEW':
        return (
          <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-700 border border-amber-200">
            Needs review
          </span>
        );
      case 'FAILED':
      default:
        return (
          <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700 border border-rose-200">
            Incomplete
          </span>
        );
    }
  };

  return (
    <PageGuard feature="orderflow">
      <div className="space-y-6 pb-20 max-w-7xl mx-auto">
        {/* Breadcrumbs */}
        <Breadcrumbs
          items={[
            { label: 'Online orders', href: '/orderflow/extractor' },
            { label: 'WhatsApp order extractor' },
          ]}
        />

        {/* Header with Catalog Sync Indicator (Fix 67g & 72e) */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2">
                <h1 className="flex items-center gap-1.5 text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
                  WhatsApp order extractor
<InfoTip label="About this page" align="left">
                <span className="block">Products, combos and prices come from the catalogue.</span>
                <span className="mt-1.5 block"><strong>Discount:</strong> write “5% off”, or the amount the customer pays (“total 3415”).</span>
                <span className="mt-1 block"><strong>“order added:”</strong> on the first line adds the items to the same customer’s order of the same date.</span>
                <span className="mt-1 block"><strong>“exchange:”</strong> on the first line saves a replacement order with NPR 0 to collect unless you write an amount. Link it when you log the return.</span>
              </InfoTip></h1>
              </div>
              
            </div>
          </div>

          {/* Catalog Synced Status Bar (Fix 67g, 72e) */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 bg-slate-50 border border-slate-200/80 rounded-xl text-xs text-slate-600">
            <div className="flex items-center gap-2">
              
              <span>
                <strong>Available catalogue:</strong> {activeCatalogProducts.length} active products · {activeCatalogCombos.length} active combos across {catalogStatus.brands} brands
              </span>
            </div>
            <div className="flex items-center gap-2 text-slate-500">
              <Clock className="w-3.5 h-3.5" />
              <span>Refreshes before extraction</span>
            </div>
          </div>
        </div>

        {/* Suggested Order Format Collapsible (Fix 67i) */}
        <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-xs">
          <button
            onClick={() => setShowTemplate(!showTemplate)}
            className="w-full flex items-center justify-between px-5 py-3 text-xs font-bold text-slate-700 hover:bg-slate-50 transition"
          >
            <span className="flex items-center gap-2">
              <HelpCircle className="w-4 h-4 text-blue-600" />
              Suggested WhatsApp order format
            </span>
            {showTemplate ? <ChevronUp className="w-4 h-4 text-slate-400" /> : <ChevronDown className="w-4 h-4 text-slate-400" />}
          </button>
          {showTemplate && (
            <div className="px-5 pb-4 pt-1 bg-slate-50/50 border-t border-slate-100 text-xs text-slate-600 space-y-2">
              <p className="text-slate-500">
                Use this format to make messages easier to review. Product names and aliases come from the current catalogue:
              </p>
              <pre className="p-3 bg-white rounded-xl border border-slate-200 font-mono text-[11px] text-slate-800 select-all overflow-x-auto">
{`Name: [Customer Name]
Phone: [98XXXXXXXX]
Address: [Full address & landmark, City]
Product: [Product name or Combo name] x [Qty]
Total: Rs. [Amount]
Payment: [Paid / COD]
Platform: [Instagram / TikTok / WhatsApp / Website / Messenger]`}
              </pre>
            </div>
          )}
        </div>

        {/* Input & Control Section */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <ScanText className="w-4 h-4 text-blue-600" />
              <h2 className="text-sm font-bold text-slate-900">Paste WhatsApp messages</h2>
              <span className="text-[11px] text-slate-500">
                (Paste 1 chat or separate multiple orders with &quot;---&quot;)
              </span>
            </div>

            {/* Date Mode Toggle (Fix 67h) */}
            <div className="flex items-center gap-3 text-xs">
              <span className="font-semibold text-slate-600">Order date:</span>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="radio"
                  name="dateMode"
                  checked={dateMode === 'AUTO'}
                  onChange={() => setDateMode('AUTO')}
                  className="text-blue-600 focus:ring-blue-500"
                />
                <span className="text-slate-700">Auto from message</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="radio"
                  name="dateMode"
                  checked={dateMode === 'OVERRIDE'}
                  onChange={() => setDateMode('OVERRIDE')}
                  className="text-blue-600 focus:ring-blue-500"
                />
                <span className="text-slate-700">Override:</span>
              </label>
              {dateMode === 'OVERRIDE' && (
                <input
                  type="date"
                  value={overrideDateAd}
                  onChange={(e) => setOverrideDateAd(e.target.value)}
                  className="px-2 py-1 border border-slate-300 rounded-lg text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              )}
            </div>
          </div>

          <textarea
            rows={6}
            value={chatText}
            onChange={(e) => setChatText(e.target.value)}
            placeholder="Paste WhatsApp chat message(s) here. E.g.:&#10;[11:32 AM] Sita: I want 2 bottles of the selected product. Phone 9847890123...&#10;---&#10;Next order…"
            className="w-full rounded-xl border border-slate-200 p-4 font-mono text-xs focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 text-slate-800"
          />

          {/* Full-screen extraction overlay — prevents double-clicks and shows progress */}
          {extractProgress && (
            <Portal>
              <div className="fixed inset-0 z-50 flex items-center justify-center bg-white/80 backdrop-blur-sm" aria-live="polite">
                <div className="flex flex-col items-center gap-3 rounded-2xl bg-white p-8 shadow-xl border border-slate-200">
                  <ProgressRing value={extractProgress.value} estimateMs={1500} cap={0.3} done={extractProgress.done} size={56} label={extractProgress.label} detail={extractProgress.detail} />
                </div>
              </div>
            </Portal>
          )}

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
            <span className="text-xs text-slate-500">
              Matches against {activeCatalogProducts.length} active products &amp; {activeCatalogCombos.length} combos in database.
            </span>

            <div className="flex items-center gap-2">
              <button
                onClick={() => setChatText('')}
                className="px-4 py-2 border border-slate-200 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-50 transition"
              >
                Clear text
              </button>
              <button
                onClick={handleExtract}
                disabled={!!extractProgress || !chatText.trim()}
                className="btn btn-primary disabled:opacity-70"
              >
                {extractProgress ? <ButtonRing value={extractProgress.value} estimateMs={1500} done={extractProgress.done} /> : <ScanText className="w-4 h-4" />}
                {extractProgress ? 'Extracting…' : 'Extract orders'}
              </button>
            </div>
          </div>
        </div>

        {/* Extracted Orders Batch List */}
        {extractedOrders.length > 0 && (
          <div className="space-y-4">
            {/* Batch Action Bar */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-blue-50/70 border border-blue-200/80 p-4 rounded-2xl">
              <div className="flex items-center gap-3">
                <span className="text-xs font-bold text-blue-950">
                  {extractedOrders.length} Order(s) Extracted
                </span>
                <span className="text-xs text-blue-700">
                  ({selectedOrderIds.size} selected for push)
                </span>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                <button
                  onClick={() => {
                    const allSelected = selectedOrderIds.size === extractedOrders.length;
                    setSelectedOrderIds(allSelected ? new Set() : new Set(extractedOrders.map((o) => o.id)));
                  }}
                  className="px-3 py-1.5 border border-blue-300 bg-white rounded-lg text-xs font-semibold text-blue-700 hover:bg-blue-50"
                >
                  {selectedOrderIds.size === extractedOrders.length ? 'Deselect All' : 'Select All'}
                </button>
                {canDownload(currentUser) && <button type="button" onClick={() => downloadCSV('\uFEFF' + extractorCSV(extractedOrders, activeCatalogProducts, sourceChannel), `extracted-orders-${getTodayAd()}.csv`)} className="px-3 py-1.5 border border-blue-300 bg-white rounded-lg text-xs font-semibold text-blue-700 hover:bg-blue-50">Download CSV</button>}
                <button
                  onClick={handleDiscardAll}
                  className="px-3 py-1.5 border border-rose-200 bg-white rounded-lg text-xs font-semibold text-rose-700 hover:bg-rose-50"
                >
                  Discard all
                </button>
                {canCreateOrders && <button
                  onClick={() => {
                    setPushMode('SELECTED');
                    setShowConfirmModal(true);
                  }}
                  disabled={selectedOrderIds.size === 0}
                  className="px-4 py-1.5 bg-blue-600 text-white rounded-lg text-xs font-bold hover:bg-blue-700 disabled:opacity-50 transition flex items-center gap-1.5"
                >
                  <CheckCircle className="w-3.5 h-3.5" />
                  Push Selected ({selectedOrderIds.size})
                </button>}
                {canCreateOrders && <button
                  onClick={() => {
                    setPushMode('ALL');
                    setShowConfirmModal(true);
                  }}
                  className="px-4 py-1.5 bg-emerald-600 text-white rounded-lg text-xs font-bold hover:bg-emerald-700 transition flex items-center gap-1.5 shadow-xs"
                >
                  <ShoppingBag className="w-3.5 h-3.5" />
                  Push All Orders ({extractedOrders.length})
                </button>}
              </div>
            </div>

            {/* Individual Extracted Order Cards */}
            <div className="space-y-4">
              {extractedOrders.map((ord, ordIdx) => {
                const isSelected = selectedOrderIds.has(ord.id);
                const colors = BRAND_COLORS[ord.brandCode.value] || BRAND_COLORS.ALL;

                return (
                  <div
                    key={ord.id}
                    className={`rounded-2xl border bg-white p-5 shadow-xs transition ${
                      isSelected
                        ? 'border-blue-300 ring-1 ring-blue-100'
                        : 'border-slate-200'
                    }`}
                  >
                    {/* Order Card Header */}
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
                      <div className="flex items-center gap-3">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={(e) => {
                            const next = new Set(selectedOrderIds);
                            if (e.target.checked) next.add(ord.id);
                            else next.delete(ord.id);
                            setSelectedOrderIds(next);
                          }}
                          className="w-4 h-4 rounded text-blue-600 focus:ring-blue-500"
                        />
                        <span className="text-xs font-bold text-slate-500">#{ordIdx + 1}</span>
                        <span className={`px-2.5 py-0.5 rounded-full text-xs font-bold border ${colors.bg} ${colors.text} ${colors.border}`}>
                          {ord.brandCode.value}
                        </span>
                        {ord.combo.value !== 'None (Standard SKU)' && (
                          <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200">
                            Combo: {ord.combo.value}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-2">
                        {renderConfidenceBadge(ord.customerName.confidence)}
                        <button
                          onClick={() => handleDiscardOrder(ord.id)}
                          className="p-1 text-slate-500 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition"
                          title="Discard order"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    {/* What this message is: a new order, an addition to today's order, or an exchange */}
                    {(() => {
                      const kind = ord.entryKind ?? 'ORDER';
                      const target = addOnTarget(ord);
                      return (
                        <div className="mt-3 space-y-2">
                          <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-[11px] font-semibold" role="radiogroup" aria-label="Message type">
                            {([['ORDER', 'New order'], ['ADD_ON', 'Add to today’s order'], ['CHANGE', 'Change an order'], ['EXCHANGE', 'Exchange']] as const).map(([value, title]) => (
                              <button key={value} type="button" role="radio" aria-checked={kind === value} onClick={() => setEntryKind(ord.id, value)}
                                className={`rounded-md px-2.5 py-1 transition ${kind === value ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500 hover:text-slate-800'}`}>{title}</button>
                            ))}
                          </div>
                          {kind === 'ADD_ON' && target?.order && (
                            <p className="rounded-xl border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-900">
                              Adds to <strong>{displayDocumentId(target.order.orderNumber)}</strong>{target.order.items.length ? ` (${itemSummary(target.order.items)})` : ''}. New total <Money>{(target.order.totalAmount + ord.totalAmount.value).toLocaleString()}</Money>.
                              {!!target.others && <span className="block text-blue-700">This customer has {target.others + 1} open orders that day; the latest one is used.</span>}
                            </p>
                          )}
                          {kind === 'CHANGE' && target?.order && (
                            <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                              Replaces <strong>{displayDocumentId(target.order.orderNumber)}</strong>: was {target.order.items.length ? itemSummary(target.order.items) : 'no items'}, <Money>{target.order.totalAmount.toLocaleString()}</Money>. Now <Money>{ord.totalAmount.value.toLocaleString()}</Money>. Name, address, delivery and payment are updated from this message too; the order ID, date and status stay.
                              {!!target.others && <span className="block text-amber-800">This customer has {target.others + 1} open orders this week; the most recent one is changed.</span>}
                            </p>
                          )}
                          {(kind === 'ADD_ON' || kind === 'CHANGE') && target?.problem && <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800">{target.problem}</p>}
                          {kind === 'EXCHANGE' && (
                            <p className="rounded-xl border border-purple-200 bg-purple-50 px-3 py-2 text-xs text-purple-900">
                              Saved as a replacement order with <strong><Money>{ord.totalAmount.value.toLocaleString()}</Money></strong> to collect{ord.statedPrice.provided ? '' : ' (write an amount in the message or below to collect a difference)'}. It is not counted as a sale. Link it to the return when the return is logged.
                            </p>
                          )}
                        </div>
                      );
                    })()}

                    {/* Sales and offers that price this order */}
                    {ord.trail?.pricing && (ord.trail.pricing.candidates.length > 0) && (
                      <div className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50/60 px-3 py-2 text-xs">
                        <p className="mb-1 font-semibold text-emerald-900">Offers applied</p>
                        <ul className="space-y-1">
                          {ord.trail.pricing.candidates.map(candidate => {
                            const applied = ord.trail!.pricing!.applied.find(entry => entry.offerId === candidate.offerId);
                            const why = ord.trail!.pricing!.notes.find(entry => entry.offerId === candidate.offerId)?.message;
                            return (
                              <li key={candidate.offerId}>
                                <label className="flex cursor-pointer items-start gap-2">
                                  <input type="checkbox" className="mt-0.5" checked={!candidate.disabled} onChange={() => toggleOffer(ord.id, candidate.offerId)} aria-label={`Use ${candidate.offerName}`} />
                                  <span className={applied ? 'text-slate-900' : 'text-slate-500'}>
                                    <strong className="font-semibold">{candidate.offerName}</strong> <span className="text-slate-500">· {candidate.campaignName}</span>
                                    {applied && (applied.amount > 0 ? <span className="ml-1 text-emerald-700">−<Money>{applied.amount.toLocaleString()}</Money></span> : applied.giftName ? <span className="ml-1 text-emerald-700">+ {applied.giftQuantity}× {applied.giftName} free</span> : applied.freeDelivery ? <span className="ml-1 text-emerald-700">free delivery</span> : null)}
                                    {!applied && <span className="block text-[11px]">{candidate.disabled ? 'Switched off for this order.' : why || 'Does not apply.'}</span>}
                                  </span>
                                </label>
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    )}

                    {/* Critical Extraction Errors Banner */}
                    {ord.extractionErrors && ord.extractionErrors.length > 0 && (
                      <div className="mt-3 p-3 bg-rose-50 border border-rose-200 rounded-xl space-y-1">
                        <div className="flex items-center gap-2 text-xs font-bold text-rose-800">
                          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                          <span>Missing order details</span>
                        </div>
                        <ul className="text-xs text-rose-700 list-disc list-inside space-y-0.5 pl-1">
                          {ord.extractionErrors.map((err, ei) => (
                            <li key={ei} className="font-medium">{err}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {/* Order Flags / Warnings (Fix 67f Price conflict & multi-brand) */}
                    {ord.flags && ord.flags.length > 0 && (
                      <div className="mt-3 p-3 bg-amber-50 border border-amber-200 rounded-xl space-y-1">
                        {ord.flags.map((flag, fi) => (
                          <div key={fi} className="flex items-start gap-2 text-xs text-amber-900 font-medium">
                            <AlertTriangle className="w-3.5 h-3.5 text-amber-600 mt-0.5 shrink-0" />
                            <span>{flag}</span>
                          </div>
                        ))}
                        {ord.flags.some(flag => flag.includes('matches multiple catalogue items') || flag.startsWith('Multiple combos match') || flag.startsWith('Unrecognized order item:')) && <button type="button" className="mt-2 rounded-lg border border-amber-400 bg-white px-3 py-2 font-semibold text-amber-900" onClick={() => setExtractedOrders(previous => previous.map(order => order.id === ord.id ? refreshOrder({ ...order, flags: order.flags.filter(flag => !flag.includes('matches multiple catalogue items') && !flag.startsWith('Multiple combos match') && !flag.startsWith('Unrecognized order item:')) }) : order))}>I reviewed and selected the correct items</button>}
                        {ord.flags.some(flag => flag.startsWith('Price needs review:')) && <button type="button" className="mt-2 rounded-lg border border-amber-400 bg-white px-3 py-2 font-semibold text-amber-900" onClick={() => setExtractedOrders(previous => previous.map(order => order.id === ord.id ? refreshOrder({ ...order, flags: order.flags.filter(flag => !flag.startsWith('Price needs review:')) }) : order))}>I reviewed the price</button>}
                      </div>
                    )}

                    {/* Editable Fields Grid */}
                    <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                      {/* Customer Name */}
                      <div>
                        <label className="font-semibold text-slate-500 mb-1 block flex items-center justify-between">
                          <span>Customer name</span>
                          {!ord.customerName.value && <span className="text-rose-600 font-bold text-[11px]">Required</span>}
                        </label>
                        <input aria-label="Customer name"
                          type="text"
                          value={ord.customerName.value}
                          onChange={(e) => handleUpdateOrderField(ord.id, 'customerName', e.target.value)}
                          className={`w-full px-2.5 py-1.5 border rounded-lg text-xs font-medium focus:outline-none ${
                            !ord.customerName.value ? 'border-rose-300 bg-rose-50/30 ring-1 ring-rose-200' : 'border-slate-200 focus:ring-2 focus:ring-blue-500'
                          }`}
                          placeholder="Customer name"
                        />
                      </div>

                      {/* Phone */}
                      <div>
                        <label htmlFor="extractor-phone-number" className="font-semibold text-slate-500 mb-1 block flex items-center justify-between">
                          <span>Phone number</span>
                          {!ord.customerPhone.value && <span className="text-rose-600 font-bold text-[11px]">Required</span>}
                        </label>
                        <input id="extractor-phone-number"
                          type="text"
                          value={ord.customerPhone.value}
                          onChange={(e) => handleUpdateOrderField(ord.id, 'customerPhone', e.target.value)}
                          className={`w-full px-2.5 py-1.5 border rounded-lg text-xs font-medium focus:outline-none ${
                            !ord.customerPhone.value ? 'border-rose-300 bg-rose-50/30 ring-1 ring-rose-200' : 'border-slate-200 focus:ring-2 focus:ring-blue-500'
                          }`}
                          placeholder="Phone (98XXXXXXXX)"
                        />
                      </div>

                      <div>
                        <label className="font-semibold text-slate-500 mb-1 block" htmlFor={`alt_${ord.id}`}>Alternate phone</label>
                        <input id={`alt_${ord.id}`} type="tel" value={ord.alternatePhone.value} onChange={event => handleUpdateOrderField(ord.id, 'alternatePhone', event.target.value)} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs" placeholder="Optional second phone" />
                      </div>
                      <NepalLocationFields idPrefix={`location_${ord.id}`} province={ord.province.value} city={ord.city.value} onChange={next => setExtractedOrders(previous => previous.map(order => order.id === ord.id ? refreshOrder({ ...order, province: { ...order.province, value: next.province }, city: { ...order.city, value: next.city } }) : order))} />
                      <div>
                        <label className="font-semibold text-slate-500 mb-1 block" htmlFor={`date_${ord.id}`}>Order date</label>
                        <input id={`date_${ord.id}`} type="date" value={ord.orderDateAd.value} onChange={event => handleUpdateOrderField(ord.id, 'orderDateAd', event.target.value)} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs" />
                      </div>
                      {/* Address (Exact message address preserved) */}
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="font-semibold text-slate-500 block">Exact address / landmark</label>
                          {ord.rawAddress && ord.rawAddress !== ord.address.value && (
                            <button
                              type="button"
                              onClick={() => handleUpdateOrderField(ord.id, 'address', ord.rawAddress)}
                              className="text-[11px] text-blue-600 hover:underline font-semibold"
                            >
                              Reset to verbatim
                            </button>
                          )}
                        </div>
                        <input
                          type="text"
                          maxLength={500}
                          value={ord.address.value}
                          onChange={(e) => handleUpdateOrderField(ord.id, 'address', e.target.value)}
                          className={`w-full px-2.5 py-1.5 border rounded-lg text-xs font-medium focus:outline-none ${
                            !ord.address.value ? 'border-rose-300 bg-rose-50/30 ring-1 ring-rose-200' : 'border-slate-200 focus:ring-2 focus:ring-blue-500'
                          }`}
                          placeholder="Exact address from message"
                        />
                        {ord.rawAddress && (
                          <div className="text-[11px] text-slate-500 mt-1 truncate" title={ord.rawAddress}>
                            Exact text: <span className="font-mono text-slate-600 font-semibold">{ord.rawAddress}</span>
                          </div>
                        )}
                        {ord.address.value && ord.address.confidence === 'REVIEW' && <p className="text-[11px] text-amber-700 mt-1">Address copied from the message; its location has not been verified. Please review.</p>}
                        {ord.address.value && !ord.city.value && !ord.province.value && <p className="text-[11px] text-amber-700 mt-1">City and province are empty. You can add them later in Daily Orders.</p>}
                      </div>
                    </div>

                    {/* Products & Combo Breakdown Table */}
                    <div className="mt-4 border border-slate-100 rounded-xl">
                      <div className="bg-slate-50 px-3 py-2 flex items-center justify-between text-xs font-bold text-slate-700">
                        <span>Extracted Line Items ({ord.products.length})</span>
                      </div>
                      <div className="border-b border-slate-100 bg-white px-3 py-2">
                        <SearchSelect id={`add_item_${ord.id}`} label="Add a product or combo" options={addOptions} value="" onChange={(value) => { if (value) handleAddItemToOrder(ord.id, value); }}
                          placeholder="Type a product or combo name to add it" emptyText="No product or combo matches" />
                      </div>

                      <div className="divide-y divide-slate-100 text-xs">
                        {ord.products.map((item, itIdx) => (
                          <div key={itIdx} className="p-3 flex items-center justify-between gap-2 flex-wrap">
                            <div className="flex items-center gap-2">
                              {item.isCombo ? (
                                <span className="px-1.5 py-0.5 bg-purple-100 text-purple-700 text-[11px] font-bold rounded">
                                  COMBO
                                </span>
                              ) : (
                                <span className="px-1.5 py-0.5 bg-slate-100 text-slate-600 text-[11px] font-bold rounded">
                                  SKU
                                </span>
                              )}
                              <span className="font-semibold text-slate-900">{item.name}</span>
                              <span className="text-slate-500">Catalogue <Money>{item.unitPrice.toLocaleString()}</Money></span>
                              <label className="text-slate-600">Selling price per unit (NPR)<NumberInput aria-label={`Selling price per unit for ${item.name}`} type="number" min="0" max={item.unitPrice} step="0.01" value={item.saleUnitPrice ?? ''} placeholder={String(item.unitPrice)} onChange={event => handleUpdateItemPrice(ord.id, itIdx, event.target.value)} className="ml-2 w-24 rounded-lg border border-slate-200 p-1" /></label>
                            </div>

                            <div className="flex items-center gap-3">
                              {/* Quantity Stepper */}
                              <div className="flex items-center border border-slate-200 rounded-lg overflow-hidden bg-white">
                                <button
                                  onClick={() => handleUpdateItemQty(ord.id, itIdx, item.quantity - 1)}
                                  className="px-2 py-1 hover:bg-slate-100 text-slate-500"
                                >
                                  <Minus className="w-3 h-3" />
                                </button>
                                <span className="px-2.5 py-1 font-bold text-slate-800 text-xs">
                                  {item.quantity}
                                </span>
                                <button
                                  onClick={() => handleUpdateItemQty(ord.id, itIdx, item.quantity + 1)}
                                  className="px-2 py-1 hover:bg-slate-100 text-slate-500"
                                >
                                  <Plus className="w-3 h-3" />
                                </button>
                              </div>

                              <span className="w-24 text-right">
                                <span className="block font-bold text-slate-900"><Money>{(ord.trail?.lines[itIdx]?.total ?? item.totalPrice).toLocaleString()}</Money></span>
                                {ord.trail && ord.trail.lines[itIdx] && ord.trail.lines[itIdx].total < item.unitPrice * item.quantity && <span className="block text-[11px] text-slate-500 line-through"><Money>{(item.unitPrice * item.quantity).toLocaleString()}</Money></span>}
                              </span>

                              <button
                                onClick={() => handleRemoveItem(ord.id, itIdx)}
                                className="text-slate-300 hover:text-rose-600 p-1"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>

                    <p className="mt-3 text-xs text-slate-500">Follow-ups: {followUpDates(ord.orderDateAd.value)[0] || '—'} (21 days) · {followUpDates(ord.orderDateAd.value)[1] || '—'} (2 months)</p>

                    {/* Order Footer: Stated vs Calculated Price & Action */}
                    <div className="mt-4 pt-3 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                      <div className="flex items-center gap-4 flex-wrap">
                        <div>
                          <span className="text-slate-500">Catalogue total: </span>
                          <span className="font-bold text-slate-900"><Money>{ord.products.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0).toLocaleString()}</Money></span>
                        </div>
                        <div>
                          <label className="text-slate-500" htmlFor={`amount_${ord.id}`}>{ord.entryKind === 'EXCHANGE' ? 'Amount to collect (NPR)' : 'Stated total (NPR)'}</label>
                          <NumberInput id={`amount_${ord.id}`} type="number" min="0" step="0.01" value={ord.statedPrice.provided ? ord.statedPrice.value : ''} onChange={event => { const value = event.target.value; setExtractedOrders(previous => previous.map(order => order.id === ord.id ? refreshOrder({ ...order, statedPrice: { ...order.statedPrice, provided: value !== '', value: Number(value) } }) : order)); }} className="ml-2 w-28 rounded-lg border border-slate-200 p-1" placeholder="Optional" />
                        </div>
                        {ord.entryKind !== 'EXCHANGE' && <div><label className="text-slate-500" htmlFor={`discount_${ord.id}`}>Order discount (%)</label><NumberInput id={`discount_${ord.id}`} type="number" min="0" max="100" step="0.01" value={ord.discountPercent?.provided ? ord.discountPercent.value : ''} onChange={event => { const value = event.target.value; setExtractedOrders(previous => previous.map(order => order.id === ord.id ? refreshOrder({ ...order, discountPercent: { confidence: 'HIGH', provided: value !== '', value: Number(value) } }) : order)); }} className="ml-2 w-20 rounded-lg border border-slate-200 p-1" placeholder="Optional" /></div>}
                        <div><span className="text-slate-500">{ord.entryKind === 'EXCHANGE' ? 'To collect: ' : 'Order total: '}</span><span className="font-bold text-slate-900"><Money>{ord.totalAmount.value.toLocaleString()}</Money></span>
                          {ord.entryKind !== 'EXCHANGE' && extractedDiscount(ord).amount > 0 && <span className="ml-1.5 text-emerald-700">− <Money>{extractedDiscount(ord).amount.toLocaleString()}</Money> ({extractedDiscount(ord).percent}% off)</span>}
                          {ord.entryKind !== 'EXCHANGE' && ord.trail && (ord.trail.offerDiscount > 0 || ord.trail.customerDiscount > 0) && (
                            <span className="block text-[11px] text-slate-500">MRP {ord.trail.mrpTotal.toLocaleString()}{ord.trail.offerDiscount > 0 ? ` · offers −${ord.trail.offerDiscount.toLocaleString()}` : ''}{ord.trail.customerDiscount > 0 ? ` · customer discount −${ord.trail.customerDiscount.toLocaleString()}` : ''}</span>
                          )}</div>
                        {ord.entryKind !== 'EXCHANGE' && (ord.trail?.customerDiscount || 0) > 0 && (
                          <div><label className="text-slate-500" htmlFor={`reason_${ord.id}`}>Discount reason</label>
                            <select id={`reason_${ord.id}`} value={ord.customerDiscountReason || ''} onChange={event => setExtractedOrders(previous => previous.map(order => order.id === ord.id ? { ...order, customerDiscountReason: event.target.value } : order))} className="ml-2 rounded-lg border border-slate-200 p-1">
                              <option value="">Not given</option>{DISCOUNT_REASONS.map(reason => <option key={reason} value={reason}>{reason}</option>)}
                            </select></div>
                        )}
                        <div><label className="text-slate-500" htmlFor={`assignee_${ord.id}`}>Responsible person</label><select id={`assignee_${ord.id}`} value={ord.assignedToId || currentUser.id} onChange={event => handleUpdateOrderField(ord.id, 'assignedToId', event.target.value)} className="ml-2 rounded-lg border border-slate-200 p-1">{d2cAssignees(currentUser, db.getUsers(), ord.brandCode.value).map(user => <option key={user.id} value={user.id}>{user.fullName}</option>)}</select></div>
                        <div>
                          <label className="text-slate-500" htmlFor={`payment_${ord.id}`}>Payment</label>
                          <select id={`payment_${ord.id}`} value={ord.paymentTerms.value} onChange={event => handleUpdateOrderField(ord.id, 'paymentTerms', event.target.value)} className="ml-2 rounded-lg border border-slate-200 p-1"><option value="COD">COD</option><option value="Prepaid">Prepaid</option></select>
                        </div>
                        <div>
                          <label className="text-slate-500" htmlFor={`channel_${ord.id}`}>Sales channel</label>
                          <select id={`channel_${ord.id}`} value={ord.salesChannel ?? sourceChannel} onChange={event => handleUpdateOrderField(ord.id, 'salesChannel', event.target.value)} className="ml-2 rounded-lg border border-slate-200 p-1 text-slate-800">{(!sourceChannel || ord.salesChannel === '') && <option value="">Choose channel</option>}{channels.map(channel => <option key={channel} value={channel}>{channel}</option>)}</select>
                        </div>
                        <div>
                          <label className="text-slate-500" htmlFor={`delivery_${ord.id}`}>Logistics</label>
                          <select id={`delivery_${ord.id}`} value={ord.deliveryMethod.value || deliveryMethods[0]} onChange={event => handleUpdateOrderField(ord.id, 'deliveryMethod', event.target.value)} className="ml-2 rounded-lg border border-slate-200 p-1 text-slate-800">{activeOrderOptionNames(orderOptions, 'deliveryMethods', ord.deliveryMethod.value).map(method => <option key={method} value={method}>{method}{deliveryMethods.includes(method) ? '' : ' (archived — choose another)'}</option>)}</select>
                        </div>
                      </div>

                      {canCreateOrders && <div className="flex items-center gap-2">
                        {(ord.extractionErrors.length > 0 || addOnTarget(ord)?.problem) ? (
                          <button
                            type="button"
                            onClick={() => {
                              toast.error(
                                'Cannot Push Incomplete Order',
                                ord.extractionErrors[0] || addOnTarget(ord)?.problem
                              );
                            }}
                            className="shrink-0 whitespace-nowrap px-4 py-1.5 bg-rose-100 text-rose-800 font-bold rounded-xl hover:bg-rose-200 transition flex items-center gap-1.5 shadow-xs text-xs border border-rose-300"
                          >
                            <AlertCircle className="w-3.5 h-3.5 text-rose-600" />
                            Fix errors to push
                          </button>
                        ) : (
                          <button
                            onClick={() => {
                              const target = addOnTarget(ord)?.order;
                              const unsaved = target && extractedOrders.find(order => order.id === target.id);
                              executePushOrders(unsaved ? [unsaved, ord] : [ord]);
                            }}
                            disabled={isSubmitting}
                            className="shrink-0 whitespace-nowrap px-4 py-1.5 bg-blue-600 text-white font-bold rounded-xl hover:bg-blue-700 disabled:bg-blue-300 transition flex items-center gap-1.5 shadow-xs"
                          >
                            {isSubmitting ? <><ButtonRing estimateMs={2500} />Saving…</> : <><Check className="w-3.5 h-3.5" />{ord.entryKind === 'ADD_ON' ? 'Add to order' : ord.entryKind === 'CHANGE' ? 'Update order' : ord.entryKind === 'EXCHANGE' ? 'Save exchange' : 'Push This Order'}</>}
                          </button>
                        )}
                      </div>}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Pushed Success Notification */}
        {pushedSummary && (
          <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-2xl flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <CheckCircle className="w-5 h-5 text-emerald-600 shrink-0" />
              <div>
                <h3 className="text-xs font-bold text-emerald-950">
                  {pushedSummary.count} order(s) saved
                </h3>
                <p className="text-[11px] text-emerald-700 mt-0.5">
                  Assigned numbers: {pushedSummary.orderNumbers.join(', ')}. View on Daily Orders or Dashboard.
                </p>
              </div>
            </div>
            <Link
              href="/orderflow/daily-orders"
              className="px-3 py-1.5 bg-emerald-600 text-white rounded-xl text-xs font-bold hover:bg-emerald-700 transition"
            >
              View daily orders
            </Link>
          </div>
        )}

        {/* Extraction History Table (9d) */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Clock className="w-4 h-4 text-slate-500" />
              Recent extraction trail
            </h2>
            {history.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setHistory([]);
                  localStorage.removeItem(historyKey);
                }}
                className="text-[11px] text-slate-500 hover:text-rose-600 font-semibold"
              >
                Clear history
              </button>
            )}
          </div>

          {history.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-500">
              No recent extractions yet. Paste customer WhatsApp/social media chats above to extract orders.
            </div>
          ) : (
            <div className="overflow-x-auto" tabIndex={0}>
              <table className="w-full text-left text-xs text-slate-600">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 font-semibold">
                  <tr>
                    <th className="py-2.5 px-3">Time</th>
                    <th className="py-2.5 px-3">Customer</th>
                    <th className="py-2.5 px-3">Brand</th>
                    <th className="py-2.5 px-3">Products</th>
                    <th className="py-2.5 px-3">Amount</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3">Order #</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-medium">
                  {<PagedList items={history} label="saves" pageSize={10} asRow render={(pageRows) => pageRows.map((item) => (
                    <tr key={item.id} className="hover:bg-slate-50/50">
                      <td className="py-2.5 px-3 text-slate-500">{item.timestamp}</td>
                      <td className="py-2.5 px-3 font-semibold text-slate-800">
                        {item.customerName}
                        <span className="block text-[11px] text-slate-500 font-normal">{item.customerPhone}</span>
                      </td>
                      <td className="py-2.5 px-3">
                        <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-slate-100 text-slate-700">
                          {item.brandCode}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 max-w-xs truncate text-slate-700">{item.productSummary}</td>
                      <td className="py-2.5 px-3 font-bold text-slate-900"><Money>{item.totalAmount.toLocaleString()}</Money></td>
                      <td className="py-2.5 px-3">
                        {item.status === 'PUSHED' ? (
                          <span className="inline-flex items-center gap-1 text-emerald-700 font-bold text-[11px] bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">
                            <Check className="w-3 h-3" /> PUSHED
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-slate-500 font-bold text-[11px] bg-slate-100 px-2 py-0.5 rounded-full">
                            DISCARDED
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 font-mono font-bold text-blue-600">
                        {item.orderNumber || '—'}
                      </td>
                    </tr>
                  ))} />}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Confirmation Modal */}
        {showConfirmModal && (
          <Portal><div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4">
            <div className="w-full max-w-md bg-white rounded-2xl p-6 shadow-xl space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-bold text-slate-900">Confirm batch push</h3>
                <button onClick={() => setShowConfirmModal(false)} className="text-slate-500 hover:text-slate-600">
                  <X className="w-5 h-5" />
                </button>
              </div>

              <p className="text-xs text-slate-600">
                You are about to push{' '}
                <strong>
                  {pushMode === 'ALL' ? extractedOrders.length : selectedOrderIds.size} order(s)
                </strong>{' '}
                into the live database. Customer profiles will be created or updated for commercial orders.
              </p>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  onClick={() => setShowConfirmModal(false)}
                  className="px-4 py-2 border border-slate-200 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  onClick={() => {
                    const targets =
                      pushMode === 'ALL'
                        ? extractedOrders
                        : extractedOrders.filter((o) => selectedOrderIds.has(o.id));
                    executePushOrders(targets);
                  }}
                  disabled={isSubmitting}
                  className="px-5 py-2 bg-emerald-600 text-white rounded-xl text-xs font-bold hover:bg-emerald-700 disabled:bg-emerald-300 shadow-xs flex items-center gap-1.5"
                >
                  {isSubmitting && (
                    <span className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin inline-block" />
                  )}
                  {isSubmitting ? <><ButtonRing estimateMs={2500} />Saving orders…</> : 'Confirm & Push Orders'}
                </button>
              </div>
            </div>
          </div></Portal>
        )}
        {duplicatePrompt && (
          <Portal><div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4">
            <div className="w-full max-w-lg bg-white rounded-2xl p-6 shadow-xl space-y-4 max-h-[90vh] overflow-y-auto" role="dialog" aria-modal="true" aria-label="Order already pushed">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-bold text-slate-900">{duplicatePrompt.hits.length === 1 ? 'This order looks already pushed' : `${duplicatePrompt.hits.length} orders look already pushed`}</h3>
                <button onClick={() => setDuplicatePrompt(null)} className="text-slate-500 hover:text-slate-600" aria-label="Close"><X className="w-5 h-5" /></button>
              </div>
              <p className="text-xs text-slate-600">Nothing has been saved yet. Same customer, same day and same items already exist. Do you want to create a new order anyway?</p>
              <ul className="space-y-2">
                {duplicatePrompt.hits.map(hit => {
                  const message = duplicatePrompt.orders.find(order => order.id === hit.clientId);
                  return (
                    <li key={hit.clientId} className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-slate-700">
                      <p className="font-semibold text-slate-900">{message?.customerName.value || 'Customer'} · {message?.customerPhone.value}</p>
                      <p className="mt-0.5">{hit.sameBatch
                        ? <>Same as <strong>{hit.orderNumber}</strong>, which you are pushing together with it.</>
                        : <>Already saved as <strong>{displayDocumentId(hit.orderNumber)}</strong> on {hit.orderDateAd} ({hit.status.toLowerCase()}), NPR {hit.totalAmount.toLocaleString()}.</>}</p>
                      <p className="mt-0.5 text-slate-500">{hit.items}</p>
                    </li>
                  );
                })}
              </ul>
              <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
                <button onClick={() => setDuplicatePrompt(null)} className="px-4 py-2 border border-slate-200 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-50">Go back</button>
                <button onClick={skipDuplicates} className="px-4 py-2 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 hover:bg-slate-50">{duplicatePrompt.hits.length === 1 ? 'Skip this one' : 'Skip these'}</button>
                <button onClick={createDuplicatesAnyway} disabled={isSubmitting} className="px-5 py-2 bg-emerald-600 text-white rounded-xl text-xs font-bold hover:bg-emerald-700 disabled:bg-emerald-300 shadow-xs">Create new order anyway</button>
              </div>
            </div>
          </div></Portal>
        )}
      </div>
    </PageGuard>
  );
}
