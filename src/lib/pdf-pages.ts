/**
 * A minimal PDF writer: each page is one picture (a JPEG) that fills an A4 sheet.
 * It needs no library, so there is nothing extra to keep patched, and the page itself is
 * drawn by the phone's own browser, which is what makes Nepali text come out right.
 */
export interface PdfPage {
  /** A baseline JPEG file's bytes (what canvas.toBlob('image/jpeg') gives). */
  jpeg: Uint8Array;
  width: number;
  height: number;
}

/** A4 in PDF points (1/72 inch). */
export const A4_POINTS = { width: 595.28, height: 841.89 } as const;

/** Keeps only plain ASCII so the title never breaks the file. */
function asciiTitle(title: string): string {
  return title.replace(/[^\x20-\x7E]/g, '').replace(/[()\\]/g, '').trim().slice(0, 120) || 'Document';
}

export function buildPdf(pages: PdfPage[], title = 'Document'): Uint8Array {
  if (!pages.length) throw new Error('A PDF needs at least one page.');
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [];
  let length = 0;
  const push = (data: Uint8Array | string) => {
    const bytes = typeof data === 'string' ? encoder.encode(data) : data;
    chunks.push(bytes);
    length += bytes.length;
  };
  const object = (id: number, body: (Uint8Array | string)[]) => {
    offsets[id] = length;
    push(`${id} 0 obj\n`);
    body.forEach(push);
    push('\nendobj\n');
  };

  // Object numbers: 1 catalog, 2 page tree, 3 info, then three per page (page, content, picture).
  const pageId = (index: number) => 4 + index * 3;
  push('%PDF-1.4\n');
  push(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
  object(1, ['<< /Type /Catalog /Pages 2 0 R >>']);
  object(2, [`<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${pageId(i)} 0 R`).join(' ')}] >>`]);
  object(3, [`<< /Title (${asciiTitle(title)}) /Producer (Brand Bucket Analytics) >>`]);

  pages.forEach((page, index) => {
    const id = pageId(index);
    const { width, height } = A4_POINTS;
    const content = `q ${width} 0 0 ${height} 0 0 cm /Im0 Do Q`;
    object(id, [`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /XObject << /Im0 ${id + 2} 0 R >> /ProcSet [/PDF /ImageC] >> /Contents ${id + 1} 0 R >>`]);
    object(id + 1, [`<< /Length ${content.length} >>\nstream\n${content}\nendstream`]);
    object(id + 2, [
      `<< /Type /XObject /Subtype /Image /Width ${page.width} /Height ${page.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.jpeg.length} >>\nstream\n`,
      page.jpeg,
      '\nendstream',
    ]);
  });

  const total = 4 + pages.length * 3;
  const xrefAt = length;
  push(`xref\n0 ${total}\n0000000000 65535 f \n`);
  for (let id = 1; id < total; id++) push(`${String(offsets[id]).padStart(10, '0')} 00000 n \n`);
  push(`trailer\n<< /Size ${total} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`);

  const out = new Uint8Array(length);
  let at = 0;
  for (const chunk of chunks) { out.set(chunk, at); at += chunk.length; }
  return out;
}
