/**
 * Draws the order challan onto A4 sheets with the browser's own text engine and wraps them in a PDF,
 * so a phone can share or save the challan without a print dialog. Browser only.
 *
 * It reads the same ChallanModel as the on-screen page, so the two cannot drift apart.
 * Nepali text comes out right because the browser, not a PDF library, shapes the letters.
 */
import { buildPdf, type PdfPage } from './pdf-pages';
import { nativeTrackerAvailable } from './native-tracker';
import { nativeShareFile } from './native-downloads';
import type { ChallanModel } from './challan';

const PAGE_W = 210;
const PAGE_H = 297;
const MARGIN = 12;
const CONTENT_W = PAGE_W - MARGIN * 2;
const X0 = MARGIN;
const X1 = PAGE_W - MARGIN;
const DPI = 200;
const PX_PER_MM = DPI / 25.4;
/** Millimetres in one point. */
const PT = 25.4 / 72;
const BOTTOM = PAGE_H - MARGIN - 6;
const SANS = '"Inter", "Noto Sans", "Noto Sans Devanagari", system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
const MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, "Liberation Mono", monospace';
const GREY = '#475569';
const LIGHT = '#cbd5e1';

interface Style { size: number; bold?: boolean; mono?: boolean; color?: string }
interface Sheet { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D }
interface Cursor { sheets: Sheet[]; sheet: Sheet; y: number }

const px = (mm: number) => mm * PX_PER_MM;
const lineHeight = (s: Style) => s.size * PT * 1.35;

function newSheet(): Sheet {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(px(PAGE_W));
  canvas.height = Math.round(px(PAGE_H));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This browser cannot draw the challan.');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.textBaseline = 'alphabetic';
  return { canvas, ctx };
}

function applyStyle(ctx: CanvasRenderingContext2D, s: Style) {
  ctx.font = `${s.bold ? 700 : 400} ${px(s.size * PT)}px ${s.mono ? MONO : SANS}`;
  ctx.fillStyle = s.color || '#000000';
}

function widthOf(ctx: CanvasRenderingContext2D, text: string, s: Style): number {
  applyStyle(ctx, s);
  return ctx.measureText(text).width / PX_PER_MM;
}

/** Breaks text into lines that fit `maxMm`; a very long word is cut where it has to be. */
function wrap(ctx: CanvasRenderingContext2D, text: string, s: Style, maxMm: number): string[] {
  const out: string[] = [];
  for (const paragraph of String(text).split(/\r?\n/)) {
    let line = '';
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const trial = line ? `${line} ${word}` : word;
      if (widthOf(ctx, trial, s) <= maxMm) { line = trial; continue; }
      if (line) { out.push(line); line = ''; }
      let piece = '';
      for (const ch of Array.from(word)) {
        if (piece && widthOf(ctx, piece + ch, s) > maxMm) { out.push(piece); piece = ch; } else piece += ch;
      }
      line = piece;
    }
    out.push(line);
  }
  return out.length ? out : [''];
}

/** Draws lines of text from `top`; returns the height used. */
function drawLines(sheet: Sheet, lines: string[], x: number, top: number, s: Style, align: 'left' | 'right' | 'center' = 'left'): number {
  const { ctx } = sheet;
  applyStyle(ctx, s);
  ctx.textAlign = align;
  const h = lineHeight(s);
  lines.forEach((line, i) => ctx.fillText(line, px(x), px(top + i * h + (h - s.size * PT) / 2 + s.size * PT * 0.86)));
  ctx.textAlign = 'left';
  return lines.length * h;
}

function rule(sheet: Sheet, y: number, thickness: number, color = '#000000', x1 = X0, x2 = X1) {
  sheet.ctx.fillStyle = color;
  sheet.ctx.fillRect(px(x1), px(y), px(x2 - x1), Math.max(1, px(thickness)));
}

function box(sheet: Sheet, x: number, y: number, size: number) {
  const { ctx } = sheet;
  ctx.strokeStyle = '#000000';
  ctx.lineWidth = Math.max(1, px(0.25));
  ctx.strokeRect(px(x), px(y), px(size), px(size));
}

function ensure(c: Cursor, need: number, onNewPage?: () => void) {
  if (c.y + need <= BOTTOM) return;
  c.sheet = newSheet();
  c.sheets.push(c.sheet);
  c.y = MARGIN;
  onNewPage?.();
}

const H1: Style = { size: 16, bold: true };
const BRAND: Style = { size: 14, bold: true };
const SMALL_GREY: Style = { size: 8, color: GREY };
const LABEL: Style = { size: 7.5, bold: true, color: GREY };
const BODY: Style = { size: 9 };
const BODY_BOLD: Style = { size: 9, bold: true };
const NAME: Style = { size: 11, bold: true };
const HEAD: Style = { size: 8, bold: true };
const DETAIL: Style = { size: 7.5, color: GREY };

