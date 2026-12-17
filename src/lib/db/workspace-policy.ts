import { teamIdsOf, withTeamLead } from '../team';
import { adminDivisionOf } from '../admin-level';
import { canPerform, getAssignedBrandCodes, getScope, hasAccess, isSuperAdmin, type FeatureKey } from '../permissions';
import type { User } from '../types';
import type { PageKey } from '../access-catalog';
import { isLookupCollection, type WorkspaceCollection, type WorkspaceRecord } from './workspace-types';

export interface StoredWorkspaceRecord {
  collection: WorkspaceCollection;
  id: string;
  data: WorkspaceRecord;
  created_by: string;
  version: number;
  last_mutation_id?: string;
}

/** Older feature keys and page keys ("p.settings_holidays") both work: every person carries both. */
type AccessKey = FeatureKey | PageKey;

const FEATURES: Record<WorkspaceCollection, AccessKey[]> = {
  products: ['products'], combos: ['products'], secondaryOrders: ['beat_plans', 'dispatches'],
  facingAudits: ['beat_plans'], distributors: ['distributors'], branches: ['stores', 'distributors'],
  retailers: ['stores'], beatItems: ['beat_plans'], visits: ['beat_plans'], dispatches: ['dispatches'],
  stockCounts: ['beat_plans', 'stock_counts'], shelfPhotos: ['shelf_photos'], callLogs: ['call_tracker'],
  cheques: ['cheque_tracker'], documents: ['document_handover'], orders: ['orderflow', 'order_desk'],
  deliveryFailures: ['orderflow', 'order_desk'], returns: ['reviews', 'order_desk', 'orderflow'], reviewCategories: ['reviews'],
  feedbackEntries: ['reviews'], customers: ['customers', 'orderflow', 'order_desk'], tasks: ['tasks'],
  notifications: [], activityLogs: ['activity'], staffLiveLocations: ['gps_tracking'],
  holidays: ['p.settings_holidays'], seasonalPatterns: ['dashboard'], taskTemplates: ['p.settings_task_templates'],
  promotions: ['p.settings_promotions'], dailySummaries: ['beat_plans', 'staff_scorecards'], importHistory: ['p.settings_import'],
  influencers: ['marketing'], influencerContent: ['marketing'], sharedAccessLinks: ['p.settings_shared_links'],
  documentTypes: ['p.settings_lists', 'document_handover'], storeCategories: ['p.settings_lists'], recurringSchedules: ['beat_plans'],
  workspaceConfig: ['p.settings_channels', 'p.settings_brands', 'p.settings_alerts', 'p.settings_beats', 'p.settings_follow_ups'],
  marketingSends: ['marketing'], influencerNiches: ['marketing', 'p.settings_lists'], marketingOptions: ['marketing', 'p.settings_lists'],
  failureReasons: ['orderflow', 'order_desk', 'p.settings_lists'], userPreferences: [],
  campaigns: ['p.sales_offers'],
  customerCalls: ['customer_calls'],
  banks: ['cheque_tracker', 'beat_plans', 'p.settings_lists'],
  purchasePlatforms: ['reviews', 'p.settings_lists'],
  returnReasons: ['reviews', 'order_desk', 'p.settings_lists'],
  staffLeaves: ['beat_plans'],
  attendanceRecords: ['attendance'],
  beatCatchUps: ['beat_plans'],
};

const GLOBAL_CATALOG = new Set<WorkspaceCollection>([
  'products', 'combos', 'reviewCategories', 'holidays', 'seasonalPatterns', 'taskTemplates',
  'promotions', 'documentTypes', 'storeCategories', 'workspaceConfig',
  'influencerNiches', 'marketingOptions', 'failureReasons', 'campaigns', 'banks', 'purchasePlatforms', 'returnReasons',
]);

