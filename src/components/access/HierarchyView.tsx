'use client';

import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Eye, GripVertical, Network, Pencil, X } from 'lucide-react';
import { buildHierarchy, descendantsOf, movedManagers, type OrgNode } from '@/lib/hierarchy';
import { bossOf, type StaffTeam } from '@/lib/team';
import { adminDivisionOf, ADMIN_LEVEL_LABEL } from '@/lib/admin-level';
import { saveHierarchy } from '@/lib/db/hierarchy-service';
import { db } from '@/lib/db/db-service';
import { toast } from '@/components/common/Toast';
import { confirmAction } from '@/components/common/confirm';
import type { User } from '@/lib/types';

/** The access role a person has (not their job title, which is shown beside it). */
function accessRoleName(person: User): string {
  const role = (person.customPermissions as { _role?: { name?: string } } | undefined)?._role?.name;
  return role || (person.isSuperAdmin ? 'Super Admin' : 'No role');
}

const TOP = 'TOP';
const bossIdOf = (ids: string[] | undefined) => ids?.[0] ?? null;

/**
 * Settings > Staff > Hierarchy: who comes under whom. Everyone has one boss and sees everyone under them; Super
 * Admins see everyone whatever the chart says. Read it as a tree, press Edit and drag a person onto their new
 * boss (or use the Move menu on a phone), or pick "Preview as…" to see in plain words who a person sees.
 * Changes stay pending until Save.
 */