/** Draws the challan onto as many A4 sheets as it needs. */
export function drawChallan(model: ChallanModel, printedAt: Date = new Date()): HTMLCanvasElement[] {
  const first = newSheet();
  const c: Cursor = { sheets: [first], sheet: first, y: MARGIN };
  const probe = first.ctx;

  // Letterhead
  const hasOrder = Boolean(model.storeOrder);
  drawLines(c.sheet, ['Brand Bucket'], X0, c.y, BRAND);
  drawLines(c.sheet, ['Kathmandu, Nepal'], X0, c.y + 6.2, SMALL_GREY);
  drawLines(c.sheet, ['Order challan'], X1, c.y, H1, 'right');
  drawLines(c.sheet, [model.dispatchNumber], X1, c.y + 7.4, { size: 11, bold: true, mono: true }, 'right');
  if (hasOrder) drawLines(c.sheet, [`Store order ${model.storeOrder}`], X1, c.y + 13, { size: 8, mono: true }, 'right');
  c.y += hasOrder ? 18.5 : 14.5;
  rule(c.sheet, c.y, 0.5);
  c.y += 3.5;

  // To / details
  const colW = 88;
  const left: { lines: string[]; style: Style }[] = [
    { lines: wrap(probe, model.to, NAME, colW), style: NAME },
    ...(model.toBranchOf ? [{ lines: wrap(probe, model.toBranchOf, BODY, colW), style: BODY }] : []),
    ...(model.address ? [{ lines: wrap(probe, model.address, BODY, colW), style: BODY }] : []),
    ...(model.contact ? [{ lines: wrap(probe, model.contact, BODY, colW), style: BODY }] : []),
  ];
  const rightX = X0 + 100;
  const valueX = rightX + 27;
  const valueW = X1 - valueX;
  const right = model.details.map((row) => ({ label: row.label, lines: wrap(probe, row.value, BODY, valueW) }));
  const leftHeight = lineHeight(LABEL) + left.reduce((sum, block) => sum + block.lines.length * lineHeight(block.style), 0);
  const rightHeight = right.reduce((sum, row) => sum + row.lines.length * lineHeight(BODY), 0);
  const blockHeight = Math.max(leftHeight, rightHeight);
  ensure(c, blockHeight + 8);
  let ly = c.y;
  ly += drawLines(c.sheet, ['TO'], X0, ly, LABEL);
  for (const block of left) ly += drawLines(c.sheet, block.lines, X0, ly, block.style);
  let ry = c.y;
  for (const row of right) {
    drawLines(c.sheet, [row.label], rightX, ry, { ...BODY, color: GREY });
    ry += drawLines(c.sheet, row.lines, valueX, ry, BODY);
  }
  c.y += blockHeight + 3;
  rule(c.sheet, c.y, 0.2, LIGHT);
  c.y += 3;

  // Table
  const money = model.withMoney;
  const widths = { no: 8, cartons: 16, loose: 14, units: 14, rate: money ? 16 : 0, amount: money ? 24 : 0, packed: 14 };
  const productW = CONTENT_W - Object.values(widths).reduce((a, b) => a + b, 0);
  const xs = {
    no: X0,
    product: X0 + widths.no,
    cartons: X0 + widths.no + productW + widths.cartons,
    loose: X0 + widths.no + productW + widths.cartons + widths.loose,
    units: X0 + widths.no + productW + widths.cartons + widths.loose + widths.units,
    rate: X0 + widths.no + productW + widths.cartons + widths.loose + widths.units + widths.rate,
    amount: X0 + widths.no + productW + widths.cartons + widths.loose + widths.units + widths.rate + widths.amount,
    packed: X1 - widths.packed / 2,
  };
  const pad = 2;
  const tableHeader = () => {
    rule(c.sheet, c.y, 0.25);
    const base = c.y + 1.4;
    drawLines(c.sheet, ['#'], xs.no, base, HEAD);
    drawLines(c.sheet, ['Product'], xs.product, base, HEAD);
    drawLines(c.sheet, ['Cartons'], xs.cartons - pad, base, HEAD, 'right');
    drawLines(c.sheet, ['Loose'], xs.loose - pad, base, HEAD, 'right');
    drawLines(c.sheet, ['Units'], xs.units - pad, base, HEAD, 'right');
    if (money) {
      drawLines(c.sheet, ['Rate'], xs.rate - pad, base, HEAD, 'right');
      drawLines(c.sheet, ['Amount'], xs.amount - pad, base, HEAD, 'right');
    }
    drawLines(c.sheet, ['Packed'], xs.packed, base, HEAD, 'center');
    c.y += 6.2;
    rule(c.sheet, c.y, 0.25);
  };
  ensure(c, 20);
  tableHeader();

  for (const row of model.rows) {
    const nameLines = wrap(probe, row.name, BODY_BOLD, productW - pad);
    const detailLines = row.detail ? wrap(probe, row.detail, DETAIL, productW - pad) : [];
    const height = Math.max(8, 1.6 + nameLines.length * lineHeight(BODY_BOLD) + detailLines.length * lineHeight(DETAIL) + 1.6);
    ensure(c, height, tableHeader);
    const top = c.y + 1.6;
    drawLines(c.sheet, [String(row.no)], xs.no, top, BODY);
    const used = drawLines(c.sheet, nameLines, xs.product, top, BODY_BOLD);
    if (detailLines.length) drawLines(c.sheet, detailLines, xs.product, top + used, DETAIL);
    drawLines(c.sheet, [row.cartons], xs.cartons - pad, top, BODY, 'right');
    drawLines(c.sheet, [row.loose], xs.loose - pad, top, BODY, 'right');
    drawLines(c.sheet, [row.units], xs.units - pad, top, BODY_BOLD, 'right');
    if (money) {
      drawLines(c.sheet, [row.rate], xs.rate - pad, top, BODY, 'right');
      drawLines(c.sheet, [row.amount], xs.amount - pad, top, BODY, 'right');
    }
    box(c.sheet, xs.packed - 2, top + 0.4, 4);
    c.y += height;
    rule(c.sheet, c.y, 0.15, LIGHT);
  }

  // Total
  ensure(c, 9);
  const totalTop = c.y + 1.6;
  drawLines(c.sheet, [model.totalLabel], xs.product, totalTop, BODY_BOLD);
  drawLines(c.sheet, [model.totalUnits], xs.units - pad, totalTop, BODY_BOLD, 'right');
  if (money && model.totalValue) drawLines(c.sheet, [model.totalValue], xs.amount - pad, totalTop, BODY_BOLD, 'right');
  c.y += 7;
  rule(c.sheet, c.y, 0.5);
  c.y += 3;

  // Note
  if (model.note) {
    const noteLines = wrap(probe, `Note: ${model.note}`, BODY, CONTENT_W);
    ensure(c, noteLines.length * lineHeight(BODY) + 2);
    c.y += drawLines(c.sheet, noteLines, X0, c.y, BODY) + 2;
  }

  // Signatures and footer travel together so they never split across sheets.
  ensure(c, 44);
  c.y += 10;
  const gap = 8;
  const sigW = (CONTENT_W - gap * 2) / 3;
  ['Packed by', 'Checked by', 'Received by (store stamp and signature)'].forEach((label, i) => {
    const x = X0 + i * (sigW + gap);
    rule(c.sheet, c.y + 13, 0.25, '#000000', x, x + sigW);
    const labelLines = wrap(probe, label, { size: 8 }, sigW);
    const h = drawLines(c.sheet, labelLines, x, c.y + 14, { size: 8 });
    drawLines(c.sheet, ['Date:'], x, c.y + 14 + h, { size: 8, color: GREY });
  });
  c.y += 31;
  drawLines(c.sheet, [`Printed ${printedAt.toLocaleString('en-GB', { timeZone: 'Asia/Kathmandu' })} from Brand Bucket Analytics.`], X0, c.y, { size: 8, color: '#64748b' });

  if (c.sheets.length > 1) {
    c.sheets.forEach((sheet, i) => drawLines(sheet, [`Page ${i + 1} of ${c.sheets.length}`], X1, PAGE_H - MARGIN - 2, { size: 7.5, color: '#64748b' }, 'right'));
  }
  return c.sheets.map((sheet) => sheet.canvas);
}

