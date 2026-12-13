'use client';

import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { db } from '@/lib/db/db-service';
import type { StoreAccess } from '@/lib/team';

interface Node { id: string; name: string; sub: string; kind: 'chain' | 'outlet' | 'store'; children: Node[] }

const KIND_LABEL: Record<Node['kind'], string> = { chain: 'Distributor / chain', outlet: 'Branch', store: 'Store' };

function buildTree(): { chains: Node[]; independent: Node[]; total: number } {
  const distributors = db.getDistributors();
  const chains = new Map<string, Node>();
  for (const d of distributors) chains.set(d.id, { id: d.id, name: d.name, sub: [d.type, d.city].filter(Boolean).join(' · '), kind: 'chain', children: [] });
  const roots: Node[] = [];
  for (const d of distributors) {
    const node = chains.get(d.id)!;
    const parent = d.parentDistributorId ? chains.get(d.parentDistributorId) : undefined;
    if (parent && parent !== node) parent.children.push(node); else roots.push(node);
  }
  let total = chains.size;
  for (const b of db.getBranches()) {
    const parent = chains.get(b.distributorId);
    const node: Node = { id: b.id, name: b.name, sub: [b.area, b.city].filter(Boolean).join(', '), kind: 'outlet', children: [] };
    total += 1;
    if (parent) parent.children.push(node); else roots.push(node);
  }
  const independent: Node[] = [];
  for (const r of db.getRetailers()) {
    const parent = r.distributorId ? chains.get(r.distributorId) : undefined;
    const node: Node = { id: r.id, name: r.name, sub: [r.area, r.city].filter(Boolean).join(', '), kind: 'store', children: [] };
    total += 1;
    if (parent) parent.children.push(node); else independent.push(node);
  }
  const byName = (a: Node, b: Node) => a.name.localeCompare(b.name);
  const sortAll = (nodes: Node[]) => { nodes.sort(byName); nodes.forEach((n) => sortAll(n.children)); };
  sortAll(roots); independent.sort(byName);
  return { chains: roots, independent, total };
}

function descendantIds(node: Node, out: string[] = []): string[] {
  for (const child of node.children) { out.push(child.id); descendantIds(child, out); }
  return out;
}
const matches = (node: Node, q: string): boolean => node.name.toLowerCase().includes(q) || node.sub.toLowerCase().includes(q) || node.children.some((child) => matches(child, q));
const countNodes = (node: Node): number => 1 + node.children.reduce((sum, child) => sum + countNodes(child), 0);