export default function HierarchyView({ people, teams, onChanged }: { people: User[]; teams: StaffTeam[]; onChanged: () => void }) {
  const [search, setSearch] = useState('');
  const [teamId, setTeamId] = useState('');
  const [showInactive, setShowInactive] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState(false);
  /** Pending changes: person id -> all of their managers after the change. */
  const [staged, setStaged] = useState<Record<string, string[]>>({});
  const [drag, setDrag] = useState<{ id: string; from: string | null } | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [previewId, setPreviewId] = useState('');

  // What is shown: the saved reporting lines with the pending changes laid over them.
  const live = useMemo(() => people.map((person) => (staged[person.id] ? { ...person, reportsToIds: staged[person.id], reportsToId: bossIdOf(staged[person.id]) ?? undefined } : person)), [people, staged]);
  const team = teams.find((entry) => entry.id === teamId);
  const scoped = useMemo(() => {
    if (!team) return live;
    const inTeam = new Set(live.filter((person) => (person.teamIds || []).includes(team.id) || team.memberIds.includes(person.id)).map((person) => person.id));
    return live.filter((person) => inTeam.has(person.id));
  }, [live, team]);
  const tree = useMemo(() => buildHierarchy(scoped, { includeInactive: showInactive }), [scoped, showInactive]);
  const byId = useMemo(() => new Map(live.map((person) => [person.id, person])), [live]);
  const original = useMemo(() => new Map(people.map((person) => [person.id, person])), [people]);
  const q = search.trim().toLowerCase();
  const teamsOf = (person: User) => teams.filter((entry) => (person.teamIds || []).includes(entry.id) || entry.memberIds.includes(person.id));
  const changeCount = Object.keys(staged).length;

  /** Where can this person go? Anyone active except themselves and the people already under them (that would be a circle). */
  const blocked = (personId: string) => { const under = descendantsOf(personId, live); under.add(personId); return under; };
  const dragBlocked = useMemo(() => (drag ? blocked(drag.id) : null), [drag, live]); // eslint-disable-line react-hooks/exhaustive-deps
  const canDropOn = (targetId: string) => !!dragBlocked && !dragBlocked.has(targetId) && byId.get(targetId)?.active !== false;

  /** Move a person from under one manager to another; reverting to how it was saved drops the pending change. */
  const move = (personId: string, from: string | null, to: string | null) => {
    const person = byId.get(personId);
    if (!person) return;
    if (to && blocked(personId).has(to)) return;
    const next = movedManagers(person, from, to);
    if ((next[0] ?? null) === bossOf(person as never)) return;
    const saved = bossOf(original.get(personId) as never);
    setStaged((current) => {
      const copy = { ...current };
      if ((next[0] ?? null) === saved) delete copy[personId]; else copy[personId] = next;
      return copy;
    });
    if (to) setCollapsed((current) => { const copy = new Set(current); copy.delete(to); return copy; });
  };

  const startEditing = () => { setTeamId(''); setShowInactive(false); setPreviewId(''); setEditing(true); };
  const stopEditing = async () => {
    if (changeCount > 0 && !(await confirmAction({ title: `Discard ${changeCount} unsaved ${changeCount === 1 ? 'change' : 'changes'}?`, message: 'Nothing has been saved yet. Leaving edit mode puts everyone back where they were.', confirmLabel: 'Discard', destructive: true }))) return;
    setStaged({}); setEditing(false); setDrag(null); setOver(null);
  };
  const save = async () => {
    setSaving(true);
    try {
      const saved = await saveHierarchy(staged);
      for (const change of saved) db.updateUser(change.id, { reportsToIds: change.reportsToIds, reportsToId: bossIdOf(change.reportsToIds) } as Partial<User>);
      toast.success(`Saved ${saved.length} reporting ${saved.length === 1 ? 'change' : 'changes'}.`, 'Bosses see the work of everyone under them on the next refresh.');
      setStaged({}); setEditing(false);
      onChanged();
    } catch (error) {
      toast.error('Reporting changes not saved', error instanceof Error ? error.message : undefined);
      onChanged();
    } finally { setSaving(false); }
  };

  const nameOf = (id: string) => byId.get(id)?.fullName || 'Former staff';
  const describe = (ids: string[]) => ids.length ? nameOf(ids[0]) : 'the top of the line';

  /** Keep a node when it or anyone under it matches the search. */
  const keep = (node: OrgNode<User>): boolean => !q || node.person.fullName.toLowerCase().includes(q) || (node.person.jobTitle || '').toLowerCase().includes(q) || node.children.some(keep);
  const toggle = (id: string) => setCollapsed((current) => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const collapseAll = () => {
    const ids = new Set<string>();
    const walk = (node: OrgNode<User>) => { if (node.children.some((child) => !child.duplicate)) ids.add(node.person.id); node.children.forEach(walk); };
    tree.roots.forEach(walk);
    setCollapsed(ids);
  };

  /** Who the previewed person sees: everyone for a Super Admin, otherwise everyone under them at any level. */
  const previewPerson = previewId ? byId.get(previewId) : undefined;
  const preview = useMemo(() => {
    if (!previewPerson) return null;
    const division = adminDivisionOf(previewPerson);
    const everyone = live.filter((person) => person.id !== previewPerson.id);
    const under = descendantsOf(previewPerson.id, live);
    const direct = live.filter((person) => bossOf(person as never) === previewPerson.id);
    const people = division === 'ALL' ? everyone : everyone.filter((person) => under.has(person.id));
    return { division, people, directIds: new Set(direct.map((person) => person.id)), seenIds: new Set(people.map((person) => person.id)) };
  }, [previewPerson, live]);

  const row = (node: OrgNode<User>, depth: number, parentId: string | null): React.ReactNode => {
    if (!keep(node)) return null;
    const { person } = node;
    const real = node.children.filter((child) => !child.duplicate);
    const open = !!q || !collapsed.has(person.id);
    const bossName = byId.get(bossOf(person as never) || '')?.fullName || null;
    const level = adminDivisionOf(person);
    const memberOf = teamsOf(person);
    const moved = !!staged[person.id];
    const dropOk = editing && !!drag && canDropOn(person.id);
    const dropNo = editing && !!drag && !dropOk;
    const unavailable = editing ? blocked(person.id) : null;
    const moveTargets = unavailable ? live.filter((candidate) => candidate.active !== false && !unavailable.has(candidate.id) && candidate.id !== parentId) : [];
    return (
      <li key={`${person.id}-${node.duplicate ? 'ref' : 'main'}-${depth}-${parentId ?? 'root'}`}>
        <div
          data-person={person.id}
          draggable={editing}
          onDragStart={editing ? (event) => { event.dataTransfer.setData('text/plain', person.id); event.dataTransfer.effectAllowed = 'move'; setDrag({ id: person.id, from: parentId }); } : undefined}
          onDragEnd={editing ? () => { setDrag(null); setOver(null); } : undefined}
          onDragOver={editing ? (event) => { if (dropOk) { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; if (over !== person.id) setOver(person.id); } } : undefined}
          onDragLeave={editing ? () => { if (over === person.id) setOver(null); } : undefined}
          onDrop={editing ? (event) => { event.preventDefault(); if (drag && dropOk) move(drag.id, drag.from, person.id); setDrag(null); setOver(null); } : undefined}
          className={`flex items-start gap-2 rounded-xl border px-3 py-2 transition ${preview && person.id === previewId ? 'ring-2 ring-purple-400' : preview?.seenIds.has(person.id) ? 'ring-2 ring-emerald-300' : ''} ${over === person.id && dropOk ? 'border-blue-500 bg-blue-50 ring-2 ring-blue-300' : moved ? 'border-amber-400 bg-amber-50' : node.inLoop ? 'border-rose-300 bg-rose-50' : node.duplicate ? 'border-dashed border-slate-300 bg-slate-50' : 'border-slate-200 bg-white'} ${person.active === false ? 'opacity-60' : ''} ${dropNo ? 'opacity-50' : ''} ${editing ? 'cursor-grab active:cursor-grabbing' : ''}`}
        >
          {editing && <GripVertical className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />}
          {real.length > 0 ? (
            <button type="button" onClick={() => toggle(person.id)} aria-expanded={open} aria-label={`${open ? 'Hide' : 'Show'} the ${real.length} under ${person.fullName}`} className="mt-0.5 rounded p-0.5 text-slate-500 hover:bg-slate-100">
              {open ? <ChevronDown className="h-4 w-4" aria-hidden="true" /> : <ChevronRight className="h-4 w-4" aria-hidden="true" />}
            </button>
          ) : <span className="w-5" aria-hidden="true" />}
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span className="text-sm font-semibold text-slate-900">{person.fullName}</span>
              {person.jobTitle && <span className="text-xs text-slate-600">{person.jobTitle}</span>}
              <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${level ? 'bg-purple-100 text-purple-800' : 'bg-slate-100 text-slate-700'}`}>{level ? ADMIN_LEVEL_LABEL[level] : accessRoleName(person)}</span>
              {person.active === false && <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700">Deactivated</span>}
              {moved && <span className="rounded-full bg-amber-200 px-2 py-0.5 text-[11px] font-semibold text-amber-900">Moved, not saved</span>}
              {node.inLoop && <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-semibold text-rose-800">Reporting loop: drag someone out of it</span>}
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-500">
              <span>{bossName ? `Reports to ${bossName}` : 'Top of the line'}</span>
              {real.length > 0 && <span className="font-semibold text-slate-700">{real.length} direct · {node.totalUnder} in all</span>}
              {level === 'ALL' && <span className="font-semibold text-purple-700">Sees everyone</span>}
              {memberOf.map((entry) => <span key={entry.id} className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full" style={{ backgroundColor: entry.color }} aria-hidden="true" />{entry.name}</span>)}
            </div>
          </div>
          {editing && (
            <select value="" aria-label={`Move ${person.fullName} under someone else`} onChange={(event) => { const value = event.target.value; if (value) move(person.id, parentId, value === TOP ? null : value); }} className="max-w-[9rem] shrink-0 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-700">
              <option value="">Move…</option>
              {parentId && <option value={TOP}>Top of the line</option>}
              {moveTargets.map((candidate) => <option key={candidate.id} value={candidate.id}>Under {candidate.fullName}</option>)}
            </select>
          )}
        </div>
        {real.length > 0 && open && <ul className="ml-4 mt-1 space-y-1 border-l border-slate-200 pl-3 sm:ml-6">{node.children.map((child) => row(child, depth + 1, person.id))}</ul>}
      </li>
    );
  };

  const shownRoots = tree.roots.filter(keep);
  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <Network className="mt-0.5 h-5 w-5 shrink-0 text-slate-500" aria-hidden="true" />
            <div>
              <h3 className="text-base font-semibold text-slate-900">Who reports to whom</h3>
              <p className="mt-0.5 text-sm text-slate-600">{editing ? 'Drag a person onto their new boss, or use their Move menu. Drop on “Top of the line” to take their boss away. Nothing is saved until you press Save.' : 'Everyone has one boss and sees the work of everyone under them, at every level. Super Admins see everyone, wherever they sit on the chart. Press Edit to change who reports to whom, or “Preview as…” to see exactly who a person sees.'}</p>
            </div>
          </div>
          {editing ? (
            <button type="button" onClick={stopEditing} disabled={saving} className="rounded-xl px-3.5 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50">Done</button>
          ) : (
            <button type="button" onClick={startEditing} className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-sm font-semibold text-white hover:bg-blue-700"><Pencil className="h-4 w-4" aria-hidden="true" />Edit</button>
          )}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
          <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search a person or job title" aria-label="Search the hierarchy" className="min-w-[10rem] flex-1 rounded-xl border border-slate-200 px-3 py-2" />
          <select value={teamId} onChange={(event) => setTeamId(event.target.value)} disabled={editing} aria-label="Show one team" className="rounded-xl border border-slate-200 px-3 py-2 disabled:opacity-50">
            <option value="">Everyone</option>
            {teams.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
          </select>
          <label className={`inline-flex items-center gap-1.5 font-semibold text-slate-700 ${editing ? 'opacity-50' : 'cursor-pointer'}`}><input type="checkbox" checked={showInactive} disabled={editing} onChange={(event) => setShowInactive(event.target.checked)} className="h-4 w-4 rounded border-slate-300" />Deactivated too</label>
          <button type="button" onClick={() => setCollapsed(new Set())} disabled={collapsed.size === 0} className="rounded-lg px-2.5 py-1.5 font-semibold text-blue-700 hover:bg-blue-50 disabled:opacity-40">Expand all</button>
          <button type="button" onClick={collapseAll} className="rounded-lg px-2.5 py-1.5 font-semibold text-blue-700 hover:bg-blue-50">Collapse all</button>
          <label className="inline-flex items-center gap-1.5 font-semibold text-slate-700">
            <Eye className="h-4 w-4" aria-hidden="true" />
            <select value={previewId} onChange={(event) => setPreviewId(event.target.value)} aria-label="Preview as" className="rounded-xl border border-slate-200 px-3 py-2 font-normal">
              <option value="">Preview as…</option>
              {live.filter((person) => person.active !== false).sort((a, b) => a.fullName.localeCompare(b.fullName)).map((person) => <option key={person.id} value={person.id}>{person.fullName}</option>)}
            </select>
          </label>
        </div>
        <p className="mt-2 text-[11px] text-slate-500" aria-live="polite">{tree.total} {tree.total === 1 ? 'person' : 'people'}{team ? ` in ${team.name}` : ''}.{editing ? ' The team filter and deactivated people are off while editing.' : ''}</p>
      </div>

      {previewPerson && preview && (
        <div className="rounded-2xl border border-purple-200 bg-purple-50 p-4" role="region" aria-label={`What ${previewPerson.fullName} sees`}>
          <div className="flex items-start justify-between gap-3">
            <p className="text-sm font-semibold text-purple-950">
              {preview.division === 'ALL'
                ? `${previewPerson.fullName} is a Super Admin and sees everyone’s work, in every part of the app.`
                : preview.people.length === 0
                  ? `Nobody reports to ${previewPerson.fullName}, so they see only their own work.`
                  : `${previewPerson.fullName} sees their own work and the work of ${preview.people.length} ${preview.people.length === 1 ? 'person' : 'people'} under them.`}
            </p>
            <button type="button" onClick={() => setPreviewId('')} aria-label="Close the preview" className="shrink-0 rounded-lg p-1 text-purple-800 hover:bg-purple-100"><X className="h-4 w-4" aria-hidden="true" /></button>
          </div>
          {preview.division !== 'ALL' && preview.people.length > 0 && (
            <ul className="mt-2 flex flex-wrap gap-1.5 text-xs" aria-label={`People ${previewPerson.fullName} sees`}>
              {preview.people.map((person) => (
                <li key={person.id} className="rounded-full bg-white px-2.5 py-1 text-slate-800 ring-1 ring-purple-200">
                  {person.fullName}{preview.directIds.has(person.id) ? '' : ` · under ${nameOf(bossOf(person as never) || '')}`}{person.active === false ? ' · deactivated' : ''}
                </li>
              ))}
            </ul>
          )}
          <p className="mt-2 text-[11px] text-purple-900">{preview.division && preview.division !== 'ALL' ? `${ADMIN_LEVEL_LABEL[preview.division]} accounts see everything in their part of the business through their role. ` : ''}This applies on every page where {previewPerson.fullName}’s role is set to “Their team’s”. Where a role is set to “Everyone’s”, they see everyone; where it is “Their own”, only themselves. The coloured outlines on the chart show the same people.</p>
        </div>
      )}

      {editing && (
        <div
          data-drop="top"
          onDragOver={(event) => { if (drag) { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; if (over !== TOP) setOver(TOP); } }}
          onDragLeave={() => { if (over === TOP) setOver(null); }}
          onDrop={(event) => { event.preventDefault(); if (drag) move(drag.id, drag.from, null); setDrag(null); setOver(null); }}
          className={`rounded-xl border-2 border-dashed px-4 py-3 text-center text-xs font-semibold transition ${over === TOP ? 'border-blue-500 bg-blue-50 text-blue-800' : 'border-slate-300 text-slate-500'}`}
        >Top of the line: drop someone here to take their manager away</div>
      )}

      {shownRoots.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-600">{q ? 'Nobody matches.' : 'Nobody to show yet.'}</p>
      ) : (
        <ul className="space-y-1" aria-label="Reporting hierarchy">{shownRoots.map((node) => row(node, 0, null))}</ul>
      )}

      {editing && changeCount > 0 && (
        <div className="sticky bottom-3 z-10 rounded-2xl border border-amber-300 bg-white p-3 shadow-lg" role="region" aria-label="Unsaved reporting changes">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-semibold text-slate-900">{changeCount} unsaved {changeCount === 1 ? 'change' : 'changes'}</p>
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => setStaged({})} disabled={saving} className="rounded-xl px-3 py-1.5 text-sm font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50">Discard</button>
              <button type="button" onClick={save} disabled={saving} className="btn btn-primary disabled:opacity-60">{saving ? 'Saving…' : 'Save changes'}</button>
            </div>
          </div>
          <ul className="mt-2 max-h-32 space-y-1 overflow-y-auto text-xs text-slate-700">
            {Object.entries(staged).map(([id, ids]) => (
              <li key={id} className="flex items-center justify-between gap-2">
                <span><span className="font-semibold">{nameOf(id)}</span>: {describe(bossOf(original.get(id) as never) ? [bossOf(original.get(id) as never)!] : [])} → {describe(ids)}</span>
                <button type="button" onClick={() => setStaged((current) => { const copy = { ...current }; delete copy[id]; return copy; })} className="shrink-0 font-semibold text-blue-700 hover:underline">Undo</button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
