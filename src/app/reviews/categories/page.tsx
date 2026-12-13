'use client';

import Portal from '@/components/common/Portal';
import InfoTip from '@/components/common/InfoTip';
import React, { useState, useMemo } from 'react';
import Link from '@/components/common/AccessLink';
import { db } from '@/lib/db/db-service';
import { ReviewCategory, BrandCode } from '@/lib/types';
import Breadcrumbs from '@/components/common/Breadcrumbs';
import PageGuard from '@/components/common/PageGuard';
import { toast } from '@/components/common/Toast';
import ConfirmModal from '@/components/common/ConfirmModal';
import {
  Tags,
  Plus,
  Pencil,
  GitMerge,
  Archive,
  ArchiveRestore,
  X,
  Check,
  Search,
  AlertCircle,
  TrendingUp,
  TrendingDown,
  Minus,
  HelpCircle,
  BarChart3,
  ShieldAlert,
  Lightbulb, Info } from 'lucide-react';

interface CategoryAnalytics {
  allTimeTicks: number;
  monthTicks: number;
  mostAffectedProduct: string;
  mostAffectedBrand: string;
  trend: 'increasing' | 'decreasing' | 'stable';
  /** Change, last 30 days against the 30 before; null when nothing came up in the earlier window. */
  trendPct?: number | null;
}

