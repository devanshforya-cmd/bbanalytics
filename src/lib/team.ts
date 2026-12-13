/**
 * A person's team is made of two things that work together:
 *  - reporting lines: a person can report to several managers; each of them (and their own managers,
 *    up the line) counts the person as their team;
 *  - named teams (Settings > Staff > Teams): everyone in a team sees the team's records together.
 */
type Person = { id: string; reportsToId?: string | null; reports_to_id?: string | null; reportsToIds?: string[] | null; reports_to_ids?: string[] | null; teamIds?: string[] | null };

/** A named team as the Settings page and the server hold it. */
export interface StaffTeam {
  id: string;
  name: string;
  description: string;
  color: string;
  memberIds: string[];
  createdAt?: string;
  updatedAt?: string;
}

export const TEAM_ID_PATTERN = /^team_[A-Za-z0-9_-]{6,80}$/;

/** The named teams each person belongs to, keyed by person. */
export function teamIdsByPerson(teams: { id: string; memberIds: string[] }[]): Map<string, string[]> {
  const result = new Map<string, string[]>();
  for (const team of teams) for (const memberId of team.memberIds) result.set(memberId, [...(result.get(memberId) || []), team.id]);
  return result;
}

/** Every named team a person is in. */
export function namedTeamIdsOf(person: Person | null | undefined): string[] {
  return person && Array.isArray(person.teamIds) ? [...new Set(person.teamIds.filter((id): id is string => typeof id === 'string' && !!id))] : [];
}

/** Is this person a member of the named team? */
export function isInNamedTeam(person: Person | null | undefined, teamId: string): boolean {
  return namedTeamIdsOf(person).includes(teamId);
}

/** Every manager a person reports to directly. */
export function managerIdsOf(person: Person | null | undefined): string[] {
  if (!person) return [];
  const list = [...(person.reportsToIds || person.reports_to_ids || []), person.reportsToId || person.reports_to_id || ''];
  return [...new Set(list.filter((id): id is string => typeof id === 'string' && !!id && id !== person.id))];
}

/** The manager and everyone who reports to them, directly or through others (reporting lines only). */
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

/**
 * Everyone whose records this person sees under "Their team's": their reporting-line team, plus every
 * member of each named team they are in.
 */
export function teamIdsOf(managerId: string, people: Person[]): Set<string> {
  const result = reportingTeamOf(managerId, people);
  const mine = new Set(namedTeamIdsOf(people.find((person) => person.id === managerId)));
  if (mine.size) for (const person of people) if (namedTeamIdsOf(person).some((id) => mine.has(id))) result.add(person.id);
  return result;
}

/** True when choosing these managers would make someone their own manager, up the line. */
export function makesLoop(personId: string, managerIds: string[], people: Person[]): boolean {
  const team = reportingTeamOf(personId, people.map((p) => (p.id === personId ? { ...p, reportsToIds: managerIds, reportsToId: managerIds[0] || null } : p)));
  return managerIds.some((id) => id === personId || team.has(id));
}
