// deletedProducts is private history, excluded from client snapshots and sync writes.
/** Collections stored as individual, versioned records in Supabase. */
export const WORKSPACE_COLLECTIONS = [
  'products', 'combos', 'secondaryOrders', 'facingAudits', 'distributors',
  'branches', 'retailers', 'beatItems', 'visits', 'dispatches', 'stockCounts',
  'shelfPhotos', 'callLogs', 'cheques', 'documents', 'orders', 'deliveryFailures',
  'returns', 'reviewCategories', 'feedbackEntries', 'customers', 'tasks',
  'notifications', 'activityLogs', 'staffLiveLocations', 'holidays',
  'seasonalPatterns', 'taskTemplates', 'promotions', 'dailySummaries',
  'importHistory', 'influencers', 'influencerContent', 'sharedAccessLinks',
  'documentTypes', 'storeCategories', 'recurringSchedules', 'workspaceConfig',
  // November 2026: marketing sends are their own collection, never orders.
  'marketingSends', 'influencerNiches', 'marketingOptions', 'failureReasons', 'userPreferences',
  // Online sales and offers: each record is a scheduled campaign holding its offers.
  'campaigns',
  // Calls to online customers: planned follow-ups and any other call. Separate from store calls.
  'customerCalls',
  // Banks on cheque forms: a shared list staff extend inline.
  'banks',
  // Where a customer bought from, offered on feedback and complaint forms: a shared list staff extend inline.
  'purchasePlatforms',
  // Reasons offered on the return form: a shared list staff extend inline.
  'returnReasons',
  // Staff leave: who is away, from when to when, and who covers.
  'staffLeaves',
  // Attendance: clock-in / clock-out records with GPS.
  'attendanceRecords',
  // Beat catch-up: per rider, the weekday that stores missed on their route days are added to.
  'beatCatchUps',
] as const;

/** Shared pick-lists that staff can extend inline and admins manage in Settings. */
export const LOOKUP_COLLECTIONS = ['influencerNiches', 'marketingOptions', 'failureReasons', 'banks', 'purchasePlatforms', 'returnReasons'] as const;
export function isLookupCollection(value: unknown): value is typeof LOOKUP_COLLECTIONS[number] {
  return (LOOKUP_COLLECTIONS as readonly unknown[]).includes(value);
}

export type WorkspaceCollection = typeof WORKSPACE_COLLECTIONS[number];
export type WorkspaceRecord = Record<string, any> & { id: string };
export type WorkspaceSnapshot = Partial<Record<WorkspaceCollection, WorkspaceRecord[]>>;
export type WorkspaceVersions = Partial<Record<WorkspaceCollection, Record<string, number>>>;

export interface WorkspaceMutation {
  collection: WorkspaceCollection;
  id: string;
  operation: 'upsert' | 'delete';
  data?: WorkspaceRecord;
  mutationId: string;
  expectedVersion: number;
  /** The record as this person last saw it, so a change made elsewhere in between can be merged field by field. */
  base?: WorkspaceRecord;
}

export function isWorkspaceCollection(value: unknown): value is WorkspaceCollection {
  return typeof value === 'string' && (WORKSPACE_COLLECTIONS as readonly string[]).includes(value);
}
