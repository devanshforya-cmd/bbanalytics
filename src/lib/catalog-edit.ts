import type { Combo, Product } from './types';

export class CatalogInputError extends Error { readonly status = 400; }
/** Names and match phrases are pasted from product pages, so they are long. */
const NAME_MAX = 300, KEYWORD_MAX = 300;
/**
 * A required text field. `saved` is what is already stored: a value that is still exactly what is saved is
 * never refused for its length or characters, so a record created under older, looser rules can always be
 * edited (changing its price must not fail because of its 240-character name). Anything new or changed
 * is checked, and the message names the field and says what to change.
 */
const text = (value: unknown, label: string, max = 120, saved?: string) => {
  const clean = typeof value === 'string' ? value.trim() : '';
  if (!clean) throw new CatalogInputError(`${label} is required.`);
  if (saved !== undefined && clean === saved.trim()) return clean;
  if (clean.length > max) throw new CatalogInputError(`${label} is too long: ${clean.length} characters, and the most allowed is ${max}. Shorten it and save again.`);
  if (/[\u0000-\u001f\u007f]/.test(clean)) throw new CatalogInputError(`${label} cannot contain line breaks or control characters.`);
  return clean;
};
const price = (value: unknown, label: string) => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value > 1_000_000_000 || Math.abs(value * 100 - Math.round(value * 100)) > 1e-6) throw new CatalogInputError(`${label} must be a positive amount with at most two decimal places.`);
  return value;
};
const quantity = (value: unknown, label: string, minimum: number) => {
  if (!Number.isSafeInteger(value) || (value as number) < minimum || (value as number) > 10000) throw new CatalogInputError(`${label} must be a whole number between ${minimum} and 10000.`);
  return value as number;
};
const keywords = (value: unknown, saved: string[] = []) => {
  if (!Array.isArray(value) || value.length > Math.max(100, saved.length)) throw new CatalogInputError('Use at most 100 matching keywords.');
  const kept = new Set(saved.map(word => word.trim()));
  return [...new Set(value.map(item => {
    const word = typeof item === 'string' ? item.trim() : '';
    return text(item, `Keyword “${word.length > 40 ? `${word.slice(0, 40)}…` : word}”`, KEYWORD_MAX, kept.has(word) ? word : undefined);
  }))];
};
const uniqueSku = (sku: string, id: string, catalogue: { id: string; sku?: string }[]) => {
  if (catalogue.some(item => item.id !== id && item.sku?.trim().toLowerCase() === sku.toLowerCase())) throw new CatalogInputError('Another product or combo already uses this SKU.');
};

export function editProduct(current: Product, updates: Record<string, unknown>, catalogue: { id: string; sku?: string }[]): Product {
  const name = text(updates.name, 'Product name', NAME_MAX, current.name), sku = text(updates.sku, 'SKU', 80, current.sku).toUpperCase(), category = text(updates.category, 'Category', 120, current.category);
  if (sku.toLowerCase() !== current.sku.toLowerCase()) uniqueSku(sku, current.id, catalogue);
  const mrp = price(updates.mrp, 'MRP');
  const caseSize = updates.caseSize === '' || updates.caseSize == null ? current.caseSize : quantity(updates.caseSize, 'Case size', 1);
  const thresholdQty = quantity(updates.thresholdQty, 'Threshold quantity', 0);
  if (!['CASES','PIECES','BOTH'].includes(String(updates.orderUnitMode))) throw new CatalogInputError('Choose a valid order unit.');
  const optional = (value: unknown, label: string, max: number) => {
    if (value === undefined) return undefined;
    const clean = String(value ?? '').trim().replace(/\s+/g, ' ');
    if (clean.length > max || /[\u0000-\u001f\u007f]/.test(clean)) throw new CatalogInputError(`${label} must be at most ${max} characters.`);
    return clean || undefined;
  };
  const alias = updates.alias === undefined ? current.alias : optional(updates.alias, 'Short name', 60);
  const barcode = updates.barcode === undefined ? current.barcode : optional(String(updates.barcode ?? '').replace(/\s+/g, ''), 'Barcode', 32);
  if (barcode && !/^[0-9A-Za-z-]+$/.test(barcode)) throw new CatalogInputError('A barcode may only contain letters, digits and dashes.');
  const subBrandId = updates.subBrandId === undefined ? current.subBrandId : (typeof updates.subBrandId === 'string' && updates.subBrandId ? updates.subBrandId : undefined);
  const next: Product = { ...current, name, sku, category, mrp, ...(current.unitPrice === current.mrp ? { unitPrice: mrp } : {}),
    caseSize, thresholdQty, orderUnitMode: updates.orderUnitMode as Product['orderUnitMode'], keywords: keywords(updates.keywords, current.keywords), extractorKeywords: keywords(updates.extractorKeywords, current.extractorKeywords) };
  // Empty optional fields are removed rather than stored blank; the sub-brand is checked against the brand on save.
  for (const [key, value] of [['alias', alias], ['barcode', barcode], ['subBrandId', subBrandId]] as const) { if (value) (next as any)[key] = value; else delete (next as any)[key]; }
  return next;
}

