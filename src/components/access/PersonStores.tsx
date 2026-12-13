'use client';

import React, { useMemo } from 'react';
import { db } from '@/lib/db/db-service';
import { buildStoreTree, planOfficerChange } from '@/lib/store-tree';
import TeamStorePicker from './TeamStorePicker';

export interface PersonStoresValue {
  /** Chains, branches and stores picked for this person. */
  ids: string[];
  /** Make them the assigned officer of what is picked (and release what is no longer picked). */
  assign: boolean;
  /** Hide every other store from them. */
  hideOthers: boolean;
}

/**
 * "Stores for this person": appoint specific distributors, chains, branches and stores to one person right where
 * their account is edited. Ticking is the only step: they appear in their beats and routes under "own", and
 * everything else can optionally be hidden from them.
 */
export default function PersonStores({ personId, personName, value, onChange }: {
  personId?: string; personName: string; value: PersonStoresValue; onChange: (next: PersonStoresValue) => void;
}) {
  const plan = useMemo(() => {
    const tree = buildStoreTree(db.getDistributors(), db.getBranches(), db.getRetailers());
    return planOfficerChange(personId || '__new__', value.ids, tree);
  }, [personId, value.ids]);
  const name = personName.trim() || 'this person';
  const toAssign = plan.assignBranchIds.length + plan.assignRetailerIds.length;

  return (
    <fieldset className="rounded-2xl border border-slate-200 p-4">
      <legend className="px-1 text-sm font-semibold text-slate-900">Stores for this person</legend>
      <p className="text-xs text-slate-600">Pick the distributors, chains, branches and stores that belong to {name}. Picking a chain covers everything under it, now and later.</p>
      <div className="mt-2">
        <TeamStorePicker
          value={{ mode: 'SELECTED', ids: value.ids }}
          onChange={(next) => onChange({ ...value, ids: next.mode === 'SELECTED' ? next.ids : [] })}
          hideModeChoice
          showOfficer
          officerHighlightId={personId}
          labels={{ footnote: 'Green means already theirs, amber means it is assigned to someone else right now. Nothing changes until you press Save.' }}
        />
      </div>
      <div className="mt-3 space-y-2 text-xs">
        <label className="flex cursor-pointer items-start gap-2">
          <input type="checkbox" checked={value.assign} onChange={(event) => onChange({ ...value, assign: event.target.checked })} className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600" />
          <span>
            <span className="block font-semibold text-slate-800">Make {name} the assigned officer of these stores</span>
            <span className="block text-[11px] text-slate-600">They show up in {name}&apos;s beats and routes without opening each store. Stores that are no longer ticked here stop being theirs.</span>
            {value.assign && toAssign > 0 && <span className="mt-0.5 block text-[11px] font-semibold text-blue-700">{toAssign} {toAssign === 1 ? 'store or branch' : 'stores and branches'} will be assigned{plan.takenFromOthers ? `, ${plan.takenFromOthers} taken over from someone else` : ''}{plan.releaseIds.length ? `; ${plan.releaseIds.length} released` : ''}.</span>}
            {value.assign && toAssign === 0 && plan.releaseIds.length > 0 && <span className="mt-0.5 block text-[11px] font-semibold text-amber-700">{plan.releaseIds.length} {plan.releaseIds.length === 1 ? 'store' : 'stores'} will be released from {name}.</span>}
          </span>
        </label>
        <label className="flex cursor-pointer items-start gap-2">
          <input type="checkbox" checked={value.hideOthers} onChange={(event) => onChange({ ...value, hideOthers: event.target.checked })} className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600" />
          <span>
            <span className="block font-semibold text-slate-800">Hide every other store from {name}</span>
            <span className="block text-[11px] text-slate-600">{name} sees only the stores picked above, with their visits, orders, cheques and stock. Teams they are in with their own store lists add to it.</span>
            {value.hideOthers && value.ids.length === 0 && <span className="mt-0.5 block text-[11px] font-semibold text-amber-700">Pick at least one store above, or untick this.</span>}
          </span>
        </label>
      </div>
    </fieldset>
  );
}