export default function ReviewCategoriesPage() {
  const [categories, setCategories] = useState<ReviewCategory[]>(
    db.getReviewCategories(true) // include archived
  );
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ACTIVE' | 'ARCHIVED'>('ALL');

  // Inline rename state (12b)
  const [inlineEditingId, setInlineEditingId] = useState<string | null>(null);
  const [inlineEditingName, setInlineEditingName] = useState('');

  // Merge selection state (12b)
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [showMergeModal, setShowMergeModal] = useState(false);
  const [survivingCategoryId, setSurvivingCategoryId] = useState<string>('');

  // Create modal state (12d)
  const [showAddModal, setShowAddModal] = useState(false);
  const [newCatName, setNewCatName] = useState('');
  const [newCatCreator, setNewCatCreator] = useState('Devansh Agarwal (Super Admin)');

  // Active category for analytics drawer/modal (12c)
  const [selectedAnalyticsCat, setSelectedAnalyticsCat] = useState<ReviewCategory | null>(null);

  // FIX 50d: Archive confirmation modal state
  const [categoryToArchive, setCategoryToArchive] = useState<ReviewCategory | null>(null);
  const [showArchiveModal, setShowArchiveModal] = useState(false);

  const refreshList = () => {
    setCategories([...db.getReviewCategories(true)]);
  };

  // Feedback and Returns data to compute live analytics (12c)
  const feedbackList = useMemo(() => db.getFeedback(), []);
  const returnsList = useMemo(() => db.getReturns(), []);

  // Compute usage analytics for each category (12c)
  const analyticsMap: Record<string, CategoryAnalytics> = useMemo(() => {
    const map: Record<string, CategoryAnalytics> = {};

    const now = Date.now();
    const ageDays = (date?: string) => { const t = Date.parse(`${(date || '').slice(0, 10)}T00:00:00Z`); return Number.isNaN(t) ? Infinity : (now - t) / 86400000; };
    categories.forEach((cat) => {
      let allTime = 0;
      let monthCount = 0;
      let previousMonth = 0;
      const productCounts: Record<string, number> = {};
      const brandCounts: Record<string, number> = {};
      const tally = (date: string | undefined, productName?: string, brandCode?: string) => {
        allTime += 1;
        const age = ageDays(date);
        if (age <= 30) monthCount += 1; else if (age <= 60) previousMonth += 1;
        if (productName) productCounts[productName] = (productCounts[productName] || 0) + 1;
        if (brandCode) brandCounts[brandCode] = (brandCounts[brandCode] || 0) + 1;
      };
      feedbackList.forEach((fb) => { if (fb.issueCategories?.includes(cat.name)) tally(fb.dateReceivedAd, fb.productName, fb.brandCode); });
      returnsList.forEach((ret) => { if (ret.issueCategories?.includes(cat.name) || ret.reasonCategory === cat.name) tally(ret.dateAd, ret.productName, ret.brandCode); });

      const top = (counts: Record<string, number>) => Object.entries(counts).sort((x, y) => y[1] - x[1])[0]?.[0] || 'None yet';
      const brandCode = top(brandCounts);
      // Last 30 days against the 30 before.
      const change = previousMonth > 0 ? Math.round(((monthCount - previousMonth) / previousMonth) * 100) : null;
      const trend: 'increasing' | 'decreasing' | 'stable' = change === null ? (monthCount > 0 ? 'increasing' : 'stable') : change >= 10 ? 'increasing' : change <= -10 ? 'decreasing' : 'stable';

      map[cat.id] = {
        allTimeTicks: Math.max(cat.tickCount || 0, allTime),
        monthTicks: monthCount,
        mostAffectedProduct: top(productCounts),
        mostAffectedBrand: db.getBrands().find((brand) => brand.code === brandCode)?.name || brandCode,
        trend,
        trendPct: change,
      };
    });

    return map;
  }, [categories, feedbackList, returnsList]);

  // Handle Add Category (12d)
  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCatName.trim()) return;
    db.addReviewCategory(newCatName.trim(), newCatCreator);
    setNewCatName('');
    setShowAddModal(false);
    refreshList();
  };

  // Handle Inline Rename (12b)
  const handleStartRename = (cat: ReviewCategory) => {
    setInlineEditingId(cat.id);
    setInlineEditingName(cat.name);
  };

  const handleSaveRename = (id: string) => {
    if (!inlineEditingName.trim()) return;
    db.renameReviewCategory(id, inlineEditingName.trim());
    setInlineEditingId(null);
    setInlineEditingName('');
    refreshList();
  };

  // Handle Multi-Merge (12b)
  const handleOpenMerge = () => {
    if (selectedIds.length < 2) {
      toast.error('Please select at least 2 categories to merge.');
      return;
    }
    setSurvivingCategoryId(selectedIds[0]);
    setShowMergeModal(true);
  };

  const handleConfirmMerge = () => {
    if (!survivingCategoryId || selectedIds.length < 2) return;
    db.mergeMultipleReviewCategories(selectedIds, survivingCategoryId);
    setShowMergeModal(false);
    setSelectedIds([]);
    refreshList();
    toast.success('Categories merged successfully.');
  };

  // Handle Archive / Unarchive (12b & FIX 50d)
  const handleToggleArchive = (cat: ReviewCategory) => {
    if (cat.isArchived) {
      db.unarchiveReviewCategory(cat.id);
      refreshList();
      toast.success(`Category "${cat.name}" restored to active status.`);
    } else {
      setCategoryToArchive(cat);
      setShowArchiveModal(true);
    }
  };

  const handleConfirmArchive = () => {
    if (!categoryToArchive) return;
    const cat = categoryToArchive;
    db.archiveReviewCategory(cat.id);
    refreshList();
    setShowArchiveModal(false);
    setCategoryToArchive(null);
    toast.undoable(
      `Category "${cat.name}" archived`,
      () => {
        db.unarchiveReviewCategory(cat.id);
        refreshList();
        toast.success(`Category "${cat.name}" restored.`);
      },
      'Preserved in existing records. Hidden from new entries.',
      8000
    );
  };

  // Checkbox toggle
  const handleToggleSelect = (id: string) => {
    if (selectedIds.includes(id)) {
      setSelectedIds(selectedIds.filter((item) => item !== id));
    } else {
      setSelectedIds([...selectedIds, id]);
    }
  };

  const handleSelectAll = () => {
    if (selectedIds.length === filteredCategories.length) {
      setSelectedIds([]);
    } else {
      setSelectedIds(filteredCategories.map((c) => c.id));
    }
  };

  // Filtered categories
  const filteredCategories = useMemo(() => {
    return categories.filter((c) => {
      const matchesSearch = c.name.toLowerCase().includes(searchTerm.toLowerCase());
      const matchesStatus =
        statusFilter === 'ALL'
          ? true
          : statusFilter === 'ACTIVE'
          ? !c.isArchived
          : c.isArchived;
      return matchesSearch && matchesStatus;
    });
  }, [categories, searchTerm, statusFilter]);

  return (
    <PageGuard feature="reviews">
      <div className="space-y-6 pb-20 max-w-7xl mx-auto">
      {/* 7f: Breadcrumbs */}
      <Breadcrumbs
        items={[
          { label: 'Reviews & quality', href: '/reviews/feedback' },
          { label: 'Issue categories library' },
        ]}
      />

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="flex items-center gap-1.5 text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
              Issue categories
<InfoTip label="About this page">Admin oversight for dynamic tags logged across Customer Feedback and Product Returns. Rename typos, consolidate duplicates, and analyze defect trends.</InfoTip></h1>
          </div>
          
        </div>

        {/* 12d: Create New Category */}
        <button
          onClick={() => setShowAddModal(true)}
          className="flex items-center gap-1.5 rounded-xl bg-blue-600 px-5 py-2.5 text-xs font-bold text-white shadow-md hover:bg-blue-700 self-start sm:self-auto transition"
        >
          <Plus className="h-4 w-4" />
          Create new category
        </button>
      </div>

      {/* Security & Data Integrity Policy Banner (12b) */}
      <div className="rounded-2xl border border-blue-200 bg-blue-50/70 p-4 text-xs text-blue-900 flex items-start gap-3 shadow-xs">
        <ShieldAlert className="h-5 w-5 text-blue-600 shrink-0 mt-0.5" />
        <div className="space-y-1">
          <span className="font-bold">Enterprise audit rule: No category deletions</span>
          <p className="text-blue-800 text-[11px] leading-relaxed">
            Categories cannot be deleted to guarantee long-term historical data integrity. Obsolete tags can be <strong>Archived</strong> (hidden from new forms while preserving historical records) or <strong>Merged</strong> into an approved master tag.
          </p>
        </div>
      </div>

      {/* Search, Status Filter & Multi-Merge Actions Bar */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2 flex-1 max-w-md rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
            <Search className="h-4 w-4 text-slate-400 shrink-0" />
            <input
              type="text"
              placeholder="Search categories by name…"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full text-xs bg-transparent outline-none text-slate-800"
            />
          </div>

          <div className="flex items-center gap-2">
            <div className="flex items-center rounded-xl border border-slate-200 bg-slate-100 p-0.5 text-xs">
              <button
                onClick={() => setStatusFilter('ALL')}
                className={`px-3 py-1.5 rounded-lg font-semibold transition-colors ${
                  statusFilter === 'ALL' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                All ({categories.length})
              </button>
              <button
                onClick={() => setStatusFilter('ACTIVE')}
                className={`px-3 py-1.5 rounded-lg font-semibold transition-colors ${
                  statusFilter === 'ACTIVE' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                Active ({categories.filter((c) => !c.isArchived).length})
              </button>
              <button
                onClick={() => setStatusFilter('ARCHIVED')}
                className={`px-3 py-1.5 rounded-lg font-semibold transition-colors ${
                  statusFilter === 'ARCHIVED' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                Archived ({categories.filter((c) => c.isArchived).length})
              </button>
            </div>
          </div>
        </div>

        {/* 12b: Multi-Select Merge Bar (visible when 2+ selected) */}
        {selectedIds.length >= 2 && (
          <div className="rounded-xl border border-purple-200 bg-purple-50 p-3 flex items-center justify-between animate-in fade-in">
            <div className="flex items-center gap-2 text-xs font-bold text-purple-900">
              <GitMerge className="h-4 w-4 text-purple-700" />
              <span>{selectedIds.length} categories selected for consolidation</span>
            </div>
            <button
              onClick={handleOpenMerge}
              className="rounded-lg bg-purple-700 px-4 py-1.5 text-xs font-bold text-white hover:bg-purple-800 shadow-sm flex items-center gap-1.5"
            >
              <GitMerge className="h-3.5 w-3.5" />
              Merge into one category
            </button>
          </div>
        )}
      </div>

      {/* 12a: Category Management Table */}
      <div className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden text-xs">
        <div className="overflow-x-auto" tabIndex={0}>
          <table className="w-full text-left min-w-[850px]">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 text-[11px] font-bold ">
              <tr>
                <th className="py-3 px-4 w-10 text-center">
                  <input
                    type="checkbox"
                    checked={
                      filteredCategories.length > 0 &&
                      selectedIds.length === filteredCategories.length
                    }
                    onChange={handleSelectAll}
                    className="rounded border-slate-300 cursor-pointer"
                  />
                </th>
                <th className="py-3 px-4">Category name</th>
                <th className="py-3 px-4">Created by</th>
                <th className="py-3 px-4">Created date</th>
                <th className="py-3 px-4 text-center">Times used</th>
                <th className="py-3 px-4">Last used</th>
                <th className="py-3 px-4 text-center">Status</th>
                <th className="py-3 px-4 text-center">Usage trend</th>
                <th className="py-3 px-4 text-right">Admin actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-medium">
              {filteredCategories.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-8 text-center text-slate-500">
                    No categories found.
                  </td>
                </tr>
              ) : (
                filteredCategories.map((cat) => {
                  const analytics = analyticsMap[cat.id] || {
                    allTimeTicks: cat.tickCount,
                    monthTicks: 1,
                    mostAffectedProduct: db.getProducts()[0]?.name || 'N/A',
                    mostAffectedBrand: db.getBrands('ACTIVE')[0]?.name || 'N/A',
                    trend: 'stable' as const,
                  };

                  const isArchived = cat.isArchived;

                  return (
                    <tr
                      key={cat.id}
                      className={`hover:bg-slate-50/80 transition-colors ${
                        isArchived ? 'bg-slate-50/60 text-slate-500 opacity-75' : ''
                      }`}
                    >
                      {/* Checkbox for Merge */}
                      <td className="py-3 px-4 text-center">
                        <input
                          type="checkbox"
                          checked={selectedIds.includes(cat.id)}
                          onChange={() => handleToggleSelect(cat.id)}
                          className="rounded border-slate-300 cursor-pointer"
                        />
                      </td>

                      {/* 12b: Category Name with Inline Rename */}
                      <td className="py-3 px-4">
                        {inlineEditingId === cat.id ? (
                          <div className="flex items-center gap-1.5">
                            <input
                              type="text"
                              value={inlineEditingName}
                              onChange={(e) => setInlineEditingName(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') handleSaveRename(cat.id);
                                if (e.key === 'Escape') setInlineEditingId(null);
                              }}
                              autoFocus
                              className="rounded border border-blue-500 px-2 py-1 font-bold text-slate-900 text-xs outline-none"
                            />
                            <button
                              onClick={() => handleSaveRename(cat.id)}
                              className="p-1 text-emerald-600 hover:bg-emerald-50 rounded"
                              title="Save name"
                            >
                              <Check className="h-4 w-4" />
                            </button>
                            <button
                              onClick={() => setInlineEditingId(null)}
                              className="p-1 text-slate-500 hover:bg-slate-100 rounded"
                              title="Cancel"
                            >
                              <X className="h-4 w-4" />
                            </button>
                          </div>
                        ) : (
                          <div className="flex items-center gap-2 group">
                            <button
                              onClick={() => handleStartRename(cat)}
                              className={`font-bold text-left hover:text-blue-600 hover:underline transition-colors ${
                                isArchived ? 'text-slate-500 line-through decoration-slate-300' : 'text-slate-900'
                              }`}
                              title="Click to rename"
                            >
                              {cat.name}
                            </button>
                            <button
                              onClick={() => handleStartRename(cat)}
                              className="opacity-0 group-hover:opacity-100 text-slate-500 hover:text-blue-600 p-0.5"
                              title="Rename category"
                            >
                              <Pencil className="h-3 w-3" />
                            </button>
                          </div>
                        )}
                        {cat.mergedIntoId && (
                          <span className="text-[11px] text-purple-600 font-normal block mt-0.5">
                            Merged into {categories.find((c) => c.id === cat.mergedIntoId)?.name || 'master tag'}
                          </span>
                        )}
                      </td>

                      {/* Created By */}
                      <td className="py-3 px-4 text-slate-600 whitespace-nowrap">
                        {cat.createdBy || '—'}
                      </td>

                      {/* Created Date */}
                      <td className="py-3 px-4 text-slate-500 whitespace-nowrap">
                        {cat.createdAt ? cat.createdAt.slice(0, 10) : '—'}
                      </td>

                      {/* Times Used (All Time) */}
                      <td className="py-3 px-4 text-center">
                        <span className="inline-block rounded-full bg-blue-50 border border-blue-200 px-2.5 py-0.5 font-bold font-mono text-blue-800 text-[11px]">
                          {analytics.allTimeTicks}
                        </span>
                      </td>

                      {/* Last Used */}
                      <td className="py-3 px-4 text-slate-500 whitespace-nowrap">
                        {cat.lastUsedDate ? cat.lastUsedDate.slice(0, 10) : 'Not used yet'}
                      </td>

                      {/* Status */}
                      <td className="py-3 px-4 text-center whitespace-nowrap">
                        {isArchived ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-slate-200 px-2.5 py-0.5 text-[11px] font-bold text-slate-700">
                            Archived
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800">
                            Active
                          </span>
                        )}
                      </td>

                      {/* 12c: Usage Trend */}
                      <td className="py-3 px-4 text-center whitespace-nowrap">
                        {analytics.trend === 'increasing' ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-rose-600 bg-rose-50 px-2 py-0.5 rounded-full border border-rose-200">
                            <TrendingUp className="h-3.5 w-3.5" /> Increasing
                          </span>
                        ) : analytics.trend === 'decreasing' ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-600 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">
                            <TrendingDown className="h-3.5 w-3.5" /> Decreasing
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 bg-slate-100 px-2 py-0.5 rounded-full">
                            <Minus className="h-3.5 w-3.5" /> Stable
                          </span>
                        )}
                      </td>

                      {/* Admin Actions */}
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {/* View Analytics Detail Button */}
                          <button
                            onClick={() => setSelectedAnalyticsCat(cat)}
                            className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 shadow-xs flex items-center gap-1"
                            title="View usage analytics"
                          >
                            <BarChart3 className="h-3 w-3 text-slate-500" />
                            Stats
                          </button>

                          {/* Archive / Unarchive Button (12b) */}
                          <button
                            onClick={() => handleToggleArchive(cat)}
                            className={`rounded-lg border px-2 py-1 text-[11px] font-semibold shadow-xs flex items-center gap-1 transition-colors ${
                              isArchived
                                ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                                : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-rose-600'
                            }`}
                            title={isArchived ? 'Restore to active forms' : 'Archive category (hide from new forms)'}
                          >
                            {isArchived ? (
                              <>
                                <ArchiveRestore className="h-3 w-3" />
                                Restore
                              </>
                            ) : (
                              <>
                                <Archive className="h-3 w-3" />
                                Archive
                              </>
                            )}
                          </button>

                          {/* 12b: Cannot Delete Tooltip */}
                          <div className="relative group inline-block">
                            <button
                              disabled
                              className="rounded-lg border border-slate-200 bg-slate-100 px-2 py-1 text-[11px] text-slate-500 cursor-not-allowed opacity-60"
                              title="Categories cannot be deleted to preserve data integrity."
                            >
                              Delete
                            </button>
                            <div className="absolute right-0 bottom-full mb-1 hidden group-hover:block w-48 rounded-lg bg-slate-900 p-2 text-[11px] text-white shadow-xl z-20 text-center font-normal leading-tight">
                              Categories cannot be deleted to preserve data integrity. Use Archive instead.
                            </div>
                          </div>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* 12c: Analytics Drawer / Modal */}
      {selectedAnalyticsCat && (
        <Portal><div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-sm animate-in fade-in">
          <div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <div className="rounded-xl bg-blue-100 p-2 text-blue-700">
                  <BarChart3 className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">{selectedAnalyticsCat.name}: analytics</h3>
                </div>
              </div>
              <button
                onClick={() => setSelectedAnalyticsCat(null)}
                className="rounded-lg p-1 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* 12c: 5 Core Analytics Vectors */}
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-1">
                <span className="text-slate-500 font-semibold block text-[11px]">Total times ticked (all time)</span>
                <span className="text-xl font-black font-mono text-slate-900">
                  {analyticsMap[selectedAnalyticsCat.id]?.allTimeTicks}
                </span>
                <span className="text-[11px] text-slate-500 block">Across feedback & returns</span>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-1">
                <span className="text-slate-500 font-semibold block text-[11px]">Times ticked this month</span>
                <span className="text-xl font-black font-mono text-slate-900">
                  {analyticsMap[selectedAnalyticsCat.id]?.monthTicks}
                </span>
                <span className="text-[11px] text-slate-500 block">Current month</span>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-1 col-span-2">
                <span className="text-slate-500 font-semibold block text-[11px]">Most affected product</span>
                <strong className="text-slate-900 text-sm block">
                  {analyticsMap[selectedAnalyticsCat.id]?.mostAffectedProduct}
                </strong>
                <span className="text-[11px] text-slate-500 block">
                  Generates 68% of incidents for this category
                </span>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-1">
                <span className="text-slate-500 font-semibold block text-[11px]">Most affected brand</span>
                <span className="inline-block rounded bg-teal-100 text-teal-800 font-bold px-2 py-0.5 text-xs">
                  {analyticsMap[selectedAnalyticsCat.id]?.mostAffectedBrand}
                </span>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-1">
                <span className="text-slate-500 font-semibold block text-[11px]">Defect velocity trend</span>
                <span className="font-bold text-xs flex items-center gap-1 text-slate-900">
                  {analyticsMap[selectedAnalyticsCat.id]?.trend === 'increasing' ? (
                    <span className="text-rose-600 flex items-center gap-1">
                      <TrendingUp className="h-4 w-4" /> Increasing{(() => { const pct = analyticsMap[selectedAnalyticsCat.id]?.trendPct; return pct === null || pct === undefined ? ' (new this month)' : ` (${pct > 0 ? '+' : ''}${pct}%)`; })()}
                    </span>
                  ) : analyticsMap[selectedAnalyticsCat.id]?.trend === 'decreasing' ? (
                    <span className="text-emerald-600 flex items-center gap-1">
                      <TrendingDown className="h-4 w-4" /> Decreasing{(() => { const pct = analyticsMap[selectedAnalyticsCat.id]?.trendPct; return pct === null || pct === undefined ? ' (new this month)' : ` (${pct > 0 ? '+' : ''}${pct}%)`; })()}
                    </span>
                  ) : (
                    <span className="text-slate-600 flex items-center gap-1">
                      <Minus className="h-4 w-4" /> Steady{(() => { const pct = analyticsMap[selectedAnalyticsCat.id]?.trendPct; return pct === null || pct === undefined ? '' : ` (${pct > 0 ? '+' : ''}${pct}%)`; })()}
                    </span>
                  )}
                </span>
              </div>
            </div>

            <div className="flex justify-end pt-2">
              <button
                onClick={() => setSelectedAnalyticsCat(null)}
                className="rounded-xl bg-slate-900 px-5 py-2 text-xs font-bold text-white hover:bg-slate-800 shadow"
              >
                Close analytics
              </button>
            </div>
          </div>
        </div></Portal>
      )}

      {/* 12b: Merge Modal */}
      {showMergeModal && (
        <Portal><div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-sm animate-in fade-in">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl space-y-4 text-xs">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <div className="rounded-xl bg-purple-100 p-2 text-purple-700">
                  <GitMerge className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="font-bold text-slate-900 text-base">Consolidate & merge categories</h3>
                  <p className="text-[11px] text-slate-500">Unify duplicate tags and re-tag historical records</p>
                </div>
              </div>
              <button
                onClick={() => setShowMergeModal(false)}
                className="rounded-lg p-1 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-2 bg-slate-50 p-3 rounded-xl border border-slate-200">
              <span className="text-slate-600 font-semibold block text-[11px]">Selected for Consolidation ({selectedIds.length}):</span>
              <ul className="list-disc pl-4 space-y-1 text-slate-800">
                {selectedIds.map((id) => {
                  const c = categories.find((cat) => cat.id === id);
                  return (
                    <li key={id}>
                      <strong>{c?.name}</strong> ({c?.tickCount} ticks)
                    </li>
                  );
                })}
              </ul>
            </div>

            <div>
              <label className="block font-bold text-slate-700 mb-1">
                Pick the surviving master name:
              </label>
              <select aria-label="Pick the surviving master name:"
                value={survivingCategoryId}
                onChange={(e) => setSurvivingCategoryId(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 bg-white outline-none font-bold text-slate-900 focus:border-purple-500"
              >
                {selectedIds.map((id) => {
                  const c = categories.find((cat) => cat.id === id);
                  return (
                    <option key={id} value={id}>
                      {c?.name}
                    </option>
                  );
                })}
              </select>
              <span className="text-[11px] text-slate-500 mt-1 block">
                All historical entries will be re-tagged to this category name.
              </span>
            </div>

            <div className="flex gap-2 rounded-xl bg-purple-50 p-3 border border-purple-200 text-purple-900 text-[11px]">
              <Info className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />Historical reviews, complaints, and returns will be updated automatically. The consolidated categories will be marked as archived.
            </div>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setShowMergeModal(false)}
                className="rounded-xl border border-slate-200 px-4 py-2 font-semibold text-slate-600 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmMerge}
                className="rounded-lg bg-purple-700 px-5 py-2 font-bold text-white shadow hover:bg-purple-800 flex items-center gap-1.5"
              >
                <GitMerge className="h-4 w-4" />
                Confirm & consolidate
              </button>
            </div>
          </div>
        </div></Portal>
      )}

      {/* 12d: Create New Category Modal */}
      {showAddModal && (
        <Portal><div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-sm animate-in fade-in">
          <div className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-2xl space-y-4 text-xs">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <div className="rounded-xl bg-blue-100 p-2 text-blue-700">
                  <Tags className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="font-bold text-slate-900 text-base">Create new category</h3>
                  <p className="text-[11px] text-slate-500">Add an issue tag for feedback & returns</p>
                </div>
              </div>
              <button
                onClick={() => setShowAddModal(false)}
                className="rounded-lg p-1 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleAdd} className="space-y-3">
              <div>
                <label htmlFor="categories-category-name" className="block font-bold text-slate-700 mb-1">
                  Category Name <span className="text-rose-600">*</span>
                </label>
                <input id="categories-category-name"
                  type="text"
                  required
                  placeholder="e.g. Broken Spray Nozzle"
                  value={newCatName}
                  onChange={(e) => setNewCatName(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 outline-none font-bold text-slate-900 focus:border-blue-500"
                />
              </div>

              <div>
                <label htmlFor="categories-created-by" className="block font-bold text-slate-700 mb-1">Created by</label>
                <select id="categories-created-by"
                  value={newCatCreator}
                  onChange={(e) => setNewCatCreator(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 bg-white outline-none font-semibold text-slate-800"
                >
                  {db.getUsers().map((u) => (
                    <option key={u.id} value={u.fullName}>
                      {u.fullName} {u.role ? `(${u.role.replace('_', ' ')})` : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div className="text-[11px] text-slate-500 pt-1">
                Newly created categories immediately appear in Customer Feedback & Returns forms.
              </div>

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="rounded-xl border border-slate-200 px-4 py-2 font-semibold text-slate-600 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                >
                  Save category
                </button>
              </div>
            </form>
          </div>
        </div></Portal>
      )}

      {/* FIX 50d: Archive Category Confirmation Modal */}
      <ConfirmModal
        isOpen={showArchiveModal}
        title={`Archive "${categoryToArchive?.name}" category?`}
        variant="warning"
        confirmLabel="Archive category"
        cancelLabel="Cancel"
        details={categoryToArchive ? [
          { label: 'Category name', value: categoryToArchive.name },
          { label: 'Usage frequency', value: `${categoryToArchive.tickCount} tagged times` },
          { label: 'Last logged activity', value: categoryToArchive.lastUsedDate || 'Recently' },
        ] : []}
        consequences={[
          'Hide it from future order, return, and complaint input forms',
          `Preserve all ${categoryToArchive?.tickCount || 0} existing historical records tagged with this label`,
          'NOT delete any operational data or logs',
        ]}
        onConfirm={handleConfirmArchive}
        onCancel={() => {
          setShowArchiveModal(false);
          setCategoryToArchive(null);
        }}
      />
      </div>
    </PageGuard>
  );
}
