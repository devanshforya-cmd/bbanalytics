'use client';

import React, { useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import SearchSelect from '@/components/common/SearchSelect';
import { db } from '@/lib/db/db-service';
import { toast } from '@/components/common/Toast';

/**
 * Where the customer bought from. Optional: leave it empty when nobody knows. Our own sales channels are listed
 * first-hand, with the usual outside places (Daraz, a shop ...); a place that is not listed is added here and
 * stays in the list for everyone.
 */
export default function PurchasePlatformSelect({ value, onChange, label = 'Purchased from (optional)', id }: { value: string; onChange: (name: string) => void; label?: string; id?: string }) {
  const [, setVersion] = useState(0);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState('');
  useEffect(() => { const refresh = () => setVersion((n) => n + 1); window.addEventListener('bb-db-updated', refresh); return () => window.removeEventListener('bb-db-updated', refresh); }, []);
  const own = new Set(db.getOrderOptions().channels.filter((channel) => channel.active).map((channel) => channel.name.toLowerCase()));
  const options = db.getPurchasePlatforms().map((platform) => ({ value: platform.name, label: platform.name, group: own.has(platform.name.toLowerCase()) ? 'Our sales channels' : 'Other places' }));
  if (value && !options.some((option) => option.value === value)) options.unshift({ value, label: value, group: 'Other places' });
  options.sort((a, b) => (a.group === b.group ? a.label.localeCompare(b.label) : a.group === 'Our sales channels' ? -1 : 1));

  const add = () => {
    try {
      const platform = db.addPurchasePlatform(draft);
      onChange(platform.name);
      setAdding(false); setDraft('');
      toast.success(`${platform.name} added to the list.`);
    } catch (error) { toast.error(error instanceof Error ? error.message : 'Platform not added.'); }
  };

  return (
    <div className="space-y-1.5">
      <SearchSelect id={id} label={label} options={options} value={value} onChange={onChange} allowClear clearLabel="Not known" placeholder="Where did they buy it?" emptyText="Not in the list. Add it below." />
      {adding ? (
        <div className="flex gap-1.5">
          <input autoFocus value={draft} maxLength={60} onChange={(e) => setDraft(e.target.value)} aria-label="New platform name" placeholder="e.g. Sasto Deal"
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (draft.trim()) add(); } if (e.key === 'Escape') setAdding(false); }}
            className="min-w-0 flex-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs outline-none focus:border-blue-500" />
          <button type="button" onClick={add} disabled={!draft.trim()} className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50">Add</button>
          <button type="button" onClick={() => { setAdding(false); setDraft(''); }} className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-600">Cancel</button>
        </div>
      ) : (
        <button type="button" onClick={() => setAdding(true)} className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 hover:underline"><Plus className="h-3 w-3" />Platform not listed? Add it</button>
      )}
    </div>
  );
}
