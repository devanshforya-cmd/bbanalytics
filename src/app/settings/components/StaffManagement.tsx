'use client';

import { managerIdsOf, type StaffTeam } from '@/lib/team';
import { roleLabel } from '@/lib/staff-roles';
import PagedList from '@/components/common/PagedList';
import Portal from '@/components/common/Portal';
import PersonNotifications from './PersonNotifications';
import React, { useState } from 'react';
import {
  Users,
  Plus,
  Phone,
  Mail,
  MapPin,
  Shield,
  X,
  UserCheck,
  UserX,
  KeyRound,
  FileSpreadsheet,
  Check,
  Edit2,
  ChevronRight,
  Eye,
  EyeOff,
} from 'lucide-react';
import { User } from '@/lib/types';
import { isSuperAdmin } from '@/lib/permissions';
import { adminDivisionOf, ADMIN_LEVEL_LABEL, type AdminLevel } from '@/lib/admin-level';
import { divisionRole, isReservedRoleId } from '@/lib/division-roles';
import { ROLE_COLORS, diffAccess, isResolvedAccess, normalizeAccessMap, pagesFromFeatures, pagesOf, resolveAccess, type AccessMap, type StaffRole } from '@/lib/roles';
import { db } from '@/lib/db/db-service';
import { createUser as apiCreateUser, updateUser as apiUpdateUser, fetchUsersFromSupabase } from '@/lib/db/users-service';
import { createRole, fetchRoles } from '@/lib/db/roles-service';
import { fetchTeams, updateTeam } from '@/lib/db/teams-service';
import { suggestPassword } from '@/lib/password-suggest';
import { getBrands } from '@/lib/db/brands-service';
import { toast } from '@/components/common/Toast';
import { confirmAction } from '@/components/common/confirm';
import AccessGrid from '@/components/access/AccessGrid';
import MenuPreview from '@/components/access/MenuPreview';
import RolesManager from '@/components/access/RolesManager';
import TeamsManager from '@/components/access/TeamsManager';
import HierarchyView from '@/components/access/HierarchyView';
import PersonStores, { type PersonStoresValue } from '@/components/access/PersonStores';
import { assignedTo, buildStoreTree, planOfficerChange } from '@/lib/store-tree';

/** The role a person is in, and their own access map, read from what is stored on them. */
function accessOf(user: User): { roleId: string; access: AccessMap } {
  const stored = user.customPermissions as Record<string, any> | undefined;
  if (isResolvedAccess(stored)) return { roleId: stored._role?.id || '', access: pagesOf(stored) };
  return { roleId: '', access: pagesFromFeatures(stored || {}, ['s.money', 's.customers', 's.influencers']) };
}

