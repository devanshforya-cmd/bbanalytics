/**
 * Who reports to whom. Everyone has one boss (or nobody); this builds the tree the Hierarchy view shows and
 * checks the changes made there, rejecting a second boss and anything that would put someone above themselves.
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
 * The reporting tree. Roots are people with no active boss, Super Admins first. Deactivated people are left out
 * unless `includeInactive`; the people under a deactivated boss are shown under the next boss above.
 */
export function buildHierarchy<P extends OrgPerson>(people: P[], options: { includeInactive?: boolean } = {}): { roots: OrgNode<P>[]; total: number } {
  const shown = people.filter((person) => options.includeInactive || person.active !== false);
  const byId = new Map(shown.map((person) => [person.id, person]));
  // The boss shown for a person: their own boss, or the next one above when that boss is left out (deactivated).
  const everyone = new Map(people.map((person) => [person.id, person]));
  const managersOf = (person: P): string[] => {
    const seen = new Set<string>([person.id]);
    let boss = managerIdsOf(person as never)[0];
    while (boss && !seen.has(boss)) {
      if (byId.has(boss)) return [boss];
      seen.add(boss);
      boss = managerIdsOf(everyone.get(boss) as never)[0];
    }
    return [];
  };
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

export interface ReportingChange { id: string; reportsToIds: string[] }

/** The managers a person has after being moved: just the new boss, or nobody. (One boss only.) */
export function movedManagers(_person: OrgPerson, _fromParentId: string | null, toParentId: string | null): string[] {
  return toParentId ? [toParentId] : [];
}

/** Everyone who reports to this person, directly or through others (not the person). */
export function descendantsOf(personId: string, people: OrgPerson[]): Set<string> {
  const result = new Set<string>();
  const kids = new Map<string, string[]>();
  for (const person of people) for (const managerId of managerIdsOf(person as never)) {
    if (!kids.has(managerId)) kids.set(managerId, []);
    kids.get(managerId)!.push(person.id);
  }
  const stack = [...(kids.get(personId) || [])];
  while (stack.length) {
    const id = stack.pop()!;
    if (id === personId || result.has(id)) continue;
    result.add(id);
    stack.push(...(kids.get(id) || []));
  }
  return result;
}

/**
 * Validates a batch of reporting changes from the Hierarchy view: `requested` maps a person to their boss (a list of at most one).
 * Everything is checked against the final picture (so swapping two people is fine, a circle is not). Throws a
 * plain-English Error for a change that is not allowed; returns only the people whose managers actually change.
 */
export function planHierarchyChange(people: OrgPerson[], requested: Record<string, string[]>): ReportingChange[] {
  const byId = new Map(people.map((person) => [person.id, person]));
  const nameOf = (id: string) => byId.get(id)?.fullName || 'Someone';
  const changes: ReportingChange[] = [];
  for (const [personId, asked] of Object.entries(requested)) {
    const person = byId.get(personId);
    if (!person) throw new Error('One of the people no longer exists. Refresh and try again.');
    const managers = [...new Set(asked)];
    if (managers.length > 1) throw new Error(`${nameOf(personId)} can report to one person only.`);
    for (const managerId of managers) {
      const manager = byId.get(managerId);
      if (managerId === personId) throw new Error(`${nameOf(personId)} cannot report to themselves.`);
      if (!manager) throw new Error(`A manager for ${nameOf(personId)} no longer exists. Refresh and try again.`);
      if (manager.active === false) throw new Error(`${manager.fullName} is deactivated, so ${nameOf(personId)} cannot report to them.`);
    }
    const current = managerIdsOf(person as never);
    if (managers.length !== current.length || managers.some((id, at) => id !== current[at])) changes.push({ id: personId, reportsToIds: managers });
  }
  const after = people.map((person) => {
    const change = changes.find((entry) => entry.id === person.id);
    return change ? { ...person, reportsToIds: change.reportsToIds, reportsToId: change.reportsToIds[0] ?? null } : person;
  });
  for (const change of changes) {
    if (reachesSelf(change.id, after)) throw new Error(`That would put ${nameOf(change.id)} above themselves in the reporting line. Choose a different manager.`);
  }
  return changes;
}

/** The people under a person at any level (not the person), in plain-English use: "who this person sees". */
export function seenBy(personId: string, people: OrgPerson[]): string[] {
  return [...descendantsOf(personId, people)];
}
