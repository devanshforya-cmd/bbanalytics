'use client';

import Portal from '@/components/common/Portal';
import React, { useState } from 'react';
import { Pencil, Plus, Trash2, Users, X } from 'lucide-react';
import { ROLE_COLORS } from '@/lib/roles';
import { createTeam, deleteTeam, updateTeam } from '@/lib/db/teams-service';
import { toast } from '@/components/common/Toast';
import { confirmAction } from '@/components/common/confirm';
import TeamStorePicker from '@/components/access/TeamStorePicker';
import { adminDivisionOf, DIVISION_LABEL, type AdminDivision } from '@/lib/admin-level';
import { withAdmins, type StaffTeam, type StoreAccess } from '@/lib/team';
import { buildHierarchy, managerInTeam, type OrgNode } from '@/lib/hierarchy';
import type { User } from '@/lib/types';

interface Draft { id?: string; name: string; description: string; color: string; memberIds: string[]; division: AdminDivision; removedAdminIds: string[]; storeAccess: StoreAccess; reporting: Record<string, string | null> }

const DIVISION_CHOICES: { value: AdminDivision; label: string; hint: string }[] = [
  { value: 'ALL', label: 'Everything', hint: 'Every Super Admin joins.' },
  { value: 'D2C', label: 'D2C only', hint: 'Online orders, reviews, customers, marketing. The full and the D2C Super Admins join.' },
  { value: 'B2B', label: 'B2B only', hint: 'Field and offline sales. The full and the B2B Super Admins join.' },
];
const ADMIN_BADGE: Record<AdminDivision, string> = { ALL: 'Super Admin', D2C: 'D2C Super Admin', B2B: 'B2B Super Admin' };

const storeSummary = (team: StaffTeam) => team.storeAccess?.mode === 'SELECTED' ? `Only ${team.storeAccess.ids.length} picked store${team.storeAccess.ids.length === 1 ? '' : 's'} or chain${team.storeAccess.ids.length === 1 ? '' : 's'}` : 'All stores and branches';

