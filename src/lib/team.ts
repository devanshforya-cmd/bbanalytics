/**
 * Reporting lines. A person can report to several managers; each of them (and their own managers,
 * up the line) counts the person as their team.
 */
type Person = { id: string; reportsToId?: string | null; reports_to_id?: string | null; reportsToIds?: string[] | null; reports_to_ids?: string[] | null };

/** Every manager a person reports to directly. */
export function managerIdsOf(person: Person | null | undefined): string[] {
  if (!person) return [];
  const list = [...(person.reportsToIds || person.reports_to_ids || []), person.reportsToId || person.reports_to_id || ''];
  return [...new Set(list.filter((id): id is string => typeof id === 'string' && !!id && id !== person.id))];
}

/** The manager and everyone who reports to them, directly or through others. */
export function teamIdsOf(managerId: string, people: Person[]): Set<string> {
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

/** True when choosing these managers would make someone their own manager, up the line. */
export function makesLoop(personId: string, managerIds: string[], people: Person[]): boolean {
  const team = teamIdsOf(personId, people.map((p) => (p.id === personId ? { ...p, reportsToIds: managerIds, reportsToId: managerIds[0] || null } : p)));
  return managerIds.some((id) => id === personId || team.has(id));
}