export function collectionFeatures(collection: WorkspaceCollection, read = false): AccessKey[] {
  if (read && (collection === 'products' || collection === 'combos')) return ['products', 'beat_plans', 'orderflow', 'order_desk', 'dispatches', 'stock_counts'];
  if (read && collection === 'reviewCategories') return ['reviews', 'order_desk'];
  if (read && ['documentTypes', 'storeCategories', 'workspaceConfig', 'promotions'].includes(collection)) return ['settings', 'beat_plans', 'stores', 'document_handover', 'orderflow', 'order_desk', 'customer_calls', 'dashboard', 'attendance'];
  // Callers need the orders and customers they phone about.
  if (read && (collection === 'orders' || collection === 'customers')) return [...FEATURES[collection], 'customer_calls'];
  if (read && collection === 'holidays') return ['settings', 'beat_plans', 'tasks', 'attendance'];
  // Everyone who takes or reviews online orders sees the running sales; the Sales & offers page manages them.
  if (read && collection === 'campaigns') return ['p.sales_offers', 'settings', 'marketing', 'orderflow', 'order_desk', 'dashboard'];
  if (read && collection === 'banks') return ['cheque_tracker', 'beat_plans', 'settings', 'stores', 'dashboard'];
  if (read && collection === 'purchasePlatforms') return ['reviews', 'order_desk', 'settings', 'dashboard'];
  if (read && collection === 'returnReasons') return ['reviews', 'order_desk', 'orderflow', 'settings', 'dashboard'];
  if (read && collection === 'failureReasons') return ['orderflow', 'order_desk', 'settings', 'reviews', 'dashboard'];
  if (read && collection === 'staffLeaves') return ['beat_plans', 'staff_scorecards', 'gps_tracking', 'tasks', 'attendance'];
  // The B2B monthly sheet reads stock, orders, visits and calls for the stores a person may see.
  if (read && ['dispatches', 'visits', 'callLogs'].includes(collection)) return [...FEATURES[collection], 'p.b2b_monthly'];
  if (read && collection === 'stockCounts') return ['beat_plans', 'dispatches', 'stock_counts', 'stores'];
  if (read && collection === 'secondaryOrders') return ['beat_plans', 'stock_counts'];
  // Cheques, documents and orders can be for a whole MT chain, so those who take them can see chains.
  if (read && collection === 'distributors') return ['distributors', 'stores', 'beat_plans', 'cheque_tracker', 'document_handover', 'dispatches', 'p.b2b_monthly'];
  if (read && (collection === 'retailers' || collection === 'branches')) return ['stores', 'beat_plans', 'cheque_tracker', 'shelf_photos', 'call_tracker', 'document_handover', 'dispatches', 'stock_counts'];
  return FEATURES[collection];
}

export function teamMemberIds(user: User, users: User[]): Set<string> {
  return teamIdsOf(user.id, users);
}

export function recordOwner(row: StoredWorkspaceRecord): string {
  const d = row.data;
  if (row.collection === 'tasks') return d.assignedTo || d.assignedToId || row.created_by;
  if (row.collection === 'retailers' || row.collection === 'branches') return d.assignedOfficerId || row.created_by;
  if (row.collection === 'notifications') return d.userId || row.created_by;
  return d.officerId || (row.collection === 'activityLogs' ? d.userId : undefined) || row.created_by;
}

export function recordBrandCodes(row: StoredWorkspaceRecord, records: StoredWorkspaceRecord[]): string[] {
  const d = row.data;
  const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
  const itemBrands = list(d.items).flatMap((item: any) => {
    const product = records.find((record) => record.collection === 'products' && record.id === item?.productId);
    return [item?.brandCode, product?.data.brandCode];
  });
  const direct = [d.brandCode, ...list(d.brandCodes), ...list(d.brandsStocked), ...list(d.brandsAvailable), ...list(d.brandsCarried), ...list(d.brandsPurchased), ...itemBrands]
    .filter((code) => typeof code === 'string').map((code: string) => code.trim().toUpperCase());
  if (direct.length) return direct;
  const storeId = d.storeId || d.entityId;
  const store = storeId && records.find((item) => ['retailers', 'branches', 'distributors'].includes(item.collection) && item.id === storeId);
  if (store) return recordBrandCodes(store, []);
  return [];
}

/** People whose scope decides who may see or change a record. */
function recordOwners(row: StoredWorkspaceRecord): string[] {
  if (row.collection === 'orders') return [row.created_by, row.data.assignedToId].filter(Boolean);
  if (row.collection === 'marketingSends') return [row.created_by, row.data.responsibleId].filter(Boolean);
  return [recordOwner(row)];
}

const STORE_ROWS = new Set<WorkspaceCollection>(['retailers', 'branches', 'distributors']);
/** Records that belong to one store (a visit, a cheque, a stock count...). */
const STORE_BOUND = new Set<WorkspaceCollection>(['secondaryOrders', 'facingAudits', 'beatItems', 'visits', 'dispatches', 'stockCounts', 'shelfPhotos', 'callLogs', 'cheques', 'documents', 'recurringSchedules']);

