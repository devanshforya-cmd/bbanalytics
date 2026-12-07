'use client';

import React, { useState } from 'react';

/**
 * A list that shows its first few entries and the rest on request ("Show 8 more" / "Show less"), so a
 * card with a long list stays short until someone wants the lot. Nothing is hidden if it already fits, and a
 * single leftover entry is shown rather than hidden behind a button.
 */
export default function ShowMore<T>({ items, limit, render, className, noun = 'more' }: {
  items: T[];
  limit: number;
  render: (item: T, index: number) => React.ReactNode;
  /** Classes for the box around the entries (a flex-wrap row of chips, a stack of rows, …). */
  className?: string;
  noun?: string;
}) {
  const [open, setOpen] = useState(false);
  // A button that only reveals one more entry is no shorter than the entry itself, so just show it.
  const hidden = items.length - limit >= 2 ? items.length - limit : 0;
  const shown = open || !hidden ? items : items.slice(0, limit);
  return (
    <>
      <div className={className}>{shown.map(render)}</div>
      {hidden > 0 && (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="mt-1 inline-flex min-h-[32px] items-center rounded-md px-1 text-[11px] font-bold text-purple-700 hover:bg-purple-50 hover:underline"
        >
          {open ? 'Show less' : `Show ${hidden} ${noun}`}
        </button>
      )}
    </>
  );
}