/** Settings > Staff > Teams: named groups of people who see each other's records wherever a role is set to "Their team's". */
export default function TeamsManager({ teams, people, onChanged }: { teams: StaffTeam[]; people: User[]; onChanged: () => void }) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState('');
  const handMembers = (team: StaffTeam) => team.memberIds.filter((id) => !adminDivisionOf(people.find((person) => person.id === id)));
  const adminCount = (team: StaffTeam) => withAdmins([team], people)[0].memberIds.filter((id) => adminDivisionOf(people.find((person) => person.id === id))).length;
  const nameOf = (id: string) => people.find((person) => person.id === id)?.fullName || 'Former staff';

  const isAdmin = (id: string) => !!adminDivisionOf(people.find((person) => person.id === id));
  const startNew = () => { setSearch(''); setDraft({ name: '', description: '', color: ROLE_COLORS[teams.length % ROLE_COLORS.length], memberIds: [], division: 'ALL', removedAdminIds: [], storeAccess: { mode: 'ALL' }, reporting: {} }); };
  // Administrators are in every team on their own, so they are not listed among the people added by hand.
  const edit = (team: StaffTeam) => { setSearch(''); setDraft({ id: team.id, name: team.name, description: team.description, color: team.color, memberIds: team.memberIds.filter((id) => !isAdmin(id)), division: team.division || 'ALL', removedAdminIds: team.removedAdminIds || [], storeAccess: team.storeAccess?.mode === 'SELECTED' ? { mode: 'SELECTED', ids: team.storeAccess.ids } : { mode: 'ALL' }, reporting: {} }); };

  const save = async () => {
    if (!draft) return;
    if (!draft.name.trim()) { toast.error('Give the team a name.'); return; }
    if (draft.storeAccess.mode === 'SELECTED' && draft.storeAccess.ids.length === 0) { toast.error('Pick at least one store or branch', 'Or choose “All stores and branches”.'); return; }
    setSaving(true);
    try {
      // Only the reporting choices that differ from what people have today are sent.
      const { reporting: _picked, ...fields } = draft;
      const changes: Record<string, string | null> = {};
      if (reportingView) for (const row of reportingView.rows) if (row.parentId !== row.initialParentId) changes[row.person.id] = row.parentId;
      const payload = { ...fields, ...(Object.keys(changes).length ? { reporting: changes } : {}) };
      if (draft.id) await updateTeam({ ...payload, id: draft.id });
      else await createTeam(payload);
      toast.success(`Saved “${draft.name.trim()}”.`, 'Members see the team’s records on their next refresh, wherever their role covers “their team’s”.');
      setDraft(null);
      onChanged();
    } catch (error) {
      toast.error('Team not saved', error instanceof Error ? error.message : undefined);
    } finally { setSaving(false); }
  };

  const remove = async (team: StaffTeam) => {
    if (!(await confirmAction({ title: `Delete “${team.name}”?`, message: `${handMembers(team).length ? `The ${handMembers(team).length} ${handMembers(team).length === 1 ? 'person' : 'people'} in it stay` : 'Nobody is in it'}. They just stop seeing each other's records through this team. Reporting lines are not affected.`, confirmLabel: 'Delete team', destructive: true }))) return;
    try { await deleteTeam(team.id); toast.success(`Deleted “${team.name}”.`); onChanged(); }
    catch (error) { toast.error('Team not deleted', error instanceof Error ? error.message : undefined); }
  };

  const q = search.trim().toLowerCase();
  const adminsFor = (division: AdminDivision) => people.filter((person) => person.active !== false && adminDivisionOf(person)
    && (division === 'ALL' || adminDivisionOf(person) === 'ALL' || adminDivisionOf(person) === division));
  /** Everyone in the draft team, who each person reports to inside it, and the rows in tree order. */
  const reportingView = (() => {
    if (!draft) return null;
    const effectiveIds = withAdmins([{ id: 'draft', memberIds: draft.memberIds, division: draft.division, removedAdminIds: draft.removedAdminIds }], people)[0].memberIds;
    const members = effectiveIds.map((id) => people.find((person) => person.id === id)).filter((person): person is User => !!person && person.active !== false);
    const ids = new Set(members.map((person) => person.id));
    const initialOf = (person: User) => managerInTeam(person, ids);
    const parentOf = new Map<string, string | null>();
    for (const person of members) {
      const picked = draft.reporting[person.id] !== undefined ? draft.reporting[person.id] : initialOf(person);
      parentOf.set(person.id, picked && ids.has(picked) && picked !== person.id ? picked : null);
    }
    const tree = buildHierarchy(members.map((person) => ({ id: person.id, fullName: person.fullName, active: true, isSuperAdmin: !!adminDivisionOf(person), reportsToIds: parentOf.get(person.id) ? [parentOf.get(person.id)!] : [] })));
    const rows: { person: User; depth: number; parentId: string | null; initialParentId: string | null }[] = [];
    const walk = (node: OrgNode, depth: number) => {
      const person = members.find((entry) => entry.id === node.person.id)!;
      rows.push({ person, depth, parentId: parentOf.get(person.id) ?? null, initialParentId: initialOf(person) });
      node.children.forEach((child) => { if (!child.duplicate) walk(child, depth + 1); });
    };
    tree.roots.forEach((root) => walk(root, 0));
    /** Would choosing this parent put the person above themselves? Walk up from the parent. */
    const wouldLoop = (personId: string, candidate: string) => {
      const seen = new Set<string>();
      for (let at: string | null = candidate; at && !seen.has(at); at = parentOf.get(at) ?? null) { if (at === personId) return true; seen.add(at); }
      return false;
    };
    return { rows, members, wouldLoop };
  })();
  const options = draft ? people.filter((person) => person.active !== false && !adminDivisionOf(person) && !draft.memberIds.includes(person.id) && (!q || person.fullName.toLowerCase().includes(q))) : [];

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h3 className="text-base font-semibold text-slate-900">Teams</h3>
          <p className="mt-0.5 text-sm text-slate-600">Put people in a team, and everyone in it sees the team’s records together, wherever their role is set to “Their team’s”. Reporting lines still count too.</p>
        </div>
        <button type="button" onClick={startNew} className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-sm font-semibold text-white hover:bg-blue-700">
          <Plus className="h-4 w-4" aria-hidden="true" /> New team
        </button>
      </div>

      {teams.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center">
          <Users className="mx-auto h-6 w-6 text-slate-400" aria-hidden="true" />
          <p className="mt-2 text-sm font-medium text-slate-900">No teams yet</p>
          <p className="mx-auto mt-1 max-w-md text-sm text-slate-600">Make one for each group that works together, for example “Valley field team” or “Order desk”, then add its people.</p>
        </div>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2">
          {teams.map((team) => (
            <li key={team.id} className="flex flex-col rounded-2xl border border-slate-200 bg-white p-4">
              <div className="flex items-start gap-3">
                <span className="mt-1 h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: team.color }} aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <h4 className="truncate text-sm font-semibold text-slate-900">{team.name}</h4>
                  {team.description && <p className="mt-0.5 text-xs text-slate-600">{team.description}</p>}
                  <div className="mt-2 flex flex-wrap gap-1.5 text-[11px] font-semibold">
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-slate-700">{DIVISION_LABEL[team.division || 'ALL'] === 'Everything' ? 'D2C and B2B' : `${DIVISION_LABEL[team.division || 'ALL']} only`}</span>
                    <span className={`rounded-full px-2 py-0.5 ${team.storeAccess?.mode === 'SELECTED' ? 'bg-amber-100 text-amber-900' : 'bg-emerald-50 text-emerald-800'}`}>{storeSummary(team)}</span>
                  </div>
                  <p className="mt-2 text-xs text-slate-700">{handMembers(team).length} {handMembers(team).length === 1 ? 'person' : 'people'}{adminCount(team) > 0 ? ` + ${adminCount(team)} Super Admin${adminCount(team) === 1 ? '' : 's'}` : ''}</p>
                  {handMembers(team).length > 0 && <p className="mt-0.5 text-xs text-slate-600">{handMembers(team).map(nameOf).join(', ')}</p>}
                </div>
              </div>
              <div className="mt-3 flex gap-1 border-t border-slate-100 pt-3 text-xs font-semibold">
                <button type="button" onClick={() => edit(team)} className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-blue-700 hover:bg-blue-50"><Pencil className="h-3.5 w-3.5" aria-hidden="true" />Edit</button>
                <button type="button" onClick={() => remove(team)} className="ml-auto inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-rose-700 hover:bg-rose-50"><Trash2 className="h-3.5 w-3.5" aria-hidden="true" />Delete</button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {draft && (
        <Portal><div className="fixed inset-0 z-50 flex items-stretch justify-center bg-slate-900/50 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-labelledby="team-editor-title">
          <div className="flex max-h-dvh w-full max-w-2xl flex-col bg-white shadow-2xl sm:max-h-[90vh] sm:rounded-3xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
              <h3 id="team-editor-title" className="text-base font-semibold text-slate-900">{draft.id ? `Edit team: ${draft.name || 'Untitled'}` : 'New team'}</h3>
              <button type="button" onClick={() => setDraft(null)} aria-label="Close" className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100"><X className="h-5 w-5" /></button>
            </div>
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5 text-sm">
              <label className="block">
                <span className="font-medium text-slate-800">Name</span>
                <input value={draft.name} maxLength={60} onChange={(event) => setDraft({ ...draft, name: event.target.value })} placeholder="e.g. Valley field team" className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2" />
              </label>
              <label className="block">
                <span className="font-medium text-slate-800">What this team does <span className="font-normal text-slate-500">(optional)</span></span>
                <input value={draft.description} maxLength={240} onChange={(event) => setDraft({ ...draft, description: event.target.value })} placeholder="e.g. Visits Kathmandu Valley stores" className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2" />
              </label>
              <fieldset>
                <legend className="font-medium text-slate-800">Colour</legend>
                <div className="mt-1.5 flex flex-wrap gap-2">
                  {ROLE_COLORS.map((color) => (
                    <button key={color} type="button" aria-label={`Colour ${color}`} aria-pressed={draft.color === color} onClick={() => setDraft({ ...draft, color })}
                      className={`h-7 w-7 rounded-full ring-offset-2 ${draft.color === color ? 'ring-2 ring-slate-900' : ''}`} style={{ backgroundColor: color }} />
                  ))}
                </div>
              </fieldset>
              <fieldset>
                <legend className="font-medium text-slate-800">This team works on</legend>
                <div className="mt-1.5 grid gap-2 sm:grid-cols-3">
                  {DIVISION_CHOICES.map((choice) => (
                    <label key={choice.value} className={`flex cursor-pointer items-start gap-2 rounded-xl border p-3 ${draft.division === choice.value ? 'border-blue-500 bg-blue-50' : 'border-slate-200'}`}>
                      <input type="radio" name="team-division" checked={draft.division === choice.value} onChange={() => setDraft({ ...draft, division: choice.value })} className="mt-0.5" />
                      <span><span className="block text-xs font-semibold text-slate-900">{choice.label}</span><span className="block text-[11px] text-slate-600">{choice.hint}</span></span>
                    </label>
                  ))}
                </div>
              </fieldset>
              <div>
                <span className="font-medium text-slate-800">Super Admins in this team</span>
                <p className="mt-0.5 text-[11px] text-slate-500">They join every team on their own and stay until you take them out here.</p>
                <ul className="mt-1.5 divide-y divide-slate-100 rounded-xl border border-slate-200" aria-label="Super Admins in this team">
                  {adminsFor(draft.division).map((person) => {
                    const out = draft.removedAdminIds.includes(person.id);
                    return (
                      <li key={person.id} className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
                        <span className="min-w-0"><span className={`block truncate font-semibold ${out ? 'text-slate-400 line-through' : 'text-slate-800'}`}>{person.fullName}</span><span className="block text-[11px] text-slate-500">{ADMIN_BADGE[adminDivisionOf(person) || 'ALL']}</span></span>
                        <button type="button" onClick={() => setDraft({ ...draft, removedAdminIds: out ? draft.removedAdminIds.filter((id) => id !== person.id) : [...draft.removedAdminIds, person.id] })}
                          className={`shrink-0 rounded-lg px-2.5 py-1 font-semibold ${out ? 'text-blue-700 hover:bg-blue-50' : 'text-rose-700 hover:bg-rose-50'}`}>{out ? 'Put back' : 'Take out'}</button>
                      </li>
                    );
                  })}
                  {adminsFor(draft.division).length === 0 && <li className="px-3 py-2 text-xs text-slate-500">No Super Admins cover this division yet.</li>}
                </ul>
              </div>
              <TeamStorePicker value={draft.storeAccess} onChange={(storeAccess) => setDraft({ ...draft, storeAccess })} />
              <div>
                <span className="font-medium text-slate-800">People in this team ({draft.memberIds.length})</span>
                {draft.memberIds.length > 0 && (
                  <ul className="mt-1.5 flex flex-wrap gap-1.5" aria-label="Team members">
                    {draft.memberIds.map((id) => (
                      <li key={id} className="inline-flex items-center gap-1 rounded-full border border-blue-200 bg-blue-50 py-1 pl-3 pr-1 text-xs font-semibold text-blue-900">
                        {nameOf(id)}
                        <button type="button" aria-label={`Remove ${nameOf(id)}`} onClick={() => setDraft({ ...draft, memberIds: draft.memberIds.filter((x) => x !== id) })} className="rounded-full px-1.5 text-blue-700 hover:bg-blue-100">×</button>
                      </li>
                    ))}
                  </ul>
                )}
                <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search a person to add" aria-label="Search a person to add" className="mt-2 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs" />
                <ul className="mt-1 max-h-44 overflow-y-auto rounded-xl border border-slate-200 bg-white text-xs" aria-label="Add a person">
                  {options.slice(0, 40).map((person) => (
                    <li key={person.id}><button type="button" onClick={() => { setDraft({ ...draft, memberIds: [...draft.memberIds, person.id] }); setSearch(''); }} className="flex w-full items-center justify-between px-3 py-2 text-left hover:bg-slate-50">
                      <span className="font-semibold text-slate-800">{person.fullName}</span><span className="text-slate-500">{person.jobTitle || ''}</span>
                    </button></li>
                  ))}
                  {options.length === 0 && <li className="px-3 py-2 text-slate-500">{q ? 'No one matches.' : 'Everyone is already in this team.'}</li>}
                </ul>
                <p className="mt-1.5 text-[11px] text-slate-500">A person can be in more than one team. Members see each other’s records wherever their role is set to “Their team’s”.</p>
              </div>
              {reportingView && reportingView.rows.length > 1 && (
                <div>
                  <span className="font-medium text-slate-800">Reporting inside this team</span>
                  <p className="mt-0.5 text-[11px] text-slate-500">Choose who each person reports to. It is saved on the person, so their manager sees their work under “Their team’s” without setting it up again on their account. Managers outside this team are not touched.</p>
                  <ul className="mt-1.5 max-h-72 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200 bg-white" aria-label="Reporting inside this team">
                    {reportingView.rows.map((row) => (
                      <li key={row.person.id} className="flex flex-wrap items-center justify-between gap-2 py-2 pr-3 text-xs" style={{ paddingLeft: 12 + row.depth * 20 }}>
                        <span className="min-w-0">
                          <span className="block truncate font-semibold text-slate-800">{row.depth > 0 && <span aria-hidden="true" className="mr-1 text-slate-300">└</span>}{row.person.fullName}</span>
                          <span className="block truncate text-[11px] text-slate-500">{adminDivisionOf(row.person) ? ADMIN_BADGE[adminDivisionOf(row.person)!] : row.person.jobTitle || 'No job title'}</span>
                        </span>
                        <label className="flex items-center gap-1.5">
                          <span className="text-[11px] text-slate-500">Reports to</span>
                          <select value={row.parentId ?? ''} aria-label={`Who ${row.person.fullName} reports to in this team`} onChange={(event) => draft && setDraft({ ...draft, reporting: { ...draft.reporting, [row.person.id]: event.target.value || null } })} className="max-w-[11rem] rounded-lg border border-slate-200 px-2 py-1 text-xs">
                            <option value="">No one in this team</option>
                            {reportingView.members.filter((member) => member.id !== row.person.id).map((member) => (
                              <option key={member.id} value={member.id} disabled={reportingView.wouldLoop(row.person.id, member.id)}>{member.fullName}{reportingView.wouldLoop(row.person.id, member.id) ? ' (works under them)' : ''}</option>
                            ))}
                          </select>
                        </label>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
            <div className="flex items-center justify-end gap-2 border-t border-slate-200 px-5 py-3">
              <button type="button" onClick={() => setDraft(null)} className="rounded-xl px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100">Cancel</button>
              <button type="button" onClick={save} disabled={saving} className="btn btn-primary disabled:opacity-60">{saving ? 'Saving…' : draft.id ? 'Save team' : 'Create team'}</button>
            </div>
          </div>
        </div></Portal>
      )}
    </div>
  );
}
