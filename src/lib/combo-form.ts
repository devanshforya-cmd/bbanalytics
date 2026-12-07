/** The product lines of the "create combo" form: as many as the person wants, checked in one place. */
import type { Product } from './types';

export interface ComboLine { id: string; productId: string; quantity: number }

let counter = 0;
/** A new, empty line. The id only keeps the rows steady on screen while others are added or removed. */
export const newComboLine = (): ComboLine => ({ id: `line-${++counter}`, productId: '', quantity: 1 });

const chosen = (lines: ComboLine[]) => lines.filter((line) => line.productId);

/** Products a line may pick from: the brand's active products, minus those already used on another line. */
export function productsForLine(lines: ComboLine[], lineId: string, products: Product[], brandCode: string): Product[] {
  const taken = new Set(chosen(lines).filter((line) => line.id !== lineId).map((line) => line.productId));
  return products.filter((product) => product.brandCode === brandCode && product.active !== false && !taken.has(product.id));
}

/** The combined MRP of everything picked so far (a line with no product, or a bad quantity, counts for nothing). */
export function comboLinesMrp(lines: ComboLine[], products: Product[]): number {
  return chosen(lines).reduce((sum, line) => {
    const product = products.find((entry) => entry.id === line.productId);
    return product ? sum + product.mrp * (Number.isFinite(line.quantity) && line.quantity > 0 ? line.quantity : 1) : sum;
  }, 0);
}

export type ComboItems =
  | { ok: true; items: { productId: string; productName: string; quantity: number; mrp: number }[]; componentProductIds: string[]; originalMrp: number }
  | { ok: false; error: string };

/** Turn the form's lines into the combo's items, or say what is wrong in words the person can act on. */
export function buildComboItems(lines: ComboLine[], products: Product[], brandCode: string): ComboItems {
  const picked = chosen(lines);
  if (!picked.length) return { ok: false, error: 'Add at least one product to the combo.' };
  const seen = new Set<string>();
  const items: Extract<ComboItems, { ok: true }>['items'] = [];
  let originalMrp = 0;
  for (const line of picked) {
    const product = products.find((entry) => entry.id === line.productId && entry.brandCode === brandCode && entry.active !== false);
    if (!product) return { ok: false, error: 'Choose active products from the selected brand.' };
    if (seen.has(product.id)) return { ok: false, error: `${product.name} is in the combo twice. Use one line and raise its quantity.` };
    if (!Number.isSafeInteger(line.quantity) || line.quantity <= 0) return { ok: false, error: `Enter a whole-number quantity of 1 or more for ${product.name}.` };
    seen.add(product.id);
    items.push({ productId: product.id, productName: product.name, quantity: line.quantity, mrp: product.mrp });
    originalMrp += product.mrp * line.quantity;
  }
  return { ok: true, items, componentProductIds: items.map((item) => item.productId), originalMrp };
}
