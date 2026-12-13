'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Search, Store as StoreIcon } from 'lucide-react';
import { descendantIds, type StoreNode, type StoreTree } from '@/lib/store-tree';

const KIND: Record<StoreNode['kind'], string> = { chain: 'Chain / distributor', outlet: 'Branch', store: 'Store' };
const countLeaves = (node: StoreNode): number => node.kind === 'chain' ? node.children.reduce((sum, child) => sum + countLeaves(child), 0) : 1;
const matches = (node: StoreNode, q: string): boolean => node.name.toLowerCase().includes(q) || node.sub.toLowerCase().includes(q) || node.children.some((child) => matches(child, q));

/**
 * Narrow a report to some chains, branches or stores. Ticking a chain covers every branch under it.
 * Nothing is reloaded until "Show these stores" is pressed. Empty = everything in the tree.
 */
export default function StoreFilter({ tree, value, onChange, disabled = false }: { tree: StoreTree; value: string[]; onChange: (ids: string[]) => void; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<string[]>(value);
  const [search, setSearch] = useState('');
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { if (!open) setDraft(value); }, [value, open]);
  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => { if (box.current && !box.current.contains(event.target as Node)) setOpen(false); };
    const esc = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', close); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); };
  }, [open]);

  const index = useMemo(() => {
    const map = new Map<string, StoreNode>();
    const walk = (node: StoreNode) => { map.set(node.id, node); node.children.forEach(walk); };
    tree.chains.forEach(walk); tree.independent.forEach(walk);
    return map;
  }, [tree]);
  const totalStores = useMemo(() => [...tree.chains, ...tree.independent].reduce((sum, node) => sum + countLeaves(node), 0), [tree]);
  const picked = new Set(draft);
  const q = search.trim().toLowerCase();

  const toggle = (node: StoreNode) => {
    const next = new Set(draft);
    if (next.has(node.id)) next.delete(node.id);
    else { next.add(node.id); for (const id of descendantIds(node)) next.delete(id); }
    setDraft([...next]);
  };
  const apply = () => { onChange(draft.filter((id) => index.has(id))); setOpen(false); };

  const names = value.map((id) => index.get(id)?.name).filter(Boolean) as string[];
  const covered = value.reduce((sum, id) => { const node = index.get(id); return sum + (node ? countLeaves(node) : 0); }, 0);
  const label = !value.length ? `All stores (${totalStores})` : `${names.slice(0, 2).join(', ')}${names.length > 2 ? ` +${names.length - 2}` : ''} · ${covered} store${covered === 1 ? '' : 's'}`;

  const row = (node: StoreNode, depth: number, inherited: boolean): React.ReactNode => {
    if (q && !matches(node, q)) return null;
    const isOpen = !!q || expanded.has(node.id);
    const on = inherited || picked.has(node.id);
    return (
      <li key={node.id}>
        <div className="flex items-center gap-1.5 py-1.5 pr-2 hover:bg-slate-50" style={{ paddingLeft: 8 + depth * 18 }}>
          {node.children.length ? (
            <button type="button" aria-expanded={isOpen} aria-label={`${isOpen ? 'Hide' : 'Show'} what is under ${node.name}`} onClick={() => setExpanded((current) => { const next = new Set(current); if (next.has(node.id)) next.delete(node.id); else next.add(node.id); return next; })} className="rounded p-0.5 text-slate-500 hover:bg-slate-100">
              {isOpen ? <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" /> : <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />}
            </button>
          ) : <span className="w-[18px]" aria-hidden="true" />}
          <label className={`flex min-w-0 flex-1 items-center gap-2 ${inherited ? 'cursor-default opacity-70' : 'cursor-pointer'}`}>
            <input type="checkbox" checked={on} disabled={inherited} onChange={() => toggle(node)} className="h-4 w-4 rounded border-slate-300 text-blue-600" />
            <span className="min-w-0">
              <span className="block truncate text-xs font-semibold text-slate-800">{node.name}</span>
              <span className="block truncate text-[11px] text-slate-500">{KIND[node.kind]}{node.sub ? ` · ${node.sub}` : ''}{node.kind === 'chain' ? ` · ${countLeaves(node)} store${countLeaves(node) === 1 ? '' : 's'}` : ''}{inherited ? ' · with the chain above' : ''}</span>
            </span>
          </label>
        </div>
        {node.children.length > 0 && isOpen && <ul>{node.children.map((child) => row(child, depth + 1, on))}</ul>}
      </li>
    );
  };

  return (
    <div className="relative" ref={box}>
      <button type="button" onClick={() => setOpen((current) => !current)} disabled={disabled} aria-expanded={open} aria-haspopup="dialog" className="mt-1 flex min-h-[42px] min-w-56 max-w-80 items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-left text-sm disabled:opacity-50">
        <StoreIcon className="h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate">{label}</span>
        <ChevronDown className="h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
      </button>
      {open && (
        <div role="dialog" aria-label="Choose stores" className="absolute left-0 z-30 mt-1 w-[min(92vw,26rem)] rounded-2xl border border-slate-200 bg-white p-3 shadow-xl">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" aria-hidden="true" />
            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search a chain, branch or store" aria-label="Search stores" className="w-full rounded-lg border border-slate-300 py-2 pl-8 pr-3 text-sm" />
          </div>
          <ul className="mt-2 max-h-72 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-100">
            {tree.chains.map((node) => row(node, 0, false))}
            {tree.independent.length > 0 && tree.chains.length > 0 && <li className="bg-slate-50 px-3 py-1 text-[11px] font-semibold text-slate-500">Stores without a chain</li>}
            {tree.independent.map((node) => row(node, 0, false))}
            {!tree.chains.length && !tree.independent.length && <li className="p-3 text-xs text-slate-500">No stores to choose from.</li>}
          </ul>
          <div className="mt-3 flex items-center justify-between gap-2">
            <button type="button" onClick={() => setDraft([])} className="rounded-lg px-2 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100">All stores</button>
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => setOpen(false)} className="rounded-lg px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100">Cancel</button>
              <button type="button" onClick={apply} className="rounded-lg bg-blue-700 px-3 py-1.5 text-xs font-semibold text-white">Show these stores</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
