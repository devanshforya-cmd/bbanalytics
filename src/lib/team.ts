/**
 * Who sees whose work is decided by one thing: the reporting line. Everyone has one boss (or nobody), and a
 * boss sees everyone under them, however many levels down. Super Admins see everything and sit outside this.
 * Named teams (Settings > Staff > Teams) are only a group of people with the stores they work with; they
 * do not change who sees whose records.
 */
import { adminDivisionOf } from './admin-level';

type Person = { id: string; reportsToId?: string | null; reports_to_id?: string | null; reportsToIds?: string[] | null; reports_to_ids?: string[] | null; teamIds?: string[] | null };

/** A named team as the Settings page and the server hold it. */
export interface StaffTeam {
  id: string;
  name: string;
  description: string;
  color: string;
  /** People added to the team by hand. Administrators are in every team without being listed (see removedAdminIds). */
  memberIds: string[];
  /** Which administrators work in this team: everyone, D2C ones or B2B ones. */
  division?: 'ALL' | 'D2C' | 'B2B';
  /** Administrators taken out of this team by hand; every other administrator is in it automatically. */
  removedAdminIds?: string[];
  /** The stores and branches the team's members can work with. Missing or ALL means every store. */
  storeAccess?: StoreAccess;
  createdAt?: string;
  updatedAt?: string;
}

export type StoreAccess = { mode: 'ALL' } | { mode: 'SELECTED'; ids: string[] };

export const TEAM_ID_PATTERN = /^team_[A-Za-z0-9_-]{6,80}$/;

/** The named teams each person belongs to, keyed by person. */
export function teamIdsByPerson(teams: { id: string; memberIds: string[] }[]): Map<string, string[]> {
  const result = new Map<string, string[]>();
  for (const team of teams) for (const memberId of team.memberIds) result.set(memberId, [...(result.get(memberId) || []), team.id]);
  return result;
}

type AdminPerson = Person & { storeAccess?: StoreAccess | null; is_super_admin?: boolean | null; isSuperAdmin?: boolean | null; active?: boolean; customPermissions?: { _role?: { id?: string } | null } | null };

/**
 * Teams as they work: the people added by hand, plus every administrator (Super Admin, D2C or B2B
 * Super Admin) who has not been taken out of the team and whose division the team covers.
 */
export function withAdmins<T extends { id: string; memberIds: string[]; division?: 'ALL' | 'D2C' | 'B2B'; removedAdminIds?: string[] }>(teams: T[], people: AdminPerson[]): T[] {
  const admins = people.filter((person) => person.active !== false && adminDivisionOf(person));
  return teams.map((team) => {
    const added = admins.filter((admin) => {
      if ((team.removedAdminIds || []).includes(admin.id)) return false;
      const division = adminDivisionOf(admin);
      return !team.division || team.division === 'ALL' || division === 'ALL' || division === team.division;
    }).map((admin) => admin.id);
    return { ...team, memberIds: [...new Set([...team.memberIds, ...added])] };
  });
}

/**
 * The stores a person is limited to, or null when nothing limits them. Administrators are never limited.
 *  - A personal list ("Only these stores", set on the person) always limits them: their list plus the
 *    stores of every limited team they are in. A team set to All stores does not lift it.
 *  - Without a personal list they are limited only when they are in at least one team by hand and every
 *    one of those teams lists specific stores. Several limited teams add up.
 */
export function storeLimitFor(personId: string, teams: StaffTeam[], people: AdminPerson[]): string[] | null {
  const person = people.find((entry) => entry.id === personId);
  if (!person || adminDivisionOf(person)) return null;
  const mine = teams.filter((team) => team.memberIds.includes(personId));
  if (person.storeAccess?.mode === 'SELECTED' && person.storeAccess.ids.length) {
    return [...new Set([...person.storeAccess.ids, ...mine.flatMap((team) => (team.storeAccess?.mode === 'SELECTED' ? team.storeAccess.ids : []))])];
  }
  if (!mine.length) return null;
  if (mine.some((team) => !team.storeAccess || team.storeAccess.mode !== 'SELECTED')) return null;
  return [...new Set(mine.flatMap((team) => (team.storeAccess as { ids: string[] }).ids))];
}

/** Every named team a person is in. */
export function namedTeamIdsOf(person: Person | null | undefined): string[] {
  return person && Array.isArray(person.teamIds) ? [...new Set(person.teamIds.filter((id): id is string => typeof id === 'string' && !!id))] : [];
}

/** Is this person a member of the named team? */
export function isInNamedTeam(person: Person | null | undefined, teamId: string): boolean {
  return namedTeamIdsOf(person).includes(teamId);
}

/**
 * The one person this person reports to, or an empty list for nobody (the list shape is kept so older callers work).
 * The saved single boss wins; a list left over from before the one-boss rule contributes its first entry only.
 */
export function managerIdsOf(person: Person | null | undefined): string[] {
  if (!person) return [];
  const single = person.reportsToId || person.reports_to_id || '';
  const legacy = person.reportsToIds || person.reports_to_ids || [];
  const boss = [single, ...legacy].find((id): id is string => typeof id === 'string' && !!id && id !== person.id);
  return boss ? [boss] : [];
}

/** The one boss of this person, or null. */
export function bossOf(person: Person | null | undefined): string | null {
  return managerIdsOf(person)[0] ?? null;
}

/** The manager and everyone who reports to them, directly or through others. */
export function reportingTeamOf(managerId: string, people: Person[]): Set<string> {
  const result = new Set([managerId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const member of people) {
      if (!result.has(member.id) && managerIdsOf(member).some((id) => result.has(id))) { result.add(member.id); changed = true; }
    }
  }
  return result;
}

type Leadable = Person & { active?: boolean | null; is_active?: boolean | null };

/** Does at least one active person report to this person (directly)? That makes them a lead. */
export function leadsPeople(personId: string, people: Leadable[]): boolean {
  return people.some((member) => member.id !== personId && member.active !== false && member.is_active !== false && managerIdsOf(member).includes(personId));
}

/** The same person with `leadsTeam` set from the reporting lines. A value the server already sent is kept, since this list may show only part of the staff. */
export function withTeamLead<T extends Leadable & { leadsTeam?: boolean }>(person: T, people: Leadable[]): T {
  if (typeof person.leadsTeam === 'boolean') return person;
  return { ...person, leadsTeam: leadsPeople(person.id, people) };
}

/**
 * Everyone whose records this person sees under "Their team's": themselves and everyone under them in the
 * reporting line. A person who has been deactivated in the middle of the line does not break it: the people
 * under them still count for the boss above.
 */
export function teamIdsOf(managerId: string, people: Person[]): Set<string> {
  return reportingTeamOf(managerId, people);
}

/** True when choosing these managers would make someone their own manager, up the line. */
export function makesLoop(personId: string, managerIds: string[], people: Person[]): boolean {
  const team = reportingTeamOf(personId, people.map((p) => (p.id === personId ? { ...p, reportsToIds: managerIds, reportsToId: managerIds[0] || null } : p)));
  return managerIds.some((id) => id === personId || team.has(id));
}