export function editCombo(current: Combo, updates: Record<string, unknown>, products: Product[], catalogue: { id: string; sku?: string }[], editor: string): Combo {
  const name = text(updates.name, 'Combo name', NAME_MAX, current.name), sku = text(updates.sku, 'SKU', 80, current.sku).toUpperCase();
  if (sku.toLowerCase() !== current.sku.toLowerCase()) uniqueSku(sku, current.id, catalogue);
  const description = typeof updates.description === 'string' ? updates.description.trim() : '';
  if (description !== (current.description || '').trim() && (description.length > 500 || /[\u0000-\u001f\u007f]/.test(description))) throw new CatalogInputError(`Description is too long or has line breaks: ${description.length} characters, and the most allowed is 500.`);
  if (!Array.isArray(updates.items) || updates.items.length < 1 || updates.items.length > 50) throw new CatalogInputError('Choose between 1 and 50 combo products.');
  const seen = new Set<string>();
  const items = updates.items.map((item: any) => {
    if (!item || typeof item.productId !== 'string' || seen.has(item.productId)) throw new CatalogInputError('Choose each combo product only once.');
    seen.add(item.productId);
    const product = products.find(entry => entry.id === item.productId && entry.brandCode === current.brandCode && entry.active !== false);
    if (!product) throw new CatalogInputError('Choose active products from the combo’s brand.');
    return { productId: product.id, productName: product.name, quantity: quantity(item.quantity, 'Product quantity', 1), mrp: price(product.mrp, 'Product MRP') };
  });
  const totalOriginalMrp = Math.round(items.reduce((sum, item) => sum + item.mrp * item.quantity, 0) * 100) / 100;
  const comboPrice = price(updates.comboPrice, 'Combo price');
  if (comboPrice > totalOriginalMrp + 0.005) throw new CatalogInputError('Combo price cannot exceed the current total MRP of its products.');
  if (typeof updates.priceDetectionEnabled !== 'boolean') throw new CatalogInputError('Choose whether price-based combo detection is enabled.');
  return { ...current, name, sku, description, items, componentProductIds: items.map(item => item.productId), totalOriginalMrp,
    comboPrice, comboMrp: comboPrice, savingsPct: Math.round((1 - comboPrice / totalOriginalMrp) * 1000) / 10,
    extractorKeywords: keywords(updates.extractorKeywords, current.extractorKeywords), priceDetectionEnabled: updates.priceDetectionEnabled,
    editHistory: [{ timestamp: new Date().toISOString(), changedBy: editor, note: 'Combo details updated', previousMrp: current.comboPrice, newMrp: comboPrice }, ...(current.editHistory || [])].slice(0, 100) };
}
