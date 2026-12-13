'use client';

import PagedList from '@/components/common/PagedList';
import Portal from '@/components/common/Portal';
import { confirmAction } from '@/components/common/confirm';
import React, { useEffect, useState } from 'react';
import { db } from '@/lib/db/db-service';
import { syncManager } from '@/lib/offline-sync';
import { SharedAccessLink, SharedAccessAllowedPage, BrandCode } from '@/lib/types';
import {
  Link2,
  Plus,
  Copy,
  Check,
  ShieldCheck,
  Calendar,
  Eye,
  AlertTriangle,
  Lock,
  ExternalLink,
  Ban,
  Clock,
  Lightbulb,
} from 'lucide-react';
import { toast } from '@/components/common/Toast';
import { copyText } from '@/lib/clipboard';
import TeamStorePicker from '@/components/access/TeamStorePicker';
import { buildStoreTree, coveredStores } from '@/lib/store-tree';
import type { StoreAccess } from '@/lib/team';

export default function SharedAccessSettings() {
  const [links, setLinks] = useState<SharedAccessLink[]>(db.getSharedAccessLinks());
  const [showModal, setShowModal] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [pendingIds, setPendingIds] = useState<string[]>([]);
  useEffect(() => syncManager.subscribe(() => {
    setPendingIds(syncManager.getWorkspaceMutations().filter((mutation) => mutation.collection === 'sharedAccessLinks').map((mutation) => mutation.id));
    setLinks([...db.getSharedAccessLinks()]);
  }), []);

  // Form State
  const [name, setName] = useState('');
  const [brandScope, setBrandScope] = useState<'ALL' | BrandCode[]>('ALL');
  const [allowedPages, setAllowedPages] = useState<SharedAccessAllowedPage[]>([
    'dashboard',
    'products',
    'delivery-failures',
    'returns',
  ]);
  const [showSalesAmounts, setShowSalesAmounts] = useState(true);
  const [storeScope, setStoreScope] = useState<StoreAccess>({ mode: 'ALL' });
  const [showStaffNames, setShowStaffNames] = useState(false);
  const [expiresInDays, setExpiresInDays] = useState<number | 'never'>(30);
  const [passcode, setPasscode] = useState('');
  const [createdLinkUrl, setCreatedLinkUrl] = useState<string | null>(null);

  const reloadLinks = () => {
    setLinks([...db.getSharedAccessLinks()]);
  };

  const ensureSaved = async (id: string) => {
    await syncManager.forceSyncNow();
    if (syncManager.getWorkspaceMutations().some((mutation) => mutation.collection === 'sharedAccessLinks' && mutation.id === id)) {
      throw new Error('This link change is still pending on this device. Synchronize successfully before sharing or claiming revocation.');
    }
  };

  const handleCopy = async (token: string, id: string) => {
    setSaving(true);
    try {
      await ensureSaved(id);
      if (!(await copyText(`${window.location.origin}/shared/${token}`))) throw new Error('The link could not be copied. Select it and copy it by hand.');
      setCopiedId(id); toast.success('Link copied');
      setTimeout(() => setCopiedId(null), 2500);
    } catch (error) { toast.error(error instanceof Error ? error.message : 'The link could not be copied.'); }
    finally { setSaving(false); }
  };

  const [passwordFor, setPasswordFor] = useState<SharedAccessLink | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const savePassword = async (remove = false) => {
    if (!passwordFor) return;
    const value = remove ? '' : newPassword.trim();
    if (!remove && value.length < 4) { toast.error('Use at least 4 characters for the password.'); return; }
    setSaving(true);
    try {
      db.setSharedAccessPasscode(passwordFor.id, value); reloadLinks();
      await ensureSaved(passwordFor.id);
      toast.success(remove ? 'Password removed. Anyone with the link can open it.' : 'Password saved. Share it separately from the link.');
      setPasswordFor(null); setNewPassword('');
    } catch (error) { toast.error('Password not saved', error instanceof Error ? error.message : undefined); }
    finally { setSaving(false); }
  };

  const [storesFor, setStoresFor] = useState<SharedAccessLink | null>(null);
  const [storesDraft, setStoresDraft] = useState<StoreAccess>({ mode: 'ALL' });
  const saveStores = async () => {
    if (!storesFor) return;
    if (storesDraft.mode === 'SELECTED' && !storesDraft.ids.length) { toast.error('Pick at least one store or chain, or choose all stores.'); return; }
    setSaving(true);
    try {
      db.setSharedAccessStoreScope(storesFor.id, storesDraft); reloadLinks();
      await ensureSaved(storesFor.id);
      toast.success('Stores saved. The same link now shows these stores.');
      setStoresFor(null);
    } catch (error) { toast.error('Stores not saved', error instanceof Error ? error.message : undefined); }
    finally { setSaving(false); reloadLinks(); }
  };
  const storeTree = React.useMemo(() => buildStoreTree(db.getDistributors(), db.getBranches(), db.getRetailers()), [links]); // eslint-disable-line react-hooks/exhaustive-deps
  /** What a link's store scope covers right now, for the list: "Bhatbhateni +1 · 17 stores". */
  const scopeSummary = (link: SharedAccessLink) => {
    if (link.storeScope?.mode !== 'SELECTED') return 'All stores';
    const ids = link.storeScope.ids;
    const names = new Map<string, string>();
    const walk = (node: { id: string; name: string; children: any[] }) => { names.set(node.id, node.name); node.children.forEach(walk); };
    storeTree.chains.forEach(walk); storeTree.independent.forEach(walk);
    const picked = ids.map((id) => names.get(id)).filter(Boolean) as string[];
    const stores = coveredStores(storeTree, ids).length;
    return `${picked.slice(0, 2).join(', ') || 'Nothing picked'}${picked.length > 2 ? ` +${picked.length - 2}` : ''} · ${stores} store${stores === 1 ? '' : 's'}`;
  };

  const handleDeactivate = async (id: string) => {
    if (!(await confirmAction({ title: 'Revoke this shared link?', consequences: ['Anyone using the link loses access straight away. You can create a new link later.'], confirmLabel: 'Revoke link', destructive: true }))) return;
    if (saving) return;
    setSaving(true);
    try {
      db.deactivateSharedAccessLink(id); reloadLinks();
      await ensureSaved(id);
      toast.info('Shared access link revoked');
    } catch { toast.error('Revocation is pending. The existing URL remains active until synchronization succeeds.'); }
    finally { setSaving(false); reloadLinks(); }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    if (!name.trim()) {
      toast.error('Please specify a link name (e.g. Agency name)');
      return;
    }
    if (allowedPages.length === 0) {
      toast.error('Please select at least one allowed section');
      return;
    }
    const b2b = allowedPages.includes('b2b-monthly-sales');
    if (b2b && storeScope.mode === 'SELECTED' && !storeScope.ids.length) {
      toast.error('Pick at least one store or chain for the B2B sheet, or choose all stores.');
      return;
    }

    let expiresAt: string | undefined = undefined;
    if (expiresInDays !== 'never') {
      const expDate = new Date();
      expDate.setDate(expDate.getDate() + Number(expiresInDays));
      expiresAt = expDate.toISOString();
    }

    const brandFilter: BrandCode[] = brandScope === 'ALL' ? db.getBrands('ACTIVE').map(brand => brand.code) : brandScope;
    const currentUser = db.getCurrentUser();

    setSaving(true);
    const newLink = db.createSharedAccessLink({
      name: name.trim(),
      brandScope,
      brandFilter,
      allowedPages,
      expiresAt,
      passcode: passcode.trim() || undefined,
      maskCustomerPii: true,
      hideFinancials: !((allowedPages.includes('monthly-sales') || b2b) && showSalesAmounts),
      showSalesAmounts: (allowedPages.includes('monthly-sales') || b2b) && showSalesAmounts,
      ...(b2b ? { storeScope: storeScope.mode === 'SELECTED' ? { mode: 'SELECTED' as const, ids: [...new Set(storeScope.ids)] } : { mode: 'ALL' as const } } : {}),
      showCustomerDetails: false,
      showStaffDetails: b2b && showStaffNames,
      showOrderRows: true,
      showProductNames: true,
      showComboDetails: true,
      dateRangeType: 'LIVE',
      createdBy: currentUser.fullName,
      createdById: currentUser.id,
    });

    reloadLinks();
    try {
      await ensureSaved(newLink.id);
      setCreatedLinkUrl(`${window.location.origin}/shared/${newLink.token}`);
      toast.success('Shared link saved');
    } catch (error) { toast.error(error instanceof Error ? error.message : 'This link is pending synchronization.'); }
    finally { setSaving(false); reloadLinks(); }
  };

  const resetForm = () => {
    setName('');
    setBrandScope('ALL');
    setAllowedPages(['dashboard', 'products', 'delivery-failures', 'returns']);
    setShowSalesAmounts(true);
    setStoreScope({ mode: 'ALL' });
    setShowStaffNames(false);
    setExpiresInDays(30);
    setPasscode('');
    setCreatedLinkUrl(null);
    setShowModal(false);
  };

  const togglePage = (page: SharedAccessAllowedPage) => {
    setAllowedPages((prev) =>
      prev.includes(page) ? prev.filter((p) => p !== page) : [...prev, page]
    );
  };

  const toggleBrand = (b: BrandCode) => {
    if (brandScope === 'ALL') {
      setBrandScope([b]);
    } else {
      const exists = brandScope.includes(b);
      const next = exists ? brandScope.filter((x) => x !== b) : [...brandScope, b];
      setBrandScope(next.length === 0 ? 'ALL' : next);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header card */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-base font-bold text-slate-900">Shared links</h2>
          </div>
          <p className="text-xs text-slate-500 mt-1 max-w-2xl">
            Read-only pages for agencies and partners. They open the link, type a password if you set one, and never need an account.
            All customer PII (phone numbers, addresses) and internal financials are automatically masked.
          </p>
        </div>

        <button
          onClick={() => {
            resetForm();
            setShowModal(true);
          }}
          className="flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-blue-600 text-white text-xs font-bold hover:bg-blue-700 shadow transition self-start sm:self-auto"
        >
          <Plus className="w-4 h-4" />
          <span>Generate shared link</span>
        </button>
      </div>

      {/* Links table */}
      <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-xs">
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
          <div className="text-xs font-bold text-slate-800 ">
            Active &amp; Historical Shared Access Links ({links.length})
          </div>
        </div>

        {links.length === 0 ? (
          <div className="p-8 text-center text-slate-500 text-xs">
            No shared access links created yet. Click above to create a secure link for your external partners.
          </div>
        ) : (
          <div className="overflow-x-auto" tabIndex={0}>
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="bg-slate-50/75 border-b border-slate-200 text-slate-600 font-bold">
                  <th className="py-3 px-4">Link name</th>
                  <th className="py-3 px-4">Brand scope</th>
                  <th className="py-3 px-4">Allowed sections</th>
                  <th className="py-3 px-4">Passcode</th>
                  <th className="py-3 px-4">Expires</th>
                  <th className="py-3 px-4 text-center">Views</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-700 font-medium">
                {<PagedList items={links} label="links" pageSize={10} asRow render={(pageRows) => pageRows.map((link) => {
                  const isExpired = link.expiresAt && new Date(link.expiresAt) < new Date();
                  const isLive = link.isActive && !isExpired;
                  const isPending = pendingIds.includes(link.id);

                  return (
                    <tr key={link.id} className="hover:bg-slate-50/60 transition-colors">
                      <td className="py-3 px-4">
                        <div className="font-bold text-slate-900 flex items-center gap-1.5">
                          <Link2 className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                          <span>{link.name}</span>
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          Created {new Date(link.createdAt).toLocaleDateString()} by {link.createdBy || link.createdById || 'Admin'}
                        </div>
                      </td>

                      <td className="py-3 px-4">
                        {(!link.brandScope || link.brandScope === 'ALL') ? (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-bold bg-slate-100 text-slate-700">
                            All portfolio brands
                          </span>
                        ) : (
                          <div className="flex flex-wrap gap-1">
                            {Array.isArray(link.brandScope) && link.brandScope.map((b: BrandCode) => (
                              <span
                                key={b}
                                className="inline-flex items-center px-1.5 py-0.5 rounded text-[11px] font-bold bg-blue-50 text-blue-700 border border-blue-200"
                              >
                                {b}
                              </span>
                            ))}
                          </div>
                        )}
                      </td>

                      <td className="py-3 px-4">
                        <div className="flex flex-wrap gap-1 max-w-xs">
                          {link.allowedPages.map((page) => (
                            <span
                              key={page}
                              className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[11px] font-medium"
                            >
                              {page === 'delivery-failures'
                                ? 'Failures'
                                : page === 'monthly-sales'
                                  ? `Online monthly sales${link.showSalesAmounts ? ' (with NPR)' : ''}`
                                  : page === 'b2b-monthly-sales'
                                    ? `B2B monthly sales${link.showSalesAmounts ? ' (with NPR)' : ''}`
                                    : page.charAt(0).toUpperCase() + page.slice(1)}
                            </span>
                          ))}
                        </div>
                        {(link.allowedPages as string[]).includes('b2b-monthly-sales') && (
                          <div className="mt-1.5 text-[11px] text-slate-600">
                            <span className="font-semibold text-slate-700">Stores:</span> {scopeSummary(link)}
                            {link.isActive && <button type="button" onClick={() => { setStoresFor(link); setStoresDraft(link.storeScope?.mode === 'SELECTED' ? { mode: 'SELECTED', ids: [...link.storeScope.ids] } : { mode: 'ALL' }); }} className="ml-2 font-semibold text-blue-700 hover:underline">Change stores</button>}
                          </div>
                        )}
                      </td>

                      <td className="py-3 px-4">
                        {link.passcode ? (
                          <span className="inline-flex items-center gap-1 text-[11px] text-amber-800 font-semibold bg-amber-50 px-2 py-0.5 rounded border border-amber-200">
                            <Lock className="w-3 h-3 text-amber-700" />
                            Password
                          </span>
                        ) : (
                          <span className="text-slate-600 text-[11px]">Open link</span>
                        )}
                        {link.isActive && (
                          <button type="button" onClick={() => { setPasswordFor(link); setNewPassword(link.passcode || ''); }} className="mt-1 block text-[11px] font-semibold text-blue-700 hover:underline">
                            {link.passcode ? 'Change password' : 'Add password'}
                          </button>
                        )}
                      </td>

                      <td className="py-3 px-4 text-[11px]">
                        {link.expiresAt ? (
                          <span className={isExpired ? 'text-rose-600 font-bold' : 'text-slate-600'}>
                            {new Date(link.expiresAt).toLocaleDateString()}
                          </span>
                        ) : (
                          <span className="text-emerald-700 font-medium">Never expires</span>
                        )}
                      </td>

                      <td className="py-3 px-4 text-center">
                        <span className="inline-flex items-center gap-1 font-bold text-slate-800 bg-slate-100 px-2 py-0.5 rounded">
                          <Eye className="w-3 h-3 text-slate-500" />
                          {link.accessCount}
                        </span>
                      </td>

                      <td className="py-3 px-4">
                        {isPending ? (
                          <span className="rounded-full bg-amber-100 px-2 py-1 text-amber-800">Pending synchronization</span>
                        ) : isLive ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-600" />
                            Active
                          </span>
                        ) : isExpired ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-rose-100 text-rose-800">
                            Expired
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-slate-200 text-slate-700">
                            Revoked
                          </span>
                        )}
                      </td>

                      <td className="py-3 px-4 text-right space-x-2">
                        <button
                          onClick={() => handleCopy(link.token, link.id)}
                          disabled={saving}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-700 text-xs font-semibold transition"
                          title="Copy link URL"
                        >
                          {copiedId === link.id ? (
                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                          ) : (
                            <Copy className="w-3.5 h-3.5 text-slate-500" />
                          )}
                          <span>{copiedId === link.id ? 'Copied' : 'Copy'}</span>
                        </button>

                        <a
                          href={`/shared/${link.token}`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-blue-200 text-blue-700 hover:bg-blue-50 text-xs font-semibold transition"
                          title="Preview in new tab"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          <span>Preview</span>
                        </a>

                        {link.isActive && (
                          <button
                            onClick={() => handleDeactivate(link.id)}
                            disabled={saving}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50 text-xs font-semibold transition"
                            title="Revoke access"
                          >
                            <Ban className="w-3.5 h-3.5" />
                            <span>Revoke</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })} />}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Generator Modal */}
      {showModal && (
        <Portal><div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs">
          <div className="bg-white rounded-3xl max-w-xl w-full p-6 shadow-2xl space-y-5 border border-slate-200 max-h-[90vh] overflow-y-auto">
            {createdLinkUrl ? (
              <div className="space-y-4 text-center py-4">
                <div className="w-12 h-12 rounded-2xl bg-emerald-100 text-emerald-700 flex items-center justify-center mx-auto">
                  <Check className="w-6 h-6" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">Shared link created</h3>
                  <p className="text-xs text-slate-500 mt-1">
                    Send this link to your external partners or digital agency:
                  </p>
                </div>

                <div className="flex items-center gap-2 p-3 bg-slate-50 rounded-xl border border-slate-200 text-xs font-mono text-slate-800 break-all text-left select-all">
                  <span className="flex-1">{createdLinkUrl}</span>
                  <button
                    onClick={() => {
                      void copyText(createdLinkUrl).then((copied) => (copied ? toast.success('Link copied') : toast.error('Could not copy. Select the link and copy it by hand.')));
                    }}
                    className="p-2 rounded-lg bg-blue-600 text-white hover:bg-blue-700 shrink-0"
                  >
                    <Copy className="w-4 h-4" />
                  </button>
                </div>

                {passcode && (
                  <div className="p-2.5 bg-amber-50 rounded-xl border border-amber-200 text-xs text-amber-800 font-medium">
                    Required Passcode: <strong className="font-mono text-amber-900">{passcode}</strong>
                  </div>
                )}

                <div className="pt-3">
                  <button
                    onClick={resetForm}
                    className="w-full py-2.5 rounded-lg bg-slate-900 text-white text-xs font-bold hover:bg-slate-800 transition"
                  >
                    Done
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleCreate} className="space-y-4">
                <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                  <div className="flex items-center gap-2">
                    <div className="p-2 bg-blue-50 text-blue-600 rounded-xl">
                      <Link2 className="w-5 h-5" />
                    </div>
                    <div>
                      <h3 className="font-bold text-slate-900 text-sm">Generate custom shared access link</h3>
                      <p className="text-[11px] text-slate-500">Tokenized read-only access for external partners</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={resetForm}
                    className="text-slate-500 hover:text-slate-600 text-sm font-bold"
                  >
                    ✕
                  </button>
                </div>

                {/* Link Name */}
                <div>
                  <label htmlFor="sharedaccesssettings-link-name-recipient" className="block text-xs font-bold text-slate-700 mb-1">
                    Link Name / Recipient <span className="text-rose-600">*</span>
                  </label>
                  <input id="sharedaccesssettings-link-name-recipient"
                    type="text"
                    required
                    placeholder="e.g., Digital Agency — Q3 Meta Ads Campaign"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full text-xs rounded-xl border border-slate-200 p-2.5 focus:border-blue-500 focus:outline-hidden"
                  />
                </div>

                {/* Brand Scope */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Brand scope</label>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => setBrandScope('ALL')}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition ${
                        brandScope === 'ALL'
                          ? 'bg-blue-600 text-white border-blue-600'
                          : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      All portfolio brands
                    </button>
                    {db.getBrands('ACTIVE').map(brand => brand.code).map((b) => {
                      const isSelected = brandScope !== 'ALL' && brandScope.includes(b);
                      return (
                        <button
                          key={b}
                          type="button"
                          onClick={() => toggleBrand(b)}
                          className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition ${
                            isSelected
                              ? 'bg-blue-600 text-white border-blue-600'
                              : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          {b}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Allowed Sections */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Allowed sections</label>
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    {[
                      { id: 'dashboard' as SharedAccessAllowedPage, label: 'Dashboard overview & charts' },
                      { id: 'products' as SharedAccessAllowedPage, label: 'Products & performance' },
                      { id: 'delivery-failures' as SharedAccessAllowedPage, label: 'Delivery failure trends' },
                      { id: 'returns' as SharedAccessAllowedPage, label: 'Return rates & reasons' },
                      { id: 'monthly-sales' as SharedAccessAllowedPage, label: 'Online monthly sales sheet & breakdown' },
                      { id: 'b2b-monthly-sales' as SharedAccessAllowedPage, label: 'B2B monthly sales sheet (stores & chains)' },
                    ].map((sec) => (
                      <label
                        key={sec.id}
                        className={`flex items-center gap-2 p-2.5 rounded-xl border cursor-pointer transition ${
                          allowedPages.includes(sec.id)
                            ? 'border-blue-300 bg-blue-50/50 text-blue-900 font-semibold'
                            : 'border-slate-200 text-slate-600'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={allowedPages.includes(sec.id)}
                          onChange={() => togglePage(sec.id)}
                          className="rounded text-blue-600 focus:ring-blue-500"
                        />
                        <span>{sec.label}</span>
                      </label>
                    ))}
                  </div>
                  {(allowedPages.includes('monthly-sales') || allowedPages.includes('b2b-monthly-sales')) && (
                    <label className="mt-2 flex items-start gap-2 rounded-xl border border-blue-200 bg-blue-50/50 p-2.5 text-xs text-blue-900">
                      <input type="checkbox" checked={showSalesAmounts} onChange={(event) => setShowSalesAmounts(event.target.checked)} className="mt-0.5 rounded text-blue-600" />
                      <span><strong className="font-semibold">Show rupee amounts in the monthly sheets</strong>
                        <span className="block text-[11px] text-blue-800">Net sales, MRP value, discounts and discount reasons, and the value of store orders. Off: only orders and units are shared.</span>
                        <span className="block text-[11px] text-blue-800">The viewer picks the brand and month, within the brands chosen above.</span></span>
                    </label>
                  )}
                  {allowedPages.includes('b2b-monthly-sales') && (
                    <fieldset className="mt-2 space-y-2 rounded-xl border border-blue-200 bg-blue-50/40 p-3 text-xs">
                      <legend className="px-1 font-semibold text-blue-900">Stores in the B2B sheet</legend>
                      <div className="grid gap-2 sm:grid-cols-2">
                        <label className={`flex cursor-pointer items-start gap-2 rounded-xl border bg-white p-2.5 ${storeScope.mode === 'ALL' ? 'border-blue-500' : 'border-slate-200'}`}>
                          <input type="radio" name="b2b-store-scope" checked={storeScope.mode === 'ALL'} onChange={() => setStoreScope({ mode: 'ALL' })} className="mt-0.5" />
                          <span><span className="block font-semibold text-slate-900">All stores</span><span className="block text-[11px] text-slate-600">Every chain, branch and store, including ones added later.</span></span>
                        </label>
                        <label className={`flex cursor-pointer items-start gap-2 rounded-xl border bg-white p-2.5 ${storeScope.mode === 'SELECTED' ? 'border-blue-500' : 'border-slate-200'}`}>
                          <input type="radio" name="b2b-store-scope" checked={storeScope.mode === 'SELECTED'} onChange={() => setStoreScope({ mode: 'SELECTED', ids: storeScope.mode === 'SELECTED' ? storeScope.ids : [] })} className="mt-0.5" />
                          <span><span className="block font-semibold text-slate-900">Only the ones I pick</span><span className="block text-[11px] text-slate-600">For example one chain and all its branches, or a few stores.</span></span>
                        </label>
                      </div>
                      {storeScope.mode === 'SELECTED' && <TeamStorePicker value={storeScope} onChange={setStoreScope} hideModeChoice labels={{ footnote: 'Tick a chain to share all its branches and stores, now and when new ones are added. Tick single branches or stores to share only those. The link shows nothing about other stores or chains.' }} />}
                      <label className="flex items-start gap-2 text-slate-800">
                        <input type="checkbox" checked={showStaffNames} onChange={(event) => setShowStaffNames(event.target.checked)} className="mt-0.5 rounded text-blue-600" />
                        <span><span className="font-semibold">Show the officer looking after each store</span><span className="block text-[11px] text-slate-600">Off: store lines carry no staff names.</span></span>
                      </label>
                    </fieldset>
                  )}
                  <div className="text-[11px] text-slate-500 mt-1.5 ">
                    Note: Customer 360, offline beat plans, cheques, and settings are always restricted.
                  </div>
                </div>

                {/* Customer Privacy Masking Notice */}
                <div className="p-3 bg-emerald-50 rounded-xl border border-emerald-200 flex items-start gap-2.5 text-xs text-emerald-900">
                  <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  <div>
                    <strong className="block font-bold">Automatic privacy &amp; commercial guardrails</strong>
                    Customer names will be masked as &quot;S*** S***&quot;, phone numbers as &quot;98****1234&quot;, and internal margins are never shared.{allowedPages.includes('monthly-sales') && showSalesAmounts ? ' Sales amounts are shared only in the monthly sheet.' : ' No rupee amounts are shared.'}
                  </div>
                </div>

                {/* Expiration & Passcode */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="sharedaccesssettings-expiration-period" className="block text-xs font-bold text-slate-700 mb-1">Expiration period</label>
                    <select id="sharedaccesssettings-expiration-period"
                      value={expiresInDays}
                      onChange={(e) =>
                        setExpiresInDays(e.target.value === 'never' ? 'never' : Number(e.target.value))
                      }
                      className="w-full text-xs rounded-xl border border-slate-200 p-2.5 focus:border-blue-500 focus:outline-hidden bg-white"
                    >
                      <option value={7}>7 Days (1 week)</option>
                      <option value={30}>30 Days (1 month)</option>
                      <option value={90}>90 Days (1 quarter)</option>
                      <option value="never">Never (manual revoke only)</option>
                    </select>
                  </div>

                  <div>
                    <label htmlFor="sharedaccesssettings-access-passcode-optional" className="block text-xs font-bold text-slate-700 mb-1">
                      Access Passcode <span className="text-slate-500 font-normal">(optional)</span>
                    </label>
                    <input id="sharedaccesssettings-access-passcode-optional"
                      type="text"
                      placeholder="e.g. 8492 (leave empty for none)"
                      value={passcode}
                      onChange={(e) => setPasscode(e.target.value)}
                      className="w-full text-xs rounded-xl border border-slate-200 p-2.5 focus:border-blue-500 focus:outline-hidden font-mono"
                    />
                  </div>
                </div>

                {/* Actions */}
                <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={resetForm}
                    className="px-4 py-2 rounded-lg text-slate-600 hover:bg-slate-100 text-xs font-bold"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="btn btn-primary"
                  >
                    {saving ? <><span className="bb-spinner mr-1.5" aria-hidden="true" />Saving…</> : 'Generate Secure Link'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div></Portal>
      )}
      {storesFor && (
        <Portal><div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" role="dialog" aria-modal="true" aria-labelledby="shared-stores-title">
          <form onSubmit={(event) => { event.preventDefault(); void saveStores(); }} className="max-h-[90vh] w-full max-w-lg space-y-4 overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl">
            <div>
              <h3 id="shared-stores-title" className="text-base font-semibold text-slate-900">Stores for “{storesFor.name}”</h3>
              <p className="mt-1 text-sm text-slate-600">Only these chains, branches and stores appear in the B2B sheet on this link. The link and its password stay the same.</p>
            </div>
            <div className="grid gap-2 sm:grid-cols-2 text-xs">
              <label className={`flex cursor-pointer items-start gap-2 rounded-xl border p-2.5 ${storesDraft.mode === 'ALL' ? 'border-blue-500 bg-blue-50' : 'border-slate-200'}`}>
                <input type="radio" name="change-store-scope" checked={storesDraft.mode === 'ALL'} onChange={() => setStoresDraft({ mode: 'ALL' })} className="mt-0.5" />
                <span><span className="block font-semibold text-slate-900">All stores</span><span className="block text-[11px] text-slate-600">Every chain, branch and store.</span></span>
              </label>
              <label className={`flex cursor-pointer items-start gap-2 rounded-xl border p-2.5 ${storesDraft.mode === 'SELECTED' ? 'border-blue-500 bg-blue-50' : 'border-slate-200'}`}>
                <input type="radio" name="change-store-scope" checked={storesDraft.mode === 'SELECTED'} onChange={() => setStoresDraft({ mode: 'SELECTED', ids: storesDraft.mode === 'SELECTED' ? storesDraft.ids : [] })} className="mt-0.5" />
                <span><span className="block font-semibold text-slate-900">Only the ones I pick</span><span className="block text-[11px] text-slate-600">A chain covers all its branches.</span></span>
              </label>
            </div>
            {storesDraft.mode === 'SELECTED' && <TeamStorePicker value={storesDraft} onChange={setStoresDraft} hideModeChoice labels={{ footnote: 'Tick a chain to include all its branches and stores, now and when new ones are added.' }} />}
            <div className="flex flex-wrap items-center justify-end gap-2">
              <button type="button" onClick={() => setStoresFor(null)} className="rounded-xl px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100">Cancel</button>
              <button type="submit" disabled={saving} className="btn btn-primary disabled:opacity-60">{saving ? 'Saving…' : 'Save stores'}</button>
            </div>
          </form>
        </div></Portal>
      )}
      {passwordFor && (
        <Portal><div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" role="dialog" aria-modal="true" aria-labelledby="shared-password-title">
          <form onSubmit={(event) => { event.preventDefault(); void savePassword(); }} className="w-full max-w-sm space-y-4 rounded-2xl bg-white p-5 shadow-2xl">
            <div>
              <h3 id="shared-password-title" className="text-base font-semibold text-slate-900">Password for “{passwordFor.name}”</h3>
              <p className="mt-1 text-sm text-slate-600">People open the link and type this password. No account or sign-in needed. The link stays the same.</p>
            </div>
            <label className="block text-sm">
              <span className="font-medium text-slate-800">Password</span>
              <input autoFocus value={newPassword} onChange={(event) => setNewPassword(event.target.value)} minLength={4} maxLength={64} placeholder="e.g. forya2083" className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 font-mono" />
            </label>
            <div className="flex flex-wrap items-center justify-end gap-2">
              {passwordFor.passcode && <button type="button" onClick={() => void savePassword(true)} disabled={saving} className="mr-auto rounded-xl px-3 py-2 text-sm font-semibold text-rose-700 hover:bg-rose-50">Remove password</button>}
              <button type="button" onClick={() => { setPasswordFor(null); setNewPassword(''); }} className="rounded-xl px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100">Cancel</button>
              <button type="submit" disabled={saving} className="btn btn-primary disabled:opacity-60">{saving ? 'Saving…' : 'Save password'}</button>
            </div>
          </form>
        </div></Portal>
      )}
    </div>
  );
}
