import type { StaffTeam, StoreAccess } from '../team';
import type { AdminDivision } from '../admin-level';

export interface TeamInput { name: string; description?: string; color?: string; memberIds: string[]; division?: AdminDivision; removedAdminIds?: string[]; storeAccess?: StoreAccess; reporting?: Record<string, string | null> }

async function request<T>(method: string, body?: unknown, query = ''): Promise<T> {
  const response = await fetch(`/api/teams${query}`, { method, credentials: 'same-origin', cache: 'no-store',
    headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload?.success) throw new Error(payload?.error || 'Teams could not be reached. Check your connection and try again.');
  return payload as T;
}

export async function fetchTeams(): Promise<StaffTeam[]> { return (await request<{ data: StaffTeam[] }>('GET')).data; }
export async function createTeam(team: TeamInput): Promise<StaffTeam> {
  return (await request<{ data: StaffTeam }>('POST', team)).data;
}
export async function updateTeam(team: TeamInput & { id: string }): Promise<StaffTeam> {
  return (await request<{ data: StaffTeam }>('PATCH', team)).data;
}
export async function deleteTeam(id: string): Promise<void> { await request('DELETE', undefined, `?id=${encodeURIComponent(id)}`); }
