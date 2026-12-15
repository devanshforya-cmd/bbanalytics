'use client';

import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

const SIZES = [25, 50, 100];

/** True on a phone-width screen, where fewer page numbers fit. Reads the screen width live; false while rendering on the server. */
const NARROW_QUERY = '(max-width: 520px)';
function subscribeNarrow(onChange: () => void) {
  const query = window.matchMedia(NARROW_QUERY);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}
function useNarrowScreen(): boolean {
  return useSyncExternalStore(subscribeNarrow, () => window.matchMedia(NARROW_QUERY).matches, () => false);
}

/**
 * Shows a long list one page at a time, so a page never turns into a scroll inside a scroll.
 * Drop-in for `items.map(render)`: `<PagedList items={items} render={(page) => page.map(render)} />`.
 * In a table body pass `asRow` (with the table's column count if you know it) so the page
 * controls sit in a row of their own. Goes back to page 1 when the list changes (a new filter).
 */
export default function PagedList<T>({ items, render, asRow = false, asItem = false, columns = 99, pageSize = 25, label = 'items' }: {
  items: T[];
  render: (page: T[]) => React.ReactNode;
  asRow?: boolean;
  /** Inside a <ul>/<ol>: the controls go in a list item of their own. */
  asItem?: boolean;
  columns?: number;
  pageSize?: number;
  label?: string;
}) {
  const [size, setSize] = useState(pageSize);
  const sizes = [...new Set([pageSize, ...SIZES])].sort((a, b) => a - b);
  const [page, setPage] = useState(1);
  const narrow = useNarrowScreen();
  const anchor = useRef<HTMLElement | null>(null);
  const pages = Math.max(1, Math.ceil(items.length / size));
  const first = items[0] as unknown as { id?: string } | undefined;
  const signature = `${items.length}:${first && typeof first === 'object' ? first.id ?? '' : ''}`;

  useEffect(() => { setPage(1); }, [signature, size]);
  const current = Math.min(page, pages);
  const start = (current - 1) * size;
  const slice = items.length > size ? items.slice(start, start + size) : items;

  const go = (next: number) => {
    setPage(Math.max(1, Math.min(pages, next)));
    // Bring the top of the list back into view, so the new page starts where the eye is.
    requestAnimationFrame(() => {
      const target = anchor.current?.closest('table') || anchor.current?.parentElement;
      target?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });
  };

  const controls = items.length > sizes[0] ? (
    <nav aria-label={`Pages of ${label}`} className="flex min-w-0 max-w-full flex-wrap items-center justify-between gap-x-3 gap-y-2 py-3 text-[13px] text-slate-600">
      <span className="tabular-nums">
        {start + 1}–{Math.min(start + size, items.length)} of {items.length.toLocaleString()} {label}
      </span>
      <label className="flex items-center gap-1.5 text-xs text-slate-500">
        Show
        <select value={size} onChange={(e) => setSize(Number(e.target.value))} className="h-8 rounded-lg border border-black/[0.08] bg-white px-2 text-[13px] text-slate-800">
          {sizes.map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
      </label>
      {/* The page buttons get a row of their own on a phone, centred, and wrap if the screen is very narrow. */}
      <div className="flex w-full min-w-0 flex-wrap items-center justify-center gap-1 sm:w-auto sm:justify-end">
        <button type="button" onClick={() => go(current - 1)} disabled={current === 1} aria-label="Previous page"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-black/[0.08] bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-40 sm:h-8 sm:w-8"><ChevronLeft className="h-4 w-4" /></button>
        {pageNumbers(current, pages, narrow).map((n, i) => n === 0
          ? <span key={`gap${i}`} className="px-1 text-slate-400">…</span>
          : <button key={n} type="button" onClick={() => go(n)} aria-current={n === current ? 'page' : undefined}
              className={`h-9 min-w-9 shrink-0 rounded-lg px-2 tabular-nums sm:h-8 sm:min-w-8 ${n === current ? 'bg-blue-600 font-medium text-white' : 'text-slate-700 hover:bg-slate-100'}`}>{n}</button>)}
        <button type="button" onClick={() => go(current + 1)} disabled={current === pages} aria-label="Next page"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-black/[0.08] bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-40 sm:h-8 sm:w-8"><ChevronRight className="h-4 w-4" /></button>
      </div>
    </nav>
  ) : null;

  if (asRow) {
    return (
      <>
        {render(slice)}
        {controls && <tr ref={(el) => { anchor.current = el; }} className="bb-pager-row"><td colSpan={columns} className="px-3">{controls}</td></tr>}
      </>
    );
  }
  if (asItem) {
    return (
      <>
        {render(slice)}
        {controls && <li ref={(el) => { anchor.current = el; }} className="list-none">{controls}</li>}
      </>
    );
  }
  return (
    <>
      {render(slice)}
      {controls && <div ref={(el) => { anchor.current = el; }} className="col-span-full w-full min-w-0">{controls}</div>}
    </>
  );
}

/**
 * 1 … 4 5 6 … 20, with 0 marking a gap. On a phone: 1 … 5 … 20 (the page you are on and the two ends,
 * plus a neighbour when you are at an end), so the row always fits.
 */
export function pageNumbers(current: number, pages: number, compact = false): number[] {
  if (pages <= (compact ? 5 : 7)) return Array.from({ length: pages }, (_, i) => i + 1);
  const keep = compact
    ? [1, pages, current, ...(current === 1 ? [2] : []), ...(current === pages ? [pages - 1] : [])]
    : [1, pages, current - 1, current, current + 1];
  const set = new Set(keep.filter((n) => n >= 1 && n <= pages));
  const sorted = [...set].sort((a, b) => a - b);
  const out: number[] = [];
  sorted.forEach((n, i) => { if (i && n - sorted[i - 1] > 1) out.push(0); out.push(n); });
  return out;
}