interface StoreIndex {
  stores: Set<string>;
  createdBy: Map<string, string[]>;
  childrenOf: Map<string, string[]>;
  byName: Map<string, string[]>;
}
const indexCache = new WeakMap<object, StoreIndex>();
const limitCache = new WeakMap<object, Map<string, Set<string> | null>>();

function storeIndex(records: StoredWorkspaceRecord[]): StoreIndex {
  const cached = indexCache.get(records);
  if (cached) return cached;
  const index: StoreIndex = { stores: new Set(), createdBy: new Map(), childrenOf: new Map(), byName: new Map() };
  const push = (map: Map<string, string[]>, key: string, value: string) => { const list = map.get(key); if (list) list.push(value); else map.set(key, [value]); };
  for (const record of records) {
    if (!STORE_ROWS.has(record.collection)) continue;
    index.stores.add(record.id);
    if (record.created_by) push(index.createdBy, record.created_by, record.id);
    const parent = record.data.distributorId || record.data.parentDistributorId;
    if (typeof parent === 'string' && parent && parent !== record.id) push(index.childrenOf, parent, record.id);
    if (typeof record.data.name === 'string') push(index.byName, record.data.name.trim().toLowerCase(), record.id);
  }
  indexCache.set(records, index);
  return index;
}

/**
 * The stores and branches a person's teams limit them to, or null when nothing limits them.
 * Administrators are never limited. Stores they created themselves stay theirs to work with.
 */
export function teamStoreLimit(user: User, users: User[], records: StoredWorkspaceRecord[]): Set<string> | null {
  if (isSuperAdmin(user) || adminDivisionOf(user)) return null;
  const me = users.find((entry) => entry.id === user.id) || user;
  if (adminDivisionOf(me) || !Array.isArray(me.storeLimitIds)) return null;
  let perUser = limitCache.get(records);
  if (!perUser) { perUser = new Map(); limitCache.set(records, perUser); }
  const key = `${user.id}:${me.storeLimitIds.join(',')}`;
  if (perUser.has(key)) return perUser.get(key)!;
  const index = storeIndex(records);
  const allowed = new Set<string>([...me.storeLimitIds, ...(index.createdBy.get(user.id) || [])]);
  // Picking a distributor or chain means everything under it, including stores added to it later.
  const queue = [...allowed];
  for (let next = queue.pop(); next !== undefined; next = queue.pop()) {
    for (const child of index.childrenOf.get(next) || []) if (!allowed.has(child)) { allowed.add(child); queue.push(child); }
  }
  perUser.set(key, allowed);
  return allowed;
}

function storeRefOf(row: StoredWorkspaceRecord): string | undefined {
  const d = row.data;
  if (row.collection === 'documents' && d.entityType === 'GENERAL') return undefined;
  const ref = d.storeId || d.entityId || (row.collection === 'dispatches' ? d.distributorId : undefined);
  return typeof ref === 'string' && ref ? ref : undefined;
}

/** Does the person's team store limit allow this record? True for everyone a limit does not apply to. */
export function allowedByTeamStores(user: User, row: StoredWorkspaceRecord, users: User[], records: StoredWorkspaceRecord[]): boolean {
  const limit = teamStoreLimit(user, users, records);
  if (!limit) return true;
  const index = storeIndex(records);
  if (STORE_ROWS.has(row.collection)) {
    if (limit.has(row.id) || row.created_by === user.id) return true;
    // A distributor or chain stays visible while any store under it is allowed, so those stores can say who supplies them.
    return row.collection === 'distributors' && (index.childrenOf.get(row.id) || []).some((id) => limit.has(id));
  }
  if (!STORE_BOUND.has(row.collection)) return true;
  const ref = storeRefOf(row);
  if (ref) return limit.has(ref) || !index.stores.has(ref);
  // Older records saved with only a store name: match that name against the allowed stores.
  const name = typeof row.data.storeName === 'string' ? row.data.storeName.trim().toLowerCase() : '';
  if (!name) return true;
  const named = index.byName.get(name);
  return !named || named.some((id) => limit.has(id));
}