function jpegBytes(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) return reject(new Error('The browser could not make the picture of the challan.'));
      blob.arrayBuffer().then((buffer) => resolve(new Uint8Array(buffer)), reject);
    }, 'image/jpeg', 0.92);
  });
}

async function fontsReady() {
  try {
    await document.fonts?.ready;
    await Promise.all([`400 16px ${SANS}`, `700 16px ${SANS}`].map((font) => document.fonts?.load(font, 'Aa अ')));
  } catch { /* the system fonts are used */ }
}

/** The challan as a PDF file ready to share or save. */
export async function makeChallanPdf(model: ChallanModel, printedAt: Date = new Date()): Promise<File> {
  await fontsReady();
  const canvases = drawChallan(model, printedAt);
  const pages: PdfPage[] = [];
  for (const canvas of canvases) pages.push({ jpeg: await jpegBytes(canvas), width: canvas.width, height: canvas.height });
  const bytes = buildPdf(pages, `Challan ${model.dispatchNumber}`);
  return new File([bytes as BlobPart], model.fileName, { type: 'application/pdf' });
}

/** True when this phone's "Share" sheet can take a PDF file (WhatsApp, Drive, Files…). */
export function canSharePdf(): boolean {
  try {
    if (nativeTrackerAvailable()) return true; // the Android app opens its own share sheet
    if (typeof navigator === 'undefined' || typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') return false;
    return navigator.canShare({ files: [new File([new Uint8Array(1)], 'a.pdf', { type: 'application/pdf' })] });
  } catch { return false; }
}

/** Opens the phone's Share sheet with the PDF. 'cancelled' when the person closed it. */
export async function sharePdf(file: File, title: string): Promise<'shared' | 'cancelled'> {
  try {
    if (nativeTrackerAvailable()) { await nativeShareFile(file, title); return 'shared'; }
    await navigator.share({ files: [file], title });
    return 'shared';
  } catch (error) {
    if ((error as { name?: string })?.name === 'AbortError') return 'cancelled';
    throw error;
  }
}

/** Saves the PDF to the device's downloads. */
export function downloadPdf(file: File) {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
