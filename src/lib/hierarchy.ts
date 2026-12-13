/**
 * Who reports to whom. A person can report to several managers (`reportsToIds`); this builds the tree the
 * Hierarchy view shows, and works out the changes the team editor makes, rejecting anything that would put
 * someone above themselves.
 */
import { managerIdsOf } from './team';

export interface OrgPerson {
  id: string;
  fullName: string;
  active?: boolean;
  jobTitle?: string | null;
  reportsToId?: string | null;
  reportsToIds?: string[] | null;
  isSuperAdmin?: boolean;
}

export interface OrgNode<P extends OrgPerson = OrgPerson> {
  person: P;
  children: OrgNode<P>[];
  /** This person also reports to someone else and is shown fully under that manager; here they are only a pointer. */
  duplicate: boolean;
  /** Part of a reporting loop with nobody above it, shown at the top so it can be fixed. */
  inLoop: boolean;
  /** Everyone under this person, directly or through others, counted once. */
  totalUnder: number;
}

const byName = (a: OrgPerson, b: OrgPerson) => Number(!!b.isSuperAdmin) - Number(!!a.isSuperAdmin) || a.fullName.localeCompare(b.fullName);

/**
 * The reporting tree. Roots are people with no active manager; a person with several managers is shown in full
 * under the first one and as a pointer under the others. Deactivated people are left out unless `includeInactive`.
 */
export function buildHierarchy<P extends OrgPerson>(people: P[], options: { includeInactive?: boolean } = {}): { roots: OrgNode<P>[]; total: number } {
  const shown = people.filter((person) => options.includeInactive || person.active !== false);
  const byId = new Map(shown.map((person) => [person.id, person]));
  const managersOf = (person: P) => managerIdsOf(person as never).filter((id) => byId.has(id));
  const kids = new Map<string, P[]>();
  for (const person of shown) for (const managerId of managersOf(person)) {
    if (!kids.has(managerId)) kids.set(managerId, []);
    kids.get(managerId)!.push(person);
  }
  for (const list of kids.values()) list.sort(byName);

  const placed = new Set<string>();
  const make = (person: P, path: Set<string>, inLoop: boolean): OrgNode<P> => {
    placed.add(person.id);
    const nextPath = new Set(path).add(person.id);
    const children: OrgNode<P>[] = [];
    for (const child of kids.get(person.id) || []) {
      if (nextPath.has(child.id)) continue; // a loop: stop here
      if (placed.has(child.id)) { children.push({ person: child, children: [], duplicate: true, inLoop: false, totalUnder: 0 }); continue; }
      children.push(make(child, nextPath, false));
    }
    const under = new Set<string>();
    for (const child of children) if (!child.duplicate) { under.add(child.person.id); collect(child, under); }
    return { person, children, duplicate: false, inLoop, totalUnder: under.size };
  };
  const collect = (node: OrgNode<P>, into: Set<string>) => { for (const child of node.children) if (!child.duplicate) { into.add(child.person.id); collect(child, into); } };

  const roots = shown.filter((person) => managersOf(person).length === 0).sort(byName).map((person) => make(person, new Set(), false));
  // Anyone left over sits in a loop with no one above it; show them at the top, flagged.
  for (const person of [...shown].sort(byName)) if (!placed.has(person.id)) roots.push(make(person, new Set(), true));
  return { roots, total: shown.length };
}

/** Does walking up from this person through their managers lead back to them? */
export function reachesSelf(personId: string, people: OrgPerson[]): boolean {
  const byId = new Map(people.map((person) => [person.id, person]));
  const seen = new Set<string>();
  const stack = [...managerIdsOf(byId.get(personId) as never)];
  while (stack.length) {
    const id = stack.pop()!;
    if (id === personId) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    stack.push(...managerIdsOf(byId.get(id) as never));
  }
  return false;
}

/** The person's current manager inside a team (the first one that is a member), or null. */
export function managerInTeam(person: OrgPerson, memberIds: Iterable<string>): string | null {
  const members = new Set(memberIds);
  return managerIdsOf(person as never).find((id) => members.has(id)) ?? null;
}

export interface ReportingChange { id: string; reportsToIds: string[] }

/**
 * What a team's "Reports to" choices do to the people's own reporting lines. `requested` maps a member to the
 * member they now report to inside this team (or null for nobody in the team). Managers outside the team are
 * kept. Throws a plain-English Error when a choice is not allowed; returns only the people who actually change.
 */
export function planReportingChange(people: OrgPerson[], memberIds: string[], requested: Record<string, string | null>): ReportingChange[] {
  const members = new Set(memberIds);
  const byId = new Map(people.map((person) => [person.id, person]));
  const nameOf = (id: string) => byId.get(id)?.fullName || 'Someone';
  const changes: ReportingChange[] = [];
  for (const [personId, parentId] of Object.entries(requested)) {
    const person = byId.get(personId);
    if (!person || !members.has(personId)) throw new Error('Reporting can only be set for people in this team.');
    if (parentId !== null) {
      const parent = byId.get(parentId);
      if (parentId === personId) throw new Error(`${nameOf(personId)} cannot report to themselves.`);
      if (!parent || !members.has(parentId)) throw new Error(`${nameOf(personId)} can only report to someone in this team.`);
      if (parent.active === false) throw new Error(`${parent.fullName} is deactivated, so ${nameOf(personId)} cannot report to them.`);
    }
    const current = managerIdsOf(person as never);
    const next = [...current.filter((id) => !members.has(id)), ...(parentId ? [parentId] : [])];
    if (next.length > 10) throw new Error(`${nameOf(personId)} would have more than 10 managers.`);
    const same = next.length === current.length && next.every((id) => current.includes(id));
    if (!same) changes.push({ id: personId, reportsToIds: next });
  }
  // The final picture, not one change at a time: swapping two people's places is fine, a circle is not.
  const after = people.map((person) => {
    const change = changes.find((entry) => entry.id === person.id);
    return change ? { ...person, reportsToIds: change.reportsToIds, reportsToId: change.reportsToIds[0] ?? null } : person;
  });
  for (const change of changes) {
    if (reachesSelf(change.id, after)) throw new Error(`That would put ${nameOf(change.id)} above themselves in the reporting line. Choose a different manager.`);
  }
  return changes;
}