export function canReadWorkspaceRecord(person: User, row: StoredWorkspaceRecord, users: User[], records: StoredWorkspaceRecord[]): boolean {
  // Someone with people reporting to them covers their whole reporting line (see getScope).
  const user = withTeamLead(person, users);
  // Personal preferences belong to one account, including for administrators.
  if (row.collection === 'userPreferences') return row.id === user.id;
  if (isSuperAdmin(user)) return true;
  if (row.collection === 'sharedAccessLinks' || row.collection === 'importHistory') return false;
  if (row.collection === 'notifications') {
    if (row.data.userId !== user.id) return false;
    const relatedFeatures = FEATURES[row.data.entityType as WorkspaceCollection];
    return !relatedFeatures?.length || relatedFeatures.some((feature) => hasAccess(user, feature));
  }
  // A rider sees the deliveries given to them, even without the dispatch page.
  if (row.collection === 'dispatches' && row.data.riderId === user.id) return true;
  if (!allowedByTeamStores(user, row, users, records)) return false;
  const features = collectionFeatures(row.collection, true).filter((feature) => hasAccess(user, feature));
  if (!features.length) return false;
  const assigned = getAssignedBrandCodes(user);
  const brands = recordBrandCodes(row, records);
  if (!assigned.includes('ALL') && brands.length && !brands.every((code) => assigned.includes(code))) return false;
  if (!assigned.length && ['products', 'combos', 'orders', 'secondaryOrders', 'retailers', 'branches', 'distributors', 'cheques'].includes(row.collection)) return false;
  if (GLOBAL_CATALOG.has(row.collection)) return true;
  // Chains and distributors are shared reference for field work (whole-chain cheques, documents and orders).
  if (row.collection === 'distributors' && features.some((feature) => feature !== 'distributors')) return true;
  const owners = recordOwners(row);
  return features.some((feature) => {
    const scope = getScope(user, feature);
    return scope === 'ALL' || (scope === 'OWN' ? owners.includes(user.id) : owners.some(owner => teamMemberIds(user, users).has(owner)));
  });
}

export function canWriteWorkspaceRecord(person: User, row: StoredWorkspaceRecord, action: 'CREATE' | 'EDIT' | 'DELETE', users: User[], records: StoredWorkspaceRecord[]): boolean {
  const user = withTeamLead(person, users);
  // Audit and GPS records have dedicated trusted server writers.
  if (row.collection === 'activityLogs' || row.collection === 'staffLiveLocations') return false;
  if (row.collection === 'userPreferences') return row.id === user.id && action !== 'DELETE';
  if (isSuperAdmin(user)) return true;
  // Staff may add to a shared list while filling a form; renaming, merging and archiving are admin work.
  if (isLookupCollection(row.collection) && action !== 'CREATE' && !canPerform(user, 'p.settings_lists', 'EDIT')) return false;
  if (isLookupCollection(row.collection) && action === 'DELETE') return false;
  if (['products', 'combos', 'retailers', 'branches', 'distributors'].includes(row.collection) && action === 'DELETE') return false;
  if (row.collection === 'sharedAccessLinks' || row.collection === 'importHistory') return false;
  if (row.collection === 'notifications') return action !== 'CREATE' && row.data.userId === user.id;
  // ...and can move their own delivery along. Both the old and new record must still name them.
  if (row.collection === 'dispatches' && action === 'EDIT' && row.data.riderId === user.id) return true;
  const writeFeatures = collectionFeatures(row.collection).filter((feature) => canPerform(user, feature, action)
    // The Order Desk works existing orders. The only order it creates is a replacement for an exchange; it never deletes one.
    && !(feature === 'order_desk' && row.collection === 'orders' && (action === 'DELETE' || (action === 'CREATE' && !row.data.exchangeReturnId))));
  const owners = recordOwners(row);
  if (isLookupCollection(row.collection)) return writeFeatures.length > 0;
  if (!writeFeatures.some((feature) => {
    const scope = getScope(user, feature);
    return scope === 'ALL' || scope === 'OWN' && owners.includes(user.id) || scope === 'TEAM' && owners.some(owner => teamMemberIds(user, users).has(owner));
  })) return false;
  if (!canReadWorkspaceRecord(user, row, users, records)) return false;
  if (!allowedByTeamStores(user, row, users, records)) return false;
  const storeId = row.data.storeId || row.data.entityId;
  if (storeId && !['retailers', 'branches', 'distributors'].includes(row.collection)) {
    const store = records.find((record) => ['retailers', 'branches', 'distributors'].includes(record.collection) && record.id === storeId);
    if (store && !canReadWorkspaceRecord(user, store, users, records)) return false;
  }
  const assigned = getAssignedBrandCodes(user);
  const brands = recordBrandCodes(row, records);
  return assigned.includes('ALL') || !brands.length || brands.every((code) => assigned.includes(code));
}
