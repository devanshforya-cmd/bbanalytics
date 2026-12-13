import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPdf, A4_POINTS } from '../src/lib/pdf-pages.ts';
import { buildChallanModel, challanFileName } from '../src/lib/challan.ts';

const fakeJpeg = (n: number) => new Uint8Array(Array.from({ length: n }, (_, i) => (i * 7 + 3) % 256));

test('the PDF writer lays out a valid file: header, xref offsets that point at their objects, trailer', () => {
  const pdf = buildPdf([{ jpeg: fakeJpeg(500), width: 100, height: 140 }, { jpeg: fakeJpeg(321), width: 100, height: 140 }], 'Challan DP-0045 (test)');
  const text = Buffer.from(pdf).toString('latin1');
  assert.ok(text.startsWith('%PDF-1.4'));
  assert.ok(text.trimEnd().endsWith('%%EOF'));
  assert.match(text, /\/Count 2 /);
  assert.ok(text.includes(`/MediaBox [0 0 ${A4_POINTS.width} ${A4_POINTS.height}]`));
  assert.ok(text.includes('/Filter /DCTDecode /Length 500'));
  assert.ok(text.includes('/Filter /DCTDecode /Length 321'));
  assert.ok(!text.includes('(test)') || !text.includes('\\('), 'brackets are stripped from the title');
  const startxref = Number(/startxref\n(\d+)\n%%EOF/.exec(text)![1]);
  assert.ok(text.slice(startxref).startsWith('xref\n0 10\n'));
  const entries = [...text.slice(startxref).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
  assert.equal(entries.length, 9);
  entries.forEach((offset, i) => assert.ok(text.slice(offset).startsWith(`${i + 1} 0 obj`), `object ${i + 1} sits at its offset`));
});

test('a PDF with no pages is refused', () => {
  assert.throws(() => buildPdf([]), /at least one page/);
});

test('the challan file name is safe to share', () => {
  assert.equal(challanFileName('DP-0045', 'Bhatbhateni / Baneshwor (Main)'), 'Challan-DP-0045-Bhatbhateni-Baneshwor-Main.pdf');
  assert.equal(challanFileName(undefined, ''), 'Challan-order.pdf');
  assert.ok(challanFileName('DP-1', 'x'.repeat(200)).length < 70);
});

test('the challan model holds the same numbers the page shows', () => {
  const dispatch: any = {
    id: 'd1', dispatchNumber: 'DP-0045', orderNumber: 'SO-0108', storeName: 'Himal Mart', branchName: 'Himal Mart Naxal', distributorName: 'Himal Mart Pvt',
    dispatchDateAd: '2026-12-13', notes: 'Keep dry', fulfilledBy: 'WAREHOUSE', paymentTerms: '30-day credit', paymentDueDateAd: '2027-01-12',
    items: [
      { productId: 'p2', productName: 'Serum', brandCode: 'BB_FOR', quantity: 30, unitPrice: 100, unitsPerCarton: 12 },
      { productId: 'p1', productName: 'Cleanser', brandCode: 'BB_FOR', quantity: 5, unitPrice: 0 },
    ],
  };
  const products: any[] = [{ id: 'p1', name: 'Cleanser', sku: 'CL-1' }, { id: 'p2', name: 'Serum', alias: 'Glow Serum', sku: 'SE-1', caseSize: 24 }];
  const model = buildChallanModel({ dispatch, products, brands: [], store: { address: 'Naxal', contactName: 'Sita', contactPhone: '9800' }, withMoney: true });
  assert.equal(model.dispatchNumber, 'DP-0045');
  assert.equal(model.storeOrder, 'SO-0108');
  assert.equal(model.to, 'Himal Mart');
  assert.equal(model.toBranchOf, 'Himal Mart Pvt');
  assert.equal(model.contact, 'Sita, 9800');
  assert.deepEqual(model.rows.map((r) => r.name), ['Cleanser', 'Glow Serum'], 'sorted by name');
  const serum = model.rows[1];
  assert.deepEqual([serum.cartons, serum.loose, serum.units, serum.amount], ['2', '6', '30', '3,000'], 'the line carton size wins over the product case size');
  assert.deepEqual([model.rows[0].cartons, model.rows[0].loose], ['—', '5'], 'no carton size means all loose');
  assert.equal(model.totalUnits, '35');
  assert.equal(model.totalValue, 'NPR 3,000');
  assert.equal(model.totalLabel, 'Total (2 products)');
  assert.ok(model.details.some((d) => d.label === 'Payment' && d.value === '30-day credit, due 2027-01-12'));
  assert.equal(model.fileName, 'Challan-DP-0045-Himal-Mart.pdf');
});
