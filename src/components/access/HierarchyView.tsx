'use client';

import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Network } from 'lucide-react';
import { buildHierarchy, type OrgNode } from '@/lib/hierarchy';
import { managerIdsOf, type StaffTeam } from '@/lib/team';
import { adminDivisionOf, ADMIN_LEVEL_LABEL } from '@/lib/admin-level';
import type { User } from '@/lib/types';

/** The access role a person has (not their job title, which is shown beside it). */
function accessRoleName(person: User): string {
  const role = (person.customPermissions as { _role?: { name?: string } } | undefined)?._role?.name;
  return role || (person.isSuperAdmin ? 'Super Admin' : 'No role');
}

/**
 * Settings > Staff > Hierarchy: who comes under whom, for Super Admins to read. Nothing here is edited;
 * reporting is set per team (Teams tab) or on the person's account.
 */
export default function HierarchyView({ people, teams }: { people: User[]; teams: StaffTeam[] }) {
  const [search, setSearch] = useState('');
  const [teamId, setTeamId] = useState('');
  const [showInactive, setShowInactive] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [expandedAll, setExpandedAll] = useState(true);

  const team = teams.find((entry) => entry.id === teamId);
  const scoped = useMemo(() => {
    if (!team) return people;
    const inTeam = new Set(people.filter((person) => (person.teamIds || []).includes(team.id) || team.memberIds.includes(person.id)).map((person) => person.id));
    return people.filter((person) => inTeam.has(person.id));
  }, [people, team]);
  const tree = useMemo(() => buildHierarchy(scoped, { includeInactive: showInactive }), [scoped, showInactive]);
  const byId = useMemo(() => new Map(people.map((person) => [person.id, person])), [people]);
  const q = search.trim().toLowerCase();
  const teamsOf = (person: User) => teams.filter((entry) => (person.teamIds || []).includes(entry.id) || entry.memberIds.includes(person.id));

  /** Keep a node when it or anyone under it matches the search. */
  const keep = (node: OrgNode<User>): boolean => !q || node.person.fullName.toLowerCase().includes(q) || (node.person.jobTitle || '').toLowerCase().includes(q) || node.children.some(keep);
  const toggle = (id: string) => setCollapsed((current) => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const collapseAll = () => {
    const ids = new Set<string>();
    const walk = (node: OrgNode<User>) => { if (node.children.some((child) => !child.duplicate)) ids.add(node.person.id); node.children.forEach(walk); };
    tree.roots.forEach(walk);
    setCollapsed(ids); setExpandedAll(false);
  };

  const row = (node: OrgNode<User>, depth: number): React.ReactNode => {
    if (!keep(node)) return null;
    const { person } = node;
    const real = node.children.filter((child) => !child.duplicate);
    const open = !!q || !collapsed.has(person.id);
    const others = managerIdsOf(person).map((id) => byId.get(id)?.fullName).filter(Boolean) as string[];
    const level = adminDivisionOf(person);
    const memberOf = teamsOf(person);
    return (
      <li key={`${person.id}-${node.duplicate ? 'ref' : 'main'}-${depth}`}>
        <div className={`flex items-start gap-2 rounded-xl border px-3 py-2 ${node.inLoop ? 'border-rose-300 bg-rose-50' : node.duplicate ? 'border-dashed border-slate-300 bg-slate-50' : 'border-slate-200 bg-white'} ${person.active === false ? 'opacity-60' : ''}`}>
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
              {node.inLoop && <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-semibold text-rose-800">Reporting loop: fix it in a team</span>}
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-500">
              {node.duplicate ? <span>Also reports to {others.join(' and ')}. Shown in full under {others[0]}.</span> : (
                <>
                  <span>{others.length ? `Reports to ${others.join(' and ')}` : 'Top of the line'}</span>
                  {real.length > 0 && <span className="font-semibold text-slate-700">{real.length} direct · {node.totalUnder} in all</span>}
                </>
              )}
              {memberOf.map((entry) => <span key={entry.id} className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full" style={{ backgroundColor: entry.color }} aria-hidden="true" />{entry.name}</span>)}
            </div>
          </div>
        </div>
        {real.length > 0 && open && <ul className="ml-4 mt-1 space-y-1 border-l border-slate-200 pl-3 sm:ml-6">{node.children.map((child) => row(child, depth + 1))}</ul>}
      </li>
    );
  };

  const shownRoots = tree.roots.filter(keep);
  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-slate-200 bg-white p-5">
        <div className="flex items-start gap-3">
          <Network className="mt-0.5 h-5 w-5 shrink-0 text-slate-500" aria-hidden="true" />
          <div>
            <h3 className="text-base font-semibold text-slate-900">Who reports to whom</h3>
            <p className="mt-0.5 text-sm text-slate-600">View only. Each person sits under the manager they report to. To change it, open a team and use “Reporting inside this team”, or edit the person.</p>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
          <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search a person or job title" aria-label="Search the hierarchy" className="min-w-0 flex-1 rounded-xl border border-slate-200 px-3 py-2" />
          <select value={teamId} onChange={(event) => setTeamId(event.target.value)} aria-label="Show one team" className="rounded-xl border border-slate-200 px-3 py-2">
            <option value="">Everyone</option>
            {teams.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
          </select>
          <label className="inline-flex cursor-pointer items-center gap-1.5 font-semibold text-slate-700"><input type="checkbox" checked={showInactive} onChange={(event) => setShowInactive(event.target.checked)} className="h-4 w-4 rounded border-slate-300" />Deactivated too</label>
          <button type="button" onClick={() => { setCollapsed(new Set()); setExpandedAll(true); }} disabled={expandedAll && collapsed.size === 0} className="rounded-lg px-2.5 py-1.5 font-semibold text-blue-700 hover:bg-blue-50 disabled:opacity-40">Expand all</button>
          <button type="button" onClick={collapseAll} className="rounded-lg px-2.5 py-1.5 font-semibold text-blue-700 hover:bg-blue-50">Collapse all</button>
        </div>
        <p className="mt-2 text-[11px] text-slate-500" aria-live="polite">{tree.total} {tree.total === 1 ? 'person' : 'people'}{team ? ` in ${team.name}` : ''}. People with several managers are shown in full under the first one.</p>
      </div>
      {shownRoots.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-600">{q ? 'Nobody matches.' : 'Nobody to show yet.'}</p>
      ) : (
        <ul className="space-y-1" aria-label="Reporting hierarchy">{shownRoots.map((node) => row(node, 0))}</ul>
      )}
    </div>
  );
}
