/** Save reporting changes made in the Hierarchy view: person id -> all of their managers. */
export async function saveHierarchy(changes: Record<string, string[]>): Promise<{ id: string; reportsToIds: string[] }[]> {
  const response = await fetch('/api/hierarchy', { method: 'PATCH', credentials: 'same-origin', cache: 'no-store',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ changes }) });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload?.success) throw new Error(payload?.error || 'The changes could not be saved. Check your connection and try again.');
  return payload.data;
}