export default function StaffManagement() {
  const [users, setUsers] = useState<User[]>(() => db.getUsers());
  const [showAddStaffModal, setShowAddStaffModal] = useState(false);
  const [editingUser, setEditingUser] = useState<User | null>(null);
  const [showPassword, setShowPassword] = useState(false);

  // Form State
  const [staffName, setStaffName] = useState('');
  const [staffEmail, setStaffEmail] = useState('');
  const [staffPhone, setStaffPhone] = useState('');
  const [staffPassword, setStaffPassword] = useState('');
  const [reportsToIds, setReportsToIds] = useState<string[]>([]);
  const [jobTitle, setJobTitle] = useState('');
  const [managerSearch, setManagerSearch] = useState('');
  const [assignedTerritory, setAssignedTerritory] = useState('Kathmandu Valley');
  const [view, setView] = useState<'PEOPLE' | 'ROLES' | 'TEAMS' | 'HIERARCHY'>('PEOPLE');
  const [teams, setTeams] = useState<StaffTeam[]>([]);
  const [teamsError, setTeamsError] = useState('');
  const [personTeamIds, setPersonTeamIds] = useState<string[]>([]);
  const [copyFromId, setCopyFromId] = useState('');
  const [newRoleName, setNewRoleName] = useState<string | null>(null);
  const [savingRole, setSavingRole] = useState(false);
  const [roles, setRoles] = useState<StaffRole[]>([]);
  const [rolesError, setRolesError] = useState('');
  const [roleId, setRoleId] = useState('');
  const [personAccess, setPersonAccess] = useState<AccessMap>({});
  const [adminLevel, setAdminLevel] = useState<AdminLevel>('NONE');
  const makeSuperAdmin = adminLevel === 'ALL';
  const divisionAdmin = adminLevel === 'D2C' || adminLevel === 'B2B';
  const [brandCodes, setBrandCodes] = useState<string[]>(['ALL']);
  const [showAccess, setShowAccess] = useState(false);
  const [personStores, setPersonStores] = useState<PersonStoresValue>({ ids: [], assign: true, hideOthers: false });
  const [saving, setSaving] = useState(false);
  const activeBrands = getBrands('ACTIVE');
  const role = roles.find((entry) => entry.id === roleId);
  const roleAccess = normalizeAccessMap(role?.permissions);
  const oneOff = roleId ? diffAccess(roleAccess, personAccess) : {};
  const oneOffCount = Object.keys(oneOff).length;

  const refreshUsers = async () => {
    try {
      const supaUsers = await fetchUsersFromSupabase();
      setUsers(supaUsers && supaUsers.length > 0 ? [...supaUsers] : [...db.getUsers()]);
    } catch (error) {
      // Offline or the server is unreachable: show the staff saved on this device and say so.
      setUsers([...db.getUsers()]);
      toast.error('Staff list not refreshed', error instanceof Error ? `${error.message} Showing the list saved on this device.` : 'Showing the list saved on this device.');
    }
  };

  const refreshRoles = async () => {
    try { setRoles((await fetchRoles()).filter((entry) => !isReservedRoleId(entry.id))); setRolesError(''); }
    catch (error) { setRolesError(error instanceof Error ? error.message : 'Roles could not be loaded.'); }
  };

  const refreshTeams = async () => {
    try { setTeams(await fetchTeams()); setTeamsError(''); }
    catch (error) { setTeamsError(error instanceof Error ? error.message : 'Teams could not be loaded.'); }
  };

  React.useEffect(() => {
    refreshUsers();
    refreshRoles();
    refreshTeams();
  }, []);

  /** Start this person from another person's access (their role, their one-off changes and brands), then review and save. */
  const copyAccessFrom = (id: string) => {
    setCopyFromId(id);
    const source = users.find((entry) => entry.id === id);
    if (!source) return;
    const current = accessOf(source);
    const known = current.roleId && roles.some((entry) => entry.id === current.roleId);
    setRoleId(known ? current.roleId : '');
    setPersonAccess(current.access);
    setBrandCodes(Array.isArray(source.assignedBrands) && source.assignedBrands.length ? source.assignedBrands as string[] : ['ALL']);
    setShowAccess(true);
    const changes = Object.keys(diffAccess(normalizeAccessMap(roles.find((entry) => entry.id === current.roleId)?.permissions), current.access)).length;
    toast.success(`Copied ${source.fullName}'s access.`, `${known ? `Role ${roles.find((entry) => entry.id === current.roleId)?.name}${changes ? ` with ${changes} one-off ${changes === 1 ? 'change' : 'changes'}` : ''}` : 'Page by page'} and their brands. Review it, change anything, then Save.`);
  };

  /** Turn the access set up here into a new role with its own name, and put this person in it. */
  const saveAsRole = async () => {
    const name = (newRoleName || '').trim();
    if (!name) { toast.error('Give the new role a name.'); return; }
    setSavingRole(true);
    try {
      const created = await createRole({ name, description: '', color: ROLE_COLORS[roles.length % ROLE_COLORS.length], permissions: normalizeAccessMap(personAccess) });
      setRoles((current) => [...current.filter((entry) => entry.id !== created.id), created].sort((a, b) => a.name.localeCompare(b.name)));
      setRoleId(created.id);
      setNewRoleName(null);
      toast.success(`Created the role “${created.name}”.`, 'This person is in it now. Save to keep that, and give it to others from the Role list.');
    } catch (error) {
      toast.error('Role not created', error instanceof Error ? error.message : undefined);
    } finally { setSavingRole(false); }
  };

  /** Brings the named teams in line with the boxes ticked for this person. */
  const teamCoversLevel = (team: StaffTeam, level: AdminLevel) => level !== 'NONE' && (!team.division || team.division === 'ALL' || level === 'ALL' || team.division === level);
  /** Super Admins are in every matching team on their own; ticking or unticking a team here puts them back or takes them out. */
  const defaultTeamIds = (level: AdminLevel, personId?: string) => teams.filter((team) => (personId && team.memberIds.includes(personId)) || (teamCoversLevel(team, level) && !(personId && (team.removedAdminIds || []).includes(personId)))).map((team) => team.id);
  const chooseAdminLevel = (level: AdminLevel) => {
    setAdminLevel(level);
    if (level !== 'NONE' && !divisionAdmin && !makeSuperAdmin) setPersonTeamIds(defaultTeamIds(level, editingUser?.id));
    else if (level === 'NONE') setPersonTeamIds(teams.filter((team) => editingUser && team.memberIds.includes(editingUser.id)).map((team) => team.id));
    else setPersonTeamIds((current) => [...new Set([...current, ...teams.filter((team) => teamCoversLevel(team, level) && !(editingUser && (team.removedAdminIds || []).includes(editingUser.id))).map((team) => team.id)])]);
    if (level === 'D2C' || level === 'B2B') { setRoleId(''); setPersonAccess({}); }
  };
  const syncTeams = async (personId: string) => {
    const wants = (team: StaffTeam) => personTeamIds.includes(team.id);
    const nowIn = (team: StaffTeam) => team.memberIds.includes(personId) || (teamCoversLevel(team, adminLevel) && !(team.removedAdminIds || []).includes(personId));
    const changed = teams.filter((team) => wants(team) !== nowIn(team));
    if (!changed.length) return;
    try {
      for (const team of changed) {
        const adding = wants(team);
        const removed = new Set(team.removedAdminIds || []);
        if (teamCoversLevel(team, adminLevel)) { if (adding) removed.delete(personId); else removed.add(personId); }
        await updateTeam({ id: team.id, name: team.name, description: team.description, color: team.color,
          memberIds: adding ? [...new Set([...team.memberIds, personId])] : team.memberIds.filter((id) => id !== personId), removedAdminIds: [...removed] });
      }
    } catch (error) {
      toast.error('Teams not updated', `${error instanceof Error ? error.message : 'Please retry.'} The account itself was saved.`);
    }
    await refreshTeams();
  };

  const chooseRole = (id: string) => {
    setRoleId(id);
    const next = roles.find((entry) => entry.id === id);
    // Picking a role starts from exactly that role; one-off changes are made after.
    setPersonAccess(next ? normalizeAccessMap(next.permissions) : {});
  };

  const useSuggestedPassword = () => {
    try { setStaffPassword(suggestPassword()); setShowPassword(true); }
    catch { toast.error('Could not make a password here.', 'Type one of at least 16 characters instead.'); }
  };
  const copyPassword = async () => {
    try { await navigator.clipboard.writeText(staffPassword); toast.success('Password copied.', 'Share it with them privately.'); }
    catch { toast.error('Could not copy it.', 'Select the password and copy it by hand.'); }
  };

  /** Make this person the assigned officer of what was ticked, and release what is no longer ticked. Returns a short summary for the toast. */
  const applyStoreAssignments = (personId: string, personName: string): string => {
    if (adminLevel !== 'NONE' || !personStores.assign) return '';
    const plan = planOfficerChange(personId, personStores.ids, buildStoreTree(db.getDistributors(), db.getBranches(), db.getRetailers()));
    const mine = { assignedOfficerId: personId, assignedOfficerName: personName };
    const none = { assignedOfficerId: '', assignedOfficerName: '' };
    for (const id of plan.assignBranchIds) db.updateBranch(id, mine);
    for (const id of plan.assignRetailerIds) db.updateRetailer(id, mine);
    for (const id of plan.releaseIds) { if (!db.updateBranch(id, none)) db.updateRetailer(id, none); }
    const assigned = plan.assignBranchIds.length + plan.assignRetailerIds.length;
    if (!assigned && !plan.releaseIds.length) return '';
    return `${assigned ? `${assigned} ${assigned === 1 ? 'store' : 'stores'} assigned` : ''}${assigned && plan.releaseIds.length ? ', ' : ''}${plan.releaseIds.length ? `${plan.releaseIds.length} released` : ''}.`;
  };

  const openCreateModal = () => {
    setEditingUser(null);
    setStaffName('');
    setStaffEmail('');
    setStaffPhone('');
    setStaffPassword('');
    setShowPassword(false);
    setReportsToIds([db.getCurrentUser().id]); setJobTitle(''); setManagerSearch('');
    setAssignedTerritory('');
    setAdminLevel('NONE');
    setBrandCodes(['ALL']);
    setShowAccess(false);
    setPersonTeamIds([]); setCopyFromId(''); setNewRoleName(null);
    setPersonStores({ ids: [], assign: true, hideOthers: false });
    const first = roles[0];
    setRoleId(first?.id || '');
    setPersonAccess(first ? normalizeAccessMap(first.permissions) : {});
    setShowAddStaffModal(true);
  };

  const openEditModal = (u: User) => {
    setEditingUser(u);
    setStaffName(u.fullName);
    setStaffEmail(u.email);
    setStaffPhone(u.phone);
    setStaffPassword('');
    setShowPassword(false);
    setReportsToIds(managerIdsOf(u)); setJobTitle(u.jobTitle || ''); setManagerSearch('');
    setAssignedTerritory(u.territory || 'Kathmandu Valley');
    const current = accessOf(u);
    const level: AdminLevel = adminDivisionOf(u) ?? 'NONE';
    const builtIn = level === 'D2C' || level === 'B2B';
    setRoleId(builtIn ? '' : current.roleId);
    setPersonAccess(builtIn ? {} : current.access);
    setAdminLevel(level);
    setBrandCodes(Array.isArray(u.assignedBrands) && u.assignedBrands.length ? u.assignedBrands as string[] : ['ALL']);
    setShowAccess(!current.roleId && !builtIn);
    setPersonTeamIds(defaultTeamIds(level, u.id)); setCopyFromId(''); setNewRoleName(null);
    // What is theirs today: the stores they are limited to, plus every branch and store assigned to them.
    const mine = assignedTo(u.id, buildStoreTree(db.getDistributors(), db.getBranches(), db.getRetailers()));
    const limited = u.storeAccess?.mode === 'SELECTED' ? u.storeAccess.ids : [];
    setPersonStores({ ids: [...new Set([...limited, ...mine])], assign: true, hideOthers: limited.length > 0 });
    setShowAddStaffModal(true);
  };

  const handleSaveStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!staffName || !staffPhone || !staffEmail) {
      toast.error('Please fill in Name, Phone, and Email.');
      return;
    }

    if (!editingUser) {
      if (!staffPassword.trim() || staffPassword.trim().length < 16) {
        toast.error('Password must be at least 16 characters long.');
        return;
      }
    } else if (staffPassword.trim() && staffPassword.trim().length < 16) {
      toast.error('Password must be at least 16 characters long.');
      return;
    }

    const cleanEmail = staffEmail.toLowerCase().trim();
    const cleanPhone = staffPhone.trim();
    const cleanName = staffName.trim();
    const cleanTerritory = assignedTerritory.trim() || 'Kathmandu Valley';

    if (adminLevel === 'NONE' && !roleId && !Object.keys(personAccess).length) {
      toast.error('Choose a role, or turn on at least one page for this person.');
      return;
    }
    if (adminLevel === 'NONE' && !brandCodes.length) {
      toast.error('Choose at least one brand, or All brands.');
      return;
    }
    if (adminLevel === 'NONE' && personStores.hideOthers && personStores.ids.length === 0) {
      toast.error('Pick at least one store for this person, or untick "Hide every other store".');
      return;
    }
    // The server works out the final access from the role and these one-off changes.
    const access = {
      storeAccess: adminLevel === 'NONE' && personStores.hideOthers && personStores.ids.length ? { mode: 'SELECTED' as const, ids: personStores.ids } : { mode: 'ALL' as const },
      adminLevel,
      isSuperAdmin: makeSuperAdmin,
      roleId: adminLevel !== 'NONE' ? null : (roleId || null),
      accessOverrides: adminLevel !== 'NONE' ? {} : (roleId ? oneOff : personAccess),
      assignedBrands: adminLevel !== 'NONE' ? ['ALL'] : brandCodes,
    };
    setSaving(true);
    try {
      if (editingUser) {
        const saved = await apiUpdateUser(editingUser.id, {
          fullName: cleanName, email: cleanEmail, phone: cleanPhone, reportsToIds, jobTitle: jobTitle.trim() || null, territory: cleanTerritory,
          ...(staffPassword.trim() ? { password: staffPassword.trim() } : {}), ...access,
        } as Partial<User>);
        db.updateUser(editingUser.id, saved);
        await syncTeams(editingUser.id);
        const assignedNote = applyStoreAssignments(editingUser.id, cleanName);
        toast.success(`Saved ${cleanName}.`, assignedNote || (editingUser.id === db.getCurrentUser().id ? undefined : 'Their menu updates the next time their app refreshes.'));
      } else {
        const saved = await apiCreateUser({
          id: `user_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`, fullName: cleanName, email: cleanEmail, phone: cleanPhone,
          password: staffPassword.trim(), territory: cleanTerritory, reportsToIds, jobTitle: jobTitle.trim() || null, active: true, ...access,
        } as unknown as User);
        db.addNewUser(saved);
        await syncTeams(saved.id);
        const assignedNote = applyStoreAssignments(saved.id, cleanName);
        toast.success(`Created ${cleanName}'s account.`, assignedNote ? `They can sign in now. ${assignedNote}` : 'They can sign in now.');
      }

      setShowAddStaffModal(false);
      refreshUsers();
    } catch (err: any) {
      toast.error('Staff account not saved', err?.message || undefined);
    } finally { setSaving(false); }
  };

  const handleToggleActive = async (user: User) => {
    const updatedStatus = !(user.active !== false);
    if (!updatedStatus && adminDivisionOf(user)) {
      if (!(await confirmAction({ title: `Deactivate ${user.fullName}?`, message: `${ADMIN_LEVEL_LABEL[adminDivisionOf(user)!]} accounts that are deactivated are signed out and cannot sign in until you reactivate them. At least one full Super Admin always stays active.`, confirmLabel: 'Deactivate', destructive: true }))) return;
    }
    try {
      const saved = await apiUpdateUser(user.id, { active: updatedStatus });
      db.updateUser(user.id, saved);
      toast.info(`${user.fullName} is now ${updatedStatus ? 'Active' : 'Deactivated'}.`);
      refreshUsers();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The account status was not saved.');
    }
  };

  const getManagerName = (managerId?: string) => {
    if (!managerId) return 'None (Direct)';
    const mgr = users.find((u) => u.id === managerId);
    return mgr ? mgr.fullName : 'Direct';
  };

  return (
    <div className="space-y-6">
      <div role="tablist" aria-label="Staff and roles" className="inline-flex rounded-xl bg-slate-200/70 p-1 text-sm font-semibold">
        {(['PEOPLE', 'ROLES', 'TEAMS', 'HIERARCHY'] as const).map((tab) => (
          <button key={tab} type="button" role="tab" aria-selected={view === tab} onClick={() => setView(tab)}
            className={`rounded-lg px-4 py-1.5 transition ${view === tab ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}>
            {tab === 'PEOPLE' ? `People (${users.length})` : tab === 'ROLES' ? `Roles (${roles.length})` : tab === 'TEAMS' ? `Teams (${teams.length})` : 'Hierarchy'}
          </button>
        ))}
      </div>

      {view === 'ROLES' ? <RolesManager roles={roles} people={users} onChanged={() => { refreshRoles(); refreshUsers(); }} /> : view === 'TEAMS' ? <>
        {teamsError && <p className="rounded-xl bg-rose-50 px-4 py-2 text-sm text-rose-800">{teamsError}</p>}
        <TeamsManager teams={teams} people={users} onChanged={() => { refreshTeams(); refreshUsers(); }} />
      </> : view === 'HIERARCHY' ? <>
        {teamsError && <p className="rounded-xl bg-rose-50 px-4 py-2 text-sm text-rose-800">{teamsError}</p>}
        <HierarchyView people={users} teams={teams} onChanged={refreshUsers} />
      </> : <>
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-5 rounded-2xl border border-slate-200 shadow-xs">
        <div>
          <h3 className="text-base font-semibold text-slate-900">People</h3>
          <p className="text-sm text-slate-600 mt-0.5">Each person has one role and the brands they work on. Only Super Admins can change this.</p>
        </div>
        <button
          type="button"
          onClick={openCreateModal}
          className="btn btn-primary"
        >
          <Plus className="w-4 h-4" />
          <span>Add person</span>
        </button>
      </div>

      {/* Staff Cards List */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs divide-y divide-slate-100">
        {<PagedList items={users} label="staff" pageSize={25} render={(pageRows) => pageRows.map((u) => {
          const isActive = u.active !== false;
          const managerNames = managerIdsOf(u).map((id) => users.find((mgr) => mgr.id === id)?.fullName).filter(Boolean);

          return (
            <div key={u.id} className="p-4 sm:p-5 hover:bg-slate-50/50 transition-colors">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div className="flex items-start gap-3.5 min-w-0">
                  <div className="w-11 h-11 rounded-full bg-blue-100 text-blue-700 flex items-center justify-center font-bold text-sm shrink-0 border border-blue-200">
                    {u.fullName
                      .split(' ')
                      .map((n) => n[0])
                      .join('')}
                  </div>

                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-bold text-slate-900 text-sm">{u.fullName}</span>
                      {u.jobTitle && <span className="text-xs font-semibold text-slate-600">{u.jobTitle}</span>}
                      {u.isSuperAdmin ? (
                        <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-purple-100 text-purple-800">
                          Super Admin
                        </span>
                      ) : adminDivisionOf(u) ? (
                        <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-purple-100 text-purple-800">{ADMIN_LEVEL_LABEL[adminDivisionOf(u)!]}</span>
                      ) : (() => {
                        const stored = u.customPermissions as Record<string, any> | undefined;
                        const memberRole = isResolvedAccess(stored) && stored._role ? roles.find((entry) => entry.id === stored._role?.id) : undefined;
                        const changes = isResolvedAccess(stored) ? Object.keys(stored._overrides || {}).length : 0;
                        return (
                          <>
                            <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-800">
                              {memberRole && <span className="h-2 w-2 rounded-full" style={{ backgroundColor: memberRole.color }} aria-hidden="true" />}
                              {memberRole?.name || (isResolvedAccess(stored) ? (stored._role?.name || 'No role') : 'Old permissions')}
                            </span>
                            {changes > 0 && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800">Custom · {changes}</span>}
                            {u.storeAccess?.mode === 'SELECTED' && <span className="rounded-full bg-sky-100 px-2 py-0.5 text-[11px] font-semibold text-sky-800">Only {u.storeAccess.ids.length} {u.storeAccess.ids.length === 1 ? 'store or chain' : 'stores or chains'}</span>}
                          </>
                        );
                      })()}
                      <span
                        className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full ${
                          isActive ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'
                        }`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            isActive ? 'bg-emerald-500' : 'bg-rose-500'
                          }`}
                        />
                        {isActive ? 'Active' : 'Deactivated'}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 mt-1.5">
                      <span className="flex items-center gap-1">
                        <Phone className="w-3.5 h-3.5 text-slate-400" />
                        {u.phone}
                      </span>
                      <span className="flex items-center gap-1">
                        <Mail className="w-3.5 h-3.5 text-slate-400" />
                        {u.email}
                      </span>
                      {u.territory && (
                        <span className="flex items-center gap-1">
                          <MapPin className="w-3.5 h-3.5 text-slate-400" />
                          {u.territory}
                        </span>
                      )}
                      <span className="flex items-center gap-1 text-slate-600 font-medium">
                        <Shield className="w-3.5 h-3.5 text-indigo-400" />
                        Reports to: <strong className="text-slate-900">{managerNames.length ? managerNames.join(', ') : 'No one'}</strong>
                      </span>
                      {teams.some((team) => team.memberIds.includes(u.id)) && (
                        <span className="flex items-center gap-1 text-slate-600 font-medium">
                          <Users className="w-3.5 h-3.5 text-indigo-400" />
                          Teams: <strong className="text-slate-900">{teams.filter((team) => team.memberIds.includes(u.id)).map((team) => team.name).join(', ')}</strong>
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Actions */}
                <div className="flex items-center gap-2 shrink-0 self-end lg:self-center">
                  <button
                    type="button"
                    onClick={() => openEditModal(u)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition-colors"
                  >
                    <Edit2 className="w-3.5 h-3.5" />
                    <span>Edit</span>
                  </button>

                  {u.id !== db.getCurrentUser().id && (
                    <button
                      type="button"
                      onClick={() => handleToggleActive(u)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-colors ${
                        isActive
                          ? 'bg-rose-50 hover:bg-rose-100 text-rose-700'
                          : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700'
                      }`}
                    >
                      {isActive ? <UserX className="w-3.5 h-3.5" /> : <UserCheck className="w-3.5 h-3.5" />}
                      <span>{isActive ? 'Deactivate' : 'Reactivate'}</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })} />}
      </div>

      </>}

      {/* Account Creation / Permissions Editor Modal (Section 1d) */}
      {showAddStaffModal && (
        <Portal><div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs overflow-y-auto">
          <div className="bg-white rounded-3xl max-w-5xl w-full my-6 p-5 sm:p-6 shadow-2xl border border-slate-200 max-h-[92vh] flex flex-col">
            {/* Modal Header */}
            <div className="flex items-center justify-between border-b border-slate-100 pb-3 shrink-0">
              <div>
                <h3 className="font-bold text-slate-900 text-base">
                  {editingUser ? `Edit ${editingUser.fullName}` : 'New staff account'}
                </h3>
                <p className="text-xs text-slate-500">
                  Sign-in details, who they report to, their role and brands.
                </p>
              </div>
              <button
                onClick={() => setShowAddStaffModal(false)}
                className="p-1.5 text-slate-500 hover:text-slate-600 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Body */}
            <form onSubmit={handleSaveStaff} className="flex-1 overflow-y-auto py-4 space-y-6 pr-1">
              {/* SECTION: BASIC INFO */}
              <div>
                <div className="text-[11px] font-bold text-slate-500 mb-2">
                  Basic information
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div>
                    <label htmlFor="staffmanagement-full-name" className="block font-bold text-slate-700 mb-1">Full name *</label>
                    <input id="staffmanagement-full-name"
                      type="text"
                      required
                      value={staffName}
                      onChange={(e) => setStaffName(e.target.value)}
                      placeholder="e.g. Ramesh Thapa"
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                  <div>
                    <label htmlFor="staffmanagement-mobile-number" className="block font-bold text-slate-700 mb-1">Mobile number *</label>
                    <input id="staffmanagement-mobile-number"
                      type="tel"
                      required
                      value={staffPhone}
                      onChange={(e) => setStaffPhone(e.target.value)}
                      placeholder="98XXXXXXXX"
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                  <div>
                    <label htmlFor="staffmanagement-email-address" className="block font-bold text-slate-700 mb-1">Email address *</label>
                    <input id="staffmanagement-email-address"
                      type="email"
                      required
                      value={staffEmail}
                      onChange={(e) => setStaffEmail(e.target.value)}
                      placeholder="staff@brandbucket.com.np"
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">
                      {editingUser ? 'Update Password (leave blank to keep current)' : 'Password * (at least 16 characters)'}
                    </label>
                    <div className="relative">
                      <input
                        type={showPassword ? 'text' : 'password'}
                        value={staffPassword}
                        onChange={(e) => setStaffPassword(e.target.value)}
                        placeholder={editingUser ? 'Unchanged' : 'Minimum 16 characters'}
                        minLength={editingUser ? undefined : 16}
                        required={!editingUser}
                        className="w-full px-3 py-2 pr-10 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500 font-mono text-sm"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword(!showPassword)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-600 transition"
                        aria-label="Toggle password visibility"
                      >
                        {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                      </button>
                    </div>
                    {staffPassword && staffPassword.length < 16 && (
                      <p className="text-red-500 text-xs mt-1 font-semibold">
                        Password must be at least 16 characters
                      </p>
                    )}
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
                      <button type="button" onClick={useSuggestedPassword} className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-800 hover:bg-blue-100">
                        <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />{staffPassword ? 'Suggest another' : 'Suggest an easy password'}
                      </button>
                      {staffPassword.length >= 16 && <button type="button" onClick={copyPassword} className="text-xs font-semibold text-blue-700 hover:underline">Copy</button>}
                      <span className="text-[11px] text-slate-500">Three plain words and a number, easy to say, type and remember.</span>
                    </div>
                  </div>
                  <div>
                    <label htmlFor="staff-job-title" className="block font-bold text-slate-700 mb-1">Job title <span className="font-normal text-slate-500">(optional)</span></label>
                    <input id="staff-job-title" type="text" value={jobTitle} maxLength={60} onChange={(e) => setJobTitle(e.target.value)} placeholder="e.g. Area sales manager"
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500" />
                    <p className="mt-1 text-[11px] text-slate-500">Shown with their name. Access still comes from the role below.</p>
                  </div>
                  <div className="sm:col-span-2">
                    <span className="block font-bold text-slate-700 mb-1">Reports to <span className="font-normal text-slate-500">(one or more managers)</span></span>
                    {reportsToIds.length > 0 && (
                      <ul className="mb-2 flex flex-wrap gap-1.5" aria-label="Managers">
                        {reportsToIds.map((id) => (
                          <li key={id} className="inline-flex items-center gap-1 rounded-full border border-blue-200 bg-blue-50 py-1 pl-3 pr-1 text-xs font-semibold text-blue-900">
                            {users.find((mgr) => mgr.id === id)?.fullName || 'Former staff'}
                            <button type="button" aria-label={`Remove ${users.find((mgr) => mgr.id === id)?.fullName || 'manager'}`} onClick={() => setReportsToIds((ids) => ids.filter((x) => x !== id))} className="rounded-full px-1.5 text-blue-700 hover:bg-blue-100">×</button>
                          </li>
                        ))}
                      </ul>
                    )}
                    <input id="staffmanagement-reports-to-manager" type="search" value={managerSearch} onChange={(e) => setManagerSearch(e.target.value)} placeholder="Search a manager to add"
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500" />
                    {(() => {
                      const q = managerSearch.trim().toLowerCase();
                      const options = users.filter((mgr) => mgr.active !== false && (!editingUser || mgr.id !== editingUser.id) && !reportsToIds.includes(mgr.id) && (!q || mgr.fullName.toLowerCase().includes(q)));
                      if (!q && reportsToIds.length) return null;
                      return (
                        <ul className="mt-1 max-h-40 overflow-y-auto rounded-xl border border-slate-200 bg-white text-xs" aria-label="Add a manager">
                          {options.slice(0, 30).map((mgr) => (
                            <li key={mgr.id}><button type="button" onClick={() => { setReportsToIds((ids) => [...ids, mgr.id]); setManagerSearch(''); }} className="flex w-full items-center justify-between px-3 py-2 text-left hover:bg-slate-50">
                              <span className="font-semibold text-slate-800">{mgr.fullName}</span><span className="text-slate-500">{roleLabel(mgr)}</span>
                            </button></li>
                          ))}
                          {options.length === 0 && <li className="px-3 py-2 text-slate-500">No one matches.</li>}
                        </ul>
                      );
                    })()}
                    <p className="mt-1 text-[11px] text-slate-500">Each manager sees this person&apos;s work wherever their role covers &quot;their team&quot;. To set reporting for a whole team at once, use Reporting inside a team in the Teams tab; the Hierarchy tab shows the result.</p>
                  </div>
                  <div className="sm:col-span-2">
                    <span className="block font-bold text-slate-700 mb-1">Teams <span className="font-normal text-slate-500">(optional)</span></span>
                    {teams.length === 0 ? (
                      <p className="text-[11px] text-slate-500">{teamsError || 'No teams yet. Create them in the Teams tab, then tick them here.'}</p>
                    ) : (
                      <div className="flex flex-wrap gap-1.5">
                        {teams.map((team) => {
                          const checked = personTeamIds.includes(team.id);
                          return (
                            <label key={team.id} className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold ${checked ? 'border-blue-600 bg-blue-50 text-blue-800' : 'border-slate-200 text-slate-700'}`}>
                              <input type="checkbox" className="sr-only" checked={checked} onChange={() => setPersonTeamIds(checked ? personTeamIds.filter((id) => id !== team.id) : [...personTeamIds, team.id])} />
                              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: team.color }} aria-hidden="true" />{team.name}
                            </label>
                          );
                        })}
                      </div>
                    )}
                    <p className="mt-1 text-[11px] text-slate-500">People in the same team see each other&apos;s records wherever their role covers &quot;their team&quot;.</p>
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Territory / area</label>
                    <input aria-label="Territory / area"
                      type="text"
                      value={assignedTerritory}
                      onChange={(e) => setAssignedTerritory(e.target.value)}
                      placeholder="e.g. Kathmandu North Beat"
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                </div>
              </div>

              {/* SECTION: ACCESS */}
              <div className="space-y-4">
                <fieldset className="rounded-2xl border border-slate-200 p-4">
                  <legend className="px-1 text-sm font-semibold text-slate-900">Admin level</legend>
                  <div className="mt-1 grid gap-2 sm:grid-cols-2">
                    {([
                      ['NONE', 'Regular account', 'What they can open comes from a role, set below.'],
                      ['ALL', 'Super Admin', 'Everything, on every brand, including staff, roles and teams. Keep this to the owners.'],
                      ['D2C', 'D2C Super Admin', 'Everything in online orders, reviews, customers and marketing, plus the shared pages. Not staff, roles or teams.'],
                      ['B2B', 'B2B Super Admin', 'Everything in offline (field) sales, plus the shared pages. Not staff, roles or teams.'],
                    ] as [AdminLevel, string, string][]).map(([value, label, hint]) => (
                      <label key={value} className={`flex cursor-pointer items-start gap-2 rounded-xl border p-3 ${adminLevel === value ? 'border-blue-500 bg-blue-50' : 'border-slate-200'}`}>
                        <input type="radio" name="admin-level" checked={adminLevel === value} onChange={() => chooseAdminLevel(value)} className="mt-0.5" />
                        <span><span className="block text-xs font-semibold text-slate-900">{label}</span><span className="block text-[11px] text-slate-600">{hint}</span></span>
                      </label>
                    ))}
                  </div>
                  {adminLevel !== 'NONE' && <p className="mt-2 text-[11px] text-slate-600">{ADMIN_LEVEL_LABEL[adminLevel]}s are in every matching team automatically and see every store. Untick a team in the Teams list above to take them out of it.</p>}
                </fieldset>

                {adminLevel === 'NONE' && (
                  <>
                    <label className="block rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-3 text-xs">
                      <span className="mb-1 block font-bold text-slate-700">Start from another person <span className="font-normal text-slate-500">(optional)</span></span>
                      <select value={copyFromId} onChange={(event) => copyAccessFrom(event.target.value)} aria-label="Copy access from another person" className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm">
                        <option value="">Choose someone to copy their role, one-off changes and brands</option>
                        {users.filter((entry) => !isSuperAdmin(entry) && !adminDivisionOf(entry) && entry.id !== editingUser?.id).map((entry) => <option key={entry.id} value={entry.id}>{entry.fullName} · {roleLabel(entry)}</option>)}
                      </select>
                      <span className="mt-1 block text-[11px] text-slate-500">Copies their access into this form. Nothing is saved until you press Save, and you can change anything first.</span>
                    </label>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <label className="block text-xs">
                        <span className="mb-1 block font-bold text-slate-700">Role</span>
                        <select value={roleId} onChange={(event) => chooseRole(event.target.value)} className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm">
                          <option value="">No role (only what you turn on below)</option>
                          {roles.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
                        </select>
                        {rolesError && <span className="mt-1 block text-rose-700">{rolesError}</span>}
                        {!rolesError && roles.length === 0 && <span className="mt-1 block text-slate-600">No roles yet. Create them in the Roles tab.</span>}
                        {newRoleName === null ? (
                          <button type="button" onClick={() => setNewRoleName('')} className="mt-1.5 font-semibold text-blue-700 hover:underline">+ Save this access as a new role</button>
                        ) : (
                          <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
                            <input value={newRoleName} maxLength={60} autoFocus onChange={(event) => setNewRoleName(event.target.value)} placeholder="Name the new role" aria-label="New role name" className="min-w-0 flex-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs" />
                            <button type="button" onClick={saveAsRole} disabled={savingRole} className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60">{savingRole ? 'Creating…' : 'Create role'}</button>
                            <button type="button" onClick={() => setNewRoleName(null)} className="px-2 py-1.5 text-xs font-semibold text-slate-600 hover:underline">Cancel</button>
                          </span>
                        )}
                      </label>
                      <fieldset className="text-xs">
                        <legend className="mb-1 block font-bold text-slate-700">Brands</legend>
                        <div className="flex flex-wrap gap-1.5">
                          <label className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 ${brandCodes.includes('ALL') ? 'border-blue-600 bg-blue-50 text-blue-800' : 'border-slate-200 text-slate-700'}`}>
                            <input type="checkbox" className="sr-only" checked={brandCodes.includes('ALL')} onChange={() => setBrandCodes(brandCodes.includes('ALL') ? [] : ['ALL'])} />All brands
                          </label>
                          {brandCodes.filter((code) => code !== 'ALL' && !activeBrands.some((brand) => brand.code === code)).map((code) => (
                            <label key={code} className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-blue-600 bg-blue-50 px-2.5 py-1 text-blue-800">
                              <input type="checkbox" className="sr-only" checked onChange={() => setBrandCodes(brandCodes.filter((entry) => entry !== code))} />{code}
                            </label>
                          ))}
                          {activeBrands.map((brand) => {
                            const checked = !brandCodes.includes('ALL') && brandCodes.includes(brand.code);
                            return (
                              <label key={brand.code} className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 ${checked ? 'border-blue-600 bg-blue-50 text-blue-800' : 'border-slate-200 text-slate-700'}`}>
                                <input type="checkbox" className="sr-only" checked={checked} onChange={() => setBrandCodes(checked ? brandCodes.filter((code) => code !== brand.code) : [...brandCodes.filter((code) => code !== 'ALL'), brand.code])} />
                                {brand.name}
                              </label>
                            );
                          })}
                        </div>
                      </fieldset>
                    </div>

                    <PersonStores personId={editingUser?.id} personName={staffName} value={personStores} onChange={setPersonStores} />

                    <div className="rounded-2xl border border-slate-200">
                      <button type="button" onClick={() => setShowAccess(!showAccess)} aria-expanded={showAccess} className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left">
                        <span>
                          <span className="block text-sm font-semibold text-slate-900">Access for this person</span>
                          <span className="block text-xs text-slate-600">
                            {roleId ? (oneOffCount ? `${role?.name} with ${oneOffCount} one-off ${oneOffCount === 1 ? 'change' : 'changes'}` : `Exactly the ${role?.name} role`) : 'Set page by page'}
                          </span>
                        </span>
                        <ChevronRight className={`h-4 w-4 shrink-0 text-slate-500 transition-transform ${showAccess ? 'rotate-90' : ''}`} aria-hidden="true" />
                      </button>
                      {showAccess && (
                        <div className="grid gap-4 border-t border-slate-100 p-3 sm:p-4 lg:grid-cols-[minmax(0,1fr)_220px]">
                          <div className="min-w-0 space-y-2">
                            {roleId && oneOffCount > 0 && (
                              <div className="flex items-center justify-between gap-2 rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-900">
                                <span>Rows marked Custom differ from the role and stay with this person when the role changes.</span>
                                <button type="button" onClick={() => setPersonAccess(roleAccess)} className="shrink-0 font-semibold underline">Undo all</button>
                              </div>
                            )}
                            <AccessGrid idPrefix="person" value={personAccess} base={roleId ? roleAccess : undefined} onChange={setPersonAccess} />
                          </div>
                          <aside className="lg:sticky lg:top-0 lg:self-start"><MenuPreview access={personAccess} /></aside>
                        </div>
                      )}
                    </div>
                    {isSuperAdmin(db.getCurrentUser()) && <PersonNotifications userId={editingUser?.id} access={divisionAdmin ? divisionRole(adminLevel as 'D2C' | 'B2B').permissions : personAccess} superAdmin={makeSuperAdmin} />}
                  </>
                )}
              </div>

              {/* Submit Buttons */}
              <div className="pt-4 flex items-center justify-end gap-2.5 border-t border-slate-100 shrink-0">
                <button
                  type="button"
                  onClick={() => setShowAddStaffModal(false)}
                  className="px-4 py-2.5 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="btn btn-primary disabled:opacity-60"
                >
                  {saving ? 'Saving…' : editingUser ? 'Save' : 'Create account'}
                </button>
              </div>
            </form>
          </div>
        </div></Portal>
      )}
    </div>
  );
}
