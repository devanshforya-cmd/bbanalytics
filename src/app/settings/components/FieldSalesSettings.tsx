'use client';

import { isFieldOfficer } from '@/lib/staff-roles';
import PagedList from '@/components/common/PagedList';
import Portal from '@/components/common/Portal';
import React, { useState } from 'react';
import {
  Camera,
  FileText,
  Layers,
  Calendar,
  Plus,
  Trash2,
  Check,
  X,
  UserCheck,
  AlertCircle,
  Clock,
  MapPin,
  Lightbulb,
} from 'lucide-react';
import { db } from '@/lib/db/db-service';
import DocumentTypesManager from '@/components/documents/DocumentTypesManager';
import OrderControlsSettings from './OrderControlsSettings';
import WorkHoursSettings from './WorkHoursSettings';
import OfficeLocationSettings from './OfficeLocationSettings';
import {
  StoreCategoryConfig,
  RecurringScheduleEntry,
} from '@/lib/types';
import { toast } from '@/components/common/Toast';
import { applyRouteChoices, useRouteConflicts } from '@/app/offline-sales/beat-plan/components/RouteConflictDialog';

export default function FieldSalesSettings() {
  const [photoRequired, setPhotoRequired] = useState(() => db.getRequireStorePhotoAtCheckIn());

  const [categories, setCategories] = useState<StoreCategoryConfig[]>(() => db.getStoreCategories());
  const [newCategoryName, setNewCategoryName] = useState('');

  const [schedules, setSchedules] = useState<RecurringScheduleEntry[]>(() => db.getRecurringSchedules());
  const officers = db.getUsers().filter((u) => isFieldOfficer(u));
  const unifiedStores = db.getStoresUnified();

  // Override Modal
  const [showOverrideModal, setShowOverrideModal] = useState(false);
  const [overrideOfficerId, setOverrideOfficerId] = useState(officers[0]?.id || '');
  const [overrideStoreId, setOverrideStoreId] = useState(unifiedStores[0]?.id || '');
  const [overrideDate, setOverrideDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [overridePriority, setOverridePriority] = useState<'HIGH' | 'MEDIUM' | 'ROUTINE'>('HIGH');
  const [overrideNote, setOverrideNote] = useState('');

  // Leave Modal
  const [showLeaveModal, setShowLeaveModal] = useState(false);
  const [leaveOfficerId, setLeaveOfficerId] = useState(officers[0]?.id || '');
  const [leaveCoveringId, setLeaveCoveringId] = useState(officers[1]?.id || officers[0]?.id || '');
  const [leaveStartDate, setLeaveStartDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [leaveEndDate, setLeaveEndDate] = useState(() => new Date().toISOString().split('T')[0]);

  // Handle Photo Requirement Toggle
  const handleTogglePhotoRequired = () => {
    const nextVal = !photoRequired;
    db.setRequireStorePhotoAtCheckIn(nextVal);
    setPhotoRequired(nextVal);
    toast.success(
      nextVal
        ? 'Store entrance photo is now required before check-in.'
        : 'Store entrance photo requirement disabled.'
    );
  };

  // Handle Store Categories
  const handleAddCategory = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCategoryName.trim()) return;
    db.addStoreCategory(newCategoryName.trim());
    setCategories([...db.getStoreCategories()]);
    setNewCategoryName('');
    toast.success('Store category added.');
  };

  const handleToggleCategory = (id: string) => {
    db.toggleStoreCategory(id);
    setCategories([...db.getStoreCategories()]);
    toast.info('Store category status updated.');
  };

  // Submit Override
  const { confirm: confirmRoute, dialog: routeDialog } = useRouteConflicts();
  const handleSaveOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    // One store, one rider: a store another rider already has that day needs "both" or "move".
    let shared = false;
    const conflicts = db.findRouteConflicts({ officerId: overrideOfficerId, storeIds: [overrideStoreId], dateAd: overrideDate });
    if (conflicts.length) {
      const choices = await confirmRoute({ conflicts, assignee: db.getUsers().find((u) => u.id === overrideOfficerId)?.fullName || 'this rider', when: `on ${overrideDate}` });
      if (!choices) return;
      try { shared = applyRouteChoices(choices, (storeId) => db.moveRouteToOfficer({ officerId: overrideOfficerId, storeId, dateAd: overrideDate })).length > 0; }
      catch (error) { toast.error(error instanceof Error ? error.message : 'The stop could not be moved.'); return; }
    }
    try {
      db.addOneTimeBeatOverride(
        overrideOfficerId,
        overrideStoreId,
        overrideDate,
        overridePriority,
        overrideNote || undefined,
        shared
      );
    } catch (error) { toast.error(error instanceof Error ? error.message : 'The stop was not added.'); return; }
    setShowOverrideModal(false);
    setOverrideNote('');
    toast.success('One-time beat override added. Officer will see the prioritized store in their beat plan.');
  };

  // Submit Leave
  const handleSaveLeave = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const result = db.addStaffLeave({ officerId: leaveOfficerId, fromAd: leaveStartDate, toAd: leaveEndDate, reason: 'Leave', coveringOfficerId: leaveCoveringId || undefined });
      setShowLeaveModal(false);
      toast.success(leaveCoveringId ? `Leave saved. ${result.movedStops} stops on those days moved to the person covering.` : 'Leave saved. Nobody is covering, so their weekly stops pause on those days.');
    } catch (error) { toast.error(error instanceof Error ? error.message : 'Leave not saved.'); }
  };

  return (
    <div className="space-y-6">
      {/* 1. Mandatory Store Photo Check-In Switch */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-2xl bg-blue-50 text-blue-600">
              <Camera className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">
                Mandatory store photo at check-in
              </h3>
              <p className="text-xs text-slate-500">
                Require field sales officers to snap a photo of the store front/counter before GPS check-in is confirmed.
              </p>
            </div>
          </div>

          <label className="relative inline-flex items-center cursor-pointer">
            <input
              type="checkbox"
              checked={photoRequired}
              onChange={handleTogglePhotoRequired}
              className="sr-only peer"
            />
            <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition peer-checked:bg-blue-600" />
          </label>
        </div>
      </div>

      <WorkHoursSettings />

      <OfficeLocationSettings />

      <OrderControlsSettings />

      {/* 2. Document Types Management */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-2xl bg-purple-50 text-purple-600">
              <FileText className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">
                Document types &amp; handover receipts
              </h3>
              <p className="text-xs text-slate-500">
                Store documents ask which store, chain or outlet they came from. Other documents (supplier or company papers) do not.
              </p>
            </div>
          </div>
        </div>

        <DocumentTypesManager />
      </div>

      <p className="rounded-2xl border border-slate-200 bg-white p-4 text-xs text-slate-600">Store categories are now in <a href="/settings?tab=lists" className="font-semibold text-blue-700 underline">Settings → Lists &amp; categories</a>.</p>

      {/* 4. Recurring Beat Schedules & Leave Management */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-2xl bg-emerald-50 text-emerald-600">
              <Calendar className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">
                Beat management, overrides &amp; leave coverage
              </h3>
              <p className="text-xs text-slate-500">
                Configure weekly recurring route assignments, insert one-time store overrides, and reassign visits during officer leave.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowOverrideModal(true)}
              className="px-3.5 py-2 rounded-xl bg-blue-50 text-blue-700 hover:bg-blue-100 font-bold text-xs transition flex items-center gap-1.5 shadow-2xs"
            >
              <Lightbulb className="w-4 h-4 text-blue-600" />
              <span>+ One-time beat override</span>
            </button>
            <button
              type="button"
              onClick={() => setShowLeaveModal(true)}
              className="px-3.5 py-2 rounded-xl bg-amber-50 text-amber-800 hover:bg-amber-100 font-bold text-xs transition flex items-center gap-1.5 shadow-2xs"
            >
              <UserCheck className="w-4 h-4 text-amber-600" />
              <span>Leave &amp; coverage</span>
            </button>
          </div>
        </div>

        {/* Schedules Table */}
        <div className="border border-slate-200 rounded-2xl overflow-hidden">
          <div className="overflow-x-auto" tabIndex={0}>
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 text-[11px]">
                <tr>
                  <th className="p-3">Field sales officer</th>
                  <th className="p-3">Weekday</th>
                  <th className="p-3">Assigned stores route</th>
                  <th className="p-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {<PagedList items={schedules} label="standing stops" pageSize={25} asRow render={(pageRows) => pageRows.map((entry) => {
                  const officer = officers.find((o) => o.id === entry.officerId);
                  return (
                    <tr key={entry.id} className="hover:bg-slate-50/50">
                      <td className="p-3 font-bold text-slate-900">
                        {officer?.fullName || entry.officerId}
                      </td>
                      <td className="p-3">
                        <span className="px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 font-bold text-[11px]">
                          {entry.daysOfWeek?.join(', ') || 'Mon-Fri'}
                        </span>
                      </td>
                      <td className="p-3 font-medium text-slate-800">
                        {entry.storeName}
                        {entry.managerNote && (
                          <span className="text-[11px] text-slate-500 block">
                            Directive: &ldquo;{entry.managerNote}&rdquo;
                          </span>
                        )}
                      </td>
                      <td className="p-3">
                        <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 font-bold text-[11px]">
                          {entry.priority} Priority
                        </span>
                      </td>
                    </tr>
                  );
                })} />}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* One-Time Beat Override Modal */}
      {showOverrideModal && (
        <Portal><div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="font-bold text-slate-900 text-base">Add one-time beat override</h3>
              <button
                onClick={() => setShowOverrideModal(false)}
                className="rounded-lg p-1 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSaveOverride} className="space-y-3 text-xs">
              <div>
                <label htmlFor="fieldsalessettings-sales-officer" className="block font-bold text-slate-700 mb-1">Sales officer</label>
                <select id="fieldsalessettings-sales-officer"
                  value={overrideOfficerId}
                  onChange={(e) => setOverrideOfficerId(e.target.value)}
                  className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl"
                >
                  {officers.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.fullName}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Target store</label>
                <select aria-label="Target store"
                  value={overrideStoreId}
                  onChange={(e) => setOverrideStoreId(e.target.value)}
                  className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl"
                >
                  {unifiedStores.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.address})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Visit date</label>
                  <input aria-label="Visit date"
                    type="date"
                    value={overrideDate}
                    onChange={(e) => setOverrideDate(e.target.value)}
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Priority</label>
                  <select aria-label="Priority"
                    value={overridePriority}
                    onChange={(e) => setOverridePriority(e.target.value as any)}
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl"
                  >
                    <option value="HIGH">High</option>
                    <option value="MEDIUM">Medium</option>
                    <option value="ROUTINE">Routine</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Manager note / directive</label>
                <input aria-label="Manager note / directive"
                  type="text"
                  placeholder="e.g. Urgent stock delivery, collect pending payment…"
                  value={overrideNote}
                  onChange={(e) => setOverrideNote(e.target.value)}
                  className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowOverrideModal(false)}
                  className="px-4 py-2.5 rounded-xl border border-slate-200 text-slate-600 font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                >
                  Add to beat
                </button>
              </div>
            </form>
          </div>
        </div></Portal>
      )}

      {/* Leave Coverage Modal */}
      {showLeaveModal && (
        <Portal><div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="font-bold text-slate-900 text-base">Officer leave &amp; route coverage</h3>
              <button
                onClick={() => setShowLeaveModal(false)}
                className="rounded-lg p-1 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSaveLeave} className="space-y-3 text-xs">
              <div>
                <label htmlFor="fieldsalessettings-officer-going-on-leave" className="block font-bold text-slate-700 mb-1">Officer going on leave</label>
                <select id="fieldsalessettings-officer-going-on-leave"
                  value={leaveOfficerId}
                  onChange={(e) => setLeaveOfficerId(e.target.value)}
                  className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl"
                >
                  {officers.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.fullName}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Covering officer</label>
                <select aria-label="Covering officer"
                  value={leaveCoveringId}
                  onChange={(e) => setLeaveCoveringId(e.target.value)}
                  className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl"
                >
                  {officers
                    .filter((o) => o.id !== leaveOfficerId)
                    .map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.fullName}
                      </option>
                    ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Leave start date</label>
                  <input aria-label="Leave start date"
                    type="date"
                    value={leaveStartDate}
                    onChange={(e) => setLeaveStartDate(e.target.value)}
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Leave end date</label>
                  <input aria-label="Leave end date"
                    type="date"
                    value={leaveEndDate}
                    onChange={(e) => setLeaveEndDate(e.target.value)}
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl"
                  />
                </div>
              </div>

              <div className="p-3 bg-amber-50 rounded-xl border border-amber-200 text-[11px] text-amber-900">
                Scheduled beat stops for this period will automatically appear in the covering officer&apos;s daily beat plan with a coverage tag.
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowLeaveModal(false)}
                  className="px-4 py-2.5 rounded-xl border border-slate-200 text-slate-600 font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold shadow-2xs"
                >
                  Confirm coverage
                </button>
              </div>
            </form>
          </div>
        </div></Portal>
      )}
      {routeDialog}
    </div>
  );
}