/** Which stores and branches a team can see: everything, or only the ones ticked here. Ticking a chain covers everything under it. */
export default function TeamStorePicker({ value, onChange }: { value: StoreAccess; onChange: (next: StoreAccess) => void }) {
  const tree = useMemo(buildTree, []);
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [shown, setShown] = useState(60);
  const selected = useMemo(() => new Set(value.mode === 'SELECTED' ? value.ids : []), [value]);
  const q = search.trim().toLowerCase();

  const covered = useMemo(() => {
    const all = new Set<string>();
    const walk = (node: Node, inherited: boolean) => {
      const on = inherited || selected.has(node.id);
      if (on) all.add(node.id);
      node.children.forEach((child) => walk(child, on));
    };
    tree.chains.forEach((node) => walk(node, false));
    tree.independent.forEach((node) => walk(node, false));
    return all;
  }, [tree, selected]);

  const toggle = (node: Node) => {
    if (value.mode !== 'SELECTED') return;
    const next = new Set(selected);
    if (next.has(node.id)) next.delete(node.id);
    else { next.add(node.id); for (const id of descendantIds(node)) next.delete(id); }
    onChange({ mode: 'SELECTED', ids: [...next] });
  };
  const toggleOpen = (id: string) => setOpen((current) => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });

  const row = (node: Node, depth: number, inherited: boolean): React.ReactNode => {
    if (q && !matches(node, q)) return null;
    const isOpen = !!q || open.has(node.id);
    const checked = inherited || selected.has(node.id);
    const hasChildren = node.children.length > 0;
    return (
      <li key={node.id}>
        <div className="flex items-center gap-1.5 px-2 py-1.5 hover:bg-slate-50" style={{ paddingLeft: 8 + depth * 18 }}>
          {hasChildren ? (
            <button type="button" onClick={() => toggleOpen(node.id)} aria-label={isOpen ? `Hide what is under ${node.name}` : `Show what is under ${node.name}`} aria-expanded={isOpen} className="rounded p-0.5 text-slate-500 hover:bg-slate-200">
              {isOpen ? <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" /> : <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />}
            </button>
          ) : <span className="w-[18px]" aria-hidden="true" />}
          <label className={`flex min-w-0 flex-1 items-center gap-2 ${inherited ? 'cursor-default opacity-70' : 'cursor-pointer'}`}>
            <input type="checkbox" checked={checked} disabled={inherited} onChange={() => toggle(node)} className="h-4 w-4 rounded border-slate-300 text-blue-600" />
            <span className="min-w-0">
              <span className="block truncate text-xs font-semibold text-slate-800">{node.name}</span>
              <span className="block truncate text-[11px] text-slate-500">{KIND_LABEL[node.kind]}{node.sub ? ` · ${node.sub}` : ''}{hasChildren ? ` · ${countNodes(node) - 1} under it` : ''}{inherited ? ' · included with the chain above' : ''}</span>
            </span>
          </label>
        </div>
        {hasChildren && isOpen && <ul>{node.children.map((child) => row(child, depth + 1, checked))}</ul>}
      </li>
    );
  };

  const independent = tree.independent.filter((node) => !q || matches(node, q));
  const empty = tree.total === 0;

  return (
    <fieldset>
      <legend className="font-medium text-slate-800">Which stores and branches can this team see?</legend>
      <div className="mt-1.5 grid gap-2 sm:grid-cols-2">
        <label className={`flex cursor-pointer items-start gap-2 rounded-xl border p-3 ${value.mode === 'ALL' ? 'border-blue-500 bg-blue-50' : 'border-slate-200'}`}>
          <input type="radio" name="team-store-access" checked={value.mode === 'ALL'} onChange={() => onChange({ mode: 'ALL' })} className="mt-0.5" />
          <span><span className="block text-xs font-semibold text-slate-900">All stores and branches</span><span className="block text-[11px] text-slate-600">No limit from the team. Their role still decides what they can do.</span></span>
        </label>
        <label className={`flex cursor-pointer items-start gap-2 rounded-xl border p-3 ${value.mode === 'SELECTED' ? 'border-blue-500 bg-blue-50' : 'border-slate-200'}`}>
          <input type="radio" name="team-store-access" checked={value.mode === 'SELECTED'} onChange={() => onChange({ mode: 'SELECTED', ids: value.mode === 'SELECTED' ? value.ids : [] })} className="mt-0.5" />
          <span><span className="block text-xs font-semibold text-slate-900">Only the ones I pick</span><span className="block text-[11px] text-slate-600">The team sees these stores, their visits, orders, cheques and stock, and nothing from the rest.</span></span>
        </label>
      </div>

      {value.mode === 'SELECTED' && (
        <div className="mt-3">
          <div className="flex flex-wrap items-center gap-2">
            <input type="search" value={search} onChange={(event) => { setSearch(event.target.value); setShown(60); }} placeholder="Search a store, branch or distributor" aria-label="Search stores and branches" className="min-w-0 flex-1 rounded-xl border border-slate-200 px-3 py-2 text-xs" />
            <span className="text-[11px] font-semibold text-slate-700" aria-live="polite">{covered.size} covered</span>
            {selected.size > 0 && <button type="button" onClick={() => onChange({ mode: 'SELECTED', ids: [] })} className="text-[11px] font-semibold text-rose-700 hover:underline">Clear</button>}
          </div>
          {selected.size === 0 && <p className="mt-1.5 text-[11px] text-amber-700">Pick at least one store or branch, or choose All stores and branches.</p>}
          <div className="mt-2 max-h-72 overflow-y-auto rounded-xl border border-slate-200 bg-white">
            {empty ? <p className="px-3 py-3 text-xs text-slate-500">There are no stores yet.</p> : (
              <>
                <ul>{tree.chains.map((node) => row(node, 0, false))}</ul>
                {independent.length > 0 && (
                  <>
                    <p className="border-t border-slate-100 bg-slate-50 px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500">Stores not under a distributor ({independent.length})</p>
                    <ul>{independent.slice(0, shown).map((node) => row(node, 0, false))}</ul>
                    {independent.length > shown && <button type="button" onClick={() => setShown((count) => count + 100)} className="w-full border-t border-slate-100 px-3 py-2 text-xs font-semibold text-blue-700 hover:bg-blue-50">Show more ({independent.length - shown} left)</button>}
                  </>
                )}
                {q && tree.chains.every((node) => !matches(node, q)) && independent.length === 0 && <p className="px-3 py-3 text-xs text-slate-500">Nothing matches.</p>}
              </>
            )}
          </div>
          <p className="mt-1.5 text-[11px] text-slate-500">Tick a distributor or chain to include everything under it, now and later. Tick single branches or stores to include only those. A person in several teams sees what all of their limited teams cover together.</p>
        </div>
      )}
    </fieldset>
  );
}
