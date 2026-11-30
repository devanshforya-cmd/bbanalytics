'use client';

import React, { useState } from 'react';
import { BellRing, Percent, X } from 'lucide-react';
import { db } from '@/lib/db/db-service';
import { isFieldOfficer } from '@/lib/staff-roles';
import NumberInput from '@/components/common/NumberInput';
import SearchSelect from '@/components/common/SearchSelect';
import { toast } from '@/components/common/Toast';
import type { OrderControls } from '@/lib/order-controls';

/**
 * Store orders: which field staff may change margins and payment terms while booking (the office
 * can always correct them on Orders & dispatch), and who is reminded to collect payment.
 */
export default function OrderControlsSettings() {
  const [controls, setControls] = useState<OrderControls>(() => db.getOrderControls());
  const users = db.getUsers().filter((user) => user.active !== false);
  const officers = users.filter((user) => isFieldOfficer(user)).sort((a, b) => a.fullName.localeCompare(b.fullName));
  const save = (next: Partial<OrderControls>, message = 'Saved.') => {
    try { setControls(db.setOrderControls(next)); toast.success(message); }
    catch (error) { toast.error(error instanceof Error ? error.message : 'Not saved.'); }
  };
  const toggle = (key: 'lockedMarginIds' | 'lockedTermsIds', id: string, allowed: boolean) => {
    const set = new Set(controls[key]);
    if (allowed) set.delete(id); else set.add(id);
    save({ [key]: [...set] });
  };
  const reminderOptions = users.filter((user) => !controls.reminderUserIds.includes(user.id)).map((user) => ({ value: user.id, label: user.fullName, hint: user.jobTitle || user.territory || undefined }));

  return (
    <div className="space-y-6">
      <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
        <div className="flex items-center gap-3">
          <div className="rounded-2xl bg-blue-50 p-2.5 text-blue-600"><Percent className="h-5 w-5" /></div>
          <div>
            <h3 className="text-base font-bold text-slate-900">Margins and terms on store orders</h3>
            <p className="text-xs text-slate-500">Choose which field staff may change a store&apos;s margins and payment terms while booking an order. Those who cannot book at the store&apos;s own. The office can always correct rates and terms on Orders &amp; dispatch.</p>
          </div>
        </div>
        {officers.length === 0 ? <p className="text-xs text-slate-500">No field staff yet.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead><tr className="border-b border-slate-100 text-[11px] text-slate-500"><th className="py-2 font-semibold">Field staff</th><th className="py-2 text-center font-semibold">Can change margins</th><th className="py-2 text-center font-semibold">Can change payment terms</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {officers.map((user) => (
                  <tr key={user.id}>
                    <td className="py-2 font-medium text-slate-800">{user.fullName}{user.territory ? <span className="ml-1 text-slate-500">{user.territory}</span> : null}</td>
                    <td className="py-2 text-center"><input type="checkbox" aria-label={`${user.fullName} can change margins`} checked={!controls.lockedMarginIds.includes(user.id)} onChange={(e) => toggle('lockedMarginIds', user.id, e.target.checked)} className="h-4 w-4 rounded border-slate-300" /></td>
                    <td className="py-2 text-center"><input type="checkbox" aria-label={`${user.fullName} can change payment terms`} checked={!controls.lockedTermsIds.includes(user.id)} onChange={(e) => toggle('lockedTermsIds', user.id, e.target.checked)} className="h-4 w-4 rounded border-slate-300" /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
        <div className="flex items-center gap-3">
          <div className="rounded-2xl bg-amber-50 p-2.5 text-amber-600"><BellRing className="h-5 w-5" /></div>
          <div>
            <h3 className="text-base font-bold text-slate-900">Payment reminder after delivery</h3>
            <p className="text-xs text-slate-500">When a delivered order is still unpaid this many days after delivery, the people below get a notification to collect, whatever credit period the store has.</p>
          </div>
        </div>
        <label className="flex items-center gap-2 text-xs font-semibold text-slate-700">Remind
          <NumberInput aria-label="Days after delivery" type="number" min={1} max={365} value={controls.reminderDays} onChange={(e) => setControls((c) => ({ ...c, reminderDays: Math.max(1, Math.min(365, parseInt(e.target.value) || 1)) }))}
            onBlur={() => save({ reminderDays: controls.reminderDays }, `Reminder set to ${controls.reminderDays} days after delivery.`)} className="w-20 rounded-lg border border-slate-300 px-2 py-1.5 text-center" />
          days after delivery
        </label>
        <div>
          <p className="mb-1 text-xs font-semibold text-slate-700">Who is reminded</p>
          <div className="mb-2 flex flex-wrap gap-1.5">
            {controls.reminderUserIds.length === 0 && <span className="text-[11px] text-slate-500">Nobody chosen: Super Admins are reminded.</span>}
            {controls.reminderUserIds.map((id) => (
              <span key={id} className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-800">
                {users.find((user) => user.id === id)?.fullName || 'Former staff'}
                <button type="button" aria-label="Remove" onClick={() => save({ reminderUserIds: controls.reminderUserIds.filter((other) => other !== id) })} className="text-slate-500 hover:text-slate-900"><X className="h-3 w-3" /></button>
              </span>
            ))}
          </div>
          <div className="max-w-sm"><SearchSelect id="reminder-person" options={reminderOptions} value="" onChange={(id) => id && save({ reminderUserIds: [...controls.reminderUserIds, id] })} placeholder="Add a person" /></div>
        </div>
      </div>
    </div>
  );
}
