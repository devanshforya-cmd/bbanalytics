import { supabaseAdmin } from './supabase-server';
import { leadsPeople } from '../team';

/**
 * Does at least one active person report to this person? Worked out from the reporting lines each time
 * someone signs in or makes a request, so a change in the Hierarchy tab reaches their access at once
 * (other server instances see it within a few seconds). A lookup that fails counts as "no": the person
 * keeps only what their role gives them.
 */
const TTL_MS = 15_000;
let cache: { at: number; leaders: Set<string> } | null = null;

/** Forget what was learned, after a reporting line, a team or an account changed. */
export function forgetTeamLeads(): void {
  cache = null;
}

async function leaderIds(): Promise<Set<string>> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.leaders;
  const leaders = new Set<string>();
  try {
    const rows: { id: string; reports_to_id?: string | null; reports_to_ids?: string[] | null; is_active?: boolean | null }[] = [];
    for (let offset = 0; ; offset += 1000) {
      const { data, error } = await supabaseAdmin.from('users').select('id,reports_to_id,reports_to_ids,is_active').order('id').range(offset, offset + 999);
      if (error) throw error;
      rows.push(...(data || []));
      if (!data || data.length < 1000) break;
    }
    const people = rows.map((row) => ({ id: row.id, reports_to_id: row.reports_to_id, reports_to_ids: row.reports_to_ids, is_active: row.is_active }));
    for (const row of rows) if (leadsPeople(row.id, people)) leaders.add(row.id);
  } catch {
    return new Set<string>();
  }
  cache = { at: Date.now(), leaders };
  return leaders;
}

export async function leadsPeopleInDb(userId: string): Promise<boolean> {
  return (await leaderIds()).has(userId);
}
