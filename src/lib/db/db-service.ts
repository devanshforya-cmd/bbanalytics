import { cleanContactPhone, cleanStorePhones } from '@/lib/phone';
import { MANUAL_ORDER_STATUSES, type ManualOrderStatus } from '../order-status';
import { validateCampaign } from '../offers';
import { isOtherReason, failureReasonLabel } from '../failure-reason';
import { normalizePhoneNumber } from '../auth-utils';
import { installWorkspaceFetch } from '../workspace-reset-client';
import { pinnedLocation, validGpsCoordinates } from '../gps-validation';
import { cleanBrandList } from '../store-brands';
import { managerIdsOf, teamIdsOf } from '../team';
import { isFieldOfficer } from '../staff-roles';
import {
  getScope,
  hasAccess,
  isSuperAdmin,
  canPerform,
  canWorkOrders,
  canManageSales,
} from '../permissions';
import { WORKSPACE_COLLECTIONS, WorkspaceCollection, WorkspaceMutation, WorkspaceSnapshot, WorkspaceVersions } from './workspace-types';
import { canReadWorkspaceRecord, canWriteWorkspaceRecord, StoredWorkspaceRecord } from './workspace-policy';
import { DEFAULT_ALERT_RULES, validateAlertRules, type AlertRules } from '../alert-rules';
import { defaultOrderOptions, validateOrderOptions, assertActiveOrderOption, type OrderOptions } from '../order-options';
import { brandPrefix, pendingDocumentId, validateBrandPrefix, RESERVED_PREFIXES } from '../document-ids';
import { historyEntries } from '../order-history';
import { phoneDigits } from '../customer-lookup';
import { beatItemForCatchUp, beatItemFromSchedule, catchUpBeatId, catchUpSettingId, dayPlan, missedStops, nextDateOnWeekday, schedulesOn, setStoreDays, sortDay, weekdayOf, weeklyBeatId, type DayPlan, type MissedStop, type StopPriority } from '../weekly-beat';
import { findRouteConflicts, holderNames, type RouteConflict } from '../route-conflicts';
import { buildRtoTicket, canClose, isCustomerReturn, legacyStatusFor, resolutionFromLegacy, returnRowsForMetrics, ticketLinesOf, ticketStageOf, ticketTypeOf, validateReceipt, validateTicketLines, OPEN_STAGES, RESOLUTION_LABEL, TICKET_STAGE_LABEL, TICKET_TYPE_LABEL, type GoodsCondition, type TicketEvent, type TicketFault, type TicketLine, type TicketResolutionType, type TicketStage, type TicketType } from '../order-tickets';
import { DEFAULT_BANKS } from '../banks';
import { DEFAULT_PURCHASE_PLATFORMS } from '../purchase-platforms';
import { DEFAULT_RETURN_REASONS } from '../return-reasons';
import { clampSessionEnd, nextSessionEnd, rememberSignOutNotice } from '../session-window';
import { autoDeliverTimeFor, startsDispatched } from '../order-auto-flow';
import { DEFAULT_DOCUMENT_TYPES } from '../document-types';
import { DEFAULT_CONTENT_PLATFORMS, DEFAULT_FAILURE_REASONS, DEFAULT_REACH_OUT_PLATFORMS, collaborationProblem, lookupId, sameName } from '../marketing';

const ANONYMOUS_USER: User = { id: '', fullName: '', email: '', phone: '', role: 'OFFICE_STAFF', active: false, isSuperAdmin: false, dutyStatus: 'OFFLINE', assignedBrands: [], permissions: {}, customPermissions: {} };

import { DEFAULT_FOLLOW_UP_PLAN, validateFollowUpPlan } from '../follow-ups';
import { cleanTemplates, type PublishedTemplate } from '../metrics/dashboards';
import {
  User,
  CustomerCall,
  StaffLeave,
  FollowUpPlan,
  Brand,
  Product,
  Distributor,
  DispatchStatus,
  DispatchItem,
  DispatchPriceEdit,
  Branch,
  Retailer,
  BeatItem,
  Visit,
  StockCount,
  ShelfPhoto,
  CallLog,
  Cheque,
  ChequeStatus,
  HandoverDocument,
  Order,
  DeliveryFailure,
  ReturnEntry,
  ReviewCategory,
  FeedbackEntry,
  Customer,
  Task,
  Notification,
  ActivityLog,
  OfficerScorecard,
  Dispatch,
  BrandCode,
  ComplaintStatus,
  StaffLiveLocation,
  VendorContact,
  UserPermissions,
  FilterCriteria,
  Combo,
  SecondaryOrder,
  FacingAudit,
  DutyStatus,
  Priority,
  Holiday,
  SeasonalPattern,
  TaskTemplate,
  StoreHealthScore,
  Promotion,
  ComparisonMode,
  FieldOfficerDailySummary,
  DataImportRecord,
  StoreEntity,
  Influencer,
  InfluencerContent,
  InfluencerNiche,
  MarketingOption,
  MarketingOptionList,
  CollaborationType,
  MarketingSend,
  FailureReason,
  Bank,
  PurchasePlatform,
  ReturnReasonOption,
  SaleCampaign,
  UserPreferenceRecord,
  DeliveryAttempt,
  SharedAccessLink,
  DashboardSalesMode,
  DocumentTypeConfig,
  StoreCategoryConfig,
  StoreType,
  DefaultMargins,
  StoreMargin,
  AttendanceRecord,
  OfficeLocation,
} from '../types';

export type { RecurringScheduleEntry } from '../types';
import type { BeatCatchUp, RecurringScheduleEntry } from '../types';

import { syncManager } from '../offline-sync';
import { applyKarmaEvent, KARMA_RULES } from '../karma-calculator';
import { adToBs, formatBsDateOnly, getTodayAd, getTodayBs } from '../nepali-calendar';
import { deliveryStopChanges, deliveryStopId } from '../delivery-stops';
import { DEFAULT_WORK_HOURS, inWorkHours, nepalClock, validateWorkHours, type WorkHours } from '../work-hours';
import { attendanceId, atOffice, buildMonth, delayMinutes, distanceFromOffice, validateOfficeLocation, workedMinutes } from '../attendance';
import { DEFAULT_ORDER_CONTROLS, validateOrderControls, type OrderControls } from '../order-controls';
import { challanPhotoFields, DELIVERY_PHOTO_LIMIT } from '../dispatch-photos';
import { limitShelfPhotos } from '../shelf-photos';
import { canMoveTo, dispatchFromOrder, dispatchStatus, dispatchValue, paymentDueDate, repriceDispatch, statusLabel, type StoreRef } from '../dispatch-flow';

export interface OrderRealtimeEvent {
  eventType: 'INSERT' | 'UPDATE' | 'DELETE';
  new?: Order;
  old?: { id: string };
}

/** Older or imported customer records may miss their lists; screens read them directly. */
const withCustomerLists = (customer: Customer): Customer => Array.isArray(customer.activeFlags) && Array.isArray(customer.brandsPurchased) ? customer
  : { ...customer, activeFlags: Array.isArray(customer.activeFlags) ? customer.activeFlags : [], brandsPurchased: Array.isArray(customer.brandsPurchased) ? customer.brandsPurchased : [] };

export class DatabaseService {
  private users: User[] = [];
  /** Named teams (id, name, colour) so every screen can offer a team filter; members are on each user's teamIds. */
  private teamList: { id: string; name: string; color: string }[] = [];
  private currentUser: User = ANONYMOUS_USER;
  private brands: Brand[] = [];
  private products: Product[] = [];
  private deletedProductIds = new Set<string>();
  private deletedStoreIds = new Set<string>();
  private combos: Combo[] = [];
  private secondaryOrders: SecondaryOrder[] = [];
  private facingAudits: FacingAudit[] = [];
  private distributors: Distributor[] = [];
  private branches: Branch[] = [];
  private retailers: Retailer[] = [];
  private beatItems: BeatItem[] = [];
  private visits: Visit[] = [];
  private dispatches: Dispatch[] = [];
  private stockCounts: StockCount[] = [];
  private shelfPhotos: ShelfPhoto[] = [];
  private callLogs: CallLog[] = [];
  private cheques: Cheque[] = [];
  private documents: HandoverDocument[] = [];
  private orders: Order[] = [];
  private deliveryFailures: DeliveryFailure[] = [];
  private returns: ReturnEntry[] = [];
  private reviewCategories: ReviewCategory[] = [];
  private feedbackEntries: FeedbackEntry[] = [];
  private customers: Customer[] = [];
  private tasks: Task[] = [];
  private notifications: Notification[] = [];
  private scorecards: OfficerScorecard[] = [];
  private activityLogs: ActivityLog[] = [];
  private staffLiveLocations: StaffLiveLocation[] = [];
  private holidays: Holiday[] = [];
  private seasonalPatterns: SeasonalPattern[] = [];
  private taskTemplates: TaskTemplate[] = [];
  private promotions: Promotion[] = [];
  private dailySummaries: FieldOfficerDailySummary[] = [];
  private importHistory: DataImportRecord[] = [];
  private comparisonMode: ComparisonMode = 'OFF';
  private influencers: Influencer[] = [];
  private influencerContent: InfluencerContent[] = [];
  private marketingSends: MarketingSend[] = [];
  private influencerNiches: InfluencerNiche[] = [];
  private marketingOptions: MarketingOption[] = [];
  private failureReasons: FailureReason[] = [];
  private banks: Bank[] = [];
  private purchasePlatforms: PurchasePlatform[] = [];
  private returnReasons: ReturnReasonOption[] = [];
  private campaigns: SaleCampaign[] = [];
  private customerCalls: CustomerCall[] = [];
  private staffLeaves: StaffLeave[] = [];
  private attendanceRecords: AttendanceRecord[] = [];
  private officeLocation: OfficeLocation | null = null;
  private followUpPlan: FollowUpPlan | null = null;
  private dashboardTemplates: PublishedTemplate[] = [];
  private userPreferences: UserPreferenceRecord[] = [];
  private brandPrefixes: Record<string, string> = {};
  private workspaceLoaded = false;
  private sharedAccessLinks: SharedAccessLink[] = [];
  private salesMode: DashboardSalesMode = 'ALL';
  private orderSubscribers: Set<(event: OrderRealtimeEvent) => void> = new Set();

  private documentTypes: DocumentTypeConfig[] = [];
  private storeCategories: StoreCategoryConfig[] = [];

  private requireStorePhotoAtCheckIn: boolean = false;
  private orderControls: OrderControls = { ...DEFAULT_ORDER_CONTROLS };
  private workHours: WorkHours = { ...DEFAULT_WORK_HOURS };
  private alertRules: AlertRules = { ...DEFAULT_ALERT_RULES };
  private orderOptions: OrderOptions | null = null;
  private recurringSchedules: RecurringScheduleEntry[] = [];
  private beatCatchUps: BeatCatchUp[] = [];

  private activeBrandFilter: BrandCode = 'ALL';
  /** Sub-brand inside the active brand ('' = whole brand). */
  private activeSubBrandFilter = '';
  private calendarMode: 'BS' | 'AD' = 'BS';

  private readonly server: boolean;
  private activeUserId: string | null = null;
  private baseline: WorkspaceSnapshot = {};
  private versions: WorkspaceVersions = {};
  private pending = new Map<string, WorkspaceMutation>();
  private initialSnapshot: WorkspaceSnapshot = {};
  private legacySnapshot: WorkspaceSnapshot | null = null;
  private syncPromise: Promise<{ success: boolean; syncedCount: number; message: string }> | null = null;

  constructor(options: { server?: boolean } = {}) {
    this.server = options.server === true || typeof window === 'undefined';
    this.initialSnapshot = this.exportSnapshot();
    this.baseline = this.exportSnapshot();
    if (this.server) return;
    installWorkspaceFetch();
    window.addEventListener('bb-workspace-reset', () => this.setSessionUser(null));
    const sessionUser = this.readSessionUser();
    this.activeUserId = sessionUser?.id || null;
    if (sessionUser) { this.currentUser = sessionUser; this.users = [sessionUser]; }
    syncManager.setUser(this.activeUserId);
    syncManager.setRefreshHandler(() => this.syncWithSupabase());
    syncManager.setBeforeSyncHandler(async () => {
      if (this.activeUserId && this.legacySnapshot) {
        const result = await this.pullWorkspace(this.activeUserId);
        if (!result.success) throw new Error(result.message);
      }
    });
    this.loadState();
    this.baseline = this.exportSnapshot();
    setTimeout(() => { if (this.activeUserId) void syncManager.forceSyncNow(); }, 1000);
    window.addEventListener('online', () => { if (this.activeUserId) void syncManager.forceSyncNow(); });
    window.addEventListener('storage', (event) => {
      if (event.key === this.cacheKey()) {
        this.loadState(); this.baseline = this.exportSnapshot();
        window.dispatchEvent(new CustomEvent('bb-db-updated'));
      }
      if (event.key === 'bb_auth_user_session_v3') this.setSessionUser(this.readSessionUser());
    });
    window.addEventListener('bb-workspace-mutation-synced', (event) => {
      const { collection, id, version, assigned } = (event as CustomEvent).detail;
      this.versions[collection as WorkspaceCollection] = { ...this.versions[collection as WorkspaceCollection], [id]: version };
      // The server chose this record's short ID. Show it straight away without queuing another save.
      if (assigned && typeof assigned === 'object') {
        const patch = Object.fromEntries(Object.entries(assigned).filter(([, value]) => typeof value === 'string' && value));
        const live = ((this as any)[collection] as any[] | undefined)?.find((row) => row.id === id);
        const base = this.baseline[collection as WorkspaceCollection]?.find((row) => row.id === id);
        if (live && Object.keys(patch).length) { Object.assign(live, patch); if (base) Object.assign(base, patch); window.dispatchEvent(new CustomEvent('bb-db-updated')); }
      }
      this.writeCache();
    });
  }

  private readSessionUser(): User | null {
    try {
      const session = JSON.parse(localStorage.getItem('bb_auth_user_session_v3') || 'null');
      return session?.user?.id && clampSessionEnd(Number(session.expiresAt), session.createdAt) > Date.now() ? session.user as User : null;
    } catch { return null; }
  }
  private cacheKey() { return this.activeUserId ? `bb_workspace_cache_v1:${this.activeUserId}` : null; }

  private recoverableSnapshot(snapshot: WorkspaceSnapshot): WorkspaceSnapshot {
    const records: StoredWorkspaceRecord[] = WORKSPACE_COLLECTIONS.flatMap((collection) => (snapshot[collection] || []).map((data) => ({ collection, id: data.id, data, created_by: this.currentUser.id, version: 0 })));
    const result: WorkspaceSnapshot = {};
    for (const collection of WORKSPACE_COLLECTIONS) result[collection] = records.filter((row) => row.collection === collection
      && canWriteWorkspaceRecord(this.currentUser, row, 'CREATE', this.users, records)
      && (collection !== 'sharedAccessLinks' || /^bb_[A-Za-z0-9_-]{43,128}$/.test(row.data.token || ''))).map((row) => row.data);
    return result;
  }

  public exportSnapshot(): WorkspaceSnapshot {
    const snapshot: WorkspaceSnapshot = {};
    for (const collection of WORKSPACE_COLLECTIONS) {
      if (collection === 'workspaceConfig') snapshot[collection] = [{ id: 'workspace', requireStorePhotoAtCheckIn: this.requireStorePhotoAtCheckIn, alertRules: this.alertRules, ...(this.orderOptions ? { orderOptions: this.orderOptions } : {}), ...(Object.keys(this.brandPrefixes).length ? { brandPrefixes: this.brandPrefixes } : {}), ...(this.followUpPlan ? { followUpPlan: this.followUpPlan } : {}), ...(this.dashboardTemplates.length ? { dashboardTemplates: this.dashboardTemplates } : {}), orderControls: this.orderControls, workHours: this.workHours, ...(this.officeLocation ? { officeLocation: this.officeLocation } : {}) }];
      else snapshot[collection] = ((this as any)[collection] || []).map((row: any) => JSON.parse(JSON.stringify({ ...row, id: row.id || (collection === 'staffLiveLocations' ? row.officerId : undefined) })));
    }
    return snapshot;
  }

  public hydrateSnapshot(snapshot: WorkspaceSnapshot, user?: User, versions: WorkspaceVersions = {}): void {
    for (const collection of WORKSPACE_COLLECTIONS) {
      if (collection === 'workspaceConfig') {
        const config = snapshot.workspaceConfig?.find((row) => row.id === 'workspace');
        this.requireStorePhotoAtCheckIn = config?.requireStorePhotoAtCheckIn === true;
        this.orderControls = validateOrderControls(config?.orderControls);
        this.workHours = validateWorkHours(config?.workHours);
        this.orderOptions = config?.orderOptions ? validateOrderOptions(config.orderOptions) : null;
        this.alertRules = config?.alertRules ? validateAlertRules(config.alertRules) : { ...DEFAULT_ALERT_RULES };
        this.brandPrefixes = config?.brandPrefixes && typeof config.brandPrefixes === 'object' ? { ...config.brandPrefixes } : {};
        try { this.followUpPlan = config?.followUpPlan ? validateFollowUpPlan(config.followUpPlan) : null; } catch { this.followUpPlan = null; }
        try { this.dashboardTemplates = config?.dashboardTemplates ? cleanTemplates(config.dashboardTemplates) : []; } catch { this.dashboardTemplates = []; }
        this.officeLocation = validateOfficeLocation(config?.officeLocation);
      }
      else (this as any)[collection] = JSON.parse(JSON.stringify(snapshot[collection] || []));
    }
    this.customers = this.customers.map(withCustomerLists);
    if (user) this.currentUser = user;
    this.versions = JSON.parse(JSON.stringify(versions)); this.pending.clear();
    this.baseline = this.exportSnapshot();
    if (!this.server) syncManager.setVersions(this.versions);
  }

  private captureMutations() {
    const snapshot = this.exportSnapshot();
    for (const collection of WORKSPACE_COLLECTIONS) {
      // GPS and audit records have dedicated server writers.
      if (collection === 'staffLiveLocations' || collection === 'activityLogs') continue;
      const before = new Map((this.baseline[collection] || []).map((row) => [row.id, row]));
      const after = new Map((snapshot[collection] || []).map((row) => [row.id, row]));
      for (const id of new Set([...before.keys(), ...after.keys()])) {
        if (!id || JSON.stringify(before.get(id)) === JSON.stringify(after.get(id))) continue;
        const notification = after.get(id) || before.get(id);
        const isAdmin = this.currentUser.isSuperAdmin || this.currentUser.is_super_admin;
        if (!this.server && collection === 'notifications' && !isAdmin && (notification?.userId !== this.activeUserId || !before.has(id))) continue;
        const key = `${collection}:${id}`;
        const mutation: WorkspaceMutation = {
          collection, id, operation: after.has(id) ? 'upsert' : 'delete', ...(after.has(id) ? { data: after.get(id)! } : {}),
          ...(!this.server && after.has(id) && before.has(id) ? { base: before.get(id)! } : {}),
          mutationId: `mutation_${globalThis.crypto.randomUUID()}`,
          expectedVersion: this.pending.get(key)?.expectedVersion ?? Math.max(this.versions[collection]?.[id] || 0, this.server ? 0 : syncManager.getRecordVersion(collection, id)),
        };
        if (this.server) this.pending.set(key, mutation);
        else if (this.activeUserId) {
          syncManager.enqueue('WORKSPACE_MUTATION', mutation as unknown as Record<string, unknown>);
          // A local change may be refused; the next refresh must fetch in full to put the server copy back.
          this.workspaceTag = null;
        }
      }
    }
    this.baseline = snapshot;
  }
  public getRecordVersion(collection: WorkspaceCollection, id: string): number { return this.versions[collection]?.[id] || 0; }
  public getPendingMutations(): WorkspaceMutation[] {
    if (this.server) { this.captureMutations(); return JSON.parse(JSON.stringify([...this.pending.values()])); }
    return syncManager.getWorkspaceMutations();
  }
  public setSessionUser(user: User | null): void {
    if (this.server) { if (user) this.currentUser = user; return; }
    if (this.activeUserId !== (user?.id || null)) {
      this.activeUserId = user?.id || null; this.syncPromise = null; this.legacySnapshot = null; this.workspaceLoaded = false;
      this.deletedProductIds.clear(); this.deletedStoreIds.clear();
      this.hydrateSnapshot(this.initialSnapshot, user || ANONYMOUS_USER);
      this.users = user ? [user] : []; this.brands = [];
      this.activeBrandFilter = 'ALL'; this.activeSubBrandFilter = ''; this.calendarMode = 'BS'; this.comparisonMode = 'OFF'; this.salesMode = 'ALL';
      syncManager.setUser(this.activeUserId);
      if (user) this.loadState();
      this.baseline = this.exportSnapshot();
    }
    if (user) {
      this.currentUser = user;
      const index = this.users.findIndex((entry) => entry.id === user.id);
      if (index < 0) this.users.push(user); else this.users[index] = user;
    }
    window.dispatchEvent(new CustomEvent('bb-db-updated'));
    if (user) void syncManager.forceSyncNow();
  }

  /** Business catalogues start empty and are loaded from the workspace. */
  public ensureBaselineSeeds() {
    // Clean slate: brands and staff are configured by the administrator in Settings
    if (!this.brands) {
      this.brands = [];
    }
  }

  /**
   * Bi-directional synchronization engine with Supabase.
   * Fetches latest remote records and merges them seamlessly with local cache.
   */
  public async syncWithSupabase(): Promise<{ success: boolean; syncedCount: number; message: string }> {
    if (this.server || !this.activeUserId) return { success: false, syncedCount: 0, message: 'Sign in to sync workspace data.' };
    if (this.syncPromise) return this.syncPromise;
    const owner = this.activeUserId;
    const run = (async () => { await syncManager.triggerSync(); return this.pullWorkspace(owner); })(); this.syncPromise = run;
    try { const result = await run; if (result.success) this.lastPulledAt = Date.now(); return result; } finally { if (this.activeUserId === owner) this.syncPromise = null; }
  }
  /** When this device last had a full copy from the server (ms), or 0. */
  public lastPulledAt = 0;
  /** The server's tag for the copy this page holds. Kept in memory only, so a reload always fetches in full. */
  private workspaceTag: { owner: string; tag: string } | null = null;
  /** True when the data on this device came from the server within the last `ms`. */
  public isFresh(ms: number): boolean { return this.lastPulledAt > 0 && Date.now() - this.lastPulledAt < ms; }
  private async pullWorkspace(owner: string): Promise<{ success: boolean; syncedCount: number; message: string }> {
    try {
      // Send what this page last loaded; the server says "unchanged" when nothing moved since.
      const known = this.workspaceLoaded && this.workspaceTag?.owner === owner ? this.workspaceTag.tag : '';
      const response = await fetch('/api/sync', { cache: 'no-store', credentials: 'same-origin', headers: { 'X-Workspace-User': owner, ...(known ? { 'X-Workspace-Tag': known } : {}) } });
      const result = await response.json().catch(() => null);
      if (owner !== this.activeUserId || this.readSessionUser()?.id !== owner) return { success: false, syncedCount: 0, message: 'Account changed during sync.' };
      if (response.ok && result?.success && result.unchanged && known && result.tag === known) return { success: true, syncedCount: 0, message: 'Workspace data is up to date.' };
      if (response.status === 401 || response.status === 403) {
        rememberSignOutNotice('ended');
        localStorage.removeItem('bb_auth_user_session_v3'); this.setSessionUser(null);
        window.location?.replace('/login');
        return { success: false, syncedCount: 0, message: 'Sign in again. Pending work has been kept for its owner.' };
      }
      if (!response.ok || !result?.success || !result.data || result.errors?.length) return { success: false, syncedCount: 0, message: result?.error || 'Workspace refresh failed. Your local changes are preserved.' };
      if (Array.isArray(result.deletedProductIds)) this.deletedProductIds = new Set(result.deletedProductIds.filter((id: unknown): id is string => typeof id === 'string'));
      if (Array.isArray(result.deletedStoreIds)) this.deletedStoreIds = new Set(result.deletedStoreIds.filter((id: unknown): id is string => typeof id === 'string'));
      const remote: WorkspaceSnapshot = {};
      for (const collection of WORKSPACE_COLLECTIONS) remote[collection] = Array.isArray(result.data[collection]) ? result.data[collection] : [];
      const configuration = new Set(['workspaceConfig', 'documentTypes', 'storeCategories', 'activityLogs', 'notifications', 'holidays', 'taskTemplates', 'promotions', 'seasonalPatterns']);
      const remoteEmpty = WORKSPACE_COLLECTIONS.filter((collection) => !configuration.has(collection)).every((collection) => !remote[collection]?.length);
      if (this.legacySnapshot && !localStorage.getItem(`bb_workspace_recovered:${owner}`)) {
        for (const collection of ['retailers', 'branches', 'distributors'] as const) this.legacySnapshot[collection] = this.legacySnapshot[collection]?.filter(row => !this.deletedStoreIds.has(row.id));
        this.legacySnapshot.products = this.legacySnapshot.products?.filter(row => !this.deletedProductIds.has(row.id));
        this.legacySnapshot.combos = this.legacySnapshot.combos?.filter(row => !this.deletedProductIds.has(row.id));
        const existing = new Set(syncManager.getWorkspaceMutations().map((mutation) => `${mutation.collection}:${mutation.id}`));
        for (const collection of WORKSPACE_COLLECTIONS) {
          if (collection === 'staffLiveLocations' || collection === 'activityLogs') continue;
          for (const row of this.legacySnapshot[collection] || []) {
            const admin = this.currentUser.isSuperAdmin || this.currentUser.is_super_admin;
            if (collection === 'notifications' && !admin) continue;
            if (!remoteEmpty || existing.has(`${collection}:${row.id}`)) continue;
            syncManager.enqueue('WORKSPACE_MUTATION', { collection, id: row.id, operation: 'upsert', data: row, expectedVersion: 0, mutationId: `recovery_${globalThis.crypto.randomUUID()}` });
          }
        }
        syncManager.recoverLegacyQueue(this.legacySnapshot);
        localStorage.setItem(`bb_workspace_recovered:${owner}`, 'true');
      }
      this.legacySnapshot = null;
      const pending = syncManager.getWorkspaceMutations();
      const merged = JSON.parse(JSON.stringify(remote)) as WorkspaceSnapshot;
      const freshUsers: User[] = Array.isArray(result.data.users) ? result.data.users : this.users;
      const freshUser = freshUsers.find((user) => user.id === owner) || this.currentUser;
      const records = WORKSPACE_COLLECTIONS.flatMap(collection => (remote[collection] || []).map(row => ({ collection, id: row.id, data: row, created_by: row.createdById || owner, version: result.versions?.[collection]?.[row.id] || 0 })));
      merged.staffLiveLocations = this.exportSnapshot().staffLiveLocations;
      for (const mutation of pending) {
        if (['products', 'combos'].includes(mutation.collection) && this.deletedProductIds.has(mutation.id) || ['retailers', 'branches', 'distributors'].includes(mutation.collection) && this.deletedStoreIds.has(mutation.id)) continue;
        const rows = (merged[mutation.collection] || []).filter((row) => row.id !== mutation.id);
        if (mutation.operation === 'upsert' && mutation.data && canReadWorkspaceRecord(freshUser, { collection: mutation.collection, id: mutation.id, data: mutation.data, created_by: mutation.data.createdById || owner, version: mutation.expectedVersion }, freshUsers, records)) rows.push(mutation.data);
        merged[mutation.collection] = rows;
      }
      this.hydrateSnapshot(merged, freshUser, result.versions || {});
      const savedSession = JSON.parse(localStorage.getItem('bb_auth_user_session_v3') || 'null');
      if (savedSession?.user?.id === owner) localStorage.setItem('bb_auth_user_session_v3', JSON.stringify({ ...savedSession, user: freshUser }));
      if (Array.isArray(result.data.users)) this.users = result.data.users;
      if (Array.isArray(result.data.teams)) this.teamList = result.data.teams;
      if (!this.users.some((user) => user.id === this.currentUser.id)) this.users.push(this.currentUser);
      if (Array.isArray(result.data.brands)) this.brands = result.data.brands;
      this.workspaceLoaded = true;
      this.workspaceTag = typeof result.tag === 'string' && !pending.length ? { owner, tag: result.tag } : null;
      this.writeCache(); window.dispatchEvent(new CustomEvent('bb-db-updated'));
      return { success: true, syncedCount: WORKSPACE_COLLECTIONS.reduce((count, collection) => count + (remote[collection]?.length || 0), 0), message: pending.length ? `${pending.length} local changes remain pending.` : 'Workspace data refreshed.' };
    } catch (error) { return { success: false, syncedCount: 0, message: error instanceof Error ? error.message : 'Workspace refresh failed.' }; }
  }

  private loadState() {
    if (this.server || typeof window === 'undefined') return;
    try {
      if (!this.activeUserId) return;
      let stored = localStorage.getItem(this.cacheKey()!);
      let legacy = false;
      if (!stored) {
        for (const oldKey of ['bb_command_center_db_state_v14', 'bb_command_center_db_state_v13', 'bb_command_center_db_state_v12', 'bb_command_center_db_state_v11', 'bb_command_center_db_state_v10', 'bb_command_center_db_state_v9', 'bb_command_center_db_state_v8', 'bb_command_center_db_state']) {
          const old = localStorage.getItem(oldKey);
          if (!old) continue;
          try { if (JSON.parse(old).currentUser?.id === this.activeUserId) { stored = old; legacy = true; break; } } catch {}
        }
      }
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed.deletedProductIds)) parsed.deletedProductIds.filter((id: unknown): id is string => typeof id === 'string').forEach((id: string) => this.deletedProductIds.add(id));
        if (parsed.users && parsed.users.length > 0) this.users = parsed.users;
        if (Array.isArray(parsed.teams)) this.teamList = parsed.teams;
        // The signed-in person's own record comes from the session, never from this older copy.
        const sessionUser = this.readSessionUser();
        if (sessionUser) { this.users = [...this.users.filter((entry: User) => entry.id !== sessionUser.id), sessionUser]; this.currentUser = sessionUser; }
        if (Array.isArray(parsed.deletedStoreIds)) parsed.deletedStoreIds.filter((id: unknown): id is string => typeof id === 'string').forEach((id: string) => this.deletedStoreIds.add(id));
        if (parsed.products) this.products = parsed.products.filter((product: Product) => !this.deletedProductIds.has(product.id));
        if (parsed.combos) this.combos = parsed.combos.filter((combo: Combo) => !this.deletedProductIds.has(combo.id));
        if (parsed.secondaryOrders) this.secondaryOrders = parsed.secondaryOrders;
        if (parsed.facingAudits) this.facingAudits = parsed.facingAudits;
        if (parsed.cheques) this.cheques = parsed.cheques;
        if (parsed.beatItems) this.beatItems = parsed.beatItems;
        if (parsed.orders) this.orders = parsed.orders;
        // Older or imported customer records may miss their lists; screens read them directly.
        if (parsed.customers) this.customers = parsed.customers.map(withCustomerLists);
        if (parsed.deliveryFailures) this.deliveryFailures = parsed.deliveryFailures;
        if (parsed.returns) this.returns = parsed.returns;
        if (parsed.feedbackEntries) this.feedbackEntries = parsed.feedbackEntries;
        if (parsed.reviewCategories) this.reviewCategories = parsed.reviewCategories;
        if (parsed.tasks) this.tasks = parsed.tasks;
        if (parsed.retailers) this.retailers = parsed.retailers.filter((row: { id: string }) => !this.deletedStoreIds.has(row.id));
        if (parsed.distributors) this.distributors = parsed.distributors.filter((row: { id: string }) => !this.deletedStoreIds.has(row.id));
        if (parsed.branches) this.branches = parsed.branches.filter((row: { id: string }) => !this.deletedStoreIds.has(row.id));
        if (parsed.dispatches) this.dispatches = parsed.dispatches;
        if (parsed.stockCounts) this.stockCounts = parsed.stockCounts;
        if (parsed.shelfPhotos) this.shelfPhotos = parsed.shelfPhotos;
        if (parsed.callLogs) this.callLogs = parsed.callLogs;
        if (parsed.documents) this.documents = parsed.documents;
        if (parsed.visits) this.visits = parsed.visits;
        if (parsed.notifications) this.notifications = parsed.notifications;
        if (parsed.activityLogs) this.activityLogs = parsed.activityLogs;
        if (parsed.currentUser?.id === this.activeUserId) this.currentUser = this.readSessionUser() || parsed.currentUser;
        if (parsed.versions) this.versions = parsed.versions;
        if (parsed.activeBrandFilter) this.activeBrandFilter = parsed.activeBrandFilter;
        if (typeof parsed.activeSubBrandFilter === 'string') this.activeSubBrandFilter = parsed.activeSubBrandFilter;
        if (parsed.calendarMode) this.calendarMode = parsed.calendarMode;
        if (parsed.brands && parsed.brands.length > 0) this.brands = parsed.brands;
        if (parsed.staffLiveLocations && parsed.staffLiveLocations.length > 0) this.staffLiveLocations = parsed.staffLiveLocations;
        if (parsed.holidays) this.holidays = parsed.holidays;
        if (parsed.seasonalPatterns) this.seasonalPatterns = parsed.seasonalPatterns;
        if (parsed.taskTemplates) this.taskTemplates = parsed.taskTemplates;
        if (parsed.promotions) this.promotions = parsed.promotions;
        if (parsed.dailySummaries) this.dailySummaries = parsed.dailySummaries;
        if (parsed.importHistory) this.importHistory = parsed.importHistory;
        if (parsed.comparisonMode) this.comparisonMode = parsed.comparisonMode;
        if (parsed.influencers) this.influencers = parsed.influencers;
        if (parsed.influencerContent) this.influencerContent = parsed.influencerContent;
        for (const key of ['marketingSends', 'influencerNiches', 'marketingOptions', 'failureReasons', 'userPreferences', 'campaigns', 'customerCalls', 'banks', 'purchasePlatforms', 'returnReasons', 'staffLeaves', 'beatCatchUps'] as const) if (Array.isArray(parsed[key])) (this as any)[key] = parsed[key];
        if (parsed.brandPrefixes && typeof parsed.brandPrefixes === 'object') this.brandPrefixes = parsed.brandPrefixes;
        if (parsed.followUpPlan) { try { this.followUpPlan = validateFollowUpPlan(parsed.followUpPlan); } catch { /* keep default */ } }
        if (Array.isArray(parsed.dashboardTemplates)) { try { this.dashboardTemplates = cleanTemplates(parsed.dashboardTemplates); } catch { /* ignore an old copy */ } }
        if (parsed.sharedAccessLinks) this.sharedAccessLinks = parsed.sharedAccessLinks;
        if (parsed.salesMode) this.salesMode = parsed.salesMode;
        if (parsed.documentTypes) this.documentTypes = parsed.documentTypes;
        if (parsed.storeCategories) this.storeCategories = parsed.storeCategories;
        if (parsed.requireStorePhotoAtCheckIn !== undefined) this.requireStorePhotoAtCheckIn = parsed.requireStorePhotoAtCheckIn;
        if (parsed.orderControls) this.orderControls = validateOrderControls(parsed.orderControls);
        if (parsed.workHours) this.workHours = validateWorkHours(parsed.workHours);
        if (parsed.recurringSchedules) this.recurringSchedules = parsed.recurringSchedules;
      }

      this.baseline = this.exportSnapshot();
      syncManager.setVersions(this.versions);
      if (legacy) this.legacySnapshot = this.recoverableSnapshot(this.exportSnapshot());
    } catch (e) {
      console.warn('Failed to load state from localStorage', e);
    }
  }

  private repairDuplicateProductIds(): boolean {
    let repaired = false;
    const normalize = (value?: string) => (value || '').trim().toLowerCase().replace(/\s+/g, ' ');
    const repairs: Array<{ oldId: string; productId: string; name: string; brandCode: string }> = [];
    const seen = new Set<string>();

    for (const product of this.products || []) {
      const oldId = product.id || '';
      if (!oldId || seen.has(oldId)) {
        const identity = normalize(product.sku || `${product.brandCode}_${product.name}`).replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'legacy';
        const baseId = `${oldId || 'product'}_${identity}`;
        let productId = baseId;
        let suffix = 2;
        while (seen.has(productId)) productId = `${baseId}_${suffix++}`;
        product.id = productId;
        repairs.push({
          oldId,
          productId,
          name: normalize(product.name),
          brandCode: String(product.brandCode || '').toUpperCase(),
        });
        repaired = true;
      }
      seen.add(product.id);
    }

    const reassignReference = (record: any) => {
      if (!record || typeof record.productId !== 'string' || !record.productId) return;
      const candidates = repairs.filter((candidate) => candidate.oldId === record.productId);
      if (!candidates.length) return;
      const name = normalize(record.productName);
      const named = candidates.filter((candidate) => candidate.name === name && name);
      const brand = String(record.brandCode || '').toUpperCase();
      const branded = brand ? named.filter((candidate) => candidate.brandCode === brand) : [];
      const match = branded.length === 1 ? branded[0] : named.length === 1 ? named[0] : null;
      if (match) {
        record.productId = match.productId;
        repaired = true;
      }
    };
    const repairReferenceTree = (value: any) => {
      if (Array.isArray(value)) {
        value.forEach(repairReferenceTree);
      } else if (value && typeof value === 'object') {
        reassignReference(value);
        Object.values(value).forEach(repairReferenceTree);
      }
    };

    [this.orders, this.secondaryOrders, this.dispatches, this.stockCounts, this.returns, this.feedbackEntries, this.products, this.combos]
      .forEach(repairReferenceTree);
    (this.promotions || []).forEach((promotion) => {
      if (!Array.isArray(promotion.productIds)) return;
      promotion.productIds.forEach((productId, index) => {
        const reference = { productId, productName: promotion.productNames?.[index], brandCode: promotion.brandCode };
        reassignReference(reference);
        promotion.productIds[index] = reference.productId;
      });
    });

    return repaired;
  }

  private repairDuplicateActivityLogIds(): boolean {
    let repaired = false;
    const seen = new Set<string>();
    for (const log of this.activityLogs || []) {
      if (!log.id || seen.has(log.id)) {
        let id = this.generateId('act');
        while (seen.has(id)) id = this.generateId('act');
        log.id = id;
        repaired = true;
      }
      seen.add(log.id);
    }
    return repaired;
  }

  private generateId(prefix: string): string {
    const suffix = typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID()
      : `${Date.now()}_${Math.random().toString(36).substring(2, 10)}`;
    return `${prefix}_${suffix}`;
  }

  private persistState() {
    this.captureMutations(); this.writeCache();
    if (!this.server) window.dispatchEvent(new CustomEvent('bb-db-updated'));
  }

  private writeCache() {
    if (this.server || !this.activeUserId || typeof window === 'undefined') return;
    try {
      const state = {
        ownerId: this.activeUserId,
        versions: this.versions,
        users: this.users.map((user) => { const safe = { ...user } as any; delete safe.password; delete safe.passwordHash; delete safe.password_hash; return safe; }),
        brands: this.brands,
        teams: this.teamList,
        products: this.products,
        deletedProductIds: [...this.deletedProductIds],
        deletedStoreIds: [...this.deletedStoreIds],
        combos: this.combos,
        secondaryOrders: this.secondaryOrders,
        facingAudits: this.facingAudits,
        cheques: this.cheques,
        beatItems: this.beatItems,
        visits: this.visits,
        orders: this.orders,
        customers: this.customers,
        deliveryFailures: this.deliveryFailures,
        returns: this.returns,
        feedbackEntries: this.feedbackEntries,
        reviewCategories: this.reviewCategories,
        tasks: this.tasks,
        notifications: this.notifications,
        activityLogs: this.activityLogs,
        retailers: this.retailers,
        distributors: this.distributors,
        branches: this.branches,
        dispatches: this.dispatches,
        stockCounts: this.stockCounts,
        shelfPhotos: this.shelfPhotos,
        callLogs: this.callLogs,
        documents: this.documents,
        currentUser: (() => { const safe = { ...this.currentUser } as any; delete safe.password; delete safe.passwordHash; delete safe.password_hash; return safe; })(),
        activeBrandFilter: this.activeBrandFilter,
        activeSubBrandFilter: this.activeSubBrandFilter,
        calendarMode: this.calendarMode,
        staffLiveLocations: this.staffLiveLocations,
        holidays: this.holidays,
        seasonalPatterns: this.seasonalPatterns,
        taskTemplates: this.taskTemplates,
        promotions: this.promotions,
        dailySummaries: this.dailySummaries,
        importHistory: this.importHistory,
        comparisonMode: this.comparisonMode,
        influencers: this.influencers,
        influencerContent: this.influencerContent,
        marketingSends: this.marketingSends,
        influencerNiches: this.influencerNiches,
        marketingOptions: this.marketingOptions,
        failureReasons: this.failureReasons,
        banks: this.banks,
        purchasePlatforms: this.purchasePlatforms,
        returnReasons: this.returnReasons,
        userPreferences: this.userPreferences,
        campaigns: this.campaigns,
        customerCalls: this.customerCalls,
        staffLeaves: this.staffLeaves,
        beatCatchUps: this.beatCatchUps,
        followUpPlan: this.followUpPlan,
        dashboardTemplates: this.dashboardTemplates,
        brandPrefixes: this.brandPrefixes,
        sharedAccessLinks: this.sharedAccessLinks,
        salesMode: this.salesMode,
        documentTypes: this.documentTypes,
        storeCategories: this.storeCategories,
        requireStorePhotoAtCheckIn: this.requireStorePhotoAtCheckIn,
        orderControls: this.orderControls,
        workHours: this.workHours,
        recurringSchedules: this.recurringSchedules,
      };
      localStorage.setItem(this.cacheKey()!, JSON.stringify(state));
    } catch (e) {
      console.warn('Failed to persist state', e);
    }
  }

  public resetDatabase() {
    if (this.server || !this.activeUserId) return;
    const key = this.cacheKey()!;
    const saved = localStorage.getItem(key);
    if (saved) localStorage.setItem(`${key}:backup:${Date.now()}`, saved);
    localStorage.removeItem(key); window.location.reload();
  }

  // Brands Portfolio Management (Multi-Brand Distributor Engine)
  public getBrands(status?: 'ACTIVE' | 'ALL'): Brand[] {
    const seen = new Set<string>();
    const unique = this.brands.filter((b) => {
      const code = (b.code || '').trim().toUpperCase();
      if (!code || seen.has(code)) return false;
      seen.add(code);
      return true;
    });
    if (status === 'ACTIVE') {
      return unique.filter(
        (b) => b.status === 'ACTIVE' && b.isActive !== false && (b as any).is_active !== false
      );
    }
    return unique;
  }

  public replaceBrands(brands: Brand[]): void {
    this.brands = brands.map((brand) => ({ ...brand }));
    this.persistState();
  }

  public addBrand(brand: Brand): Brand {
    const normCode = (brand.code || '').trim().toUpperCase();
    const existingIndex = this.brands.findIndex(
      (b) => b.id === brand.id || (b.code || '').trim().toUpperCase() === normCode
    );
    if (existingIndex >= 0) {
      this.brands[existingIndex] = { ...this.brands[existingIndex], ...brand };
    } else {
      this.brands.push(brand);
    }
    this.persistState();
    return brand;
  }

  public updateBrand(brandId: string, updates: Partial<Brand>): Brand | undefined {
    const brand = this.brands.find((b) => b.id === brandId);
    if (brand) {
      Object.assign(brand, updates);
      this.persistState();
    }
    return brand;
  }

  public deleteBrand(brandId: string) {
    this.brands = this.brands.filter((b) => b.id !== brandId && b.code !== brandId);
    this.persistState();
  }

  // Active Brand & Calendar Modes
  public getActiveBrandFilter(): BrandCode {
    return this.activeBrandFilter;
  }

  public setActiveBrandFilter(brand: BrandCode, subBrandId = '') {
    this.activeBrandFilter = brand;
    this.activeSubBrandFilter = brand && brand !== 'ALL' ? subBrandId : '';
    this.persistState();
  }

  public getActiveSubBrandFilter(): string {
    return this.activeBrandFilter && this.activeBrandFilter !== 'ALL' ? this.activeSubBrandFilter : '';
  }

  /** Does a product (or a combo, through its parts) belong to the active sub-brand? True when no sub-brand is chosen. */
  private inActiveSubBrand(productId: string, stamped?: string): boolean {
    const sub = this.getActiveSubBrandFilter();
    if (!sub) return true;
    if (stamped) return stamped === sub;
    const product = this.products.find((p) => p.id === productId);
    if (product) return product.subBrandId === sub;
    const combo = this.combos.find((c) => c.id === productId);
    return !!combo && combo.items.some((item) => this.products.find((p) => p.id === item.productId)?.subBrandId === sub);
  }

  public getCalendarMode(): 'BS' | 'AD' {
    return this.calendarMode;
  }

  public setCalendarMode(mode: 'BS' | 'AD') {
    this.calendarMode = mode;
    this.persistState();
  }

  // Sales Officer Online/Offline Duty Management
  public setOfficerDutyStatus(officerId: string, status: DutyStatus) {
    const user = this.users.find((u) => u.id === officerId);
    if (user) {
      user.dutyStatus = status;
      if (this.currentUser.id === officerId) {
        this.currentUser.dutyStatus = status;
      }
    }

    const staff = this.staffLiveLocations.find((s) => s.officerId === officerId);
    if (staff) {
      staff.dutyStatus = status;
      staff.isOnline = status === 'ONLINE' || status === 'IN_FIELD' || status === 'ON_BREAK';
      if (status === 'OFFLINE') {
        staff.status = 'DAY_ENDED';
      } else if (status === 'ON_BREAK') {
        staff.status = 'IDLE';
      } else if (status === 'IN_FIELD') {
        staff.status = 'AT_STORE';
      }
    }

    if (!this.server && this.activeUserId) syncManager.enqueue('DUTY_STATUS', { officerId, status });
    this.persistState();
  }

  public getOfficerDutyStatus(officerId: string): DutyStatus {
    const user = this.users.find((u) => u.id === officerId);
    // Leave comes from the leave register: on leave today means on leave, whatever was last switched.
    if (this.leaveOn(officerId)) return 'ON_LEAVE';
    if (user?.dutyStatus === 'ON_LEAVE') return 'OFFLINE';
    return user?.dutyStatus || 'OFFLINE';
  }

  // Staff leave
  public getStaffLeaves(): StaffLeave[] {
    return [...this.staffLeaves].filter((l) => !l.cancelledAt).sort((a, b) => a.fromAd.localeCompare(b.fromAd) || a.officerName.localeCompare(b.officerName));
  }

  /** The leave covering this person on this day (today by default), if any. */
  public leaveOn(officerId: string, dateAd: string = getTodayAd()): StaffLeave | undefined {
    return this.staffLeaves.find((l) => !l.cancelledAt && l.officerId === officerId && l.fromAd <= dateAd && l.toAd >= dateAd);
  }

  /**
   * Put someone on leave. Their stops and open jobs on those days go to the person covering (if chosen);
   * their standing weekly stops are covered the same way while the leave lasts.
   */
  public addStaffLeave(input: { officerId: string; fromAd: string; toAd: string; reason: string; coveringOfficerId?: string; note?: string }): { leave: StaffLeave; movedStops: number; movedTasks: number } {
    const officer = this.users.find((u) => u.id === input.officerId);
    if (!officer) throw new Error('Choose who is going on leave.');
    if (!input.fromAd || !input.toAd || input.toAd < input.fromAd) throw new Error('The last day of leave must be on or after the first day.');
    if (input.coveringOfficerId === input.officerId) throw new Error('Someone else has to cover the leave.');
    const overlap = this.staffLeaves.find((l) => !l.cancelledAt && l.officerId === input.officerId && l.fromAd <= input.toAd && l.toAd >= input.fromAd);
    if (overlap) throw new Error(`${officer.fullName} is already on leave from ${overlap.fromAd} to ${overlap.toAd}. Change or cancel that leave instead.`);
    const cover = input.coveringOfficerId ? this.users.find((u) => u.id === input.coveringOfficerId) : undefined;
    const leave: StaffLeave = {
      id: this.generateId('leave'), officerId: officer.id, officerName: officer.fullName, fromAd: input.fromAd, toAd: input.toAd, reason: input.reason || 'Leave',
      ...(cover ? { coveringOfficerId: cover.id, coveringOfficerName: cover.fullName } : {}), ...(input.note?.trim() ? { note: input.note.trim().slice(0, 300) } : {}),
      createdBy: this.currentUser.fullName, createdAt: new Date().toISOString(),
    };
    this.staffLeaves.push(leave);
    let movedStops = 0;
    let movedTasks = 0;
    if (cover) {
      for (const beat of this.beatItems) {
        if (beat.officerId !== officer.id || beat.status !== 'PENDING' || beat.checkedInAt || beat.dateAd < leave.fromAd || beat.dateAd > leave.toAd) continue;
        beat.officerId = cover.id;
        beat.managerNotes = `${beat.managerNotes ? `${beat.managerNotes} · ` : ''}Covering for ${officer.fullName} (${leave.reason})`;
        movedStops++;
      }
      for (const task of this.tasks) {
        if (task.assignedTo !== officer.id || task.status === 'COMPLETED' || !task.dueDateAd || task.dueDateAd < leave.fromAd || task.dueDateAd > leave.toAd) continue;
        task.assignedTo = cover.id; task.assignedToName = cover.fullName;
        task.description = `${task.description ? `${task.description} ` : ''}[Covering for ${officer.fullName}: ${leave.reason}]`;
        movedTasks++;
      }
      for (const dispatch of this.dispatches) {
        if (dispatch.riderId !== officer.id || !['PACKED', 'DISPATCHED'].includes(dispatchStatus(dispatch))) continue;
        dispatch.riderId = cover.id; dispatch.riderName = cover.fullName;
      }
    }
    this.logActivity('STAFF_LEAVE_REASSIGNED', 'USER', officer.id, { fromAd: leave.fromAd, toAd: leave.toAd, covering: cover?.fullName, movedStops, movedTasks });
    this.persistState();
    return { leave, movedStops, movedTasks };
  }

  /** Call off a leave (or end it early): from tomorrow, or from its start if it has not begun. */
  public cancelStaffLeave(id: string): void {
    const leave = this.staffLeaves.find((l) => l.id === id);
    if (!leave) return;
    const today = getTodayAd();
    if (leave.fromAd > today) leave.cancelledAt = new Date().toISOString();
    else if (leave.toAd >= today) leave.toAd = today;
    this.persistState();
  }

  // ── Attendance ──────────────────────────────────────────────────

  public getOfficeLocation(): OfficeLocation | null { return this.officeLocation; }
  /** Where the office is. Staff clocking in inside this circle are recorded "at office". */
  public setOfficeLocation(loc: OfficeLocation): OfficeLocation {
    const office = validateOfficeLocation(loc);
    if (!office) throw new Error('Enter a valid latitude and longitude for the office.');
    this.officeLocation = office;
    this.persistState();
    return office;
  }
  /** Metres between a position and the office (null when no office is set). */
  public distanceFromOffice(lat?: number, lng?: number): number | null { return distanceFromOffice(this.officeLocation, lat, lng); }

  public getAttendanceRecords(): AttendanceRecord[] { return [...this.attendanceRecords]; }
  /** Today's (Nepal date) clock-in for someone, if they have one. */
  public attendanceToday(officerId: string): AttendanceRecord | undefined {
    return this.attendanceRecords.find((r) => r.id === attendanceId(officerId, nepalClock().dateAd));
  }

  /** The signed-in person clocks in. One record per day; late minutes and "at office" follow from the time and position. */
  public clockIn(input: { lat?: number; lng?: number; note?: string } = {}): AttendanceRecord {
    const officer = this.currentUser;
    if (!officer.id) throw new Error('Sign in to clock in.');
    const now = new Date();
    const { dateAd } = nepalClock(now);
    const id = attendanceId(officer.id, dateAd);
    const existing = this.attendanceRecords.find((r) => r.id === id);
    if (existing) throw new Error(existing.clockOutAt ? 'You have already clocked out for today.' : 'You are already clocked in today.');
    const hasPosition = Number.isFinite(input.lat) && Number.isFinite(input.lng);
    const record: AttendanceRecord = {
      id, officerId: officer.id, officerName: officer.fullName, dateAd, clockInAt: now.toISOString(),
      ...(hasPosition ? { clockInLat: input.lat, clockInLng: input.lng } : {}),
      clockInAtOffice: atOffice(this.officeLocation, input.lat, input.lng),
      delayMinutes: delayMinutes(this.workHours, now),
      ...(input.note?.trim() ? { note: input.note.trim().slice(0, 300) } : {}),
    };
    this.attendanceRecords.push(record);
    this.persistState();
    return record;
  }

  /** The signed-in person clocks out of today's open clock-in. */
  public clockOut(input: { lat?: number; lng?: number } = {}): AttendanceRecord {
    const officer = this.currentUser;
    const now = new Date();
    const record = this.attendanceToday(officer.id);
    if (!record) throw new Error('You have not clocked in today.');
    if (record.clockOutAt) throw new Error('You have already clocked out for today.');
    const hasPosition = Number.isFinite(input.lat) && Number.isFinite(input.lng);
    record.clockOutAt = now.toISOString();
    if (hasPosition) { record.clockOutLat = input.lat; record.clockOutLng = input.lng; }
    record.clockOutAtOffice = atOffice(this.officeLocation, input.lat, input.lng);
    record.workedMinutes = workedMinutes(record.clockInAt, record.clockOutAt);
    this.persistState();
    return record;
  }

  /** Every day of a month for one person (present, late, leave, absent, off) with the monthly totals. */
  public getMonthAttendance(monthAd: string, officerId: string) {
    return buildMonth({ monthAd, officerId, records: this.attendanceRecords, leaves: this.staffLeaves, hours: this.workHours, holidayDates: this.getHolidayDates(), todayAd: nepalClock().dateAd });
  }

  // Users, Staff Onboarding & Roles
  public getUsers(): User[] {
    return this.users;
  }

  /** Named teams the signed-in person can filter by (only teams with someone they can see in them). */
  public getTeams(): { id: string; name: string; color: string }[] {
    const present = new Set(this.users.flatMap((user) => user.teamIds || []));
    return this.teamList.filter((team) => present.has(team.id)).sort((a, b) => a.name.localeCompare(b.name));
  }

  public replaceUsers(users: User[]): void {
    this.users = JSON.parse(JSON.stringify(users));
    this.writeCache();
  }

  public getUserById(id: string): User | undefined {
    return this.users.find((u) => u.id === id);
  }

  public createUser(user: Omit<User, 'id'>): User {
    return this.addNewUser(user);
  }

  public addNewUser(user: Omit<User, 'id'> & { id?: string }): User {
    const newUser: User = {
      ...user,
      id: user.id || `user_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      active: user.active !== false,
    };
    this.users.push(newUser);
    this.logActivity('CREATED_STAFF_ACCOUNT', 'USER', newUser.id, {
      name: newUser.fullName,
      role: newUser.role,
      territory: newUser.territory,
    });
    this.persistState();
    return newUser;
  }

  public updateUserPermissions(userId: string, permissions: UserPermissions) {
    const user = this.users.find((u) => u.id === userId);
    if (user) {
      user.permissions = permissions;
      this.persistState();
    }
  }

  public updateUser(userId: string, updates: Partial<User>): User | undefined {
    const user = this.users.find((u) => u.id === userId);
    if (!user) return undefined;
    Object.assign(user, updates);
    if (this.currentUser.id === userId) {
      Object.assign(this.currentUser, updates);
      if (!this.server && typeof window !== 'undefined') {
        const now = Date.now();
        const { password: _p, ...safeUser } = this.currentUser;
        const sessionData = {
          user: safeUser,
          createdAt: now,
          expiresAt: nextSessionEnd(now),
          sessionId: `sess_${now}_${Math.random().toString(36).slice(2, 9)}`,
        };
        localStorage.setItem('bb_auth_user_session_v3', JSON.stringify(sessionData));
      }
    }
    this.persistState();
    return user;
  }

  public deleteUser(userId: string): boolean {
    const idx = this.users.findIndex((u) => u.id === userId);
    if (idx !== -1) {
      this.users.splice(idx, 1);
      this.persistState();
      return true;
    }
    return false;
  }

  public getCurrentUser(): User {
    if (!this.server && typeof window !== 'undefined') {
      try {
        const stored = localStorage.getItem('bb_auth_user_session_v3');
        if (stored) {
          const parsed = JSON.parse(stored);
          const userId = parsed?.user?.id || parsed?.id;
          if (userId) {
            const found = this.users.find((u) => u.id === userId);
            if (found) {
              this.currentUser = found;
              return found;
            }
            if (parsed.user && parsed.user.id) {
              this.currentUser = parsed.user as User;
              return parsed.user as User;
            }
            if (parsed.id) {
              this.currentUser = parsed as User;
              return parsed as User;
            }
          }
        }
      } catch {
        // ignore
      }
    }
    return this.currentUser;
  }

  public setCurrentUser(userId: string) {
    const session = this.server ? null : this.readSessionUser();
    const user = session?.id === userId ? session : this.users.find((entry) => entry.id === userId);
    if (user) {
      if (!this.server) this.setSessionUser(user); else this.currentUser = user;
      this.persistState();
    }
  }

  // Products & Combos Master

  public getProducts(brandCode?: BrandCode): Product[] {
    const user = this.getCurrentUser();
    let list = this.products;
    if (!user.is_super_admin && !user.isSuperAdmin && user.assignedBrands && user.assignedBrands.length > 0 && !user.assignedBrands.includes('ALL')) {
      list = list.filter((p) => user.assignedBrands!.includes(p.brandCode));
    }
    const brand = brandCode || this.activeBrandFilter;
    if (brand && brand !== 'ALL') {
      list = list.filter((p) => p.brandCode === brand);
    }
    if (!brandCode && this.getActiveSubBrandFilter()) list = list.filter((p) => this.inActiveSubBrand(p.id));
    return list;
  }

  public getProductById(id: string): Product | undefined {
    return this.products.find((p) => p.id === id);
  }

  public getProductByNameOrId(idOrName: string): Product | undefined {
    if (!idOrName) return undefined;
    const clean = decodeURIComponent(idOrName).trim().toLowerCase();
    return this.products.find(
      (p) => p.id.toLowerCase() === clean || p.name.toLowerCase() === clean || p.sku.toLowerCase() === clean
    );
  }

  public addProduct(product: Omit<Product, 'id'>): Product {
    const newProduct: Product = {
      ...product,
      id: this.generateId(`prod_${product.brandCode.toLowerCase()}`),
      active: product.active ?? true,
    };
    this.products.unshift(newProduct);
    this.logActivity('CREATED_PRODUCT', 'PRODUCT', newProduct.id, {
      name: newProduct.name,
      sku: newProduct.sku,
      brand: newProduct.brandCode,
    });
    this.persistState();
    return newProduct;
  }

  public updateProduct(id: string, updates: Partial<Product>): Product | null {
    const idx = this.products.findIndex((p) => p.id === id);
    if (idx === -1) return null;
    this.products[idx] = { ...this.products[idx], ...updates };
    this.persistState();
    return this.products[idx];
  }

  public deleteProduct(id: string): boolean {
    const prevLen = this.products.length;
    this.products = this.products.filter((p) => p.id !== id);
    if (this.products.length !== prevLen) {
      this.persistState();
      return true;
    }
    return false;
  }

  public getCombos(brandCode?: BrandCode): Combo[] {
    const user = this.getCurrentUser();
    let list = this.combos;
    if (!user.is_super_admin && !user.isSuperAdmin && user.assignedBrands && user.assignedBrands.length > 0 && !user.assignedBrands.includes('ALL')) {
      list = list.filter((c) => user.assignedBrands!.includes(c.brandCode));
    }
    const brand = brandCode || this.activeBrandFilter;
    if (brand && brand !== 'ALL') {
      list = list.filter((c) => c.brandCode === brand);
    }
    if (!brandCode && this.getActiveSubBrandFilter()) list = list.filter((c) => this.inActiveSubBrand(c.id));
    return list;
  }

  public addCombo(combo: Omit<Combo, 'id' | 'createdAt'>): Combo {
    const newCombo: Combo = {
      ...combo,
      id: this.generateId('combo'),
      createdAt: new Date().toISOString(),
      active: combo.active ?? true,
    };
    this.combos.unshift(newCombo);
    this.logActivity('CREATED_COMBO', 'COMBO', newCombo.id, {
      name: newCombo.name,
      sku: newCombo.sku,
      price: newCombo.comboPrice,
    });
    this.persistState();
    return newCombo;
  }

  public updateCombo(id: string, updates: Partial<Combo>): Combo | null {
    const idx = this.combos.findIndex((c) => c.id === id);
    if (idx === -1) return null;
    this.combos[idx] = { ...this.combos[idx], ...updates };
    this.persistState();
    return this.combos[idx];
  }

  public deleteCombo(id: string): boolean {
    const prevLen = this.combos.length;
    this.combos = this.combos.filter((c) => c.id !== id);
    if (this.combos.length !== prevLen) {
      this.persistState();
      return true;
    }
    return false;
  }

  // Secondary Orders (Bizom / BeatRoute secondary order booking)
  public getSecondaryOrders(filter?: { officerId?: string; storeId?: string; allBrands?: boolean }): SecondaryOrder[] {
    const user = this.getCurrentUser();
    let result = this.secondaryOrders;
    if (!user.is_super_admin && !user.isSuperAdmin && user.assignedBrands && user.assignedBrands.length > 0 && !user.assignedBrands.includes('ALL')) {
      result = result.filter((o) => {
        return o.items.some((item) => {
          const prod = this.products.find((p) => p.id === item.productId || p.name === item.productName);
          return prod ? user.assignedBrands!.includes(prod.brandCode) : true;
        });
      });
    }
    // The header's brand (and sub-brand) choice applies to store orders too: keep orders with a line in it.
    if (!filter?.allBrands && this.activeBrandFilter && this.activeBrandFilter !== 'ALL') {
      const brand = this.activeBrandFilter;
      result = result.filter((o) => o.items.some((item) => (item.brandCode || this.products.find((p) => p.id === item.productId)?.brandCode) === brand
        && this.inActiveSubBrand(item.productId, item.subBrandId)));
    }
    if (filter?.officerId) {
      result = result.filter((o) => o.officerId === filter.officerId);
    }
    if (filter?.storeId) {
      result = result.filter((o) => o.entityId === filter.storeId);
    }
    return result;
  }

  public createSecondaryOrder(
    order: Omit<SecondaryOrder, 'id' | 'orderNumber' | 'createdAt'>
  ): SecondaryOrder {
    // The server replaces this with the next SO number when it saves the order.
    const orderNumber = pendingDocumentId();
    const newOrder: SecondaryOrder = {
      ...order,
      id: this.generateId('sec_ord'),
      orderNumber,
      createdAt: new Date().toISOString(),
    };
    this.secondaryOrders.unshift(newOrder);

    // If order entity is retailer or branch, update outstanding balance
    if (order.entityType === 'RETAILER') {
      const ret = this.retailers.find((r) => r.id === order.entityId);
      if (ret) {
        ret.outstandingBalance = (ret.outstandingBalance || 0) + order.totalAmount;
      }
    } else if (order.entityType === 'BRANCH') {
      const br = this.branches.find((b) => b.id === order.entityId);
      if (br) {
        br.outstandingBalance = (br.outstandingBalance || 0) + order.totalAmount;
      }
    }

    this.logActivity('BOOKED_SECONDARY_ORDER', 'SECONDARY_ORDER', newOrder.id, {
      orderNumber: newOrder.orderNumber,
      store: newOrder.storeName,
      totalAmount: newOrder.totalAmount,
      units: newOrder.totalUnits,
    });
    this.persistState();
    return newOrder;
  }

  public updateSecondaryOrderStatus(id: string, status: SecondaryOrder['status']): SecondaryOrder | null {
    const order = this.secondaryOrders.find((o) => o.id === id);
    if (!order) return null;
    order.status = status;
    this.persistState();
    return order;
  }

  // Facing Audits (Shelf presence vs competitors)
  public getFacingAudits(storeId?: string): FacingAudit[] {
    if (storeId) {
      return this.facingAudits.filter((a) => a.storeId === storeId);
    }
    return this.facingAudits;
  }

  public recordFacingAudit(audit: Omit<FacingAudit, 'id' | 'createdAt'>): FacingAudit {
    const newAudit: FacingAudit = {
      ...audit,
      id: this.generateId('fa'),
      createdAt: new Date().toISOString(),
    };
    this.facingAudits.unshift(newAudit);
    this.logActivity('AUDITED_FACINGS', 'FACING_AUDIT', newAudit.id, {
      store: newAudit.storeName,
      ownSharePct: newAudit.ownSharePct,
    });
    this.persistState();
    return newAudit;
  }

  // Stores & Hierarchy with Multi-Contact Support
  public getDistributors(): Distributor[] {
    return this.distributors;
  }

  public addDistributor(
    dist: Omit<Distributor, 'id' | 'contacts'> & { contacts?: VendorContact[] }
  ): Distributor {
    const newDist: Distributor = cleanStorePhones({
      ...dist,
      id: this.generateId('dist'),
      contacts: dist.contacts || [],
    });
    this.distributors.unshift(newDist);
    this.logActivity('CREATED_DISTRIBUTOR', 'DISTRIBUTOR', newDist.id, { name: newDist.name });
    this.persistState();
    return newDist;
  }

  public getBranches(distributorId?: string): Branch[] {
    if (distributorId) {
      return this.branches.filter((b) => b.distributorId === distributorId);
    }
    return this.branches;
  }

  public addBranch(
    branch: Omit<Branch, 'id' | 'contacts'> & { contacts?: VendorContact[] }
  ): Branch {
    const newBranch: Branch = cleanStorePhones({
      ...branch,
      id: this.generateId('br'),
      contacts: branch.contacts || [],
    });
    this.branches.unshift(newBranch);
    this.logActivity('CREATED_BRANCH', 'BRANCH', newBranch.id, { name: newBranch.name });
    this.persistState();
    return newBranch;
  }

  public getRetailers(): Retailer[] {
    return this.retailers;
  }

  public addRetailer(
    ret: Omit<Retailer, 'id' | 'contacts'> & { contacts?: VendorContact[] }
  ): Retailer {
    const newRetailer: Retailer = cleanStorePhones({
      ...ret,
      id: this.generateId('ret'),
      contacts: ret.contacts || [],
    });
    this.retailers.unshift(newRetailer);

    // Also add to today's beat if assigned to current officer
    if (this.currentUser.id === newRetailer.assignedOfficerId) {
      this.beatItems.push({
        id: this.generateId('beat'),
        officerId: newRetailer.assignedOfficerId,
        dateAd: new Date().toISOString().split('T')[0],
        dateBs: getTodayBs(),
        sequence: this.beatItems.length + 1,
        entityType: 'RETAILER',
        entityId: newRetailer.id,
        storeName: newRetailer.name,
        storeType: newRetailer.type,
        address: newRetailer.address,
        lat: newRetailer.lat,
        lng: newRetailer.lng,
        contactName: newRetailer.contactName,
        contactPhone: newRetailer.contactPhone,
        contacts: newRetailer.contacts,
        lastVisitDaysAgo: 0,
        pendingTasks: ['Initial Store Onboarding'],
        status: 'PENDING',
      });
    }

    this.logActivity('CREATED_RETAILER', 'RETAILER', newRetailer.id, { name: newRetailer.name });
    this.persistState();
    return newRetailer;
  }

  public updateRetailer(id: string, updates: Partial<Retailer>): Retailer | null {
    const idx = this.retailers.findIndex((r) => r.id === id);
    if (idx === -1) return null;
    this.retailers[idx] = cleanStorePhones({ ...this.retailers[idx], ...updates });
    this.persistState();
    return this.retailers[idx];
  }

  public deleteRetailer(id: string): boolean {
    const prev = this.retailers.length;
    this.retailers = this.retailers.filter((r) => r.id !== id);
    if (this.retailers.length !== prev) {
      this.beatItems = this.beatItems.filter((b) => b.entityId !== id);
      this.persistState();
      return true;
    }
    return false;
  }

  public updateDistributor(id: string, updates: Partial<Distributor>): Distributor | null {
    const idx = this.distributors.findIndex((d) => d.id === id);
    if (idx === -1) return null;
    this.distributors[idx] = cleanStorePhones({ ...this.distributors[idx], ...updates });
    this.persistState();
    return this.distributors[idx];
  }

  public deleteDistributor(id: string): boolean {
    const prev = this.distributors.length;
    this.distributors = this.distributors.filter((d) => d.id !== id);
    if (this.distributors.length !== prev) {
      this.branches = this.branches.filter((b) => b.distributorId !== id);
      this.persistState();
      return true;
    }
    return false;
  }

  public updateBranch(id: string, updates: Partial<Branch>): Branch | null {
    const idx = this.branches.findIndex((b) => b.id === id);
    if (idx === -1) return null;
    this.branches[idx] = cleanStorePhones({ ...this.branches[idx], ...updates });
    this.persistState();
    return this.branches[idx];
  }

  /**
   * Set or clear a store's pinned location after it was created. Pending beat stops for the store
   * pick up the new pin, so check-in measures against it from now on.
   */
  public setStoreLocation(type: 'RETAILER' | 'BRANCH' | 'DISTRIBUTOR', id: string, location: { lat: number; lng: number } | null): void {
    if (location && !validGpsCoordinates(location.lat, location.lng)) throw new Error('Enter a real latitude (−90 to 90) and longitude (−180 to 180).');
    const pin = location ? { lat: Math.round(location.lat * 1e7) / 1e7, lng: Math.round(location.lng * 1e7) / 1e7 } : null;
    const store: { lat?: number; lng?: number } | undefined = type === 'RETAILER' ? this.retailers.find((r) => r.id === id) : type === 'BRANCH' ? this.branches.find((b) => b.id === id) : this.distributors.find((d) => d.id === id);
    if (!store) throw new Error('This store no longer exists.');
    // (0, 0) is how a store without a pin is saved.
    store.lat = pin ? pin.lat : 0; store.lng = pin ? pin.lng : 0;
    for (const beat of this.beatItems) {
      if (beat.entityId !== id || beat.status !== 'PENDING') continue;
      if (pin) { beat.lat = pin.lat; beat.lng = pin.lng; } else { delete beat.lat; delete beat.lng; }
    }
    this.logActivity('SETTING_CHANGED', 'STORE', id, { action: pin ? 'STORE_LOCATION_SET' : 'STORE_LOCATION_CLEARED' });
    this.persistState();
  }

  /**
   * Set the brands a store is given. For an MT chain, `outlets: true` gives every outlet the same
   * brands; otherwise outlets keep their own lists.
   */
  public setStoreBrands(type: 'RETAILER' | 'BRANCH' | 'DISTRIBUTOR', id: string, codes: string[], options: { outlets?: boolean } = {}): string[] {
    const list = cleanBrandList(codes, this.getBrands('ALL').map((brand) => brand.code)) as BrandCode[];
    if (type === 'RETAILER') {
      const store = this.retailers.find((r) => r.id === id);
      if (!store) throw new Error('This store no longer exists.');
      store.brandsStocked = list;
    } else if (type === 'BRANCH') {
      const store = this.branches.find((b) => b.id === id);
      if (!store) throw new Error('This outlet no longer exists.');
      store.brandsAvailable = list;
    } else {
      const store = this.distributors.find((d) => d.id === id);
      if (!store) throw new Error('This account no longer exists.');
      store.brandsCarried = list;
      if (options.outlets) for (const branch of this.branches) if (branch.distributorId === id) branch.brandsAvailable = [...list];
    }
    this.logActivity('SETTING_CHANGED', 'STORE', id, { action: 'STORE_BRANDS_SET', brands: list.join(', ') });
    this.persistState();
    return list;
  }

  public getUnifiedStoreById(idOrName: string) {
    if (!idOrName) return null;
    const clean = decodeURIComponent(idOrName).trim().toLowerCase();

    // 1. Check branch
    const branch = this.branches.find(
      (b) => b.id.toLowerCase() === clean || b.name.toLowerCase() === clean
    );
    if (branch) {
      const dist = this.distributors.find((d) => d.id === branch.distributorId);
      return {
        id: branch.id,
        name: branch.name,
        type: 'BRANCH' as const,
        subType: `MT outlet of ${dist?.name || 'a chain'}`,
        address: branch.address,
        area: branch.address,
        distributorId: branch.distributorId,
        distributorName: dist?.name || '',
        contacts: branch.contacts || [],
        primaryContactName: branch.contactName || branch.contacts?.[0]?.name || '',
        primaryContactPhone: branch.contactPhone || branch.contacts?.[0]?.phone || '',
        creditLimit: branch.creditLimit || 0,
        creditPeriodDays: Number(/(\d+)/.exec(branch.creditTerms || dist?.creditTerms || '')?.[1] || 0),
        paymentTerms: branch.creditTerms || dist?.creditTerms,
        outstandingBalance: branch.outstandingBalance || 0,
        coordinates: pinnedLocation(branch.lat, branch.lng) ? { lat: branch.lat, lng: branch.lng } : undefined,
        assignedOfficerId: branch.assignedOfficerId || '',
        assignedOfficerName: branch.assignedOfficerName || '',
        defaultMargins: branch.defaultMargins || dist?.defaultMargins,
        brandCodes: (branch.brandsAvailable || []) as string[],
      };
    }

    // 2. Check retailer
    const retailer = this.retailers.find(
      (r) => r.id.toLowerCase() === clean || r.name.toLowerCase() === clean
    );
    if (retailer) {
      return {
        id: retailer.id,
        name: retailer.name,
        type: 'RETAILER' as const,
        subType: retailer.storeType === 'SAMT' ? 'SAMT' : 'Retail store',
        distributorId: retailer.distributorId,
        distributorName: retailer.distributorName || '',
        address: retailer.address,
        area: retailer.area,
        contacts: retailer.contacts || [],
        primaryContactName: retailer.contactName || retailer.contacts?.[0]?.name || '',
        primaryContactPhone: retailer.contactPhone || retailer.contacts?.[0]?.phone || '',
        creditLimit: retailer.creditLimit || 0,
        creditPeriodDays: Number(/(\d+)/.exec(retailer.creditTerms || '')?.[1] || 0) || (retailer as any).creditDays || (retailer as any).creditPeriodDays || 0,
        paymentTerms: retailer.creditTerms,
        outstandingBalance: retailer.outstandingBalance || 0,
        coordinates: pinnedLocation(retailer.lat, retailer.lng) ? { lat: retailer.lat, lng: retailer.lng } : undefined,
        assignedOfficerId: retailer.assignedOfficerId || '',
        assignedOfficerName: retailer.assignedOfficerName || '',
        defaultMargins: retailer.defaultMargins,
        brandCodes: (retailer.brandsStocked || []) as string[],
      };
    }

    // 3. Check distributor
    const distributor = this.distributors.find(
      (d) => d.id.toLowerCase() === clean || d.name.toLowerCase() === clean
    );
    if (distributor) {
      return {
        id: distributor.id,
        name: distributor.name,
        type: 'DISTRIBUTOR' as const,
        subType: (distributor.storeType === 'CHAIN_STORE' || distributor.type === 'Retail Chain' || distributor.type === 'Pharmacy Chain') ? 'MT chain' : 'Distributor',
        distributorId: distributor.parentDistributorId,
        distributorName: distributor.parentDistributorName || '',
        address: distributor.address || distributor.city,
        area: distributor.city,
        contacts: distributor.contacts || [],
        primaryContactName: distributor.contactName || distributor.contacts?.[0]?.name || '',
        primaryContactPhone: distributor.contactPhone || distributor.contacts?.[0]?.phone || '',
        creditLimit: distributor.creditLimit || 0,
        creditPeriodDays: Number(/(\d+)/.exec(distributor.creditTerms || '')?.[1] || 0),
        paymentTerms: distributor.creditTerms,
        outstandingBalance: 0,
        coordinates: pinnedLocation(distributor.lat, distributor.lng) ? { lat: distributor.lat, lng: distributor.lng as number } : undefined,
        assignedOfficerId: '',
        assignedOfficerName: '',
        defaultMargins: distributor.defaultMargins,
        brandCodes: (distributor.brandsCarried || []) as string[],
      };
    }

    // Unknown store: say so rather than inventing one.
    return null;
  }

  // Section 2: Unified Stores Access
  public getStoresUnified() {
    const list: {
      id: string;
      name: string;
      storeType: StoreType;
      category?: string;
      city: string;
      area?: string;
      address: string;
      lat?: number;
      lng?: number;
      brandsStocked: BrandCode[];
      defaultMargins?: DefaultMargins;
      vatRegistered?: boolean;
      assignedOfficerId?: string;
      parentDistributorId?: string;
      parentDistributorName?: string;
      healthScore?: number;
      isActive?: boolean;
      contacts: VendorContact[];
      hasBranches?: boolean;
      branchesCount?: number;
      paymentTerms?: string;
    }[] = [];

    // Distributors & Chains
    this.distributors.forEach((d) => {
      const branches = this.branches.filter((b) => b.distributorId === d.id);
      const isChain = d.type === 'Retail Chain' || d.type === 'Pharmacy Chain';
      list.push({
        id: d.id,
        name: d.name,
        storeType: (d.storeType || (isChain ? 'CHAIN_STORE' : 'DISTRIBUTOR')) as StoreType,
        category: d.type,
        city: d.city,
        area: d.city,
        address: d.address || `${d.city}, Nepal`,
        lat: d.lat,
        lng: d.lng,
        brandsStocked: d.brandsCarried,
        defaultMargins: d.defaultMargins,
        vatRegistered: d.vatRegistered ?? true,
        contacts: d.contacts || [],
        hasBranches: branches.length > 0,
        branchesCount: branches.length,
        paymentTerms: d.creditTerms,
        healthScore: d.healthScore ?? this.getStoreHealthScore(d.id).overall,
        isActive: true,
      });
    });

    // Standalone Retailers
    this.retailers.forEach((r) => {
      list.push({
        id: r.id,
        name: r.name,
        storeType: (r.storeType || 'STANDALONE_RETAILER') as StoreType,
        category: r.category || r.type,
        city: r.city,
        area: r.area,
        address: r.address,
        lat: r.lat,
        lng: r.lng,
        brandsStocked: r.brandsStocked,
        defaultMargins: r.defaultMargins,
        vatRegistered: r.vatRegistered ?? false,
        assignedOfficerId: r.assignedOfficerId,
        parentDistributorId: r.distributorId,
        parentDistributorName: r.distributorName,
        contacts: r.contacts || [],
        hasBranches: false,
        branchesCount: 0,
        paymentTerms: r.creditTerms,
        healthScore: r.healthScore ?? this.getStoreHealthScore(r.id).overall,
        isActive: true,
      });
    });

    return list;
  }

  public calculateDistance(lat1: number, lon1: number, lat2: number, lon2: number): number {
    const R = 6371e3; // metres
    const φ1 = (lat1 * Math.PI) / 180;
    const φ2 = (lat2 * Math.PI) / 180;
    const Δφ = ((lat2 - lat1) * Math.PI) / 180;
    const Δλ = ((lon2 - lon1) * Math.PI) / 180;
    const a =
      Math.sin(Δφ / 2) * Math.sin(Δφ / 2) +
      Math.cos(φ1) * Math.cos(φ2) * Math.sin(Δλ / 2) * Math.sin(Δλ / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return R * c;
  }

  public addVendorContact(
    entityType: 'DISTRIBUTOR' | 'BRANCH' | 'RETAILER',
    entityId: string,
    contact: Omit<VendorContact, 'id'>
  ): VendorContact {
    const newContact: VendorContact = {
      ...contact,
      phone: cleanContactPhone(contact.phone),
      ...(contact.alternatePhone ? { alternatePhone: cleanContactPhone(contact.alternatePhone) } : {}),
      id: this.generateId('cnt'),
      storeId: entityType !== 'BRANCH' ? entityId : undefined,
      branchId: entityType === 'BRANCH' ? entityId : undefined,
      addedById: this.currentUser.id,
    };

    if (entityType === 'DISTRIBUTOR') {
      const dist = this.distributors.find((d) => d.id === entityId);
      if (dist) {
        if (!dist.contacts) dist.contacts = [];
        dist.contacts.push(newContact);
      }
    } else if (entityType === 'BRANCH') {
      const br = this.branches.find((b) => b.id === entityId);
      if (br) {
        if (!br.contacts) br.contacts = [];
        br.contacts.push(newContact);
      }
    } else {
      const ret = this.retailers.find((r) => r.id === entityId);
      if (ret) {
        if (!ret.contacts) ret.contacts = [];
        ret.contacts.push(newContact);
      }
    }

    this.persistState();
    return newContact;
  }

  // Section 3: Contact Management (Primary, Flagging, Approval)
  public setPrimaryContact(
    entityType: 'DISTRIBUTOR' | 'BRANCH' | 'RETAILER',
    entityId: string,
    contactId: string
  ): boolean {
    const getContactsList = (): VendorContact[] | undefined => {
      if (entityType === 'DISTRIBUTOR') return this.distributors.find((d) => d.id === entityId)?.contacts;
      if (entityType === 'BRANCH') return this.branches.find((b) => b.id === entityId)?.contacts;
      return this.retailers.find((r) => r.id === entityId)?.contacts;
    };

    const contacts = getContactsList();
    if (!contacts) return false;

    contacts.forEach((c) => {
      c.isPrimary = c.id === contactId;
    });

    this.persistState();
    return true;
  }

  public flagContactForRemoval(
    entityType: 'DISTRIBUTOR' | 'BRANCH' | 'RETAILER',
    entityId: string,
    contactId: string,
    reason: string,
    flaggedBy?: User
  ): boolean {
    const getContactsList = (): VendorContact[] | undefined => {
      if (entityType === 'DISTRIBUTOR') return this.distributors.find((d) => d.id === entityId)?.contacts;
      if (entityType === 'BRANCH') return this.branches.find((b) => b.id === entityId)?.contacts;
      return this.retailers.find((r) => r.id === entityId)?.contacts;
    };

    const contacts = getContactsList();
    const contact = contacts?.find((c) => c.id === contactId);
    if (!contact) return false;

    contact.isFlaggedForRemoval = true;
    contact.flaggedReason = reason;
    contact.flaggedAt = new Date().toISOString();
    contact.flaggedById = flaggedBy?.id || this.currentUser.id;
    contact.flaggedByName = flaggedBy?.fullName || this.currentUser.fullName;

    this.persistState();
    return true;
  }

  public getPendingContactRemovals(): {
    entityType: 'DISTRIBUTOR' | 'BRANCH' | 'RETAILER';
    entityId: string;
    entityName: string;
    contact: VendorContact;
  }[] {
    const results: {
      entityType: 'DISTRIBUTOR' | 'BRANCH' | 'RETAILER';
      entityId: string;
      entityName: string;
      contact: VendorContact;
    }[] = [];

    this.distributors.forEach((d) => {
      d.contacts?.filter((c) => c.isFlaggedForRemoval).forEach((c) => {
        results.push({ entityType: 'DISTRIBUTOR', entityId: d.id, entityName: d.name, contact: c });
      });
    });

    this.branches.forEach((b) => {
      b.contacts?.filter((c) => c.isFlaggedForRemoval).forEach((c) => {
        results.push({ entityType: 'BRANCH', entityId: b.id, entityName: b.name, contact: c });
      });
    });

    this.retailers.forEach((r) => {
      r.contacts?.filter((c) => c.isFlaggedForRemoval).forEach((c) => {
        results.push({ entityType: 'RETAILER', entityId: r.id, entityName: r.name, contact: c });
      });
    });

    return results;
  }

  public approveContactRemoval(
    entityType: 'DISTRIBUTOR' | 'BRANCH' | 'RETAILER',
    entityId: string,
    contactId: string
  ): boolean {
    if (entityType === 'DISTRIBUTOR') {
      const d = this.distributors.find((x) => x.id === entityId);
      if (d && d.contacts) d.contacts = d.contacts.filter((c) => c.id !== contactId);
    } else if (entityType === 'BRANCH') {
      const b = this.branches.find((x) => x.id === entityId);
      if (b && b.contacts) b.contacts = b.contacts.filter((c) => c.id !== contactId);
    } else {
      const r = this.retailers.find((x) => x.id === entityId);
      if (r && r.contacts) r.contacts = r.contacts.filter((c) => c.id !== contactId);
    }
    this.persistState();
    return true;
  }

  public rejectContactRemoval(
    entityType: 'DISTRIBUTOR' | 'BRANCH' | 'RETAILER',
    entityId: string,
    contactId: string
  ): boolean {
    const getContactsList = (): VendorContact[] | undefined => {
      if (entityType === 'DISTRIBUTOR') return this.distributors.find((d) => d.id === entityId)?.contacts;
      if (entityType === 'BRANCH') return this.branches.find((b) => b.id === entityId)?.contacts;
      return this.retailers.find((r) => r.id === entityId)?.contacts;
    };

    const contacts = getContactsList();
    const contact = contacts?.find((c) => c.id === contactId);
    if (!contact) return false;

    contact.isFlaggedForRemoval = false;
    contact.flaggedReason = undefined;
    contact.flaggedAt = undefined;
    contact.flaggedById = undefined;
    contact.flaggedByName = undefined;

    this.persistState();
    return true;
  }

  public transferContactToBranch(
    sourceEntityType: 'DISTRIBUTOR' | 'BRANCH' | 'RETAILER',
    sourceEntityId: string,
    targetBranchId: string,
    contactId: string
  ): boolean {
    const targetBranch = this.branches.find((b) => b.id === targetBranchId);
    if (!targetBranch) return false;

    let movedContact: VendorContact | null = null;
    if (sourceEntityType === 'DISTRIBUTOR') {
      const d = this.distributors.find((x) => x.id === sourceEntityId);
      if (d && d.contacts) {
        const idx = d.contacts.findIndex((c) => c.id === contactId);
        if (idx !== -1) [movedContact] = d.contacts.splice(idx, 1);
      }
    } else if (sourceEntityType === 'BRANCH') {
      const b = this.branches.find((x) => x.id === sourceEntityId);
      if (b && b.contacts) {
        const idx = b.contacts.findIndex((c) => c.id === contactId);
        if (idx !== -1) [movedContact] = b.contacts.splice(idx, 1);
      }
    } else {
      const r = this.retailers.find((x) => x.id === sourceEntityId);
      if (r && r.contacts) {
        const idx = r.contacts.findIndex((c) => c.id === contactId);
        if (idx !== -1) [movedContact] = r.contacts.splice(idx, 1);
      }
    }

    if (movedContact) {
      movedContact.branchId = targetBranchId;
      movedContact.isFlaggedForRemoval = false;
      movedContact.flaggedReason = undefined;
      if (!targetBranch.contacts) targetBranch.contacts = [];
      targetBranch.contacts.push(movedContact);
      this.persistState();
      return true;
    }
    return false;
  }

  // Section 4: Store Commercial Terms & Margins
  public updateStoreCommercialTerms(
    entityType: 'DISTRIBUTOR' | 'BRANCH' | 'RETAILER',
    entityId: string,
    defaultMargins: DefaultMargins,
    paymentTerms?: string,
    /** null or 0 = no limit; undefined = leave as it is. */
    creditLimit?: number | null
  ): boolean {
    const store: { defaultMargins?: DefaultMargins; creditTerms?: string; creditLimit?: number } | undefined =
      entityType === 'DISTRIBUTOR' ? this.distributors.find((x) => x.id === entityId)
        : entityType === 'BRANCH' ? this.branches.find((x) => x.id === entityId)
        : this.retailers.find((x) => x.id === entityId);
    if (store) {
      store.defaultMargins = defaultMargins;
      if (paymentTerms) store.creditTerms = paymentTerms;
      if (creditLimit !== undefined) { if (creditLimit && creditLimit > 0) store.creditLimit = Math.round(creditLimit); else delete store.creditLimit; }
    }
    this.persistState();
    return true;
  }

  // Section 8: Document Types Configuration
  /** Document types; the starting list until someone changes it. */
  public getDocumentTypes(): DocumentTypeConfig[] {
    if (this.documentTypes.length) return this.documentTypes;
    return DEFAULT_DOCUMENT_TYPES.map((type) => ({ id: lookupId('doctype', type.name), name: type.name, storeBased: type.storeBased, isActive: true }));
  }

  public getOrderOptions(): OrderOptions { return this.orderOptions ? structuredClone(this.orderOptions) : defaultOrderOptions(); }
  public setOrderOptions(options: OrderOptions): void { this.orderOptions = validateOrderOptions(options); this.persistState(); }

  public getAlertRules(): AlertRules { return { ...this.alertRules }; }
  public setAlertRules(rules: AlertRules): void { this.alertRules = validateAlertRules(rules); this.persistState(); }

  /** The first change to document types saves the starting list, so it can be edited like any other. */
  private ensureDocumentTypes() {
    if (this.documentTypes.length) return;
    const now = new Date().toISOString();
    this.documentTypes = DEFAULT_DOCUMENT_TYPES.map((type) => ({ id: lookupId('doctype', type.name), name: type.name, storeBased: type.storeBased, isActive: true, createdAt: now }));
  }

  public addDocumentType(name: string, storeBased = true): DocumentTypeConfig {
    const clean = name.trim().replace(/\s+/g, ' ').slice(0, 60);
    if (!clean) throw new Error('Enter a name for the document type.');
    this.ensureDocumentTypes();
    const clash = this.documentTypes.find((type) => sameName(type.name, clean));
    if (clash) throw new Error(`"${clash.name}" is already a document type.`);
    const newDocType: DocumentTypeConfig = { id: this.generateId('doctype'), name: clean, storeBased, isActive: true, createdAt: new Date().toISOString() };
    this.documentTypes.push(newDocType);
    this.persistState();
    return newDocType;
  }

  public updateDocumentType(id: string, changes: { name?: string; storeBased?: boolean; isActive?: boolean }): DocumentTypeConfig {
    this.ensureDocumentTypes();
    const type = this.documentTypes.find((x) => x.id === id);
    if (!type) throw new Error('This document type no longer exists.');
    if (changes.name !== undefined) {
      const clean = changes.name.trim().replace(/\s+/g, ' ').slice(0, 60);
      if (!clean) throw new Error('Enter a name for the document type.');
      if (this.documentTypes.some((x) => x.id !== id && sameName(x.name, clean))) throw new Error(`"${clean}" is already a document type.`);
      // Documents keep the type name they were filed under; rename them along with the type.
      if (clean !== type.name) for (const doc of this.documents) if (doc.documentTypeId === id || (!doc.documentTypeId && doc.documentType === type.name)) { doc.documentType = clean; doc.documentTypeId = id; }
      type.name = clean;
    }
    if (changes.storeBased !== undefined) type.storeBased = changes.storeBased;
    if (changes.isActive !== undefined) type.isActive = changes.isActive;
    this.persistState();
    return type;
  }

  /** Delete a document type. Documents already filed under it keep its name. */
  public deleteDocumentType(id: string): void {
    this.ensureDocumentTypes();
    const type = this.documentTypes.find((x) => x.id === id);
    if (!type) return;
    this.documentTypes = this.documentTypes.filter((x) => x.id !== id);
    this.logActivity('SETTING_CHANGED', 'SETTINGS', id, { action: 'DOCUMENT_TYPE_DELETED', name: type.name });
    this.persistState();
  }

  /** How many documents are filed under a type. */
  public documentTypeUsage(type: DocumentTypeConfig): number {
    return this.documents.filter((doc) => doc.documentTypeId === type.id || (!doc.documentTypeId && sameName(doc.documentType, type.name))).length;
  }

  public toggleDocumentType(id: string): void {
    this.ensureDocumentTypes();
    const dt = this.documentTypes.find((x) => x.id === id);
    if (dt) this.updateDocumentType(id, { isActive: !dt.isActive });
  }

  // Section 11: Store Categories Configuration
  public getStoreCategories(): StoreCategoryConfig[] {
    return this.storeCategories;
  }

  public addStoreCategory(name: string): StoreCategoryConfig {
    const newCat: StoreCategoryConfig = {
      id: this.generateId('cat'),
      name: name.trim(),
      isActive: true,
      createdAt: new Date().toISOString(),
    };
    this.storeCategories.push(newCat);
    this.persistState();
    return newCat;
  }

  public renameStoreCategory(id: string, name: string): void {
    const cat = this.storeCategories.find((x) => x.id === id);
    const next = name.trim();
    if (!cat || !next) return;
    const old = cat.name;
    cat.name = next;
    // Stores keep the category by name, so carry the new name onto them.
    for (const store of this.retailers) if (store.category === old) this.updateRetailer(store.id, { category: next });
    this.persistState();
  }

  public storeCategoryUsage(name: string): number {
    return this.retailers.filter((store) => store.category === name).length;
  }

  public toggleStoreCategory(id: string): void {
    const cat = this.storeCategories.find((x) => x.id === id);
    if (cat) {
      cat.isActive = !cat.isActive;
      this.persistState();
    }
  }

  // Section 10: Store Visit Proof Photo Setting
  public getRequireStorePhotoAtCheckIn(): boolean {
    return this.requireStorePhotoAtCheckIn;
  }

  public setRequireStorePhotoAtCheckIn(enabled: boolean): void {
    this.requireStorePhotoAtCheckIn = enabled;
    this.persistState();
  }

  /** Field working hours: location is shared automatically inside them. */
  public getWorkHours(): WorkHours { return this.workHours; }
  public setWorkHours(next: Partial<WorkHours>): WorkHours {
    this.workHours = validateWorkHours({ ...this.workHours, ...next });
    this.persistState();
    return this.workHours;
  }
  /** Holiday dates (AD) from Settings → Holidays, every year. */
  public getHolidayDates(): Set<string> { return new Set(this.holidays.map((h) => h.dateAd)); }
  /** Should this person's location be shared now without them doing anything? */
  public autoTrackingNow(userId: string, now: Date = new Date()): boolean {
    const user = this.users.find((u) => u.id === userId) || (this.currentUser.id === userId ? this.currentUser : undefined);
    if (!user || !isFieldOfficer(user) || this.leaveOn(userId, nepalClock(now).dateAd)) return false;
    return inWorkHours(this.workHours, this.getHolidayDates(), now);
  }

  /** Who may change margins and terms on store orders, and the payment reminder after delivery. */
  public getOrderControls(): OrderControls {
    return this.orderControls;
  }

  public setOrderControls(next: Partial<OrderControls>): OrderControls {
    this.orderControls = validateOrderControls({ ...this.orderControls, ...next });
    this.persistState();
    return this.orderControls;
  }

  // Section 7: Recurring Beat Management & Leave Coverage
  public getRecurringSchedules(officerId?: string): RecurringScheduleEntry[] {
    if (officerId) {
      return this.recurringSchedules.filter((s) => s.officerId === officerId);
    }
    return this.recurringSchedules;
  }

  public saveRecurringSchedule(entry: RecurringScheduleEntry): void {
    const idx = this.recurringSchedules.findIndex((s) => s.id === entry.id);
    if (idx !== -1) {
      this.recurringSchedules[idx] = entry;
    } else {
      this.recurringSchedules.push(entry);
    }
    this.persistState();
  }

  public deleteRecurringSchedule(id: string): void {
    this.recurringSchedules = this.recurringSchedules.filter((s) => s.id !== id);
    this.persistState();
  }

  /**
   * Turn a weekday on or off for a rider and store. The stop stays every week until changed.
   * Today's stop is added or taken off straight away when today is the day being changed and the stop is untouched.
   */
  public setWeeklyStop(input: { officerId: string; storeId: string; day: import('../types').Weekday; on: boolean; priority?: StopPriority; managerNote?: string; shared?: boolean }): RecurringScheduleEntry | null {
    if (!canPerform(this.currentUser, 'beat_plans', 'EDIT') && !canPerform(this.currentUser, 'beat_plans', 'CREATE')) throw new Error('You do not have permission to change beat routes.');
    const store = this.getUnifiedStoreById(input.storeId);
    if (!store || store.type === 'DISTRIBUTOR') throw new Error('Choose a store or outlet that still exists.');
    if (!this.users.some((user) => user.id === input.officerId)) throw new Error('Choose a staff member who still exists.');
    // One store, one rider: adding a day another rider already has needs an explicit choice (both, or move it).
    const alreadyHeld = this.recurringSchedules.some((entry) => entry.officerId === input.officerId && entry.storeId === input.storeId && entry.active !== false && (entry.daysOfWeek || []).includes(input.day));
    if (input.on && !input.shared && !alreadyHeld) this.assertNoRouteConflict({ officerId: input.officerId, storeIds: [input.storeId], days: [input.day] });
    const change = setStoreDays(this.recurringSchedules, { ...input, storeName: store.name, entityType: store.type === 'BRANCH' ? 'BRANCH' : 'RETAILER', newId: () => this.generateId('schedule') });
    if (change.remove) this.recurringSchedules = this.recurringSchedules.filter((entry) => entry.id !== change.remove);
    if (change.save) {
      const index = this.recurringSchedules.findIndex((entry) => entry.id === change.save!.id);
      if (index === -1) this.recurringSchedules.push(change.save); else this.recurringSchedules[index] = change.save;
    }
    const today = getTodayAd();
    const scheduleId = change.save?.id || change.remove;
    if (scheduleId) {
      const todays = this.beatItems.find((beat) => beat.id === weeklyBeatId(scheduleId, today));
      const stillToday = change.save && schedulesOn([change.save], today).length > 0;
      if (todays && !stillToday && todays.status === 'PENDING') this.beatItems = this.beatItems.filter((beat) => beat !== todays);
      if (todays && stillToday && change.save) { todays.priority = change.save.priority; todays.managerNotes = change.save.managerNote; }
    }
    this.persistState();
    if (change.save) this.ensureWeeklyBeats(today, [input.officerId]);
    return change.save || null;
  }

  /**
   * Add the day's standing stops to the beat, once each. Safe to call on every page load:
   * the stop id is fixed per standing stop and day, and a store already on the day (for example a one-time stop) is not added twice.
   */
  public ensureWeeklyBeats(dateAd: string = getTodayAd(), officerIds?: string[]): BeatItem[] {
    const mayPlanOthers = isSuperAdmin(this.currentUser) || getScope(this.currentUser, 'beat_plans') !== 'OWN';
    if (!canPerform(this.currentUser, 'beat_plans', 'CREATE') && !isSuperAdmin(this.currentUser)) return [];
    const added: BeatItem[] = [];
    const dateBs = formatBsDateOnly(`${dateAd}T12:00:00`);
    for (let entry of schedulesOn(this.recurringSchedules, dateAd)) {
      // Away that day: the person covering gets the stop, or nobody if no one covers.
      const away = this.leaveOn(entry.officerId, dateAd);
      if (away && !away.coveringOfficerId) continue;
      if (away) entry = { ...entry, officerId: away.coveringOfficerId!, managerNote: `${entry.managerNote ? `${entry.managerNote} · ` : ''}Covering for ${away.officerName}` };
      if (officerIds && !officerIds.includes(entry.officerId)) continue;
      if (!mayPlanOthers && entry.officerId !== this.currentUser.id) continue;
      const id = weeklyBeatId(entry.id, dateAd);
      if (this.beatItems.some((beat) => beat.id === id || (beat.officerId === entry.officerId && beat.entityId === entry.storeId && beat.dateAd === dateAd))) continue;
      const store = this.getUnifiedStoreById(entry.storeId);
      if (!store) continue;
      const item = beatItemFromSchedule(entry, { ...store, type: store.type === 'BRANCH' ? 'BRANCH' : 'RETAILER' }, dateAd, dateBs, added.length + 1);
      this.beatItems.push(item);
      added.push(item);
    }
    // A rider's catch-up day picks up the stores they missed on their route days.
    if (dateAd === getTodayAd()) added.push(...this.ensureCatchUpStops(dateAd, officerIds, mayPlanOthers));
    if (added.length) this.persistState();
    return added;
  }

  /** Adds the day's catch-up stops for riders whose catch-up day this is. Once each: the stop id is fixed per store and date. */
  private ensureCatchUpStops(dateAd: string, officerIds: string[] | undefined, mayPlanOthers: boolean): BeatItem[] {
    const added: BeatItem[] = [];
    const day = weekdayOf(dateAd);
    const dateBs = formatBsDateOnly(`${dateAd}T12:00:00`);
    for (const setting of this.beatCatchUps) {
      if (setting.day !== day) continue;
      if (officerIds && !officerIds.includes(setting.officerId)) continue;
      if (!mayPlanOthers && setting.officerId !== this.currentUser.id) continue;
      if (!this.users.some((user) => user.id === setting.officerId && user.active !== false)) continue;
      // Away today: the catch-up waits for the next one.
      if (this.leaveOn(setting.officerId, dateAd)) continue;
      const own = this.beatItems.filter((beat) => beat.officerId === setting.officerId && beat.dateAd === dateAd).length;
      for (const missed of missedStops({ officerId: setting.officerId, catchUpDate: dateAd, todayAd: dateAd, schedules: this.recurringSchedules, beats: this.beatItems })) {
        const id = catchUpBeatId(missed.entry.id, dateAd);
        if (this.beatItems.some((beat) => beat.id === id || (beat.officerId === setting.officerId && beat.entityId === missed.entry.storeId && beat.dateAd === dateAd))) continue;
        const store = this.getUnifiedStoreById(missed.entry.storeId);
        if (!store || store.type === 'DISTRIBUTOR') continue;
        const item = beatItemForCatchUp(missed, { ...store, type: store.type === 'BRANCH' ? 'BRANCH' : 'RETAILER' }, dateAd, dateBs, own + added.length + 1);
        this.beatItems.push(item);
        added.push(item);
      }
    }
    return added;
  }

  /** Every rider's catch-up day. */
  public getCatchUps(): BeatCatchUp[] { return this.beatCatchUps; }
  /** The weekday this rider's missed stops are added to, or null when they have no catch-up day. */
  public getCatchUpDay(officerId: string): import('../types').Weekday | null {
    return this.beatCatchUps.find((setting) => setting.officerId === officerId)?.day ?? null;
  }
  /**
   * Choose (or clear, with null) the day a rider catches up on stores they did not visit. It can be
   * changed any time and per rider. Today's catch-up stops appear straight away when today is the day,
   * and an unvisited catch-up stop is taken off the route when the day is moved or switched off.
   */
  public setCatchUpDay(officerId: string, day: import('../types').Weekday | null): void {
    if (!canPerform(this.currentUser, 'beat_plans', 'EDIT') && !canPerform(this.currentUser, 'beat_plans', 'CREATE') && !isSuperAdmin(this.currentUser)) throw new Error('You do not have permission to change beat routes.');
    if (!this.users.some((user) => user.id === officerId)) throw new Error('Choose a staff member who still exists.');
    const id = catchUpSettingId(officerId);
    const today = getTodayAd();
    this.beatCatchUps = this.beatCatchUps.filter((setting) => setting.id !== id);
    if (day) this.beatCatchUps.push({ id, officerId, day, updatedAt: new Date().toISOString() });
    // Stops already added for a day that is no longer the catch-up day go, unless they were started.
    this.beatItems = this.beatItems.filter((beat) => !(beat.officerId === officerId && beat.catchUpFor && beat.status === 'PENDING' && !beat.checkedInAt && beat.dateAd >= today && (!day || weekdayOf(beat.dateAd) !== day)));
    this.logActivity('BEAT_CATCH_UP_SET', 'BEAT', officerId, { day });
    this.persistState();
    if (day) this.ensureWeeklyBeats(today, [officerId]);
  }
  /** What a rider has missed so far and will be added on their next catch-up day. */
  public getMissedStops(officerId: string): MissedStop[] {
    const day = this.getCatchUpDay(officerId);
    if (!day) return [];
    const today = getTodayAd();
    return missedStops({ officerId, catchUpDate: nextDateOnWeekday(today, day), todayAd: today, schedules: this.recurringSchedules, beats: this.beatItems })
      .filter((missed) => !!this.getUnifiedStoreById(missed.entry.storeId));
  }

  /**
   * Deliveries given to riders become stops on their route for the day (tagged as deliveries).
   * Runs for whoever may plan those riders' routes; each rider's phone also runs it for themselves.
   */
  public ensureDeliveryStops(dateAd: string = getTodayAd(), officerIds?: string[]): number {
    if (!canPerform(this.currentUser, 'beat_plans', 'CREATE') && !isSuperAdmin(this.currentUser)) return 0;
    const mayPlanOthers = isSuperAdmin(this.currentUser) || getScope(this.currentUser, 'beat_plans') !== 'OWN';
    const scope = this.visibleOwners(this.currentUser, 'beat_plans');
    const mayDelete = isSuperAdmin(this.currentUser) || canPerform(this.currentUser, 'beat_plans', 'DELETE');
    const riders = [...new Set(this.dispatches.map((d) => d.riderId).filter((id): id is string => !!id)),
      ...new Set(this.beatItems.filter((b) => b.dateAd === dateAd && b.dispatchIds?.length).map((b) => b.officerId))]
      .filter((id) => (!officerIds || officerIds.includes(id)) && (mayPlanOthers ? !scope || scope.has(id) : id === this.currentUser.id));
    const dateBs = formatBsDateOnly(`${dateAd}T12:00:00`);
    let changed = 0;
    for (const officerId of new Set(riders)) {
      const plan = deliveryStopChanges(this.beatItems, this.dispatches, officerId, dateAd);
      for (const { beatId, dispatchIds } of plan.update) {
        const beat = this.beatItems.find((b) => b.id === beatId);
        if (beat) { beat.dispatchIds = dispatchIds; changed++; }
      }
      if (mayDelete && plan.remove.length) { this.beatItems = this.beatItems.filter((b) => !plan.remove.includes(b.id)); changed += plan.remove.length; }
      for (const { storeId, dispatches } of plan.create) {
        const store = this.getUnifiedStoreById(storeId);
        const first = dispatches[0];
        const id = deliveryStopId(officerId, storeId, dateAd, first.id);
        if (this.beatItems.some((b) => b.id === id)) continue;
        const sequence = this.beatItems.filter((b) => b.officerId === officerId && b.dateAd === dateAd).length + 1;
        this.beatItems.push({
          id, officerId, dateAd, dateBs, sequence,
          entityType: store?.type === 'BRANCH' || first.entityType === 'BRANCH' ? 'BRANCH' : 'RETAILER',
          entityId: storeId,
          storeName: store?.name || first.storeName || first.branchName || first.distributorName,
          storeType: store?.subType || 'Store',
          address: store?.address || '',
          ...(store?.coordinates ? { lat: store.coordinates.lat, lng: store.coordinates.lng } : {}),
          contactName: store?.primaryContactName || '', contactPhone: store?.primaryContactPhone || '', contacts: store?.contacts || [],
          lastVisitDaysAgo: 0, pendingTasks: [], status: 'PENDING', priority: 'HIGH',
          visitType: 'DELIVERY', dispatchIds: dispatches.map((d) => d.id),
          managerNotes: `Deliver ${dispatches.map((d) => d.dispatchNumber || d.orderNumber || 'order').join(', ')}`,
        });
        changed++;
      }
    }
    if (changed) this.persistState();
    return changed;
  }

  /** The rider's stops and other jobs for a day, in priority order. */
  public getDayPlan(officerId: string, dateAd: string = getTodayAd()): DayPlan {
    const ownStoreIds = new Set([...this.retailers.filter((r) => r.assignedOfficerId === officerId).map((r) => r.id), ...this.branches.filter((b) => b.assignedOfficerId === officerId).map((b) => b.id)]);
    return dayPlan({ officerId, dateAd, beats: this.getBeatItemsFor(officerId), tasks: this.tasks, cheques: this.cheques, documents: this.documents, dispatches: this.dispatches, ownStoreIds });
  }

  /** Stores another rider already has on this day (or on these weekdays of a standing route), and who has them. */
  public findRouteConflicts(input: { officerId: string; storeIds: readonly string[]; dateAd?: string; days?: readonly import('../types').Weekday[] }): RouteConflict[] {
    return findRouteConflicts({
      ...input, schedules: this.recurringSchedules, beats: this.beatItems,
      officerName: (id) => this.users.find((user) => user.id === id)?.fullName || 'another rider',
      storeName: (id) => this.getUnifiedStoreById(id)?.name || id,
    });
  }

  private assertNoRouteConflict(input: { officerId: string; storeIds: readonly string[]; dateAd?: string; days?: readonly import('../types').Weekday[] }, allowed: readonly string[] = []) {
    const conflicts = this.findRouteConflicts(input).filter((conflict) => !allowed.includes(conflict.storeId));
    if (!conflicts.length) return;
    const first = conflicts[0];
    const when = input.dateAd ? 'that day' : 'those days';
    throw new Error(conflicts.length === 1
      ? `${first.storeName} is already on ${holderNames(first.holders)}'s route ${when}. Choose to give it to both riders, or move it to this rider.`
      : `${conflicts.length} stores are already on another rider's route ${when} (${first.storeName} and others). Choose to give them to both riders, or move them to this rider.`);
  }

  /**
   * The "move" choice: take a store off every other rider on a day (or weekdays) so it can go to
   * `officerId` alone. A stop already visited cannot be taken back. Standing stops are skipped for
   * that one date only, so the rest of their week is untouched.
   */
  public moveRouteToOfficer(input: { officerId: string; storeId: string; dateAd?: string; days?: readonly import('../types').Weekday[] }): number {
    if (!canPerform(this.currentUser, 'beat_plans', 'EDIT') && !canPerform(this.currentUser, 'beat_plans', 'CREATE') && !isSuperAdmin(this.currentUser)) throw new Error('You do not have permission to change beat routes.');
    const [conflict] = this.findRouteConflicts({ officerId: input.officerId, storeIds: [input.storeId], dateAd: input.dateAd, days: input.days });
    if (!conflict) return 0;
    const locked = conflict.holders.find((holder) => holder.locked);
    if (locked) throw new Error(`${conflict.storeName} was already visited today by ${locked.officerName}, so it cannot be taken off them. Give it to both riders instead.`);
    const mayDelete = isSuperAdmin(this.currentUser) || canPerform(this.currentUser, 'beat_plans', 'DELETE');
    if (conflict.holders.some((holder) => holder.beatIds.length) && !mayDelete) throw new Error('Taking a stop off another rider needs permission to delete beat stops. Ask a manager, or give it to both riders.');
    let moved = 0;
    for (const holder of conflict.holders) {
      if (input.dateAd) {
        if (holder.beatIds.length) this.beatItems = this.beatItems.filter((beat) => !holder.beatIds.includes(beat.id));
        const schedule = holder.scheduleId ? this.recurringSchedules.find((entry) => entry.id === holder.scheduleId) : undefined;
        if (schedule && !(schedule.skipDatesAd || []).includes(input.dateAd)) schedule.skipDatesAd = [...(schedule.skipDatesAd || []), input.dateAd].sort();
      } else {
        for (const day of holder.days) this.setWeeklyStop({ officerId: holder.officerId, storeId: input.storeId, day, on: false });
      }
      moved++;
    }
    this.logActivity('BEAT_ROUTE_MOVED', 'BEAT', input.officerId, { storeId: input.storeId, store: conflict.storeName, from: conflict.holders.map((holder) => holder.officerName), dateAd: input.dateAd, days: input.days });
    this.persistState();
    return moved;
  }

  public addOneTimeBeatOverride(
    officerId: string,
    storeId: string,
    dateAd: string,
    priority: 'HIGH' | 'MEDIUM' | 'ROUTINE' = 'HIGH',
    managerNote?: string,
    shared = false
  ): BeatItem {
    const store = this.getUnifiedStoreById(storeId);
    if (!store) throw new Error('Choose a store that still exists.');
    if (!shared) this.assertNoRouteConflict({ officerId, storeIds: [storeId], dateAd });
    const storeName = store.name;
    const isBranch = store?.type === 'BRANCH';
    const newBeat: BeatItem = {
      id: this.generateId('beat_override'),
      officerId,
      dateAd,
      dateBs: formatBsDateOnly(`${dateAd}T12:00:00`),
      sequence: this.beatItems.length + 1,
      entityType: isBranch ? 'BRANCH' : 'RETAILER',
      entityId: store.id,
      storeName,
      storeType: store.subType || 'Store',
      address: store.address || '',
      // No pin is fine: the stop is still planned and check-in skips the distance check.
      ...(store.coordinates ? { lat: store.coordinates.lat, lng: store.coordinates.lng } : {}),
      contactName: store.primaryContactName || '',
      contactPhone: store.primaryContactPhone || '',
      contacts: store?.contacts || [],
      lastVisitDaysAgo: 0,
      pendingTasks: [],
      status: 'PENDING',
      priority,
      managerNotes: managerNote,
      oneTimeOverride: true,
    };
    this.beatItems.unshift(newBeat);
    this.persistState();
    return newBeat;
  }

  public createAndAssignBeatRoute(params: {
    officerId: string;
    dateAd: string;
    storeIds: string[];
    priority?: 'HIGH' | 'MEDIUM' | 'ROUTINE';
    managerNotes?: string;
    /** Stores the manager chose to give to this rider as well as the rider who already has them. */
    sharedStoreIds?: readonly string[];
  }): BeatItem[] {
    const { officerId, dateAd, storeIds, priority = 'HIGH', managerNotes, sharedStoreIds = [] } = params;
    if (storeIds.some(id => !this.getUnifiedStoreById(id))) throw new Error('One of the chosen stores no longer exists.');
    this.assertNoRouteConflict({ officerId, storeIds, dateAd }, sharedStoreIds);
    const newItems: BeatItem[] = [];
    const dateBs = formatBsDateOnly(`${dateAd}T12:00:00`);

    for (let i = 0; i < storeIds.length; i++) {
      const storeId = storeIds[i];
      const store = this.getUnifiedStoreById(storeId);
      const isBranch = store?.type === 'BRANCH';
      const item: BeatItem = {
        id: this.generateId(`beat_${i + 1}`),
        officerId,
        dateAd,
        dateBs,
        sequence: this.beatItems.length + i + 1,
        entityType: isBranch ? 'BRANCH' : 'RETAILER',
        entityId: store ? store.id : storeId,
        storeName: store ? store.name : storeId,
        storeType: store?.subType || 'Store',
        address: store?.address || '',
        ...(store?.coordinates ? { lat: store.coordinates.lat, lng: store.coordinates.lng } : {}),
        contactName: store?.primaryContactName || '',
        contactPhone: store?.primaryContactPhone || '',
        contacts: store?.contacts || [],
        lastVisitDaysAgo: 0,
        pendingTasks: [],
        status: 'PENDING',
        priority,
        managerNotes,
      };
      newItems.push(item);
      this.beatItems.unshift(item);
    }

    this.logActivity('BEAT_ROUTE_ASSIGNED', 'BEAT', officerId, {
      officerId,
      storeCount: storeIds.length,
      dateAd,
    });

    this.persistState();
    return newItems;
  }

  public reassignOfficerBeatsAndTasks(params: {
    fromOfficerId: string;
    toOfficerId: string;
    leaveStartDateAd: string;
    leaveEndDateAd: string;
    reason?: string;
  }): { reassignedBeatsCount: number; reassignedTasksCount: number } {
    // Leave is a record now, so everyone can see who is away and until when.
    const { movedStops, movedTasks } = this.addStaffLeave({ officerId: params.fromOfficerId, fromAd: params.leaveStartDateAd, toAd: params.leaveEndDateAd, reason: params.reason || 'Leave', coveringOfficerId: params.toOfficerId || undefined });
    return { reassignedBeatsCount: movedStops, reassignedTasksCount: movedTasks };
  }

  public setOfficerLeave(
    officerId: string,
    startDateAd: string,
    endDateAd: string,
    coveringOfficerId?: string,
    storeIdsToReassign: string[] = []
  ): void {
    void storeIdsToReassign;
    this.addStaffLeave({ officerId, fromAd: startDateAd, toAd: endDateAd, reason: 'Leave', coveringOfficerId });
  }

  // Beat Plan & GPS
  public getBeatItems(): BeatItem[] {
    return this.beatItems;
  }

  /** Every planned stop (any date) the current user may see, optionally for one officer. */
  public getBeatItemsFor(officerId?: string): BeatItem[] {
    const visible = this.visibleOwners(this.currentUser, 'beat_plans');
    // Whose stops: the chosen officer if this person may see them, else their own.
    const target = officerId && (!visible || visible.has(officerId)) ? officerId : officerId ? this.currentUser.id : undefined;
    return this.beatItems.filter((b) => (target ? b.officerId === target : !visible || visible.has(b.officerId)));
  }

  /**
   * Whose records this person may see for a feature: null = everyone; otherwise their own, plus
   * their team for team scope: themselves and everyone under them in the reporting line, at every level.
   */
  public visibleOwners(user: User, feature: string): Set<string> | null {
    const scope = getScope(user, feature);
    if (scope === 'ALL') return null;
    return scope === 'TEAM' ? teamIdsOf(user.id, this.users) : new Set([user.id]);
  }

  /** Today's planned stops (Nepal date). Past days stay in the history, not on today's list. */
  public getTodayBeat(officerId?: string): BeatItem[] {
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kathmandu' });
    // In the priority the manager gave each stop, then the planned order.
    // A delivery stop whose delivery went to someone else, not started, is not a stop any more.
    const emptyDelivery = (b: BeatItem) => b.visitType === 'DELIVERY' && b.status === 'PENDING' && !b.checkedInAt && !b.dispatchIds?.length;
    return sortDay(this.getBeatItemsFor(officerId).filter((b) => (!b.dateAd || b.dateAd === today) && !emptyDelivery(b)));
  }

  // Section 5: Silent GPS Check-In
  public checkInBeat(
    beatId: string,
    lat: number,
    lng: number,
    distanceMeters?: number,
    overrideFlag: boolean = false,
    overrideReason?: string,
    checkInPhotoUrl?: string,
    flags: string[] = []
  ): Visit {
    const beat = this.beatItems.find((b) => b.id === beatId);
    if (!beat) throw new Error('Beat item not found');

    const now = new Date().toISOString();
    beat.status = 'VISITED';
    beat.checkedInAt = now;
    beat.checkInPhotoUrl = checkInPhotoUrl;
    if (flags.length) beat.suspiciousFlags = [...new Set([...(beat.suspiciousFlags || []), ...flags])];

    // Silent distance calculation from store coordinates
    let dist = distanceMeters;
    const pinned = beat.lat !== undefined && beat.lng !== undefined;
    if (dist === undefined && pinned) {
      dist = Math.round(this.calculateDistance(lat, lng, beat.lat!, beat.lng!));
    }
    // No pin: there is no distance to record, only where the check-in happened.
    if (pinned) beat.checkInDistanceM = dist || 0; else delete beat.checkInDistanceM;

    const visit: Visit = {
      id: this.generateId('vis'),
      officerId: beat.officerId,
      officerName: this.currentUser.fullName,
      entityType: beat.entityType,
      entityId: beat.entityId,
      storeName: beat.storeName,
      checkInTime: now,
      lat,
      lng,
      distanceMeters: dist || 0,
      overrideFlag: overrideFlag || (dist !== undefined && dist > 150),
      overrideReason,
      dateAd: beat.dateAd,
      dateBs: beat.dateBs,
      photoUrl: checkInPhotoUrl,
    };

    this.visits.unshift(visit);


    // Update real-time staff status
    this.updateStaffPing(beat.officerId, lat, lng, 'AT_STORE', beat.storeName);

    this.logActivity('CHECKED_IN_STORE', 'STORE', beat.entityId, {
      store: beat.storeName,
      distanceMeters: dist || 0,
      overrideFlag,
    });

    this.persistState();
    return visit;
  }

  // Section 5: Silent GPS Check-Out with Footprint Analysis
  public checkOutBeat(
    beatId: string,
    notes?: string,
    checkOutLat?: number,
    checkOutLng?: number
  ) {
    const beat = this.beatItems.find((b) => b.id === beatId);
    if (beat) {
      beat.checkedOutAt = new Date().toISOString();
      if (checkOutLat !== undefined && checkOutLng !== undefined) {
        beat.checkOutLat = checkOutLat;
        beat.checkOutLng = checkOutLng;
        if (beat.lat && beat.lng) {
          beat.checkOutDistanceM = Math.round(this.calculateDistance(checkOutLat, checkOutLng, beat.lat, beat.lng));
        }
      }

      const visit = this.visits.find(
        (v) => v.entityId === beat.entityId && v.officerId === beat.officerId
      );
      let durationMinutes = 1;
      if (visit) {
        visit.checkOutTime = beat.checkedOutAt;
        if (visit.checkInTime) {
          const diffMs =
            new Date(visit.checkOutTime).getTime() -
            new Date(visit.checkInTime).getTime();
          durationMinutes = Math.max(1, Math.round(diffMs / 60000));
          visit.durationMinutes = durationMinutes;
        }
        if (notes) visit.notes = notes;
      }

      // Footprint analysis: Active vs Idle Time
      const hasStockCount = this.stockCounts.some((s) => s.entityId === beat.entityId && s.officerId === beat.officerId);
      const hasPhotos = this.shelfPhotos.some((s) => s.entityId === beat.entityId && s.officerId === beat.officerId);
      const hasSecondaryOrder = this.secondaryOrders.some((s) => s.entityId === beat.entityId && s.officerId === beat.officerId);

      let activeMinutes = 0;
      if (hasStockCount) activeMinutes += 8;
      if (hasPhotos) activeMinutes += 5;
      if (hasSecondaryOrder) activeMinutes += 7;

      const idleTime = Math.max(0, durationMinutes - activeMinutes);
      beat.idleTimeMinutes = idleTime;

      // Auto-detect Suspicious Visit Flags (Admin only)
      const flags: string[] = [];
      if ((beat.checkInDistanceM || 0) > 500) {
        flags.push('FAR_CHECKIN');
      }
      if (durationMinutes < 5 && activeMinutes === 0) {
        flags.push('SHORT_VISIT');
      }
      if (durationMinutes > 15 && idleTime / durationMinutes > 0.5) {
        flags.push('HIGH_IDLE');
      }
      if (beat.checkOutLat && beat.lat && beat.lng) {
        const delta = this.calculateDistance(beat.lat, beat.lng, beat.checkOutLat, beat.checkOutLng || beat.lng);
        if (delta > 1000) {
          flags.push('REMOTE_CHECKIN');
        }
      }
      beat.suspiciousFlags = flags;

      if (beat.lat !== undefined && beat.lng !== undefined) this.updateStaffPing(beat.officerId, beat.lat, beat.lng, 'IN_TRANSIT');
      this.persistState();
    }
  }

  public getVisits(): Visit[] {
    if (this.visits.length > 0) return [...this.visits];
    // No saved visits yet: read them from completed beat stops, with only what those stops recorded.
    return this.beatItems
      .filter((b) => b.status === 'VISITED' && b.checkedInAt)
      .map((b) => {
        const minutes = b.checkedInAt && b.checkedOutAt ? Math.max(0, Math.round((Date.parse(b.checkedOutAt) - Date.parse(b.checkedInAt)) / 60000)) : undefined;
        return {
          id: `VISIT-${b.id}`,
          officerId: b.officerId,
          officerName: this.users.find((u) => u.id === b.officerId)?.fullName || '',
          entityType: b.entityType,
          entityId: b.entityId,
          storeName: b.storeName,
          checkInTime: b.checkedInAt!,
          checkOutTime: b.checkedOutAt,
          durationMinutes: minutes,
          lat: b.lat ?? 0,
          lng: b.lng ?? 0,
          distanceMeters: b.checkInDistanceM ?? 0,
          overrideFlag: !!b.oneTimeOverride,
          dateAd: b.dateAd,
          dateBs: b.dateBs,
          notes: b.skipNotes,
          photoUrl: b.checkInPhotoUrl,
        };
      });
  }

  public skipBeatItem(beatId: string, reason: BeatItem['skipReason'], notes?: string) {
    const beat = this.beatItems.find((b) => b.id === beatId);
    if (beat) {
      beat.status = 'SKIPPED';
      beat.skipReason = reason;
      beat.skipNotes = notes;
      this.logActivity('SKIPPED_STORE', 'STORE', beat.entityId, {
        store: beat.storeName,
        reason,
      });

      this.persistState();
    }
  }

  // Real-Time Staff Tracking (PRD v2.2)
  public getStaffLiveLocations(): StaffLiveLocation[] {
    // Only genuine field sales officers should be tracked on the field force GPS radar
    const fieldStaffUsers = this.users.filter((u) => isFieldOfficer(u));
    const validOfficerIds = new Set(fieldStaffUsers.map((u) => u.id));
    // Show only field officers. Filter, never delete: the staff list may still be loading, and
    // deleting here would lose everyone's position until the next sync.
    return (this.staffLiveLocations || []).filter((s) => validOfficerIds.has(s.officerId)).map((loc) => {
      const u = fieldStaffUsers.find((user) => user.id === loc.officerId);
      return {
        ...loc,
        officerName: u ? u.fullName : loc.officerName,
        dutyStatus: u?.dutyStatus || loc.dutyStatus || 'ONLINE',
        isOnline: u?.dutyStatus !== 'OFFLINE',
      };
    });
  }

  public replaceStaffLiveLocations(locations: StaffLiveLocation[]): void {
    this.staffLiveLocations = JSON.parse(JSON.stringify(locations));
    this.persistState();
  }

  public updateStaffPing(
    officerId: string,
    lat: number,
    lng: number,
    status: StaffLiveLocation['status'],
    storeName?: string,
    batteryLevel?: number,
    pingTimestamp?: string
  ) {
    let staff = this.staffLiveLocations.find((s) => s.officerId === officerId);
    if (!staff) {
      const user = this.users.find((u) => u.id === officerId) || (this.currentUser.id === officerId ? this.currentUser : undefined);
      staff = {
        officerId,
        officerName: user?.fullName || 'Sales Officer',
        currentLat: lat,
        currentLng: lng,
        lastPingTimestamp: pingTimestamp || new Date().toISOString(),
        status,
        batteryLevel: batteryLevel ?? 100,
        isOnline: true,
        dutyStatus: user?.dutyStatus || 'ONLINE',
        todayDistanceKm: 0,
        todayRoute: [],
      };
      this.staffLiveLocations.push(staff);
    } else {
      // Kilometres and time at a store are worked out from the stored trail on the server
      // (see gps-analysis.ts); adding up raw steps here would count GPS jitter as travel.
      staff.currentLat = lat;
      staff.currentLng = lng;
      staff.lastPingTimestamp = pingTimestamp || new Date().toISOString();
      staff.status = status;
      if (batteryLevel !== undefined) {
        staff.batteryLevel = batteryLevel;
      }
    }

    if (storeName) staff.currentStoreName = storeName;

    // Ephemeral GPS pings update live state directly without clogging offline queue

    this.persistState();
  }

  // Multi-Photo Shelf Evidence (PRD v2.2)
  public getShelfPhotos(): ShelfPhoto[] {
    return this.shelfPhotos;
  }

  public recordShelfPhotos(photos: Omit<ShelfPhoto, 'id' | 'createdAt' | 'officerId' | 'officerName'>): ShelfPhoto {
    const item: ShelfPhoto = {
      ...photos,
      beforePhotoUrls: limitShelfPhotos(photos.beforePhotoUrls),
      afterPhotoUrls: limitShelfPhotos(photos.afterPhotoUrls),
      id: this.generateId('sp'),
      officerId: this.currentUser.id,
      officerName: this.currentUser.fullName,
      createdAt: new Date().toISOString(),
    };
    this.shelfPhotos.unshift(item);

    this.logActivity('UPLOADED_SHELF_PHOTOS', 'STORE', item.entityId, {
      store: item.storeName,
      beforeCount: item.beforePhotoUrls.length,
      afterCount: item.afterPhotoUrls.length,
    });
    this.persistState();
    return item;
  }

  /** Shelf photos already saved for this visit, one record per rack section. */
  public getVisitShelfPhotos(visitId: string, officerId?: string): ShelfPhoto[] {
    const who = officerId || this.currentUser.id;
    return this.shelfPhotos.filter((photo) => photo.visitId === visitId && photo.officerId === who);
  }

  /**
   * Save a rack section's photos for a visit. Saving the same section again (more photos, or one
   * removed) updates that record, so a rider can keep adding until they check out.
   */
  public saveVisitShelfPhotos(photos: Omit<ShelfPhoto, 'id' | 'createdAt' | 'officerId' | 'officerName'> & { visitId: string }): ShelfPhoto {
    const section = (photos.rackSection || '').trim().toLowerCase();
    const existing = this.getVisitShelfPhotos(photos.visitId).find((entry) => (entry.rackSection || '').trim().toLowerCase() === section);
    if (!existing) return this.recordShelfPhotos(photos);
    existing.beforePhotoUrls = limitShelfPhotos(photos.beforePhotoUrls);
    existing.afterPhotoUrls = limitShelfPhotos(photos.afterPhotoUrls);
    existing.rackSection = photos.rackSection;
    existing.storeName = photos.storeName;
    this.logActivity('UPLOADED_SHELF_PHOTOS', 'STORE', existing.entityId, {
      store: existing.storeName, beforeCount: existing.beforePhotoUrls.length, afterCount: existing.afterPhotoUrls.length, updated: true,
    });
    this.persistState();
    return existing;
  }

  public addShelfPhoto(payload: {
    storeId: string;
    storeName: string;
    officerId: string;
    officerName: string;
    rackSection?: string;
    beforePhotoUrls: string[];
    afterPhotoUrls: string[];
    dateAd: string;
    dateBs: string;
  }): ShelfPhoto {
    return this.recordShelfPhotos({
      entityType: 'RETAILER',
      entityId: payload.storeId,
      storeName: payload.storeName,
      beforePhotoUrls: payload.beforePhotoUrls,
      afterPhotoUrls: payload.afterPhotoUrls,
      rackSection: payload.rackSection,
      dateAd: payload.dateAd,
      dateBs: payload.dateBs,
    });
  }

  // Calls
  public getCalls(): CallLog[] {
    return this.callLogs;
  }

  public recordCall(call: Omit<CallLog, 'id' | 'createdAt' | 'officerId' | 'officerName'>): CallLog {
    const item: CallLog = {
      ...call,
      id: this.generateId('call'),
      officerId: this.currentUser.id,
      officerName: this.currentUser.fullName,
      createdAt: new Date().toISOString(),
    };
    this.callLogs.unshift(item);

    this.logActivity('LOGGED_CALL', 'STORE', item.entityId || '', {
      contact: item.contactName,
      outcome: item.outcome,
    });
    this.persistState();
    return item;
  }

  // Cheque Tracker (Two-Step Handover)
  public getCheques(): Cheque[] {
    return this.cheques;
  }

  public addCheque(cheque: Omit<Cheque, 'id' | 'createdAt' | 'officerId' | 'officerName' | 'history'>): Cheque {
    const now = new Date().toISOString();
    const newCheque: Cheque = {
      ...cheque,
      id: this.generateId('chq'),
      officerId: this.currentUser.id,
      officerName: this.currentUser.fullName,
      status: 'COLLECTED_IN_FIELD',
      history: [
        {
          id: this.generateId('chqh'),
          newStatus: 'COLLECTED_IN_FIELD',
          changedBy: this.currentUser.fullName,
          notes: 'Cheque collected in field',
          timestamp: now,
        },
      ],
      createdAt: now,
    };

    this.cheques.unshift(newCheque);

    this.logActivity('COLLECTED_CHEQUE', 'CHEQUE', newCheque.id, {
      chequeNumber: newCheque.chequeNumber,
      amount: newCheque.amount,
      store: newCheque.storeName,
    });
    this.persistState();
    return newCheque;
  }

  public updateChequeStatus(
    chequeId: string,
    newStatus: ChequeStatus,
    options?: {
      handedOverTo?: string;
      handedOverToId?: string;
      notes?: string;
      delayedReason?: string;
      newExpectedDate?: string;
    }
  ) {
    const cheque = this.cheques.find((c) => c.id === chequeId);
    if (!cheque) return;

    const oldStatus = cheque.status;
    const now = new Date().toISOString();
    cheque.status = newStatus;

    if (newStatus === 'HANDED_OVER_AT_OFFICE') {
      cheque.handedOverTo = options?.handedOverTo || 'Head Office Staff';
      cheque.handedOverToId = options?.handedOverToId;
      cheque.handoverTimestamp = now;
    }

    if (newStatus === 'DELAYED') {
      cheque.delayedReason = options?.delayedReason || 'Vendor request';
      cheque.newExpectedDate = options?.newExpectedDate;
    }

    cheque.history.unshift({
      id: this.generateId('chqh'),
      previousStatus: oldStatus,
      newStatus,
      changedBy: this.currentUser.fullName,
      notes: options?.notes || `Status transitioned to ${newStatus}`,
      timestamp: now,
    });

    this.logActivity('UPDATED_CHEQUE_STATUS', 'CHEQUE', cheque.id, {
      chequeNumber: cheque.chequeNumber,
      oldStatus,
      newStatus,
    });

    this.persistState();
  }

  // Documents
  public getDocuments(): HandoverDocument[] {
    return this.documents;
  }

  public addDocument(
    doc: Omit<HandoverDocument, 'id' | 'createdAt'> & {
      officerId?: string;
      officerName?: string;
    }
  ): HandoverDocument {
    const officerId = doc.officerId || this.currentUser.id;
    const officerName = doc.officerName || this.currentUser.fullName;
    const now = new Date();
    const formattedTime =
      now.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) +
      ', ' +
      now.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });

    const newDoc: HandoverDocument = {
      ...doc,
      id: this.generateId('doc'),
      officerId,
      officerName,
      currentHolder: doc.currentHolder || `${officerName} (Field)`,
      timeline: doc.timeline && doc.timeline.length > 0 ? doc.timeline : [
        {
          id: this.generateId('ce'),
          action: 'COLLECTED',
          actorName: officerName,
          locationOrFolder: doc.storeName,
          timestamp: now.toISOString(),
          formattedTime,
          notes: doc.notes || 'Document collected in field',
        },
      ],
      createdAt: now.toISOString(),
    };
    this.documents.unshift(newDoc);

    this.logActivity('DOCUMENT_UPLOADED', 'DOCUMENT', newDoc.id, {
      store: newDoc.storeName,
      documentType: newDoc.documentType,
      referenceNumber: newDoc.referenceNumber,
    });
    this.persistState();
    return newDoc;
  }

  public updateDocumentStatus(
    id: string,
    newStatus: 'COLLECTED' | 'HANDED_OVER' | 'FILED' | 'MISSING',
    details?: {
      handedToUserName?: string;
      filedLocation?: string;
      notes?: string;
    }
  ): HandoverDocument | null {
    const doc = this.documents.find((d) => d.id === id);
    if (!doc) return null;

    doc.status = newStatus;
    if (!doc.timeline) doc.timeline = [];

    const now = new Date();
    const formattedTime =
      now.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) +
      ', ' +
      now.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });

    if (newStatus === 'HANDED_OVER') {
      const recipient = details?.handedToUserName?.trim() || this.currentUser.fullName;
      doc.handedToUserName = recipient;
      doc.handoverDate = now.toISOString().split('T')[0];
      doc.currentHolder = recipient;
      doc.timeline.push({
        id: this.generateId('ce'),
        action: 'HANDED_OVER',
        actorName: this.currentUser.fullName,
        recipientName: recipient,
        locationOrFolder: 'Brand Bucket Head Office',
        notes: details?.notes || `Handed over to ${recipient}`,
        timestamp: now.toISOString(),
        formattedTime,
      });
      this.logActivity('CHEQUE_STATUS_CHANGED', 'DOCUMENT', doc.id, {
        action: 'HANDED_OVER',
        recipient,
        store: doc.storeName,
      });
    } else if (newStatus === 'FILED') {
      const folder = details?.filedLocation || 'Accounts Cabinet B-12';
      doc.filedLocation = folder;
      doc.currentHolder = `Central Archive (${folder})`;
      doc.timeline.push({
        id: this.generateId('ce'),
        action: 'FILED',
        actorName: this.currentUser.fullName,
        locationOrFolder: folder,
        notes: details?.notes || `Permanently filed in ${folder}`,
        timestamp: now.toISOString(),
        formattedTime,
      });
      this.logActivity('SETTING_CHANGED', 'DOCUMENT', doc.id, {
        action: 'FILED',
        folder,
        store: doc.storeName,
      });
    } else if (newStatus === 'MISSING') {
      doc.currentHolder = 'MISSING / UNACCOUNTED';
      doc.timeline.push({
        id: this.generateId('ce'),
        action: 'MISSING',
        actorName: this.currentUser.fullName,
        locationOrFolder: 'Field Custody Discrepancy',
        notes: details?.notes || 'Flagged as MISSING during physical audit',
        timestamp: now.toISOString(),
        formattedTime,
      });
      this.logActivity('CHEQUE_BOUNCED', 'DOCUMENT', doc.id, {
        action: 'FLAGGED_MISSING',
        store: doc.storeName,
        flaggedBy: this.currentUser.fullName,
      });
      this.addNotification({
        userId: this.users.find(user => user.active !== false && user.isSuperAdmin)?.id || this.currentUser.id,
        title: 'CRITICAL: Document Flagged as MISSING',
        message: `${doc.documentType} (${doc.referenceNumber || doc.id}) from ${doc.storeName} was marked as MISSING by ${this.currentUser.fullName}. Immediate audit investigation required.`,
        priority: 'HIGH',
        read: false,
        entityType: 'DOCUMENT',
        entityId: doc.id,
      });
    }

    this.persistState();
    return doc;
  }

  // Dispatches
  public getDispatches(): Dispatch[] {
    return this.dispatches;
  }

  public addDispatch(dispatch: Omit<Dispatch, 'id' | 'createdAt' | 'createdBy'>): Dispatch {
    const at = new Date().toISOString();
    const status = dispatch.status || 'ORDER_RECEIVED';
    const newDispatch: Dispatch = {
      ...dispatch,
      status,
      statusHistory: dispatch.statusHistory || [{ status, at, byName: this.currentUser.fullName }],
      items: dispatch.items.map((item) => ({ ...item, orderedQty: item.orderedQty ?? item.quantity })),
      id: this.generateId('disp'),
      createdBy: this.currentUser.fullName,
      createdAt: at,
      edits: [],
    };
    this.dispatches.unshift(newDispatch);

    this.persistState();
    return newDispatch;
  }

  /** A dispatch order for a store order that does not have one yet (older orders). */
  public createDispatchOrderFromOrder(orderId: string): Dispatch | null {
    const order = this.secondaryOrders.find((o) => o.id === orderId);
    if (!order) return null;
    const existing = this.dispatches.find((d) => d.orderId === orderId);
    if (existing) return existing;
    const store = order.entityType === 'BRANCH' ? this.branches.find((b) => b.id === order.entityId) : this.retailers.find((r) => r.id === order.entityId);
    const ref: StoreRef | null = !store ? null : order.entityType === 'BRANCH'
      ? { id: store.id, name: store.name, type: 'BRANCH', chainId: (store as Branch).distributorId, chainName: (store as Branch).distributorName }
      : { id: store.id, name: store.name, type: 'RETAILER', distributorId: (store as Retailer).distributorId, distributorName: (store as Retailer).distributorName };
    const dispatch = dispatchFromOrder(order, ref, this.currentUser.fullName) as Dispatch;
    this.dispatches.unshift(dispatch);
    this.persistState();
    return dispatch;
  }

  /**
   * Move a dispatch order to its next step. Dispatching stamps the date and starts the payment
   * clock; delivering stamps the delivery date. The store order follows on the server.
   */
  public setDispatchStatus(dispatchId: string, status: DispatchStatus, details: { dateAd?: string; note?: string; documentUrl?: string; documentUrls?: string[] } = {}): Dispatch {
    const disp = this.dispatches.find((d) => d.id === dispatchId);
    if (!disp) throw new Error('This dispatch order was not found. Refresh and try again.');
    const from = dispatchStatus(disp);
    if (!canMoveTo(from, status)) throw new Error(`This order is ${statusLabel(from).toLowerCase()}; it cannot move to ${statusLabel(status).toLowerCase()}.`);
    const day = details.dateAd || getTodayAd();
    disp.status = status;
    disp.statusHistory = [...(disp.statusHistory || []), { status, at: new Date().toISOString(), byName: this.currentUser.fullName, ...(details.note ? { note: details.note } : {}) }];
    const photos = challanPhotoFields(details.documentUrls?.length ? details.documentUrls : details.documentUrl, 4);
    if (photos.documentUrl) { disp.documentUrl = photos.documentUrl; disp.documentUrls = photos.documentUrls; }
    if (status === 'DISPATCHED') {
      disp.dispatchDateAd = day;
      disp.dispatchDateBs = adToBs(`${day}T12:00:00`).formatted;
      const due = paymentDueDate(day, disp.paymentTerms);
      if (due) { disp.paymentDueDateAd = due; disp.paymentDueDateBs = adToBs(`${due}T12:00:00`).formatted; disp.paymentStatus = disp.paymentStatus || 'PENDING'; }
      disp.amountDue = disp.amountDue ?? (dispatchValue(disp) || disp.totalAmount);
    }
    if (status === 'DELIVERED') disp.deliveredDateAd = day;
    this.persistState();
    return disp;
  }

  public editDispatchItem(dispatchId: string, productId: string, newQty: number, reason: string) {
    const disp = this.dispatches.find((d) => d.id === dispatchId);
    if (!disp) return;
    const item = disp.items.find((i) => i.productId === productId);
    if (!item) return;

    const oldQty = item.quantity;
    if (item.orderedQty === undefined) item.orderedQty = oldQty;
    item.quantity = newQty;
    item.quantityPcs = newQty;

    if (!disp.edits) disp.edits = [];
    disp.edits.push({
      id: this.generateId('de'),
      dispatchId,
      productId,
      productName: item.productName,
      oldQty,
      newQty,
      changedBy: this.currentUser.fullName,
      reason,
      createdAt: new Date().toISOString(),
    });
    Object.assign(disp, repriceDispatch(disp));

    this.persistState();
  }

  /** Take a product off a dispatch order. The last product cannot go: cancel the order instead. */
  public removeDispatchItem(dispatchId: string, productId: string, reason: string) {
    const disp = this.dispatches.find((d) => d.id === dispatchId);
    if (!disp) throw new Error('This dispatch order was not found. Refresh and try again.');
    const item = disp.items.find((i) => i.productId === productId);
    if (!item) return;
    if (disp.items.length === 1) throw new Error('This is the last product on the order. Cancel the order instead, or add another product first.');
    disp.items = disp.items.filter((i) => i.productId !== productId);
    disp.edits = [...(disp.edits || []), { id: this.generateId('de'), dispatchId, productId, productName: item.productName, oldQty: item.quantity, newQty: 0, changedBy: this.currentUser.fullName, reason: `Removed: ${reason}`, createdAt: new Date().toISOString() }];
    Object.assign(disp, repriceDispatch(disp));
    this.persistState();
  }

  /** Add a product to a dispatch order that is not sent yet. */
  public addDispatchItem(dispatchId: string, item: DispatchItem, reason: string) {
    const disp = this.dispatches.find((d) => d.id === dispatchId);
    if (!disp) throw new Error('This dispatch order was not found. Refresh and try again.');
    if (disp.items.some((i) => i.productId === item.productId)) throw new Error(`${item.productName} is already on this order. Change its quantity instead.`);
    if (!(item.quantity > 0)) throw new Error(`Enter how many ${item.productName} to send.`);
    const unitPrice = item.unitPrice ?? this.storeUnitPrice(disp.storeId || disp.branchId || disp.distributorId, item.productId);
    disp.items = [...disp.items, { ...item, orderedQty: 0, ...(unitPrice ? { unitPrice } : {}) }];
    disp.edits = [...(disp.edits || []), { id: this.generateId('de'), dispatchId, productId: item.productId, productName: item.productName, oldQty: 0, newQty: item.quantity, changedBy: this.currentUser.fullName, reason: `Added: ${reason}`, createdAt: new Date().toISOString() }];
    Object.assign(disp, repriceDispatch(disp));
    this.persistState();
  }

  /** What a store pays for one unit: the product's MRP less the store's (or its chain's) margin for that brand. */
  public storeUnitPrice(storeId: string | undefined, productId: string): number {
    const product = this.products.find((p) => p.id === productId);
    if (!product?.mrp || !storeId) return 0;
    const branch = this.branches.find((b) => b.id === storeId);
    const chain = branch ? this.distributors.find((d) => d.id === branch.distributorId) : undefined;
    const margins = (branch?.defaultMargins || chain?.defaultMargins || this.retailers.find((r) => r.id === storeId)?.defaultMargins || this.distributors.find((d) => d.id === storeId)?.defaultMargins) as Record<string, { pct: number; type: string; perUnitPrices?: Record<string, number> }> | undefined;
    const margin = margins?.[product.brandCode];
    if (!margin) return 0;
    const fixed = margin.perUnitPrices?.[product.id];
    if (fixed) return fixed;
    return margin.type === 'MARKUP' ? Math.round((product.mrp / (1 + margin.pct / 100)) * 100) / 100 : Math.round(product.mrp * (1 - margin.pct / 100) * 100) / 100;
  }

  /**
   * The office corrects what the store is charged: a product's rate, or the order's payment terms.
   * Every change is kept with its reason; the store order follows on the server.
   */
  public editDispatchPricing(dispatchId: string, changes: { rates?: Record<string, number>; paymentTerms?: string }, reason: string): Dispatch {
    const disp = this.dispatches.find((d) => d.id === dispatchId);
    if (!disp) throw new Error('This dispatch order was not found. Refresh and try again.');
    if (!reason.trim()) throw new Error('Say why the rate or terms are changing. It goes in the history.');
    const at = new Date().toISOString();
    const log: DispatchPriceEdit[] = [];
    for (const [productId, rate] of Object.entries(changes.rates || {})) {
      const item = disp.items.find((i) => i.productId === productId);
      if (!item || !(rate >= 0) || (item.unitPrice || 0) === rate) continue;
      log.push({ id: this.generateId('dpe'), field: 'RATE', productId, productName: item.productName, from: String(item.unitPrice || 0), to: String(rate), changedBy: this.currentUser.fullName, reason: reason.trim(), createdAt: at });
      item.unitPrice = rate;
    }
    const terms = changes.paymentTerms?.trim();
    if (terms !== undefined && terms !== (disp.paymentTerms || '')) {
      log.push({ id: this.generateId('dpe'), field: 'TERMS', from: disp.paymentTerms || 'None', to: terms || 'None', changedBy: this.currentUser.fullName, reason: reason.trim(), createdAt: at });
      disp.paymentTerms = terms || undefined;
      if (disp.dispatchDateAd) {
        const due = paymentDueDate(disp.dispatchDateAd, disp.paymentTerms);
        disp.paymentDueDateAd = due || undefined;
        disp.paymentDueDateBs = due ? adToBs(`${due}T12:00:00`).formatted : undefined;
      }
    }
    if (!log.length) return disp;
    disp.priceEdits = [...(disp.priceEdits || []), ...log];
    Object.assign(disp, repriceDispatch(disp));
    this.persistState();
    return disp;
  }

  /** Give a delivery to a rider, or take it back (riderId empty). Their day plan shows it. */
  public assignDispatchRider(dispatchId: string, riderId: string): Dispatch {
    const disp = this.dispatches.find((d) => d.id === dispatchId);
    if (!disp) throw new Error('This dispatch order was not found. Refresh and try again.');
    const rider = riderId ? this.users.find((u) => u.id === riderId && u.active !== false) : undefined;
    if (riderId && !rider) throw new Error('Choose an active staff member to deliver this.');
    if ((disp.riderId || '') === (riderId || '')) return disp;
    disp.riderId = rider?.id;
    disp.riderName = rider?.fullName;
    disp.statusHistory = [...(disp.statusHistory || []), { status: dispatchStatus(disp), at: new Date().toISOString(), byName: this.currentUser.fullName, note: rider ? `Delivery given to ${rider.fullName}` : 'Delivery rider removed' }];
    // Put it on the rider's route today (and take it off anyone else's), when this person plans routes.
    // Otherwise the rider's own beat plan adds it when they open it.
    this.ensureDeliveryStops(getTodayAd());
    this.persistState();
    return disp;
  }

  /**
   * The rider could not hand an order over. The order stays open (it goes on a new stop to try again)
   * and the reason goes in its history, where the office sees it.
   */
  public recordFailedDelivery(dispatchId: string, reason: string): Dispatch {
    const disp = this.dispatches.find((d) => d.id === dispatchId);
    if (!disp) throw new Error('This delivery was not found. Refresh and try again.');
    if (!reason.trim()) throw new Error('Say why it was not delivered.');
    disp.statusHistory = [...(disp.statusHistory || []), { status: dispatchStatus(disp), at: new Date().toISOString(), byName: this.currentUser.fullName, note: `Not delivered: ${reason.trim().slice(0, 200)}` }];
    this.persistState();
    return disp;
  }

  /** The rider marks their delivery done from their day plan. A packed order is dispatched first. */
  public completeDelivery(dispatchId: string, note?: string, photos?: string | string[]): Dispatch {
    const disp = this.dispatches.find((d) => d.id === dispatchId);
    if (!disp) throw new Error('This delivery was not found. Refresh and try again.');
    if (dispatchStatus(disp) === 'ORDER_RECEIVED' || dispatchStatus(disp) === 'PACKED') this.setDispatchStatus(dispatchId, 'DISPATCHED', { note: 'Picked up for delivery' });
    const done = this.setDispatchStatus(dispatchId, 'DELIVERED', { note: note || `Delivered by ${this.currentUser.fullName}`, ...challanPhotoFields(photos, DELIVERY_PHOTO_LIMIT) });
    // Marked from the job list without checking in: a delivery-only stop with nothing left is done.
    const today = getTodayAd();
    for (const beat of this.beatItems) {
      if (beat.dateAd !== today || beat.visitType !== 'DELIVERY' || beat.status !== 'PENDING' || beat.checkedInAt || !beat.dispatchIds?.includes(dispatchId)) continue;
      const left = beat.dispatchIds.filter((id) => { const d = this.dispatches.find((x) => x.id === id); return d && dispatchStatus(d) !== 'DELIVERED' && dispatchStatus(d) !== 'CANCELLED'; });
      if (!left.length) { beat.status = 'VISITED'; beat.checkedOutAt = new Date().toISOString(); }
    }
    this.persistState();
    return done;
  }

  // Stock counts
  public getStockCounts(): StockCount[] {
    return this.stockCounts;
  }

  /** This visit's saved count (or sales entry), if the rider already saved one. */
  public getVisitStockCount(visitId: string, mode: 'COUNT' | 'SALES' = 'COUNT', officerId?: string): StockCount | undefined {
    const who = officerId || this.currentUser.id;
    return this.stockCounts.find((count) => count.visitId === visitId && (count.mode || 'COUNT') === mode && count.officerId === who);
  }

  /**
   * Save a visit's stock count. A rider can save, come back and change the numbers until they check
   * out, so a second save of the same visit and kind updates the one record instead of adding another.
   */
  public saveVisitStockCount(count: Omit<StockCount, 'id' | 'createdAt' | 'officerId' | 'officerName'> & { visitId: string }): StockCount {
    const existing = this.getVisitStockCount(count.visitId, count.mode || 'COUNT');
    if (!existing) return this.recordStockCount(count);
    existing.items = count.items;
    existing.storeName = count.storeName;
    existing.dateAd = count.dateAd;
    existing.dateBs = count.dateBs;
    this.persistState();
    return existing;
  }

  public recordStockCount(count: Omit<StockCount, 'id' | 'createdAt' | 'officerId' | 'officerName'>): StockCount {
    const newCount: StockCount = {
      ...count,
      id: this.generateId('sc'),
      officerId: this.currentUser.id,
      officerName: this.currentUser.fullName,
      createdAt: new Date().toISOString(),
    };
    this.stockCounts.unshift(newCount);

    this.persistState();
    return newCount;
  }

  // Orders
  /**
   * Commercial orders only. Marketing sends live in their own collection; any
   * older order still carrying the marketing flag is excluded here, at the one
   * place every screen, report and export reads orders from.
   */
  public getOrders(brandCode?: BrandCode): Order[] {
    const user = this.getCurrentUser();
    let list = this.orders.some((o) => o.isMarketing) ? this.orders.filter((o) => !o.isMarketing) : this.orders;
    if (!user.is_super_admin && !user.isSuperAdmin && user.assignedBrands && user.assignedBrands.length > 0 && !user.assignedBrands.includes('ALL')) {
      list = list.filter((o) => user.assignedBrands!.includes(o.brandCode));
    }
    const brand = brandCode || this.activeBrandFilter;
    if (brand && brand !== 'ALL') {
      list = list.filter((o) => o.brandCode === brand);
    }
    if (!brandCode && this.getActiveSubBrandFilter()) list = list.filter((o) => o.items.some((item) => this.inActiveSubBrand(item.productId, item.subBrandId)));
    return list;
  }

  private findCustomer(phone: string): Customer | undefined {
    const digits = phoneDigits(phone);
    return digits ? this.customers.find((c) => phoneDigits(c.phone) === digits) : undefined;
  }

  /** The customer to update alongside another record, or undefined when this account may not change customers (so no save gets stuck). */
  private editableCustomer(phone: string): Customer | undefined {
    if (!this.server && !canPerform(this.currentUser, 'customers', 'EDIT') && !canWorkOrders(this.currentUser)) return undefined;
    return this.findCustomer(phone);
  }

  public getOrderById(id: string): Order | undefined {
    return this.orders.find((o) => o.id === id && !o.isMarketing);
  }

  public addOrder(order: Omit<Order, 'id' | 'createdAt' | 'orderNumber'> & { orderNumber?: string; id?: string }): Order {
    if ((order as Partial<Order>).isMarketing) throw new Error('Marketing sends are created from the influencer profile, not as orders.');
    assertActiveOrderOption(this.getOrderOptions(), 'channels', order.platform);
    assertActiveOrderOption(this.getOrderOptions(), 'deliveryMethods', order.deliveryMethod);
    const newOrder: Order = {
      ...order,
      // The server replaces this with the short ID (for example FOR-0421) when it saves the order.
      orderNumber: order.orderNumber?.trim() || pendingDocumentId(),
      id: order.id && /^ord_[A-Za-z0-9_-]{6,120}$/.test(order.id) && !this.orders.some((o) => o.id === order.id) ? order.id : this.generateId('ord'),
      createdAt: new Date().toISOString(),
    };
    delete newOrder.isMarketing; delete newOrder.influencerId; delete newOrder.influencerHandle; delete newOrder.contentReceived;
    // Online orders start Dispatched and are marked Delivered 24 hours later by the server (see order-auto-flow).
    delete newOrder.autoDeliverAt; delete newOrder.autoDelivered;
    if (startsDispatched(newOrder)) { newOrder.status = 'DISPATCHED'; newOrder.dispatchedDateAd = newOrder.dispatchedDateAd || getTodayAd(); newOrder.autoDeliverAt = autoDeliverTimeFor(Date.now()); }

    this.orders.unshift(newOrder);

    // Update Customer 360 record
    const customer = this.findCustomer(newOrder.customerPhone);
    if (customer) {
      customer.totalOrders += 1;
      if (!customer.lastOrderDate || newOrder.orderDateAd > customer.lastOrderDate) customer.lastOrderDate = newOrder.orderDateAd;
      if (!customer.brandsPurchased.includes(newOrder.brandCode)) {
        customer.brandsPurchased.push(newOrder.brandCode);
      }
      // A replacement for an exchange is not a new purchase, so it earns no order karma.
      if (!newOrder.exchangeReturnId && !newOrder.exchangeRequested) {
        const { updatedCustomer } = applyKarmaEvent(customer, 'ORDER_PLACED', KARMA_RULES.ORDER_PLACED, 'Order placed');
        Object.assign(customer, updatedCustomer);
      }
    } else {
      const newCust: Customer = {
        id: this.generateId('cust'),
        phone: newOrder.customerPhone,
        name: newOrder.customerName,
        city: newOrder.district,
        province: newOrder.province,
        firstOrderDate: newOrder.orderDateAd,
        lastOrderDate: newOrder.orderDateAd,
        totalOrders: 1,
        totalDelivered: 0,
        totalReturns: 0,
        totalDeliveryFailures: 0,
        totalCancellations: 0,
        totalComplaints: 0,
        totalReviews: 0,
        karmaScore: 72,
        segment: 'NEW',
        activeFlags: [],
        brandsPurchased: [newOrder.brandCode],
      };
      this.customers.unshift(newCust);
    }

    this.logActivity('CREATED_ORDER', 'ORDER', newOrder.id, {
      amount: newOrder.totalAmount,
    });
    this.persistState();

    this.emitOrderRealtimeEvent({
      eventType: 'INSERT',
      new: newOrder,
    });

    return newOrder;
  }

  /**
   * Save a change to an order. The server rebuilds the trusted history (who,
   * when, field, old, new) and moves customer totals when the phone changes;
   * the entries added here only make the change visible before the next refresh.
   */
  public updateOrder(
    id: string,
    updates: Partial<Order>,
    _editorName?: string,
    reason?: string
  ): Order | null {
    const idx = this.orders.findIndex((o) => o.id === id);
    if (idx === -1) return null;

    const existing = this.orders[idx];
    if (updates.platform !== undefined) assertActiveOrderOption(this.getOrderOptions(), 'channels', updates.platform, existing.platform);
    if (updates.deliveryMethod !== undefined) assertActiveOrderOption(this.getOrderOptions(), 'deliveryMethods', updates.deliveryMethod, existing.deliveryMethod);
    const clean = { ...updates };
    delete (clean as any).orderNumber; delete (clean as any).legacyOrderNumber; delete (clean as any).editHistory; delete (clean as any).id; delete (clean as any).createdAt; delete clean.isMarketing;
    const next: Order = { ...existing, ...clean };
    if (JSON.stringify(next) === JSON.stringify(existing)) return existing;
    const entries = historyEntries(existing, next, { id: this.currentUser.id, name: this.currentUser.fullName }, { reason: reason?.trim() || undefined });
    next.editHistory = [...entries, ...(existing.editHistory || [])];
    // Only the fields this person actually changed. If someone else saved first, the server
    // applies just these on top of their version, so nothing they changed elsewhere is lost.
    const fields = Object.keys(clean).filter((key) => JSON.stringify((clean as any)[key]) !== JSON.stringify((existing as any)[key]));
    (next as any)._edit = { token: globalThis.crypto.randomUUID(), fields, ...(reason?.trim() ? { reason: reason.trim() } : {}) };

    this.orders[idx] = next;
    this.persistState();

    this.emitOrderRealtimeEvent({
      eventType: 'UPDATE',
      new: this.orders[idx],
    });

    return this.orders[idx];
  }

  /**
   * Move an order along: Pending -> Dispatched -> Delivered, or Cancelled. Keeps the order's history,
   * the customer's delivered/cancelled counts and karma in step, and closes an open delivery failure
   * when the parcel finally arrives. Undoing a status (a wrong click) reverses its customer effects.
   * Failed, Returned and Exchanged are set by their own forms, not here.
   */
  public setOrderStatus(id: string, status: ManualOrderStatus, options: { dateAd?: string; reason?: string; fromFailureId?: string } = {}): Order | null {
    if (!canWorkOrders(this.currentUser)) throw new Error('You do not have permission to change order status.');
    if (!MANUAL_ORDER_STATUSES.includes(status)) throw new Error('Choose Pending, Dispatched, Delivered or Cancelled.');
    const order = this.getOrderById(id);
    if (!order) return null;
    if (order.status === status) return order;
    if (status === 'CANCELLED' && !options.reason?.trim()) throw new Error('Give a short reason for cancelling.');
    const previous = order.status;
    const dateAd = options.dateAd || getTodayAd();
    const updates: Partial<Order> = { status };
    if (status === 'DISPATCHED') updates.dispatchedDateAd = order.dispatchedDateAd || dateAd;
    if (status === 'DELIVERED') { updates.deliveredDateAd = dateAd; if (!order.dispatchedDateAd) updates.dispatchedDateAd = dateAd; }
    if (status === 'CANCELLED') updates.cancelledDateAd = dateAd;
    const updated = this.updateOrder(id, updates, undefined, options.reason || (previous === 'DELIVERED' || previous === 'CANCELLED' ? `Status corrected from ${previous.toLowerCase()}` : undefined));
    if (!updated) return null;

    const customer = this.editableCustomer(order.customerPhone);
    if (customer) {
      const ref = `Order #${order.orderNumber}`;
      let next = customer;
      if (status === 'DELIVERED') {
        next = { ...next, totalDelivered: (next.totalDelivered || 0) + 1 };
        next = applyKarmaEvent(next, 'ORDER_DELIVERED', KARMA_RULES.ORDER_DELIVERED, `Delivered: ${ref}`).updatedCustomer;
      } else if (previous === 'DELIVERED') {
        next = { ...next, totalDelivered: Math.max(0, (next.totalDelivered || 0) - 1) };
        next = applyKarmaEvent(next, 'CORRECTION', -KARMA_RULES.ORDER_DELIVERED, `Delivery undone: ${ref}`).updatedCustomer;
      }
      if (status === 'CANCELLED') {
        next = { ...next, totalCancellations: (next.totalCancellations || 0) + 1 };
        next = applyKarmaEvent(next, 'ORDER_CANCELLATION', KARMA_RULES.ORDER_CANCELLATION, `Cancelled: ${ref} (${options.reason!.trim()})`).updatedCustomer;
      } else if (previous === 'CANCELLED') {
        next = { ...next, totalCancellations: Math.max(0, (next.totalCancellations || 0) - 1) };
        next = applyKarmaEvent(next, 'CORRECTION', -KARMA_RULES.ORDER_CANCELLATION, `Cancellation undone: ${ref}`).updatedCustomer;
      }
      if (next !== customer) Object.assign(customer, next);
    }

    // The parcel arrived after a failed attempt: the open failure is resolved with it.
    if (status === 'DELIVERED') {
      for (const failure of this.deliveryFailures) {
        if (failure.orderId !== id || failure.id === options.fromFailureId) continue;
        if (['FAILED', 'REATTEMPT_SCHEDULED', undefined].includes(failure.status as any)) failure.status = 'DELIVERED';
      }
    }
    this.logActivity('SETTING_CHANGED', 'ORDER', id, { action: `ORDER_${status}`, orderNumber: order.orderNumber, previous });
    this.persistState();
    return updated;
  }

  public deleteOrder(id: string): boolean {
    const prevLen = this.orders.length;
    this.orders = this.orders.filter((o) => o.id !== id);
    if (this.orders.length !== prevLen) {
      this.persistState();
      this.emitOrderRealtimeEvent({
        eventType: 'DELETE',
        old: { id },
      });
      return true;
    }
    return false;
  }

  public subscribeToOrders(callback: (event: OrderRealtimeEvent) => void): () => void {
    this.orderSubscribers.add(callback);
    return () => {
      this.orderSubscribers.delete(callback);
    };
  }

  private emitOrderRealtimeEvent(event: OrderRealtimeEvent) {
    this.orderSubscribers.forEach((cb) => {
      try {
        cb(event);
      } catch (err) {
        console.error('Order subscriber error:', err);
      }
    });
    if (!this.server && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('BB_ORDER_REALTIME', { detail: event }));
    }
  }

  public getLastCatalogUpdate() {
    const activeProds = this.products.filter((p) => p.active !== false);
    const activeCombos = this.combos.filter((c) => c.active !== false && c.isActive !== false);
    const activeBrands = this.getBrands('ACTIVE');
    return {
      activeProductsCount: activeProds.length,
      activeCombosCount: activeCombos.length,
      activeBrandsCount: activeBrands.length,
      lastUpdatedText: 'Live & Synced',
      newProductsCount: 0,
      newCombosCount: 0,
    };
  }

  // Delivery Failures
  public getDeliveryFailures(brandCode?: BrandCode): DeliveryFailure[] {
    const user = this.getCurrentUser();
    let list = this.deliveryFailures;
    if (!user.is_super_admin && !user.isSuperAdmin && user.assignedBrands && user.assignedBrands.length > 0 && !user.assignedBrands.includes('ALL')) {
      list = list.filter((df) => user.assignedBrands!.includes(df.brandCode));
    }
    const brand = brandCode || this.activeBrandFilter;
    if (brand && brand !== 'ALL') {
      list = list.filter((df) => df.brandCode === brand);
    }
    if (!brandCode && this.getActiveSubBrandFilter()) list = list.filter((df) => (() => { const order = this.orders.find((o) => o.id === df.orderId); return !order || order.items.some((item) => this.inActiveSubBrand(item.productId, item.subBrandId)); })());
    return list;
  }

  /** Reasons staff can pick when a delivery fails. The built-in list is used until an admin saves their own. */
  // ------------------------------------------------------------------ Customer calls (online, separate from store calls)
  /** Dashboards a Super Admin shared with everyone. */
  public getDashboardTemplates(): PublishedTemplate[] { return structuredClone(this.dashboardTemplates); }
  public setDashboardTemplates(list: PublishedTemplate[]): void {
    if (!(this.currentUser.isSuperAdmin || this.currentUser.is_super_admin)) throw new Error('Only Super Admins share dashboards with everyone.');
    this.dashboardTemplates = cleanTemplates(list); this.persistState();
  }

  public getFollowUpPlan(): FollowUpPlan { return structuredClone(this.followUpPlan || DEFAULT_FOLLOW_UP_PLAN); }
  public isFollowUpPlanSaved(): boolean { return !!this.followUpPlan; }
  public setFollowUpPlan(plan: FollowUpPlan): void { this.followUpPlan = validateFollowUpPlan(plan); this.persistState(); }

  public getCustomerCalls(): CustomerCall[] {
    return [...this.customerCalls].sort((a, b) => (b.createdAt || b.dateAd).localeCompare(a.createdAt || a.dateAd));
  }

  public logCustomerCall(input: Omit<CustomerCall, 'id' | 'createdAt' | 'officerId' | 'officerName' | 'dateAd' | 'dateBs'> & { dateAd?: string }): CustomerCall {
    const name = String(input.customerName || '').trim();
    const phone = String(input.customerPhone || '').trim();
    if (!name && !phone) throw new Error('Enter the customer’s name or phone number.');
    if (input.outcome === 'CALL_BACK' && !input.callbackDateAd) throw new Error('Choose when to call back.');
    const dateAd = input.dateAd || getTodayAd();
    const call: CustomerCall = {
      ...input, customerName: name || phone, customerPhone: phone,
      notes: input.notes?.trim() ? input.notes.trim().slice(0, 1000) : undefined,
      id: this.generateId('ccall'), officerId: this.currentUser.id, officerName: this.currentUser.fullName,
      dateAd, dateBs: dateAd === getTodayAd() ? getTodayBs() : adToBs(`${dateAd}T12:00:00`).formatted, createdAt: new Date().toISOString(),
    };
    for (const key of Object.keys(call) as (keyof CustomerCall)[]) if (call[key] === undefined) delete call[key];
    this.customerCalls.unshift(call);
    this.persistState();
    return call;
  }

  // ------------------------------------------------------------------ Sales and offers (online campaigns)
  public getCampaigns(): SaleCampaign[] {
    return [...this.campaigns].sort((a, b) => b.startsAt.localeCompare(a.startsAt));
  }
  public getCampaign(id: string): SaleCampaign | undefined { return this.campaigns.find((entry) => entry.id === id); }

  /** Create or update a sale. Checked with the same rules the server uses. */
  public saveCampaign(input: Partial<SaleCampaign>): SaleCampaign {
    if (!canManageSales(this.currentUser)) throw new Error('Managing sales and offers needs Settings or Marketing edit access.');
    const existing = input.id ? this.campaigns.find((entry) => entry.id === input.id) : undefined;
    const clean = validateCampaign({ ...input, offers: (input.offers || []).map((offer) => ({ ...offer, id: offer.id || this.generateId('offer') })) });
    const now = new Date().toISOString();
    const saved: SaleCampaign = { ...clean, id: existing?.id || this.generateId('campaign'), createdAt: existing?.createdAt || now, createdBy: existing?.createdBy || this.currentUser.fullName, updatedAt: now };
    if (existing) Object.assign(existing, saved); else this.campaigns.push(saved);
    this.persistState();
    return saved;
  }

  /** Schedule, pause, resume or end a sale. Ending keeps it for reports; orders already priced keep their prices. */
  public setCampaignStatus(id: string, status: SaleCampaign['status']): SaleCampaign {
    const campaign = this.campaigns.find((entry) => entry.id === id);
    if (!campaign) throw new Error('This sale no longer exists.');
    return this.saveCampaign({ ...campaign, status, ...(status === 'ENDED' ? { endedAt: new Date().toISOString() } : {}) });
  }

  /** A copy as a new draft (or template): fresh offer IDs, so limits and reports start again. */
  public duplicateCampaign(id: string, options: { asTemplate?: boolean; name?: string; startsAt?: string; endsAt?: string } = {}): SaleCampaign {
    const source = this.campaigns.find((entry) => entry.id === id);
    if (!source) throw new Error('This sale no longer exists.');
    const { id: _id, createdAt: _c, createdBy: _b, updatedAt: _u, endedAt: _e, ...rest } = source;
    return this.saveCampaign({ ...rest, name: options.name || `${source.name} (copy)`, status: 'DRAFT', isTemplate: !!options.asTemplate,
      startsAt: options.startsAt || source.startsAt, endsAt: options.endsAt || source.endsAt, offers: source.offers.map((offer) => ({ ...offer, id: '' })) });
  }

  /** Drafts and templates can be deleted. A sale that priced orders is ended instead, so its reports stay. */
  public deleteCampaign(id: string): void {
    if (!canManageSales(this.currentUser)) throw new Error('Managing sales and offers needs Settings or Marketing edit access.');
    const used = this.orders.some((order) => order.campaignIds?.includes(id) || order.appliedOffers?.some((entry) => entry.campaignId === id));
    if (used) throw new Error('Orders were priced with this sale. End it instead so its results stay in the reports.');
    this.campaigns = this.campaigns.filter((entry) => entry.id !== id);
    this.persistState();
  }

  public getFailureReasons(includeArchived = false): FailureReason[] {
    const saved = this.failureReasons;
    const merged: FailureReason[] = [...saved];
    for (const name of DEFAULT_FAILURE_REASONS) {
      if (!saved.some((row) => sameName(row.name, name) || row.id === lookupId('reason', name))) merged.push({ id: lookupId('reason', name), name, isArchived: false, createdAt: '' });
    }
    return includeArchived ? merged : merged.filter((row) => !row.isArchived);
  }

  public addFailureReason(name: string): FailureReason {
    return this.addLookup('failureReasons', 'reason', name, this.getFailureReasons(true)) as FailureReason;
  }

  /** Banks for cheque forms: Nepal's banks, plus any staff added, A to Z. */
  public getBanks(includeArchived = false): Bank[] {
    const merged: Bank[] = [...this.banks];
    for (const name of DEFAULT_BANKS) {
      if (!this.banks.some((row) => sameName(row.name, name) || row.id === lookupId('bank', name))) merged.push({ id: lookupId('bank', name), name, isArchived: false, createdAt: '' });
    }
    // Names already used on cheques stay pickable.
    for (const cheque of this.cheques) {
      const name = (cheque.bankName || '').trim();
      if (name && !merged.some((row) => sameName(row.name, name))) merged.push({ id: lookupId('bank', name), name, isArchived: false, createdAt: '' });
    }
    return merged.filter((row) => includeArchived || !row.isArchived).sort((a, b) => a.name.localeCompare(b.name));
  }

  /** Adds the bank if the name is new (case ignored) and returns it; returns the existing one otherwise. */
  public addBank(name: string): Bank {
    return this.addLookup('banks', 'bank', name, this.getBanks(true)) as Bank;
  }

  /**
   * Where a customer may have bought from: our own active sales channels, the usual outside places, anything
   * staff added, and any name already used on a feedback entry, A to Z.
   */
  public getPurchasePlatforms(includeArchived = false): PurchasePlatform[] {
    const merged: PurchasePlatform[] = [...this.purchasePlatforms];
    const offer = (name: string) => {
      const clean = (name || '').trim();
      if (clean && !merged.some((row) => sameName(row.name, clean) || row.id === lookupId('platform', clean))) merged.push({ id: lookupId('platform', clean), name: clean, isArchived: false, createdAt: '' });
    };
    for (const channel of this.getOrderOptions().channels) if (channel.active) offer(channel.name);
    for (const name of DEFAULT_PURCHASE_PLATFORMS) offer(name);
    for (const entry of this.feedbackEntries) offer(entry.purchasePlatform || '');
    return merged.filter((row) => includeArchived || !row.isArchived).sort((a, b) => a.name.localeCompare(b.name));
  }

  /** Adds the platform if the name is new (case ignored) and returns it; returns the existing one otherwise. */
  public addPurchasePlatform(name: string): PurchasePlatform {
    return this.addLookup('purchasePlatforms', 'platform', name, this.getPurchasePlatforms(true)) as PurchasePlatform;
  }

  /**
   * Reasons offered on the return form: the standard ones in their usual order, then any staff added.
   * A reason already used on a saved return stays available (and filterable) even if it was never added to the list.
   */
  public getReturnReasons(includeArchived = false): ReturnReasonOption[] {
    const saved = this.returnReasons;
    const merged: ReturnReasonOption[] = [];
    for (const name of DEFAULT_RETURN_REASONS) {
      const id = lookupId('return-reason', name);
      const kept = saved.find((row) => row.id === id);
      if (kept) merged.push(kept);
      else if (!saved.some((row) => sameName(row.name, name))) merged.push({ id, name, isArchived: false, createdAt: '' });
    }
    for (const row of saved) if (!merged.includes(row)) merged.push(row);
    // Our own packing-error and RTO tickets use their own wording; only customer returns add reasons here.
    for (const entry of this.returns) {
      const name = (entry.reasonCategory || '').trim();
      if (name && isCustomerReturn(entry) && !merged.some((row) => sameName(row.name, name))) merged.push({ id: lookupId('return-reason', name), name, isArchived: false, createdAt: '' });
    }
    return includeArchived ? merged : merged.filter((row) => !row.isArchived);
  }

  /** Adds the reason if the name is new (case ignored) and returns it; returns the existing one otherwise. */
  public addReturnReason(name: string): ReturnReasonOption {
    return this.addLookup('returnReasons', 'return-reason', name, this.getReturnReasons(true)) as ReturnReasonOption;
  }

  public getOpenDeliveryFailure(orderId: string): DeliveryFailure | undefined {
    return this.deliveryFailures.find((df) => df.orderId === orderId && (!df.status || df.status === 'FAILED' || df.status === 'REATTEMPT_SCHEDULED'));
  }

  public addDeliveryFailure(failure: Omit<DeliveryFailure, 'id' | 'createdAt'>): DeliveryFailure {
    if (failure.deliveryMethod) assertActiveOrderOption(this.getOrderOptions(), 'deliveryMethods', failure.deliveryMethod);
    if (isOtherReason(failure.reason) && !failure.reasonDetail?.trim()) throw new Error('Write the reason when Other is chosen.');
    const now = new Date().toISOString();
    const attempt: DeliveryAttempt = { attempt: failure.attempts || 1, dateAd: failure.dateAd, dateBs: failure.dateBs, reason: failure.reason,
      ...(failure.reasonDetail?.trim() ? { reasonDetail: failure.reasonDetail.trim() } : {}),
      ...(failure.remarks ? { remarks: failure.remarks } : {}), loggedBy: this.currentUser.fullName, loggedAt: now };
    const newDf: DeliveryFailure = {
      ...failure,
      attempts: failure.attempts || 1,
      status: failure.status || 'FAILED',
      attemptLog: [attempt],
      id: this.generateId('df'),
      createdAt: now,
    };
    this.deliveryFailures.unshift(newDf);

    // The order itself shows as Failed. This is a delivery failure, not a return.
    const order = this.orders.find((o) => o.id === newDf.orderId);
    if (order && order.status !== 'DELIVERED' && canWorkOrders(this.currentUser)) order.status = 'FAILED';

    const customer = this.editableCustomer(newDf.customerPhone);
    if (customer) {
      customer.totalDeliveryFailures += 1;
      const { updatedCustomer } = applyKarmaEvent(
        customer,
        'DELIVERY_FAILURE',
        KARMA_RULES.DELIVERY_FAILURE,
        `Delivery failure: ${failureReasonLabel(newDf)} (Order #${newDf.orderNumber})`
      );
      Object.assign(customer, updatedCustomer);
    }

    this.persistState();
    return newDf;
  }

  /** A further failed attempt on an order that already has an open failure. Never a duplicate record. */
  public addDeliveryAttempt(failureId: string, attempt: { dateAd: string; dateBs: string; reason: string; reasonDetail?: string; remarks?: string; reattemptDateAd?: string; reattemptDateBs?: string }): DeliveryFailure | null {
    const failure = this.deliveryFailures.find((df) => df.id === failureId);
    if (!failure) return null;
    if (isOtherReason(attempt.reason) && !attempt.reasonDetail?.trim()) throw new Error('Write the reason when Other is chosen.');
    const detail = attempt.reasonDetail?.trim() || '';
    const number = (failure.attempts || failure.attemptLog?.length || 1) + 1;
    const log: DeliveryAttempt[] = failure.attemptLog?.length ? [...failure.attemptLog]
      : [{ attempt: 1, dateAd: failure.dateAd, dateBs: failure.dateBs, reason: failure.reason, ...(failure.reasonDetail ? { reasonDetail: failure.reasonDetail } : {}), ...(failure.remarks ? { remarks: failure.remarks } : {}), loggedBy: '', loggedAt: failure.createdAt }];
    log.push({ attempt: number, dateAd: attempt.dateAd, dateBs: attempt.dateBs, reason: attempt.reason, ...(detail ? { reasonDetail: detail } : {}), ...(attempt.remarks ? { remarks: attempt.remarks } : {}), loggedBy: this.currentUser.fullName, loggedAt: new Date().toISOString() });
    // The failure shows its latest reason; an earlier "Other" explanation does not carry over to a different reason.
    if (detail) failure.reasonDetail = detail; else delete failure.reasonDetail;
    Object.assign(failure, { attempts: number, attemptLog: log, reason: attempt.reason, dateAd: attempt.dateAd, dateBs: attempt.dateBs,
      status: attempt.reattemptDateAd ? 'REATTEMPT_SCHEDULED' : 'FAILED',
      ...(attempt.remarks ? { remarks: attempt.remarks } : {}),
      ...(attempt.reattemptDateAd ? { reattemptDateAd: attempt.reattemptDateAd, reattemptDateBs: attempt.reattemptDateBs } : {}) });
    const order = this.orders.find((o) => o.id === failure.orderId);
    if (order && order.status !== 'DELIVERED' && canWorkOrders(this.currentUser)) order.status = 'FAILED';
    const customer = this.editableCustomer(failure.customerPhone);
    if (customer) {
      customer.totalDeliveryFailures += 1;
      Object.assign(customer, applyKarmaEvent(customer, 'DELIVERY_FAILURE', KARMA_RULES.DELIVERY_FAILURE, `Delivery attempt ${number} failed: ${failureReasonLabel({ reason: attempt.reason, reasonDetail: detail })} (Order #${failure.orderNumber})`).updatedCustomer);
    }
    this.persistState();
    return failure;
  }

  /** Record that the courier was asked where a returning (RTO) parcel is, and what they said. */
  public chaseRto(failureId: string, note: string): DeliveryFailure {
    const failure = this.deliveryFailures.find((df) => df.id === failureId);
    if (!failure) throw new Error('This delivery failure no longer exists.');
    const text = note.trim().replace(/\s+/g, ' ').slice(0, 300);
    if (!text) throw new Error('Write what the courier said, e.g. "In transit, back by Friday".');
    failure.rtoChases = [...(failure.rtoChases || []), { dateAd: getTodayAd(), byName: this.currentUser.fullName, note: text }].slice(-30);
    this.persistState();
    return failure;
  }

  public updateDeliveryFailure(
    id: string,
    updates: Partial<DeliveryFailure>
  ): DeliveryFailure | null {
    const failure = this.deliveryFailures.find((df) => df.id === id);
    if (!failure) return null;

    Object.assign(failure, updates);

    if (updates.status === 'DELIVERED') {
      this.logActivity('TASK_COMPLETED', 'ORDER', failure.orderId, {
        action: 'DELIVERY_REATTEMPT_SUCCEEDED',
        orderNumber: failure.orderNumber,
        customer: failure.customerName,
      });
      // The order becomes Delivered too; that also updates the customer's count and karma once.
      const order = this.getOrderById(failure.orderId);
      if (order && order.status !== 'DELIVERED' && canWorkOrders(this.currentUser)) {
        this.setOrderStatus(order.id, 'DELIVERED', { dateAd: updates.dateAd, fromFailureId: failure.id });
      }
    } else if (updates.status === 'REATTEMPT_SCHEDULED') {
      this.logActivity('TASK_CREATED', 'ORDER', failure.orderId, {
        action: 'REATTEMPT_SCHEDULED',
        orderNumber: failure.orderNumber,
        date: updates.reattemptDateAd,
        assignedTo: updates.assignedTo,
      });
    } else if (updates.status === 'RETURNED_TO_WAREHOUSE') {
      if (!failure.rtoDateAd) failure.rtoDateAd = getTodayAd();
      this.logActivity('SETTING_CHANGED', 'ORDER', failure.orderId, {
        action: 'RETURNED_TO_WAREHOUSE_RTO',
        orderNumber: failure.orderNumber,
      });
      // The parcel is now on its way back: one RTO ticket tracks it until it is checked in.
      if (!this.returns.some((entry) => entry.deliveryFailureId === failure.id) && this.canWorkReturns('CREATE')) {
        const ticket = buildRtoTicket(failure, this.getOrderById(failure.orderId), { todayAd: getTodayAd(), todayBs: getTodayBs(), nowIso: new Date().toISOString(), by: this.currentUser.fullName });
        this.returns.unshift({ ...ticket, id: this.generateId('ret_item'), createdAt: new Date().toISOString() });
      }
    } else if (updates.status === 'CANCELLED') {
      this.logActivity('SETTING_CHANGED', 'ORDER', failure.orderId, {
        action: 'DELIVERY_CANCELLED_BY_CUSTOMER',
        orderNumber: failure.orderNumber,
      });
      // The order itself is cancelled too, so it leaves the open-orders list and the customer's record shows it.
      const order = this.getOrderById(failure.orderId);
      if (order && order.status !== 'CANCELLED' && order.status !== 'DELIVERED' && canWorkOrders(this.currentUser)) {
        this.setOrderStatus(order.id, 'CANCELLED', { reason: 'Cancelled after a failed delivery' });
      }
    }

    this.persistState();
    return failure;
  }

  // Returns
  /** Customer returns and exchanges, one row per product: what return rates, karma and product metrics count. */
  public getReturns(brandCode?: BrandCode): ReturnEntry[] {
    return returnRowsForMetrics(this.getOrderIssues(brandCode));
  }

  /** Every ticket: customer returns, packing errors and RTO parcels. */
  public getOrderIssues(brandCode?: BrandCode): ReturnEntry[] {
    const user = this.getCurrentUser();
    let list = this.returns;
    if (!user.is_super_admin && !user.isSuperAdmin && user.assignedBrands && user.assignedBrands.length > 0 && !user.assignedBrands.includes('ALL')) {
      list = list.filter((r) => user.assignedBrands!.includes(r.brandCode));
    }
    const brand = brandCode || this.activeBrandFilter;
    if (brand && brand !== 'ALL') {
      list = list.filter((r) => r.brandCode === brand);
    }
    if (!brandCode && this.getActiveSubBrandFilter()) list = list.filter((r) => this.inActiveSubBrand(r.productId));
    return list;
  }

  public addReturn(ret: Omit<ReturnEntry, 'id' | 'createdAt'>): ReturnEntry {
    const now = new Date().toISOString();
    const type: TicketType = ret.ticketType || (ret.orderStatus === 'Exchanged' ? 'EXCHANGE' : 'RETURN');
    // A new return is a ticket from the start: decided or not, the goods still have to come back.
    const stage: TicketStage = ret.stage || (ret.orderStatus === 'Pending' ? 'OPEN' : ret.orderStatus === 'Rejected' ? 'REJECTED' : 'RESOLVED');
    const resolutionType = ret.resolution?.type || resolutionFromLegacy(ret.orderStatus);
    const newRet: ReturnEntry = {
      ...ret,
      ticketType: type, stage, expectGoodsBack: ret.expectGoodsBack ?? true,
      ...(resolutionType && stage === 'RESOLVED' && !ret.resolution ? { resolution: { type: resolutionType, dateAd: ret.dateAd, by: this.currentUser.fullName } } : {}),
      ...(stage === 'RESOLVED' && !ret.resolvedDateAd ? { resolvedDateAd: getTodayAd() } : {}),
      timeline: ret.timeline || [{ at: now, by: this.currentUser.fullName, stage, note: `${TICKET_TYPE_LABEL[type]} logged: ${ret.lines && ret.lines.length > 1 ? ret.lines.map((line) => `${line.quantity}× ${line.productName}`).join(', ') : `${ret.quantity}× ${ret.productName}`} (${ret.reasonCategory}).` }],
      id: this.generateId('ret_item'),
      createdAt: now,
    };
    this.returns.unshift(newRet);
    if (!isCustomerReturn(newRet)) { this.persistState(); return newRet; }

    for (const catName of newRet.issueCategories) {
      const found = this.reviewCategories.find((c) => c.name === catName);
      if (found) found.tickCount += 1;
    }

    const customer = this.editableCustomer(newRet.customerPhone);
    if (customer) {
      // Three or more returns inside 30 days flags the profile, from saved returns only.
      const digits = phoneDigits(newRet.customerPhone);
      const recent = this.returns.filter((r) => phoneDigits(r.customerPhone) === digits && Date.parse(r.dateAd) >= Date.now() - 30 * 86400000).length;
      if (recent >= 3 && !(customer.activeFlags || []).includes('Serial Returner')) customer.activeFlags = [...(customer.activeFlags || []), 'Serial Returner'];
      customer.totalReturns += 1;
      const { updatedCustomer } = applyKarmaEvent(
        customer,
        'ACTUAL_RETURN',
        KARMA_RULES.ACTUAL_RETURN,
        `Return: ${newRet.reasonCategory} (${newRet.productName})`
      );
      Object.assign(customer, updatedCustomer);
    }

    this.persistState();
    return newRet;
  }

  public updateReturnResolution(
    returnId: string,
    resolution: ReturnEntry['orderStatus']
  ): ReturnEntry | null {
    const ret = this.returns.find((r) => r.id === returnId.split('#')[0]);
    if (!ret) return null;
    if (ret.orderStatus === resolution) return ret;

    ret.orderStatus = resolution;
    ret.resolvedDateAd = getTodayAd();
    // Keep the ticket in step with the old resolution control.
    if (ret.stage) {
      const type = resolutionFromLegacy(resolution);
      const stage: TicketStage = resolution === 'Rejected' ? 'REJECTED' : resolution === 'Pending' ? (ret.receivedDateAd ? 'RECEIVED' : 'OPEN') : 'RESOLVED';
      if (type) ret.resolution = { type, dateAd: getTodayAd(), by: this.currentUser.fullName }; else delete ret.resolution;
      this.ticketEvent(ret, stage, `Resolution set to ${resolution}.`);
    }
    // No longer an exchange: the replacement order stays (it may already be on its way) but is unlinked.
    if (resolution !== 'Exchanged' && ret.exchangeOrderId) this.unlinkExchange(ret);

    this.persistState();
    return ret;
  }

  private unlinkExchange(ret: ReturnEntry) {
    const order = this.orders.find((entry) => entry.id === ret.exchangeOrderId);
    if (order && order.exchangeReturnId === ret.id) this.updateOrder(order.id, { exchangeReturnId: undefined, exchangeOfOrderId: undefined }, undefined, 'Exchange unlinked from return');
    delete ret.exchangeOrderId; delete ret.exchangeOrderNumber;
  }

  private canWorkReturns(action: 'CREATE' | 'EDIT' = 'EDIT') {
    return canPerform(this.currentUser, 'reviews', action) || canPerform(this.currentUser, 'order_desk', action) || canPerform(this.currentUser, 'orderflow', action);
  }

  public canWorkTickets(action: 'CREATE' | 'EDIT' = 'EDIT') { return this.canWorkReturns(action); }

  private ticketEvent(ret: ReturnEntry, stage: TicketStage | undefined, note: string) {
    const event: TicketEvent = { at: new Date().toISOString(), by: this.currentUser.fullName, ...(stage ? { stage } : {}), note };
    ret.timeline = [...(ret.timeline || []), event];
    if (stage) {
      ret.stage = stage;
      ret.orderStatus = legacyStatusFor(stage, ret.resolution?.type);
    }
  }

  private editableTicket(id: string) {
    if (!this.canWorkReturns()) throw new Error('You do not have permission to update order issues.');
    const ret = this.returns.find((entry) => entry.id === id.split('#')[0]);
    if (!ret) throw new Error('This ticket no longer exists.');
    // An old row becomes a tracked ticket the first time someone works it.
    if (!ret.stage) { ret.stage = ticketStageOf(ret); ret.ticketType = ticketTypeOf(ret); ret.lines = ticketLinesOf(ret); if (ret.expectGoodsBack === undefined) ret.expectGoodsBack = true; }
    return ret;
  }

  public getOrderIssue(id: string): ReturnEntry | undefined {
    return this.getOrderIssues('ALL').find((entry) => entry.id === id.split('#')[0]);
  }

  /** A packing error or other order issue that is not a customer return: no karma, not a return. */
  public addOrderIssue(input: {
    type: TicketType; order: Order; lines: TicketLine[]; dateAd: string; dateBs: string; reason?: ReturnEntry['reasonCategory'];
    fault?: TicketFault; packedBy?: string; expectGoodsBack?: boolean; remarks?: string; evidenceUrl?: string; assignedTo?: string; valley?: 'Inside' | 'Outside';
  }): ReturnEntry {
    if (!this.canWorkReturns('CREATE')) throw new Error('You do not have permission to log order issues.');
    const problem = validateTicketLines(input.type, input.lines, input.order);
    if (problem) throw new Error(problem);
    if (input.dateAd < input.order.orderDateAd) throw new Error('The issue cannot be before the order date.');
    const first = input.lines.find((line) => line.kind === 'MISSING' || line.kind === 'SHOULD_HAVE_SENT') || input.lines[0];
    const reason = input.reason || (input.type === 'SHORT_SHIPPED' ? 'Short shipped' : input.type === 'WRONG_ITEM' ? 'Wrong item packed' : input.type === 'RTO' ? 'Returned to origin' : 'Damage');
    const back = input.lines.some((line) => line.kind === 'BACK' || line.kind === 'SENT_WRONG');
    const units = input.lines.filter((line) => line.kind !== 'SENT_WRONG').reduce((sum, line) => sum + line.quantity, 0);
    const describe = input.type === 'WRONG_ITEM'
      ? `Sent ${input.lines.filter((l) => l.kind === 'SENT_WRONG').map((l) => `${l.quantity}× ${l.productName}`).join(', ')} instead of ${input.lines.filter((l) => l.kind === 'SHOULD_HAVE_SENT').map((l) => `${l.quantity}× ${l.productName}`).join(', ')}.`
      : `${input.lines.map((l) => `${l.quantity}× ${l.productName}`).join(', ')} missing from the parcel.`;
    return this.addReturn({
      orderId: input.order.id, orderNumber: input.order.orderNumber, brandCode: (first.brandCode || input.order.brandCode) as BrandCode,
      productId: first.productId, productName: input.lines.length > 1 ? `${first.productName} +${input.lines.length - 1} more` : first.productName,
      customerName: input.order.customerName, customerPhone: input.order.customerPhone, dateAd: input.dateAd, dateBs: input.dateBs,
      orderProcessedDateAd: input.order.orderDateAd, orderProcessedDateBs: input.order.orderDateBs, platform: input.order.platform,
      quantity: units || 1, reasonCategory: reason, orderStatus: 'Pending', valley: input.valley || (/kathmandu|lalitpur|bhaktapur/i.test(input.order.district || '') ? 'Inside' : 'Outside'),
      issueCategories: [], ...(input.remarks?.trim() ? { remarks: input.remarks.trim().slice(0, 500) } : {}), ...(input.evidenceUrl ? { evidenceUrl: input.evidenceUrl } : {}),
      ticketType: input.type, stage: 'OPEN', lines: input.lines, expectGoodsBack: (input.expectGoodsBack ?? back) && back,
      fault: input.fault || (input.type === 'SHORT_SHIPPED' || input.type === 'WRONG_ITEM' ? 'PACKING' : 'UNKNOWN'),
      ...(input.packedBy?.trim() ? { packedBy: input.packedBy.trim().slice(0, 120) } : {}),
      ...(input.assignedTo ? { assignedTo: input.assignedTo } : {}),
      timeline: [{ at: new Date().toISOString(), by: this.currentUser.fullName, stage: 'OPEN', note: `${TICKET_TYPE_LABEL[input.type]} logged. ${describe}` }],
    });
  }

  public arrangeTicketPickup(id: string, pickup: { courier?: string; trackingNo?: string; dateAd?: string; inTransit?: boolean }): ReturnEntry {
    const ret = this.editableTicket(id);
    const stage = ticketStageOf(ret);
    if (ret.receivedDateAd) throw new Error('The goods are already back.');
    if (stage === 'CLOSED' || stage === 'REJECTED') throw new Error('Reopen the ticket first.');
    if (pickup.courier !== undefined) ret.courier = pickup.courier.trim().slice(0, 80) || undefined;
    if (pickup.trackingNo !== undefined) ret.pickupTrackingNo = pickup.trackingNo.trim().slice(0, 80) || undefined;
    if (pickup.dateAd) ret.pickupDateAd = pickup.dateAd;
    const next: TicketStage | undefined = stage === 'RESOLVED' ? undefined : pickup.inTransit ? 'IN_TRANSIT' : 'PICKUP_ARRANGED';
    this.ticketEvent(ret, next, pickup.inTransit ? `On the way back${ret.courier ? ` with ${ret.courier}` : ''}${ret.pickupTrackingNo ? ` (tracking ${ret.pickupTrackingNo})` : ''}.` : `Pickup arranged${ret.courier ? ` with ${ret.courier}` : ''}${ret.pickupDateAd ? ` for ${ret.pickupDateAd}` : ''}.`);
    this.persistState();
    return ret;
  }

  /** Check the goods in: quantity and condition per product. Good units are noted for restocking. */
  public receiveTicketGoods(id: string, input: { dateAd: string; lines: { index: number; receivedQty: number; condition: GoodsCondition }[]; note?: string }): ReturnEntry {
    const ret = this.editableTicket(id);
    if (ret.receivedDateAd) throw new Error('These goods were already checked in.');
    const problem = validateReceipt(ret, input.lines);
    if (problem) throw new Error(problem);
    if (input.dateAd > getTodayAd()) throw new Error('The received date cannot be in the future.');
    if (input.dateAd < ret.dateAd) throw new Error('The goods cannot arrive before the ticket was opened.');
    const lines = ticketLinesOf(ret).map((line) => ({ ...line }));
    for (const row of input.lines) Object.assign(lines[row.index], { receivedQty: row.receivedQty, condition: row.condition });
    ret.lines = lines; ret.receivedDateAd = input.dateAd; ret.receivedBy = this.currentUser.fullName;
    const summary = input.lines.filter((row) => row.receivedQty > 0).map((row) => `${row.receivedQty}× ${lines[row.index].productName} (${row.condition.toLowerCase()})`).join(', ');
    const short = input.lines.filter((row) => row.receivedQty < lines[row.index].quantity).map((row) => `${lines[row.index].quantity - row.receivedQty}× ${lines[row.index].productName}`);
    const stage = ticketStageOf(ret);
    this.ticketEvent(ret, stage === 'RESOLVED' ? undefined : 'RECEIVED', `Received in-house: ${summary}.${short.length ? ` Not in the parcel: ${short.join(', ')}.` : ''}${input.note?.trim() ? ` ${input.note.trim().slice(0, 300)}` : ''}`);
    this.persistState();
    return ret;
  }

  public resolveTicket(id: string, input: { type: TicketResolutionType; amount?: number; note?: string }): ReturnEntry {
    const ret = this.editableTicket(id);
    const stage = ticketStageOf(ret);
    if (!OPEN_STAGES.includes(stage)) throw new Error('Only an open ticket can be resolved. Reopen it first.');
    const amount = input.amount === undefined ? undefined : Math.round(Number(input.amount) * 100) / 100;
    if (amount !== undefined && (!Number.isFinite(amount) || amount < 0)) throw new Error('Enter a refund amount of 0 or more.');
    if (input.type === 'REFUND' && !amount) throw new Error('Enter the refund amount.');
    if (input.type === 'EXCHANGE' && !ret.exchangeOrderId) {
      // The replacement is linked through the exchange panel; the resolution waits for it.
    }
    ret.resolution = { type: input.type, ...(amount !== undefined ? { amount } : {}), ...(input.note?.trim() ? { note: input.note.trim().slice(0, 300) } : {}), dateAd: getTodayAd(), by: this.currentUser.fullName };
    ret.resolvedDateAd = getTodayAd();
    this.ticketEvent(ret, 'RESOLVED', `Resolved: ${RESOLUTION_LABEL[input.type]}${amount ? ` (NPR ${amount.toLocaleString()})` : ''}.${input.note?.trim() ? ` ${input.note.trim().slice(0, 300)}` : ''}`);
    this.persistState();
    return ret;
  }

  public moveTicket(id: string, stage: TicketStage, note?: string): ReturnEntry {
    const ret = this.editableTicket(id);
    const current = ticketStageOf(ret);
    if (stage === current) return ret;
    if (stage === 'CLOSED') { const check = canClose(ret); if (!check.ok) throw new Error(check.reason); }
    if (stage === 'RECEIVED' || stage === 'RESOLVED') throw new Error(stage === 'RECEIVED' ? 'Use Mark received to check the goods in.' : 'Use Resolve to choose how it was settled.');
    if (stage === 'REJECTED' && !note?.trim()) throw new Error('Write why the ticket is rejected.');
    if (stage === 'OPEN') { delete ret.resolution; delete ret.resolvedDateAd; }
    this.ticketEvent(ret, stage, `${stage === 'OPEN' ? 'Reopened' : TICKET_STAGE_LABEL[stage]}.${note?.trim() ? ` ${note.trim().slice(0, 300)}` : ''}`);
    this.persistState();
    return ret;
  }

  public updateTicketDetails(id: string, patch: { assignedTo?: string; packedBy?: string; fault?: TicketFault; note?: string }): ReturnEntry {
    const ret = this.editableTicket(id);
    const notes: string[] = [];
    if (patch.assignedTo !== undefined && patch.assignedTo !== (ret.assignedTo || '')) { ret.assignedTo = patch.assignedTo || undefined; notes.push(patch.assignedTo ? `Assigned to ${patch.assignedTo}.` : 'Unassigned.'); }
    if (patch.packedBy !== undefined && patch.packedBy.trim() !== (ret.packedBy || '')) { ret.packedBy = patch.packedBy.trim().slice(0, 120) || undefined; notes.push(`Packed by ${ret.packedBy || 'not recorded'}.`); }
    if (patch.fault && patch.fault !== ret.fault) { ret.fault = patch.fault; notes.push(`Fault: ${patch.fault.toLowerCase()}.`); }
    if (patch.note?.trim()) notes.push(patch.note.trim().slice(0, 500));
    if (!notes.length) return ret;
    this.ticketEvent(ret, undefined, notes.join(' '));
    this.persistState();
    return ret;
  }

  /** Send what should have gone: a NPR 0 order linked to the ticket, so it is dispatched but never counted as a sale. */
  public createResendOrder(id: string, input: { items: { productId: string; productName: string; brandCode: string; quantity: number }[]; notes?: string }): Order {
    const ret = this.editableTicket(id);
    if (!canWorkOrders(this.currentUser, 'CREATE') && !canPerform(this.currentUser, 'order_desk', 'CREATE')) throw new Error('You do not have permission to create orders.');
    if (ret.resendOrderId && this.getOrderById(ret.resendOrderId)) throw new Error('This ticket already has a resend order.');
    const original = ret.orderId ? this.getOrderById(ret.orderId) : undefined;
    if (!original) throw new Error('The original order could not be found.');
    if (!input.items.length || input.items.some((item) => !Number.isSafeInteger(item.quantity) || item.quantity < 1)) throw new Error('Add at least one product to send.');
    const order = this.addOrder({
      brandCode: original.brandCode, orderDateAd: getTodayAd(), orderDateBs: getTodayBs(), platform: original.platform,
      customerName: original.customerName, customerPhone: original.customerPhone, ...(original.alternatePhone ? { alternatePhone: original.alternatePhone } : {}),
      province: original.province, district: original.district, address: original.address, deliveryMethod: original.deliveryMethod,
      paymentTerms: 'Prepaid', orderType: 'REPEAT',
      items: input.items.map((item) => ({ productId: item.productId, productName: item.productName, brandCode: item.brandCode as BrandCode, quantity: item.quantity, unitPrice: 0, totalPrice: 0 })),
      totalAmount: 0, status: 'PENDING', source: 'MANUAL', assignedToId: this.currentUser.id,
      exchangeReturnId: ret.id, exchangeOfOrderId: original.id,
      notes: [`Resend for ${original.orderNumber} (${TICKET_TYPE_LABEL[ticketTypeOf(ret)].toLowerCase()}).`, input.notes?.trim()].filter(Boolean).join(' '),
    });
    ret.resendOrderId = order.id; ret.resendOrderNumber = order.orderNumber;
    this.ticketEvent(ret, undefined, `Resend order ${order.orderNumber} created: ${input.items.map((item) => `${item.quantity}× ${item.productName}`).join(', ')}.`);
    this.persistState();
    return order;
  }

  /** Link a return resolved as Exchanged to the replacement order that was already created. */
  public linkExchangeOrder(returnId: string, orderId: string): ReturnEntry {
    if (!this.canWorkReturns()) throw new Error('You do not have permission to update returns.');
    const ret = this.returns.find((entry) => entry.id === returnId.split('#')[0]);
    if (!ret) throw new Error('This return no longer exists.');
    const order = this.getOrderById(orderId);
    if (!order) throw new Error('Choose an order that still exists.');
    if (order.id === ret.orderId) throw new Error('Choose the replacement order, not the order that was returned.');
    if (phoneDigits(order.customerPhone) !== phoneDigits(ret.customerPhone)) throw new Error('The replacement order must be for the same customer.');
    const other = this.returns.find((entry) => entry.id !== ret.id && entry.exchangeOrderId === order.id);
    if (other) throw new Error(`This order is already the exchange for another return (${other.productName}).`);
    if (ret.exchangeOrderId && ret.exchangeOrderId !== order.id) this.unlinkExchange(ret);
    Object.assign(ret, { orderStatus: 'Exchanged' as const, exchangeOrderId: order.id, exchangeOrderNumber: order.orderNumber, resolvedDateAd: ret.resolvedDateAd || getTodayAd() });
    if (ret.stage) { ret.resolution = { type: 'EXCHANGE', dateAd: getTodayAd(), by: this.currentUser.fullName }; this.ticketEvent(ret, OPEN_STAGES.includes(ret.stage) ? 'RESOLVED' : undefined, `Exchange order ${order.orderNumber} linked.`); }
    if (canWorkOrders(this.currentUser) && order.exchangeReturnId !== ret.id) this.updateOrder(order.id, { exchangeReturnId: ret.id, exchangeOfOrderId: ret.orderId }, undefined, 'Linked as exchange');
    this.persistState();
    return ret;
  }

  /**
   * Create the replacement order for an exchange, pre-filled from the original order: same customer,
   * address, brand and channel. It is priced at the difference to collect (often NPR 0), so it never
   * inflates sales, and it is linked to the return both ways.
   */
  public createExchangeOrder(returnId: string, input: { items: { productId: string; productName: string; brandCode: string; quantity: number }[]; amountToCollect: number; deliveryMethod?: string; notes?: string }): Order {
    if (!this.canWorkReturns() || !canWorkOrders(this.currentUser, 'CREATE')) throw new Error('You do not have permission to create a replacement order.');
    const ret = this.returns.find((entry) => entry.id === returnId.split('#')[0]);
    if (!ret) throw new Error('This return no longer exists.');
    if (ret.exchangeOrderId && this.getOrderById(ret.exchangeOrderId)) throw new Error('This return already has a replacement order.');
    const original = ret.orderId ? this.getOrderById(ret.orderId) : undefined;
    if (!original) throw new Error('The original order could not be found, so the replacement cannot be pre-filled. Link an existing order instead.');
    if (!input.items.length || input.items.some((item) => !Number.isSafeInteger(item.quantity) || item.quantity < 1)) throw new Error('Add at least one product to send.');
    const amount = Math.max(0, Math.round((Number(input.amountToCollect) || 0) * 100) / 100);
    const units = input.items.reduce((sum, item) => sum + item.quantity, 0);
    const today = getTodayAd();
    const order = this.addOrder({
      brandCode: original.brandCode, orderDateAd: today, orderDateBs: getTodayBs(), platform: original.platform,
      customerName: original.customerName, customerPhone: original.customerPhone, ...(original.alternatePhone ? { alternatePhone: original.alternatePhone } : {}),
      province: original.province, district: original.district, address: original.address,
      deliveryMethod: (input.deliveryMethod || original.deliveryMethod) as Order['deliveryMethod'],
      paymentTerms: amount > 0 ? 'COD' : 'Prepaid', orderType: 'REPEAT',
      // The amount to collect is spread over the lines so line totals add up to the order total.
      items: (() => {
        let left = amount;
        return input.items.map((item, index) => {
          const total = index === input.items.length - 1 ? Math.round(left * 100) / 100 : Math.round((amount * item.quantity / units) * 100) / 100;
          left -= total;
          return { productId: item.productId, productName: item.productName, brandCode: item.brandCode, quantity: item.quantity, unitPrice: Math.round((total / item.quantity) * 100) / 100, totalPrice: total };
        });
      })(),
      totalAmount: amount, status: 'PENDING', source: 'MANUAL', assignedToId: this.currentUser.id,
      exchangeReturnId: ret.id, exchangeOfOrderId: original.id,
      notes: [`Exchange for ${original.orderNumber}: ${ret.quantity}× ${ret.productName} returned (${ret.reasonCategory}).`, input.notes?.trim()].filter(Boolean).join(' '),
    });
    Object.assign(ret, { orderStatus: 'Exchanged' as const, exchangeOrderId: order.id, exchangeOrderNumber: order.orderNumber, resolvedDateAd: ret.resolvedDateAd || today });
    if (ret.stage) { ret.resolution = { type: 'EXCHANGE', dateAd: today, by: this.currentUser.fullName }; this.ticketEvent(ret, OPEN_STAGES.includes(ret.stage) ? 'RESOLVED' : undefined, `Exchange order ${order.orderNumber} created.`); }
    this.persistState();
    return order;
  }

  // Dynamic Checkbox Categories
  public getReviewCategories(includeArchived: boolean = false): ReviewCategory[] {
    if (includeArchived) return [...this.reviewCategories];
    return this.reviewCategories.filter((c) => !c.isArchived);
  }

  public addReviewCategory(name: string, createdBy: string = 'Devansh Agarwal (Admin)'): ReviewCategory {
    const trimmed = name.trim();
    const existing = this.reviewCategories.find(
      (c) => c.name.toLowerCase() === trimmed.toLowerCase()
    );
    if (existing) {
      if (existing.isArchived) {
        existing.isArchived = false;
        this.persistState();
      }
      return existing;
    }

    const newCat: ReviewCategory = {
      id: this.generateId('cat'),
      name: trimmed,
      tickCount: 1,
      isArchived: false,
      createdBy,
      createdAt: 'Bhadra 15, 2083',
      lastUsedDate: 'Bhadra 24, 2083',
    };
    this.reviewCategories.push(newCat);
    this.persistState();
    return newCat;
  }

  public renameReviewCategory(id: string, newName: string) {
    const cat = this.reviewCategories.find((c) => c.id === id);
    if (cat) {
      const oldName = cat.name;
      cat.name = newName.trim();

      // Re-tag historical feedback entries
      this.feedbackEntries.forEach((f) => {
        if (f.issueCategories && f.issueCategories.includes(oldName)) {
          f.issueCategories = f.issueCategories.map((c) => (c === oldName ? cat.name : c));
        }
      });

      // Re-tag historical returns entries
      this.returns.forEach((r) => {
        if (r.issueCategories && r.issueCategories.includes(oldName)) {
          r.issueCategories = r.issueCategories.map((c) => (c === oldName ? cat.name : c));
        }
      });

      this.persistState();
    }
  }

  public mergeReviewCategories(sourceId: string, targetId: string) {
    const source = this.reviewCategories.find((c) => c.id === sourceId);
    const target = this.reviewCategories.find((c) => c.id === targetId);
    if (source && target) {
      target.tickCount += source.tickCount;
      source.isArchived = true;
      source.mergedIntoId = target.id;

      // Re-tag historical feedback entries
      this.feedbackEntries.forEach((f) => {
        if (f.issueCategories && f.issueCategories.includes(source.name)) {
          f.issueCategories = f.issueCategories.map((c) => (c === source.name ? target.name : c));
        }
      });

      // Re-tag historical returns entries
      this.returns.forEach((r) => {
        if (r.issueCategories && r.issueCategories.includes(source.name)) {
          r.issueCategories = r.issueCategories.map((c) => (c === source.name ? target.name : c));
        }
      });

      this.persistState();
    }
  }

  public mergeMultipleReviewCategories(sourceIds: string[], survivingId: string) {
    const target = this.reviewCategories.find((c) => c.id === survivingId);
    if (!target) return;

    for (const sId of sourceIds) {
      if (sId === survivingId) continue;
      const source = this.reviewCategories.find((c) => c.id === sId);
      if (source) {
        target.tickCount += source.tickCount;
        source.isArchived = true;
        source.mergedIntoId = target.id;

        // Re-tag historical feedback
        this.feedbackEntries.forEach((f) => {
          if (f.issueCategories && f.issueCategories.includes(source.name)) {
            f.issueCategories = f.issueCategories.map((c) => (c === source.name ? target.name : c));
          }
        });

        // Re-tag historical returns
        this.returns.forEach((r) => {
          if (r.issueCategories && r.issueCategories.includes(source.name)) {
            r.issueCategories = r.issueCategories.map((c) => (c === source.name ? target.name : c));
          }
        });
      }
    }
    this.persistState();
  }

  public archiveReviewCategory(id: string) {
    const cat = this.reviewCategories.find((c) => c.id === id);
    if (cat) {
      cat.isArchived = true;
      this.persistState();
    }
  }

  public unarchiveReviewCategory(id: string) {
    const cat = this.reviewCategories.find((c) => c.id === id);
    if (cat) {
      cat.isArchived = false;
      this.persistState();
    }
  }

  // Feedback & Complaints
  public getFeedback(brandCode?: BrandCode): FeedbackEntry[] {
    const user = this.getCurrentUser();
    let list = this.feedbackEntries;
    if (!user.is_super_admin && !user.isSuperAdmin && user.assignedBrands && user.assignedBrands.length > 0 && !user.assignedBrands.includes('ALL')) {
      list = list.filter((f) => user.assignedBrands!.includes(f.brandCode));
    }
    const brand = brandCode || this.activeBrandFilter;
    if (brand && brand !== 'ALL') {
      list = list.filter((f) => f.brandCode === brand);
    }
    if (!brandCode && this.getActiveSubBrandFilter()) list = list.filter((f) => this.inActiveSubBrand(f.productId));
    return list;
  }

  public getFeedbackEntries(brandCode?: BrandCode): FeedbackEntry[] {
    return this.getFeedback(brandCode);
  }

  public addFeedback(fb: Omit<FeedbackEntry, 'id' | 'createdAt' | 'history'>): FeedbackEntry {
    const now = new Date().toISOString();
    const newFb: FeedbackEntry = {
      ...fb,
      id: this.generateId('fb'),
      history: fb.type === 'COMPLAINT' ? [
        {
          id: this.generateId('fsh'),
          newStatus: 'OPEN',
          changedBy: this.currentUser.fullName,
          notes: 'Complaint registered',
          timestamp: now,
        },
      ] : [],
      createdAt: now,
    };

    this.feedbackEntries.unshift(newFb);


    for (const catName of newFb.issueCategories) {
      const found = this.reviewCategories.find((c) => c.name === catName);
      if (found) found.tickCount += 1;
    }

    const customer = newFb.customerPhone ? this.editableCustomer(newFb.customerPhone) : undefined;
    if (customer) {
      if (newFb.type === 'REVIEW') {
        customer.totalReviews += 1;
        const pts = newFb.sentiment === 'POSITIVE'
          ? KARMA_RULES.REVIEW_GIVEN + KARMA_RULES.POSITIVE_REVIEW_BONUS
          : KARMA_RULES.REVIEW_GIVEN;
        const { updatedCustomer } = applyKarmaEvent(customer, 'REVIEW_GIVEN', pts, 'Customer review');
        Object.assign(customer, updatedCustomer);
      } else if (newFb.type === 'COMPLAINT') {
        customer.totalComplaints += 1;
        const { updatedCustomer } = applyKarmaEvent(customer, 'COMPLAINT_FILED', KARMA_RULES.COMPLAINT_FILED, 'Customer complaint');
        Object.assign(customer, updatedCustomer);
      }
    }

    this.persistState();
    return newFb;
  }

  /** Entries saved with only a name or handle, waiting for staff to attach a customer. */
  public getUnlinkedFeedback(): FeedbackEntry[] {
    return this.getFeedback('ALL').filter((entry) => entry.customerLink === 'UNLINKED');
  }

  /** Attach a customer to an entry from the Needs linking queue. */
  public linkFeedbackCustomer(feedbackId: string, customer: { phone: string; name: string; isNew: boolean }): FeedbackEntry | null {
    const entry = this.feedbackEntries.find((f) => f.id === feedbackId);
    if (!entry) return null;
    entry.customerPhone = phoneDigits(customer.phone);
    if (customer.name.trim()) entry.customerName = customer.name.trim();
    entry.customerLink = customer.isNew ? 'NEW' : 'LINKED';
    const profile = this.editableCustomer(entry.customerPhone);
    if (profile) {
      if (entry.type === 'REVIEW') {
        profile.totalReviews += 1;
        Object.assign(profile, applyKarmaEvent(profile, 'REVIEW_GIVEN', entry.sentiment === 'POSITIVE' ? KARMA_RULES.REVIEW_GIVEN + KARMA_RULES.POSITIVE_REVIEW_BONUS : KARMA_RULES.REVIEW_GIVEN, 'Customer review').updatedCustomer);
      } else if (entry.type === 'COMPLAINT') {
        profile.totalComplaints += 1;
        Object.assign(profile, applyKarmaEvent(profile, 'COMPLAINT_FILED', KARMA_RULES.COMPLAINT_FILED, 'Customer complaint').updatedCustomer);
      }
    }
    this.persistState();
    return entry;
  }

  public updateComplaintStatus(feedbackId: string, newStatus: ComplaintStatus, notes?: string) {
    const entry = this.feedbackEntries.find((f) => f.id === feedbackId);
    if (!entry) return;

    const oldStatus = entry.complaintStatus;
    const now = new Date().toISOString();
    entry.complaintStatus = newStatus;
    if (notes) entry.resolutionNotes = notes;

    if (!entry.history) entry.history = [];
    entry.history.unshift({
      id: this.generateId('fsh'),
      previousStatus: oldStatus,
      newStatus,
      changedBy: this.currentUser.fullName,
      notes: notes || `Status changed to ${newStatus}`,
      timestamp: now,
    });

    this.persistState();
  }

  public escalateComplaint(feedbackId: string, assignedToName: string, notes?: string) {
    const entry = this.feedbackEntries.find((f) => f.id === feedbackId);
    if (!entry) return;
    entry.priority = 'URGENT';
    entry.assignedToName = assignedToName;
    if (notes) entry.resolutionNotes = notes;
    if (!entry.history) entry.history = [];
    entry.history.unshift({
      id: this.generateId('fsh'),
      previousStatus: entry.complaintStatus,
      newStatus: entry.complaintStatus || 'OPEN',
      changedBy: this.currentUser.fullName,
      notes: `Escalated to URGENT priority. Assigned to ${assignedToName}. ${notes || ''}`,
      timestamp: new Date().toISOString(),
    });
    this.persistState();
  }

  public assignFeedback(
    feedbackId: string,
    officerId: string,
    officerName?: string
  ): FeedbackEntry | null {
    const entry = this.feedbackEntries.find((f) => f.id === feedbackId);
    if (!entry) return null;

    const user = officerName ? null : this.users.find((u) => u.id === officerId);
    const assignedName = officerName || user?.fullName || 'Assigned Officer';

    entry.assignedTo = officerId;
    entry.assignedToName = assignedName;

    this.persistState();
    return entry;
  }

  public toggleFeedbackFlag(feedbackId: string, flag: 'usedInDesign' | 'postedOnWebsite') {
    const entry = this.feedbackEntries.find((f) => f.id === feedbackId);
    if (entry) {
      entry[flag] = !entry[flag];
      this.persistState();
    }
  }

  public attachPhotoToFeedback(feedbackId: string, photoUrl: string) {
    const entry = this.feedbackEntries.find((f) => f.id === feedbackId);
    if (entry) {
      if (!entry.screenshotUrls) entry.screenshotUrls = [];
      entry.screenshotUrls.push(photoUrl);
      entry.hasScreenshot = true;
      this.persistState();
    }
  }

  // Customers
  public getCustomers(): Customer[] {
    return this.customers;
  }

  public getCustomerByPhone(phone: string): Customer | undefined {
    return this.findCustomer(phone);
  }

  public addCustomer(cust: Omit<Customer, 'id'>): Customer {
    const newCust: Customer = {
      ...cust,
      id: this.generateId('cust'),
    };
    this.customers.unshift(newCust);
    this.logActivity('CREATED_CUSTOMER', 'CUSTOMER', newCust.id, {
      name: newCust.name,
      phone: newCust.phone,
    });
    this.persistState();
    return newCust;
  }

  public updateCustomer(id: string, updates: Partial<Customer>): Customer | null {
    const idx = this.customers.findIndex((c) => c.id === id);
    if (idx === -1) return null;
    this.customers[idx] = { ...this.customers[idx], ...updates };
    this.persistState();
    return this.customers[idx];
  }

  public deleteCustomer(id: string): boolean {
    const prevLen = this.customers.length;
    this.customers = this.customers.filter((c) => c.id !== id);
    if (this.customers.length !== prevLen) {
      this.persistState();
      return true;
    }
    return false;
  }

  // Tasks
  public async syncTasksFromSupabase(): Promise<Task[]> {
    if (!this.server) await this.syncWithSupabase();
    return this.tasks;
  }

  public getTasks(assignedTo?: string): Task[] {
    if (assignedTo) {
      const q = assignedTo.toLowerCase();
      return this.tasks.filter(
        (t) => t.assignedTo === assignedTo || (t.assignedToName && t.assignedToName.toLowerCase() === q)
      );
    }
    const user = this.getCurrentUser();
    const isOfficer =
      !user.is_super_admin &&
      !user.isSuperAdmin &&
      (user.role === 'SALES_OFFICER' || getScope(user, 'tasks') === 'OWN');

    if (isOfficer) {
      const uName = (user.fullName || '').toLowerCase();
      const uFirst = uName.split(' ')[0] || '';
      return this.tasks.filter(
        (t) =>
          t.assignedTo === user.id ||
          (t.assignedToName &&
            (t.assignedToName.toLowerCase() === uName ||
              (uFirst.length > 2 && t.assignedToName.toLowerCase().includes(uFirst))))
      );
    }
    return this.tasks;
  }

  public addTask(task: Omit<Task, 'id' | 'createdAt'>): Task {
    const newTask: Task = {
      ...task,
      id: this.generateId('task'),
      createdAt: new Date().toISOString(),
    };
    this.tasks.unshift(newTask);
    this.persistState();

    return newTask;
  }

  public createTask(task: Omit<Task, 'id' | 'createdAt'>): Task {
    return this.addTask(task);
  }

  public updateTaskStatus(taskId: string, status: Task['status']) {
    const task = this.tasks.find((t) => t.id === taskId);
    if (task) {
      task.status = status;
      this.persistState();

    }
  }

  public deleteTask(taskId: string): boolean {
    const idx = this.tasks.findIndex((t) => t.id === taskId);
    if (idx !== -1) {
      this.tasks.splice(idx, 1);
      this.persistState();
      return true;
    }
    return false;
  }

  public updateTask(taskId: string, updates: Partial<Task>): Task | null {
    const task = this.tasks.find((t) => t.id === taskId);
    if (task) {
      Object.assign(task, updates);
      this.persistState();

      return task;
    }
    return null;
  }

  public reassignTask(taskId: string, officerId: string, officerName?: string): Task | null {
    const task = this.tasks.find((t) => t.id === taskId);
    if (!task) return null;

    const user = officerName ? null : this.users.find((u) => u.id === officerId);
    const assignedName = officerName || user?.fullName || 'Assigned Officer';

    task.assignedTo = officerId;
    task.assignedToName = assignedName;


    this.persistState();
    return task;
  }

  public updateTaskPriority(taskId: string, priority: Priority): Task | null {
    const task = this.tasks.find((t) => t.id === taskId);
    if (!task) return null;

    task.priority = priority;


    this.persistState();
    return task;
  }

  // Notifications
  public getNotifications(userId?: string): Notification[] {
    const uid = userId || this.currentUser.id;
    return this.notifications.filter((n) => n.userId === uid);
  }

  public markNotificationRead(id: string) {
    const notif = this.notifications.find((n) => n.id === id);
    if (notif) {
      notif.read = true;
      this.persistState();
    }
  }

  public markAllNotificationsRead(userId?: string) {
    const uid = userId || this.currentUser.id;
    this.notifications.forEach((n) => {
      if (n.userId === uid) {
        n.read = true;
      }
    });
    this.persistState();
  }

  public deleteNotification(id: string) {
    this.notifications = this.notifications.filter((n) => n.id !== id);
    this.persistState();
  }

  public addNotification(notif: Omit<Notification, 'id' | 'createdAt'>): Notification {
    const newNotif: Notification = {
      ...notif,
      id: this.generateId('notif'),
      createdAt: new Date().toISOString(),
      read: notif.read ?? false,
    };
    this.notifications.unshift(newNotif);
    this.persistState();
    return newNotif;
  }

  // Scorecards
  public getScorecards(): OfficerScorecard[] {
    if (this.scorecards && this.scorecards.length > 0) {
      return this.scorecards;
    }

    // Field officers by what they can do (role-based accounts are saved as "Staff"), limited to the team the viewer may see.
    const visible = this.visibleOwners(this.currentUser, 'staff_scorecards');
    const targetOfficers = this.users.filter((u) => isFieldOfficer(u) && (!visible || visible.has(u.id)));

    return targetOfficers.map((u) => {
      const officerVisits = this.visits.filter((v) => v.officerId === u.id);
      const officerBeatItems = this.beatItems.filter((b) => b.officerId === u.id);
      const officerCalls = this.callLogs.filter((c) => c.officerId === u.id);
      const officerCheques = this.cheques.filter((c) => c.officerId === u.id);
      const officerPhotos = this.shelfPhotos.filter((p) => p.officerId === u.id);
      const officerDocs = this.documents.filter((d) => d.officerId === u.id);
      const officerStockCounts = this.stockCounts.filter((s) => s.officerId === u.id);
      const officerTasks = this.tasks.filter((t) => t.assignedTo === u.id && t.status !== 'COMPLETED');

      const visitedCount =
        officerVisits.length ||
        officerBeatItems.filter((b) => b.status === 'VISITED').length;
      const skippedCount = officerBeatItems.filter((b) => b.status === 'SKIPPED').length;
      const productiveCalls = officerCalls.filter(
        (c) => c.outcome === 'Order Received' || c.outcome === 'Payment Promised'
      ).length;
      const callRatio = officerCalls.length > 0 ? Math.round((productiveCalls / officerCalls.length) * 100) : 0;
      const compliance = officerBeatItems.length > 0
        ? Math.round((officerBeatItems.filter((b) => b.status === 'VISITED').length / officerBeatItems.length) * 100) : 0;

      // Real visit duration from completed visits with timestamps
      let totalDurationMin = 0;
      let durationCount = 0;
      for (const v of officerVisits) {
        if (v.checkInTime && v.checkOutTime) {
          const diffMs = new Date(v.checkOutTime).getTime() - new Date(v.checkInTime).getTime();
          const mins = Math.round(diffMs / 60000);
          if (mins > 0 && mins < 480) {
            totalDurationMin += mins;
            durationCount++;
          }
        }
      }
      const avgDuration = durationCount > 0 ? Math.round(totalDurationMin / durationCount) : 0;

      // Real cheque handover gap from deposited cheques
      let totalHandoverDays = 0;
      let handoverCount = 0;
      for (const c of officerCheques) {
        if (c.receivedDateAd && c.handoverTimestamp) {
          const diffMs = new Date(c.handoverTimestamp).getTime() - new Date(c.receivedDateAd).getTime();
          const days = Math.round(diffMs / (1000 * 60 * 60 * 24));
          if (days >= 0) {
            totalHandoverDays += days;
            handoverCount++;
          }
        }
      }
      const avgHandover = handoverCount > 0 ? Math.round(totalHandoverDays / handoverCount) : 0;

      return {
        officerId: u.id,
        officerName: u.fullName || 'Sales Officer',
        area: u.territory || 'Kathmandu Valley',
        storesVisited: visitedCount,
        beatCompliancePct: compliance,
        storesSkipped: skippedCount,
        skipReasonsBreakdown: {},
        avgVisitDurationMinutes: avgDuration,
        callsMade: officerCalls.length,
        productiveCalls,
        callToOrderRatioPct: callRatio,
        ordersCollected: productiveCalls,
        chequesCollected: officerCheques.length,
        chequesOverdue: officerCheques.filter((c) => c.status === 'DELAYED' || c.status === 'BOUNCED').length,
        avgChequeHandoverDays: avgHandover,
        shelfPhotosTaken: officerPhotos.length,
        documentsCollected: officerDocs.length,
        stockCountsDone: officerStockCounts.length,
        pendingTasks: officerTasks.length,
      };
    });
  }

  // Activity Logs
  public getActivityLogs(): ActivityLog[] {
    return this.activityLogs;
  }

  // Comparison Mode (Fix 36)
  public getComparisonMode(): ComparisonMode {
    return this.comparisonMode;
  }

  public setComparisonMode(mode: ComparisonMode) {
    this.comparisonMode = mode;
    this.persistState();
  }

  // Holiday Calendar Methods (Fix 33a)
  public getHolidays(yearBs?: number): Holiday[] {
    const yr = yearBs || 2083;
    return this.holidays.filter((h) => h.yearBs === yr);
  }

  public addHoliday(holiday: Omit<Holiday, 'id'>): Holiday {
    const newHol: Holiday = {
      ...holiday,
      id: this.generateId('hol'),
    };
    this.holidays.push(newHol);
    this.persistState();
    this.logActivity('Added Holiday', 'HOLIDAY', newHol.id, { name: newHol.name, dateBs: newHol.dateBs });
    return newHol;
  }

  public deleteHoliday(id: string) {
    this.holidays = this.holidays.filter((h) => h.id !== id);
    this.persistState();
    this.logActivity('Deleted Holiday', 'HOLIDAY', id);
  }

  public isHoliday(dateStr: string): boolean {
    return this.holidays.some((h) => h.dateBs === dateStr || h.dateAd === dateStr);
  }

  public getUpcomingHolidayTomorrow(currentDateBs?: string): Holiday | null {
    const today = currentDateBs || getTodayBs();
    // Check if tomorrow's date matches any holiday
    const match = this.holidays.find((h) => {
      const hDate = new Date(h.dateAd);
      const diffDays = Math.round((hDate.getTime() - Date.now()) / (1000 * 3600 * 24));
      return diffDays === 1;
    });
    return match || null;
  }

  // Seasonal Pattern Detection Methods (Fix 35)
  public getSeasonalPatterns(brand?: BrandCode): SeasonalPattern[] {
    if (brand && brand !== 'ALL') {
      return this.seasonalPatterns.filter((sp) => !sp.brandCode || sp.brandCode === brand);
    }
    return this.seasonalPatterns;
  }

  public addSeasonalPattern(pattern: Omit<SeasonalPattern, 'id'>): SeasonalPattern {
    const newPattern: SeasonalPattern = {
      ...pattern,
      id: this.generateId('sp'),
    };
    this.seasonalPatterns.push(newPattern);
    this.persistState();
    return newPattern;
  }

  // Task Template Management (Fix 37)
  public getTaskTemplates(activeOnly: boolean = false): TaskTemplate[] {
    if (activeOnly) {
      return this.taskTemplates.filter((t) => t.active);
    }
    return this.taskTemplates;
  }

  public addTaskTemplate(template: Omit<TaskTemplate, 'id' | 'createdAt'>): TaskTemplate {
    const newTmpl: TaskTemplate = {
      ...template,
      id: this.generateId('tmpl'),
      createdAt: new Date().toISOString(),
    };
    this.taskTemplates.push(newTmpl);
    this.persistState();
    this.logActivity('Created Task Template', 'TASK_TEMPLATE', newTmpl.id, { name: newTmpl.name });
    return newTmpl;
  }

  public updateTaskTemplate(id: string, updates: Partial<TaskTemplate>): TaskTemplate | null {
    const tmpl = this.taskTemplates.find((t) => t.id === id);
    if (!tmpl) return null;
    Object.assign(tmpl, updates);
    this.persistState();
    this.logActivity('Updated Task Template', 'TASK_TEMPLATE', id, updates);
    return tmpl;
  }

  public createTasksFromTemplate(
    templateId: string,
    assignedToId: string,
    options?: {
      relatedId?: string;
      relatedEntityType?: 'STORE' | 'CHEQUE' | 'COMPLAINT' | 'CALL';
      storeName?: string;
    }
  ): Task[] {
    const tmpl = this.taskTemplates.find((t) => t.id === templateId);
    if (!tmpl) return [];

    const targetUser = this.users.find((u) => u.id === assignedToId) || this.currentUser;
    const today = new Date();
    const createdTasks: Task[] = [];

    tmpl.steps.forEach((step, idx) => {
      const due = new Date(today);
      due.setDate(due.getDate() + (step.dueDaysOffset || idx + 1));
      const dueIso = due.toISOString().split('T')[0];

      const newTask = this.addTask({
        title: options?.storeName ? `[${options.storeName}] ${step.title}` : step.title,
        description: step.description,
        assignedTo: targetUser.id,
        assignedToName: targetUser.fullName,
        createdBy: this.currentUser.fullName,
        priority: idx === 0 ? 'HIGH' : 'MEDIUM',
        dueDateAd: dueIso,
        dueDateBs: getTodayBs(),
        status: 'OPEN',
        relatedId: options?.relatedId,
        relatedEntityType: options?.relatedEntityType || 'STORE',
        autoCreated: false,
      });
      createdTasks.push(newTask);
    });

    this.logActivity('Instantiated Task Template', 'TASK_TEMPLATE', templateId, {
      count: createdTasks.length,
      assignedTo: targetUser.fullName,
    });

    return createdTasks;
  }

  // Active Promotions (Fix 46d)
  public getPromotions(storeType?: string): Promotion[] {
    let list = this.promotions.filter((p) => p.active);
    if (storeType && storeType !== 'ALL') {
      list = list.filter((p) => p.applicableStoreTypes === 'ALL' || p.applicableStoreTypes === storeType);
    }
    return list;
  }

  public addPromotion(promo: Omit<Promotion, 'id'>): Promotion {
    const newPromo: Promotion = {
      ...promo,
      id: this.generateId('promo'),
    };
    this.promotions.push(newPromo);
    this.persistState();
    this.logActivity('Created Promotion', 'PROMOTION', newPromo.id, { name: newPromo.name });
    return newPromo;
  }

  public updatePromotion(id: string, updates: Partial<Promotion>): Promotion | null {
    const promo = this.promotions.find((p) => p.id === id);
    if (!promo) return null;
    Object.assign(promo, updates);
    this.persistState();
    return promo;
  }

  // Field Officer Daily Summary (Fix 38)
  public generateEndOfDaySummary(officerId: string, dateBs?: string): FieldOfficerDailySummary {
    const targetDateBs = dateBs || getTodayBs();
    const officer = this.users.find((u) => u.id === officerId) || this.currentUser;

    const officerBeats = this.beatItems.filter((b) => b.officerId === officerId);
    const visited = officerBeats.filter((b) => b.status === 'VISITED');
    const skipped = officerBeats
      .filter((b) => b.status === 'SKIPPED')
      .map((b) => ({ storeName: b.storeName, reason: b.skipReason || 'Skipped' }));

    const calls = this.callLogs.filter((c) => c.officerId === officerId);
    const productiveCalls = calls.filter((c) => c.outcome === 'Order Received' || c.outcome === 'Payment Promised');

    const orders = this.secondaryOrders.filter((o) => o.officerId === officerId);
    const cheques = this.cheques.filter((c) => c.officerId === officerId);
    const chequeAmount = cheques.reduce((acc, c) => acc + (c.amount || 0), 0);

    const photos = this.shelfPhotos.filter((p) => p.officerId === officerId);
    const stocks = this.stockCounts.filter((s) => s.officerId === officerId);
    const docs = this.documents.filter((d) => d.officerId === officerId);

    const compliance = officerBeats.length > 0 ? Math.round((visited.length / officerBeats.length) * 1000) / 10 : 0;

    const summary: FieldOfficerDailySummary = {
      id: this.generateId(`sum_${officerId}`),
      officerId,
      officerName: officer.fullName,
      dateAd: new Date().toISOString().split('T')[0],
      dateBs: targetDateBs,
      storesVisited: visited.length,
      totalStores: officerBeats.length,
      compliancePct: compliance,
      skippedStores: skipped,
      callsMade: calls.length,
      productiveCalls: productiveCalls.length,
      ordersCollected: orders.length,
      chequesCollected: cheques.length,
      chequeTotalAmount: chequeAmount,
      shelfPhotoSets: photos.length,
      stockCountsCompleted: stocks.length,
      documentsUploaded: docs.length,
      startTime: officer.dutyStartedAt || '9:30 AM',
      endTime: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      durationFormatted: '6h 15m',
      createdAt: new Date().toISOString(),
    };

    // Save summary
    this.dailySummaries = [summary, ...this.dailySummaries.filter((s) => s.officerId !== officerId || s.dateBs !== targetDateBs)];
    this.persistState();

    // Notify Admins
    // The officer's managers, and admins.
    const managers = new Set(managerIdsOf(officer));
    const admins = this.users.filter((u) => u.isSuperAdmin || u.is_super_admin || managers.has(u.id));
    admins.forEach((admin) => {
      this.addNotification({
        userId: admin.id,
        title: `${officer.fullName} ended day (${targetDateBs})`,
        message: `Visited ${visited.length}/${officerBeats.length} stores (${compliance}% compliance). Collected ${cheques.length} cheques and ${orders.length} orders.`,
        priority: 'MEDIUM',
        read: false,
        entityType: 'DAILY_REPORT',
        entityId: summary.id,
      });
    });

    this.logActivity('Completed Field Day & Generated Summary', 'STAFF_DUTY', officerId, {
      compliance: `${compliance}%`,
      stores: visited.length,
      orders: orders.length,
    });

    return summary;
  }

  public getFieldOfficerDailySummaries(officerId?: string): FieldOfficerDailySummary[] {
    if (officerId) {
      return this.dailySummaries.filter((s) => s.officerId === officerId);
    }
    return this.dailySummaries;
  }

  // Store Health Score (Fix 34 & Fix 45b)
  public getStoreHealthScore(storeId: string): StoreHealthScore {
    // Cancelled orders are not orders. Regularity looks at the last 90 days.
    const since = new Date(Date.now() - 90 * 86400000).toISOString().slice(0, 10);
    const storeOrders = this.secondaryOrders.filter((o) => o.entityId === storeId && o.status !== 'CANCELLED' && (o.orderDateAd || '') >= since);
    const storeCheques = this.cheques.filter((c) => c.entityId === storeId);
    // Stock is judged on the latest count only: an old low count must not drag the score forever.
    const storeStocks = this.stockCounts.filter((s) => s.entityId === storeId)
      .sort((a, b) => (b.dateAd || b.createdAt).localeCompare(a.dateAd || a.createdAt)).slice(0, 1);
    const storeBeats = this.beatItems.filter((b) => b.entityId === storeId);

    // If completely empty store with no recorded field data, return pure 0
    if (storeOrders.length === 0 && storeCheques.length === 0 && storeStocks.length === 0 && storeBeats.length === 0) {
      return {
        overall: 0,
        score: 0,
        tier: 'TIER_3',
        orderRegularity: 0,
        paymentDiscipline: 0,
        stockMaintenance: 0,
        visitCooperation: 0,
        issueRate: 0,
        trend: 'STABLE',
        previousScore: 0,
        lastCalculatedAt: new Date().toISOString(),
        breakdown: {
          orderVelocityScore: 0,
          paymentScore: 0,
          visitFrequencyScore: 0,
          stockFreshnessScore: 0,
        },
      };
    }

    // 1. Order Regularity (30 pts)
    let regularity = 0;
    if (storeOrders.length >= 3) regularity = 30;
    else if (storeOrders.length === 2) regularity = 22;
    else if (storeOrders.length === 1) regularity = 15;

    // 2. Payment Discipline (25 pts)
    let paymentDiscipline = 0;
    if (storeCheques.length > 0) {
      const bounced = storeCheques.filter((c) => c.status === 'BOUNCED');
      if (bounced.length > 0) {
        paymentDiscipline = 0;
      } else {
        const overdue = storeCheques.filter((c) => c.status === 'DELAYED');
        paymentDiscipline = overdue.length > 0 ? 12 : 25;
      }
    }

    // 3. Stock Maintenance (25 pts)
    let stockMaintenance = 0;
    if (storeStocks.length > 0) {
      const lowStocks = storeStocks.flatMap((s) => s.items).filter((i) => i.shelfQty < 5);
      if (lowStocks.length === 0) stockMaintenance = 25;
      else if (lowStocks.length <= 2) stockMaintenance = 16;
      else stockMaintenance = 8;
    }

    // 4. Visit Cooperation (20 pts)
    let visitCooperation = 0;
    if (storeBeats.length > 0) {
      const visited = storeBeats.filter((b) => b.status === 'VISITED');
      const pct = visited.length / storeBeats.length;
      if (pct >= 0.9) visitCooperation = 20;
      else if (pct >= 0.7) visitCooperation = 15;
      else visitCooperation = 8;
    }

    const overall = Math.min(100, Math.max(0, regularity + paymentDiscipline + stockMaintenance + visitCooperation));
    let tier: 'TIER_1' | 'TIER_2' | 'TIER_3' = 'TIER_2';
    if (overall >= 70) tier = 'TIER_1';
    else if (overall < 40) tier = 'TIER_3';

    return {
      overall,
      score: overall,
      tier,
      orderRegularity: regularity,
      paymentDiscipline,
      stockMaintenance,
      visitCooperation,
      issueRate: 0,
      // No score history is kept yet, so there is no real trend to report.
      trend: 'STABLE',
      previousScore: overall,
      lastCalculatedAt: new Date().toISOString(),
      breakdown: {
        orderVelocityScore: regularity,
        paymentScore: paymentDiscipline,
        visitFrequencyScore: visitCooperation,
        stockFreshnessScore: stockMaintenance,
      },
    };
  }

  public getAllStoreHealthScores(): Record<string, StoreHealthScore> {
    const result: Record<string, StoreHealthScore> = {};
    this.branches.forEach((b) => {
      result[b.id] = this.getStoreHealthScore(b.id);
    });
    this.retailers.forEach((r) => {
      result[r.id] = this.getStoreHealthScore(r.id);
    });
    return result;
  }

  // Smart Route Optimizer (Fix 44c)
  public optimizeBeatRoute(officerId: string): BeatItem[] {
    const beats = this.beatItems.filter((b) => b.officerId === officerId);
    if (beats.length <= 1) return beats;

    // Office base location (Kathmandu HQ)
    let currentLat = 27.7172;
    let currentLng = 85.324;

    const haversine = (lat1: number, lon1: number, lat2: number, lon2: number) => {
      const R = 6371;
      const dLat = ((lat2 - lat1) * Math.PI) / 180;
      const dLon = ((lon2 - lon1) * Math.PI) / 180;
      const a =
        Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
      return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)) * 10) / 10;
    };

    // Group by priority: HIGH, then MEDIUM, then ROUTINE
    const priorityBuckets: Record<'HIGH' | 'MEDIUM' | 'ROUTINE', BeatItem[]> = {
      HIGH: beats.filter((b) => b.priority === 'HIGH'),
      MEDIUM: beats.filter((b) => b.priority === 'MEDIUM' || !b.priority),
      ROUTINE: beats.filter((b) => b.priority === 'ROUTINE'),
    };

    const ordered: BeatItem[] = [];

    const orderTier = (bucket: BeatItem[]) => {
      const remaining = [...bucket];
      let safetyLimit = remaining.length * 2 + 5;
      while (remaining.length > 0 && safetyLimit-- > 0) {
        // Find closest
        let closestIdx = 0;
        let minDist = Infinity;
        remaining.forEach((item, idx) => {
          // A store with no pin goes last in its tier: its distance is unknown.
          const dist = item.lat === undefined || item.lng === undefined ? Number.MAX_SAFE_INTEGER - idx : haversine(currentLat, currentLng, item.lat, item.lng);
          if (dist < minDist) {
            minDist = dist;
            closestIdx = idx;
          }
        });

        const chosen = remaining.splice(closestIdx, 1)[0];
        if (chosen.lat !== undefined && chosen.lng !== undefined) { chosen.distanceFromPreviousKm = minDist; currentLat = chosen.lat; currentLng = chosen.lng; }
        else delete chosen.distanceFromPreviousKm;
        chosen.estimatedVisitMinutes = 25;
        ordered.push(chosen);
      }
    };

    orderTier(priorityBuckets.HIGH);
    orderTier(priorityBuckets.MEDIUM);
    orderTier(priorityBuckets.ROUTINE);

    // Update sequence
    ordered.forEach((item, idx) => {
      item.sequence = idx + 1;
      // Auto-compute urgency signals
      item.urgencySignals = this.computeBeatUrgencySignals(item);
    });

    this.persistState();
    this.logActivity('Optimized Beat Route', 'BEAT_PLAN', officerId, {
      storeCount: ordered.length,
    });

    return ordered;
  }

  public updateBeatItemPriority(
    beatItemId: string,
    priority: 'HIGH' | 'MEDIUM' | 'ROUTINE',
    managerNotes?: string
  ): BeatItem | null {
    const item = this.beatItems.find((b) => b.id === beatItemId);
    if (!item) return null;

    item.priority = priority;
    if (managerNotes !== undefined) item.managerNotes = managerNotes;
    this.persistState();

    // Notify officer if priority changed
    this.addNotification({
      userId: item.officerId,
      title: `Beat Priority Updated: ${item.storeName}`,
      message: `Priority changed to ${priority} by Admin. Note: ${managerNotes || 'None'}`,
      priority: priority === 'HIGH' ? 'HIGH' : 'MEDIUM',
      read: false,
      entityType: 'BEAT_ITEM',
      entityId: item.id,
    });

    return item;
  }

  private computeBeatUrgencySignals(beatItem: BeatItem): NonNullable<BeatItem['urgencySignals']> {
    const signals: NonNullable<BeatItem['urgencySignals']> = [];

    // Low stock signal (<5 units)
    const storeStocks = this.stockCounts.filter((s) => s.entityId === beatItem.entityId);
    const lowStock = storeStocks.flatMap((s) => s.items).some((i) => i.shelfQty < 5);
    if (lowStock) {
      signals.push({ type: 'LOW_STOCK', label: 'Stock critically low', color: 'red' });
    }

    // Dormant signal (not visited in 7+ days)
    if (beatItem.lastVisitDaysAgo >= 7) {
      signals.push({ type: 'DORMANT', label: `Not visited in ${beatItem.lastVisitDaysAgo}d`, color: 'amber' });
    }

    // Pending tasks
    if (beatItem.pendingTasks && beatItem.pendingTasks.length > 0) {
      signals.push({ type: 'TASK', label: `${beatItem.pendingTasks.length} pending task(s)`, color: 'amber' });
    }

    // Active offer
    if (this.promotions.some((p) => p.active)) {
      signals.push({ type: 'OFFER', label: 'Active offer available', color: 'green' });
    }

    return signals;
  }

  // Smart Selling Assist (Fix 46)
  public getAreaBestsellers(storeLat: number, storeLng: number, radiusKm: number = 3) {
    const haversine = (lat1: number, lon1: number, lat2: number, lon2: number) => {
      const R = 6371;
      const dLat = ((lat2 - lat1) * Math.PI) / 180;
      const dLon = ((lon2 - lon1) * Math.PI) / 180;
      const a =
        Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
      return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    };

    // Find nearby stores
    const nearbyBranchIds = this.branches.filter((b) => haversine(storeLat, storeLng, b.lat, b.lng) <= radiusKm).map((b) => b.id);
    const nearbyRetailerIds = this.retailers.filter((r) => haversine(storeLat, storeLng, r.lat, r.lng) <= radiusKm).map((r) => r.id);
    const allNearbyIds = new Set([...nearbyBranchIds, ...nearbyRetailerIds]);

    // Aggregate secondary order items
    const nearbyOrders = this.secondaryOrders.filter((o) => allNearbyIds.has(o.entityId));
    const countsByProduct: Record<string, { name: string; units: number; storeCount: Set<string> }> = {};

    nearbyOrders.forEach((o) => {
      o.items.forEach((item) => {
        if (!countsByProduct[item.productId]) {
          countsByProduct[item.productId] = { name: item.productName, units: 0, storeCount: new Set() };
        }
        countsByProduct[item.productId].units += item.totalUnits;
        countsByProduct[item.productId].storeCount.add(o.entityId);
      });
    });

    // If local order history is empty, return empty array (zero tolerance for fake data)
    if (Object.keys(countsByProduct).length === 0) {
      return [];
    }

    return Object.entries(countsByProduct)
      .map(([id, info]) => ({
        productId: id,
        name: info.name,
        unitsMoved: info.units,
        storeCount: info.storeCount.size,
      }))
      .sort((a, b) => b.unitsMoved - a.unitsMoved)
      .slice(0, 5);
  }

  public getDistributionGaps(storeId: string, storeLat: number, storeLng: number) {
    const bestsellers = this.getAreaBestsellers(storeLat, storeLng);
    const storeOrders = this.secondaryOrders.filter((o) => o.entityId === storeId);
    const carriedProductIds = new Set(storeOrders.flatMap((o) => o.items.map((i) => i.productId)));

    return bestsellers
      .filter((b) => !carriedProductIds.has(b.productId))
      .map((b) => ({
        productId: b.productId,
        productName: b.name,
        areaVolume: b.unitsMoved,
        storeCarryingCount: b.storeCount,
        suggestedQty: Math.max(6, Math.round(b.unitsMoved / 8 / 6) * 6), // 50% rounded to 6 units
      }));
  }

  public getRestockRecommendations(storeId: string) {
    const storeStocks = this.stockCounts.filter((s) => s.entityId === storeId);
    if (storeStocks.length === 0) {
      return [];
    }

    const latest = storeStocks[0];
    return latest.items.map((item) => {
      const dailyRate = Math.max(0.4, Math.round(((item.previousQty - item.shelfQty) / 7) * 10) / 10);
      const daysLeft = Math.max(1, Math.round(item.shelfQty / dailyRate));
      const needed = Math.max(0, Math.round((20 * dailyRate - item.shelfQty) / 6) * 6);
      return {
        productId: item.productId,
        productName: item.productName,
        currentStock: item.shelfQty,
        depletionRate: dailyRate,
        daysUntilEmpty: daysLeft,
        suggestedReorder: Math.max(12, needed),
        urgent: daysLeft <= 3,
      };
    });
  }

  // Delivery Proof (Fix 41)
  public addDeliveryProof(
    orderId: string,
    proof: NonNullable<Order['deliveryProof']>
  ): Order | null {
    const order = this.orders.find((o) => o.id === orderId || o.orderNumber === orderId);
    if (!order) return null;

    order.deliveryProof = {
      ...proof,
      uploadedAt: proof.uploadedAt || new Date().toISOString(),
    };
    // Through the shared status change, so the customer's delivered count and karma follow.
    if (order.status !== 'DELIVERED' && canWorkOrders(this.currentUser)) this.setOrderStatus(order.id, 'DELIVERED', { dateAd: proof.deliveryDateAd });
    else order.status = 'DELIVERED';
    this.persistState();

    this.logActivity('Uploaded Proof of Delivery', 'ORDER', order.id, {
      deliveredBy: proof.deliveredBy,
      dateBs: proof.deliveryDateBs,
    });

    return order;
  }

  // Payment Discipline & Dispatches (Fix 45c)
  public updateDispatchPayment(
    dispatchId: string,
    updates: Partial<Dispatch>
  ): Dispatch | null {
    const dispatch = this.dispatches.find((d) => d.id === dispatchId);
    if (!dispatch) return null;

    Object.assign(dispatch, updates);
    this.persistState();
    this.logActivity('Updated Dispatch Payment', 'DISPATCH', dispatchId, updates);
    return dispatch;
  }

  public getVendorPaymentTimeline(distributorOrBranchId: string) {
    const relatedDispatches = this.dispatches.filter(
      (d) => d.distributorId === distributorOrBranchId || d.branchId === distributorOrBranchId
    );
    return relatedDispatches.map((d) => ({
      id: d.id,
      dispatchDateBs: d.dispatchDateBs,
      dueDateBs: d.paymentDueDateBs || null,
      paymentStatus: d.paymentStatus || 'PENDING',
      amountDue: d.amountDue ?? null,
      collectedDateBs: d.collectionDateBs || null,
      delayDays: d.paymentDelayDays || 0,
      paymentTerms: d.paymentTerms || null,
    }));
  }

  // Morning Brief Data (Fix 31)
  public getMorningBriefData(user?: User) {
    const activeUser = user || this.currentUser;
    const isOfficer = getScope(activeUser, 'beat_plans') === 'OWN' && hasAccess(activeUser, 'beat_plans');
    const isBrandMgr = Boolean(!activeUser.is_super_admin && !activeUser.isSuperAdmin && activeUser.assignedBrands?.length && !activeUser.assignedBrands.includes('ALL'));

    // Filtered collections
    let filteredOrders = this.orders.filter((o) => !o.isMarketing);
    let filteredFailures = this.deliveryFailures;
    let filteredReturns = this.returns;
    let filteredFeedback = this.feedbackEntries;

    if (isBrandMgr && activeUser.assignedBrands) {
      filteredOrders = filteredOrders.filter((o) => activeUser.assignedBrands!.includes(o.brandCode));
      filteredFailures = filteredFailures.filter((f) => activeUser.assignedBrands!.includes(f.brandCode));
      filteredReturns = filteredReturns.filter((r) => activeUser.assignedBrands!.includes(r.brandCode));
      filteredFeedback = filteredFeedback.filter((fb) => activeUser.assignedBrands!.includes(fb.brandCode));
    }

    // Days in Nepal time: "yesterday" means yesterday, not all time.
    const today = getTodayAd();
    const yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
    const dayOf = (record: any): string => String(record?.dateAd || record?.orderDateAd || record?.returnDateAd || record?.dateReceivedAd || record?.receivedDateAd || record?.createdAt || '').slice(0, 10);
    const onYesterday = <T,>(list: T[]) => list.filter((record) => dayOf(record) === yesterday);

    // Overdue: the cheque's date has passed and it is still not in the bank (or was marked delayed).
    const overdueCheques = this.cheques
      .filter((c) => !['CASHED', 'BOUNCED', 'LOST'].includes(c.status) && (c.status === 'DELAYED' || ((c.newExpectedDate || c.cashDateAd) && (c.newExpectedDate || c.cashDateAd) < today)))
      .filter((c) => !isOfficer || c.officerId === activeUser.id)
      .sort((a, b) => (b.amount || 0) - (a.amount || 0));

    const unresolvedComplaints = filteredFeedback.filter(
      (f) => f.type === 'COMPLAINT' && f.complaintStatus !== 'RESOLVED' && f.complaintStatus !== 'CLOSED'
    );

    const myBeats = isOfficer ? this.beatItems.filter((b) => b.officerId === activeUser.id) : this.beatItems;
    const yesterdayBeats = myBeats.filter((b) => b.dateAd === yesterday);
    const todayBeats = myBeats.filter((b) => b.dateAd === today && b.status === 'PENDING');
    const visitedYesterday = yesterdayBeats.filter((b) => b.status === 'VISITED');
    const yesterdayOrders = onYesterday(filteredOrders);
    const yesterdayFeedback = onYesterday(filteredFeedback);
    const upcomingHoliday = this.getUpcomingHolidayTomorrow();
    // Dispatched 4+ days ago and still not marked delivered: delivery numbers stay wrong until someone confirms them.
    const confirmBefore = new Date(Date.parse(`${today}T00:00:00Z`) - 4 * 86400000).toISOString().slice(0, 10);
    const unconfirmedDeliveries = isOfficer ? 0 : filteredOrders.filter((o) => o.status === 'DISPATCHED' && (o.dispatchedDateAd || o.orderDateAd) <= confirmBefore).length;

    return {
      user: activeUser,
      yesterdaySummary: {
        totalOrders: yesterdayOrders.length,
        brandBreakdown: this.getBrands('ACTIVE').map((b) => ({
          name: b.name,
          code: b.code,
          count: yesterdayOrders.filter((o) => o.brandCode === b.code).length,
        })),
        deliveryFailures: onYesterday(filteredFailures).length,
        returnsCount: onYesterday(filteredReturns).length,
        complaintsCount: yesterdayFeedback.filter((f) => f.type === 'COMPLAINT').length,
        resolvedComplaints: yesterdayFeedback.filter((f) => f.type === 'COMPLAINT' && f.complaintStatus === 'RESOLVED').length,
        storeVisits: `${visitedYesterday.length}/${yesterdayBeats.length}`,
        compliancePct: yesterdayBeats.length > 0 ? Math.round((visitedYesterday.length / yesterdayBeats.length) * 100) : 0,
        callsMade: onYesterday(isOfficer ? this.callLogs.filter((c: any) => c.officerId === activeUser.id) : this.callLogs).length,
        chequesCollected: onYesterday(isOfficer ? this.cheques.filter((c) => c.officerId === activeUser.id) : this.cheques).length,
      },
      todayAttention: {
        overdueChequeCount: overdueCheques.length,
        overdueChequeTotal: overdueCheques.reduce((sum, c) => sum + (c.amount || 0), 0),
        overdueCheques: overdueCheques.slice(0, 3),
        unresolvedComplaints: unresolvedComplaints.slice(0, 2),
        todayBeatCount: todayBeats.length,
        todayOfficers: new Set(todayBeats.map((b) => b.officerId)).size,
        unconfirmedDeliveries,
        upcomingHoliday,
      },
    };
  }

  // Data Import Tool (Fix 39)
  public importData(
    record: Omit<DataImportRecord, 'id' | 'importedAt'> & { id?: string },
    entities: { orders?: Order[]; returns?: ReturnEntry[]; dispatches?: Dispatch[] }
  ): { success: boolean; record: DataImportRecord } {
    if (!this.server) throw new Error('Use the server-validated CSV importer to confirm a durable batch.');
    const orders = entities.orders || [];
    const returns = entities.returns || [];
    const dispatches = entities.dispatches || [];
    const count = orders.length + returns.length + dispatches.length;
    if (!count || count > 50) throw new Error('A batch must contain 1–50 validated records.');
    if ((record.sourceType === 'ORDERS' ? orders.length : record.sourceType === 'RETURNS' ? returns.length : record.sourceType === 'OFFLINE_SALES' ? dispatches.length : 0) !== count) throw new Error('The batch must contain only its selected record type.');
    const orderNumbers = new Set(this.orders.map((order) => order.orderNumber.trim().toUpperCase()));
    const dispatchIds = new Set(this.dispatches.map((dispatch) => dispatch.id));
    const returnIds = new Set(this.returns.map((entry) => entry.id));
    for (const order of orders) {
      const key = order.orderNumber?.trim().toUpperCase();
      if (!key || orderNumbers.has(key)) throw new Error('An order number already exists or is repeated in this batch.');
      orderNumbers.add(key);
    }
    for (const dispatch of dispatches) {
      if (!dispatch.id || dispatchIds.has(dispatch.id)) throw new Error('A dispatch ID already exists or is repeated in this batch.');
      dispatchIds.add(dispatch.id);
    }
    for (const entry of returns) {
      if (!entry.id || returnIds.has(entry.id)) throw new Error('A return ID already exists or is repeated in this batch.');
      returnIds.add(entry.id);
    }
    const ids: NonNullable<DataImportRecord['importedRecordIds']> = [];
    // Reuse ordinary submission side effects, including real Customer 360 aggregates.
    for (const order of orders) ids.push({ collection: 'orders', id: this.addOrder(order).id });
    for (const entry of returns) ids.push({ collection: 'returns', id: this.addReturn(entry).id });
    for (const dispatch of dispatches) { this.dispatches.push(dispatch); ids.push({ collection: 'dispatches', id: dispatch.id }); }
    const importRecord: DataImportRecord = {
      ...record, id: record.id || this.generateId('imp'), importedAt: new Date().toISOString(),
      totalRows: count, importedCount: count, skippedCount: 0, skippedRows: [], importedRecordIds: ids,
    };
    this.importHistory.unshift(importRecord);
    this.persistState();
    return { success: true, record: importRecord };
  }

  public getImportHistory(): DataImportRecord[] {
    return this.importHistory;
  }

  public rollbackImport(_importId: string): boolean {
    // Restoring a batch needs version-aware reversal of customer and record edits.
    return false;
  }

  // Role-Based Data Filtering (Fix 26b)
  public getFilteredOrders(user?: User): Order[] {
    const activeUser = user || this.currentUser;
    let list = this.orders.filter((o) => !o.isMarketing);
    if (!activeUser.is_super_admin && !activeUser.isSuperAdmin && activeUser.assignedBrands && activeUser.assignedBrands.length > 0 && !activeUser.assignedBrands.includes('ALL')) {
      list = list.filter((o) => activeUser.assignedBrands!.includes(o.brandCode));
    }
    if (this.activeBrandFilter && this.activeBrandFilter !== 'ALL') {
      list = list.filter((o) => o.brandCode === this.activeBrandFilter);
    }
    return list;
  }

  public getFilteredBeatItems(user?: User): BeatItem[] {
    const activeUser = user || this.currentUser;
    const visible = this.visibleOwners(activeUser, 'beat_plans');
    if (visible) return this.beatItems.filter((b) => visible.has(b.officerId));
    return this.beatItems;
  }

  public getFilteredCheques(user?: User): Cheque[] {
    const activeUser = user || this.currentUser;
    const visible = this.visibleOwners(activeUser, 'cheque_tracker');
    if (visible) return this.cheques.filter((c) => visible.has(c.officerId));
    return this.cheques;
  }

  public getFilteredStores(user?: User): StoreEntity[] {
    const activeUser = user || this.currentUser;
    const branches: StoreEntity[] = this.branches.map((b) => ({ entityType: 'BRANCH', ...b }));
    const retailers: StoreEntity[] = this.retailers.map((r) => ({ entityType: 'RETAILER', ...r }));
    let combined = [...branches, ...retailers];

    const visible = this.visibleOwners(activeUser, 'stores');
    if (visible) combined = combined.filter((s) => !!s.assignedOfficerId && visible.has(s.assignedOfficerId));
    return combined;
  }

  public getStores(user?: User): StoreEntity[] {
    return this.getFilteredStores(user);
  }

  public getFilteredTasks(user?: User): Task[] {
    const activeUser = user || this.currentUser;
    const isOfficer =
      !activeUser.is_super_admin &&
      !activeUser.isSuperAdmin &&
      (activeUser.role === 'SALES_OFFICER' || getScope(activeUser, 'tasks') === 'OWN');

    if (isOfficer) {
      const uName = (activeUser.fullName || '').toLowerCase();
      const uFirst = uName.split(' ')[0] || '';
      return this.tasks.filter(
        (t) =>
          t.assignedTo === activeUser.id ||
          (t.assignedToName &&
            (t.assignedToName.toLowerCase() === uName ||
              (uFirst.length > 2 && t.assignedToName.toLowerCase().includes(uFirst))))
      );
    }
    return this.tasks;
  }

  public getFilteredShelfPhotos(user?: User): ShelfPhoto[] {
    const activeUser = user || this.currentUser;
    const visible = this.visibleOwners(activeUser, 'shelf_photos');
    if (visible) return this.shelfPhotos.filter((p) => visible.has(p.officerId));
    return this.shelfPhotos;
  }

  public getFilteredCallLogs(user?: User): CallLog[] {
    const activeUser = user || this.currentUser;
    const visible = this.visibleOwners(activeUser, 'call_tracker');
    if (visible) return this.callLogs.filter((c) => visible.has(c.officerId));
    return this.callLogs;
  }

  public getFilteredDocuments(user?: User): HandoverDocument[] {
    const activeUser = user || this.currentUser;
    const visible = this.visibleOwners(activeUser, 'document_handover');
    if (visible) return this.documents.filter((d) => visible.has(d.officerId));
    return this.documents;
  }

  public getFilteredScorecards(user?: User): OfficerScorecard[] {
    const activeUser = user || this.currentUser;
    const visible = this.visibleOwners(activeUser, 'staff_scorecards');
    if (visible) return this.scorecards.filter((s) => visible.has(s.officerId));
    return this.scorecards;
  }

  public getFilteredDeliveryFailures(user?: User): DeliveryFailure[] {
    const activeUser = user || this.currentUser;
    let list = this.deliveryFailures;
    if (!activeUser.is_super_admin && !activeUser.isSuperAdmin && activeUser.assignedBrands && activeUser.assignedBrands.length > 0 && !activeUser.assignedBrands.includes('ALL')) {
      list = list.filter((f) => activeUser.assignedBrands!.includes(f.brandCode));
    }
    return list;
  }

  public getFilteredReturns(user?: User): ReturnEntry[] {
    const activeUser = user || this.currentUser;
    let list = this.returns;
    if (!activeUser.is_super_admin && !activeUser.isSuperAdmin && activeUser.assignedBrands && activeUser.assignedBrands.length > 0 && !activeUser.assignedBrands.includes('ALL')) {
      list = list.filter((r) => activeUser.assignedBrands!.includes(r.brandCode));
    }
    return list;
  }

  public getFilteredFeedback(user?: User): FeedbackEntry[] {
    const activeUser = user || this.currentUser;
    let list = this.feedbackEntries;
    if (!activeUser.is_super_admin && !activeUser.isSuperAdmin && activeUser.assignedBrands && activeUser.assignedBrands.length > 0 && !activeUser.assignedBrands.includes('ALL')) {
      list = list.filter((f) => activeUser.assignedBrands!.includes(f.brandCode));
    }
    return list;
  }

  // =========================================================================
  // FIX 60 & 61: INFLUENCER DIRECTORY, TRACKING & MARKETING SENDS
  // =========================================================================
  public getInfluencers(filter?: {
    platform?: string;
    qualityRating?: string;
    search?: string;
    nicheIds?: string[];
  }): Influencer[] {
    let result = [...this.influencers];
    if (filter) {
      if (filter.platform && filter.platform !== 'ALL') {
        result = result.filter((inf) =>
          (inf.platforms || []).some((p) => p.platform.toLowerCase() === filter.platform!.toLowerCase())
        );
      }
      if (filter.qualityRating && filter.qualityRating !== 'ALL') {
        result = result.filter((inf) => inf.qualityRating === filter.qualityRating);
      }
      if (filter.nicheIds?.length) {
        result = result.filter((inf) => filter.nicheIds!.some((id) => (inf.nicheIds || []).includes(id)));
      }
      if (filter.search && filter.search.trim()) {
        const q = filter.search.toLowerCase().trim();
        result = result.filter(
          (inf) =>
            inf.name.toLowerCase().includes(q) ||
            (inf.platforms || []).some((p) => p.handle.toLowerCase().includes(q)) ||
            (inf.city && inf.city.toLowerCase().includes(q))
        );
      }
    }
    return result;
  }

  public getInfluencerById(id: string): Influencer | undefined {
    return this.influencers.find((inf) => inf.id === id);
  }

  /** Only a name is required. Everything else can be added later. */
  public createInfluencer(
    data: Omit<Influencer, 'id' | 'createdAt' | 'totalSends' | 'totalContent' | 'isActive'> & { isActive?: boolean }
  ): Influencer {
    if (!data.name?.trim()) throw new Error('An influencer needs a name.');
    const newInfluencer: Influencer = {
      ...data,
      name: data.name.trim(),
      platforms: data.platforms || [],
      nicheIds: data.nicheIds || [],
      id: this.generateId('inf'),
      totalSends: 0,
      totalContent: 0,
      isActive: true,
      createdAt: new Date().toISOString(),
    };
    this.influencers.unshift(newInfluencer);
    this.persistState();
    return newInfluencer;
  }

  public updateInfluencer(id: string, updates: Partial<Influencer>): Influencer | undefined {
    const index = this.influencers.findIndex((inf) => inf.id === id);
    if (index === -1) return undefined;
    this.influencers[index] = { ...this.influencers[index], ...updates };
    this.persistState();
    return this.influencers[index];
  }

  // ----- Shared lists: niches, reach-out platforms, content platforms, failure reasons -----

  private addLookup(collection: 'influencerNiches' | 'marketingOptions' | 'failureReasons' | 'banks' | 'purchasePlatforms' | 'returnReasons', prefix: string, rawName: string, existing: { id: string; name: string; isArchived: boolean; list?: string }[], extra: Record<string, unknown> = {}) {
    const name = rawName.trim().replace(/\s+/g, ' ');
    if (!name) throw new Error('Enter a name.');
    if (name.length > 60) throw new Error('Use a name of at most 60 characters.');
    const clash = existing.find((row) => sameName(row.name, name));
    if (clash && !clash.isArchived) return clash;
    if (clash) throw new Error(`"${clash.name}" exists but is archived. An admin can restore it in Settings.`);
    const row = { id: lookupId(prefix, name), name, isArchived: false, createdBy: this.currentUser.fullName, createdAt: new Date().toISOString(), ...extra };
    const list = (this as any)[collection] as { id: string }[];
    if (list.some((entry) => entry.id === row.id)) row.id = `${row.id}-${Date.now().toString(36)}`;
    list.push(row);
    this.persistState();
    return row;
  }

  private saveLookup(collection: 'influencerNiches' | 'marketingOptions' | 'failureReasons' | 'banks' | 'purchasePlatforms' | 'returnReasons', row: { id: string; name: string; isArchived: boolean }) {
    const list = (this as any)[collection] as { id: string }[];
    const index = list.findIndex((entry) => entry.id === row.id);
    if (index < 0) list.push({ ...row }); else list[index] = { ...list[index], ...row };
    this.persistState();
  }

  public getInfluencerNiches(includeArchived = false): InfluencerNiche[] {
    return [...this.influencerNiches].filter((niche) => includeArchived || !niche.isArchived).sort((a, b) => a.name.localeCompare(b.name));
  }

  /** Creates the niche if the name is new; returns the existing one otherwise (case ignored). */
  public addInfluencerNiche(name: string): InfluencerNiche {
    return this.addLookup('influencerNiches', 'niche', name, this.influencerNiches) as InfluencerNiche;
  }

  public nicheUsage(id: string): number {
    return this.influencers.filter((inf) => (inf.nicheIds || []).includes(id)).length;
  }

  public renameLookup(collection: 'influencerNiches' | 'marketingOptions' | 'failureReasons' | 'banks' | 'purchasePlatforms' | 'returnReasons', id: string, rawName: string): void {
    const name = rawName.trim().replace(/\s+/g, ' ');
    if (!name || name.length > 60) throw new Error('Enter a name of at most 60 characters.');
    const all: { id: string; name: string; isArchived: boolean; list?: string }[] = collection === 'failureReasons' ? this.getFailureReasons(true) : collection === 'banks' ? this.getBanks(true) : collection === 'purchasePlatforms' ? this.getPurchasePlatforms(true) : collection === 'returnReasons' ? this.getReturnReasons(true)
      : collection === 'influencerNiches' ? this.influencerNiches : this.getAllMarketingOptions();
    const row = all.find((entry) => entry.id === id);
    if (!row) throw new Error('This entry no longer exists.');
    if (all.some((entry) => entry.id !== id && sameName(entry.name, name) && entry.list === row.list)) throw new Error(`"${name}" already exists.`);
    this.saveLookup(collection, { ...row, name });
  }

  public setLookupArchived(collection: 'influencerNiches' | 'marketingOptions' | 'failureReasons' | 'banks' | 'purchasePlatforms' | 'returnReasons', id: string, isArchived: boolean): void {
    const all: { id: string; name: string; isArchived: boolean }[] = collection === 'failureReasons' ? this.getFailureReasons(true) : collection === 'banks' ? this.getBanks(true) : collection === 'purchasePlatforms' ? this.getPurchasePlatforms(true) : collection === 'returnReasons' ? this.getReturnReasons(true)
      : collection === 'influencerNiches' ? this.influencerNiches : this.getAllMarketingOptions();
    const row = all.find((entry) => entry.id === id);
    if (!row) throw new Error('This entry no longer exists.');
    this.saveLookup(collection, { ...row, isArchived });
  }

  /** Move every influencer from one niche to another, then archive the first. */
  public mergeInfluencerNiches(sourceId: string, targetId: string): number {
    if (sourceId === targetId) throw new Error('Choose two different niches.');
    const source = this.influencerNiches.find((niche) => niche.id === sourceId);
    const target = this.influencerNiches.find((niche) => niche.id === targetId);
    if (!source || !target) throw new Error('This niche no longer exists.');
    let moved = 0;
    for (const inf of this.influencers) {
      if (!(inf.nicheIds || []).includes(sourceId)) continue;
      inf.nicheIds = [...new Set((inf.nicheIds || []).map((id) => id === sourceId ? targetId : id))];
      moved++;
    }
    source.isArchived = true; source.mergedIntoId = targetId;
    this.persistState();
    return moved;
  }

  public deleteInfluencerNiche(id: string): void {
    if (this.nicheUsage(id) > 0) throw new Error('This niche is used by at least one influencer. Archive or merge it instead.');
    this.influencerNiches = this.influencerNiches.filter((niche) => niche.id !== id);
    this.persistState();
  }

  private getAllMarketingOptions(): MarketingOption[] {
    const merged: MarketingOption[] = [...this.marketingOptions];
    const defaults: [MarketingOptionList, string[]][] = [['REACH_OUT', DEFAULT_REACH_OUT_PLATFORMS], ['CONTENT_PLATFORM', DEFAULT_CONTENT_PLATFORMS]];
    for (const [list, names] of defaults) for (const name of names) {
      const id = lookupId(list === 'REACH_OUT' ? 'reach' : 'platform', name);
      if (!merged.some((row) => row.list === list && (row.id === id || sameName(row.name, name)))) merged.push({ id, list, name, isArchived: false, createdAt: '' });
    }
    return merged;
  }

  /** Reach-out platforms and content platforms are two separate lists. */
  public getMarketingOptions(list: MarketingOptionList, includeArchived = false): MarketingOption[] {
    return this.getAllMarketingOptions().filter((row) => row.list === list && (includeArchived || !row.isArchived));
  }

  public addMarketingOption(list: MarketingOptionList, name: string): MarketingOption {
    return this.addLookup('marketingOptions', list === 'REACH_OUT' ? 'reach' : 'platform', name, this.getAllMarketingOptions().filter((row) => row.list === list), { list }) as MarketingOption;
  }

  // ----- Marketing sends: their own collection, never orders -----

  public getMarketingSends(filter?: { influencerId?: string }): MarketingSend[] {
    const list = filter?.influencerId ? this.marketingSends.filter((send) => send.influencerId === filter.influencerId) : this.marketingSends;
    return [...list].sort((a, b) => b.sentDateAd.localeCompare(a.sentDateAd) || (b.createdAt || '').localeCompare(a.createdAt || ''));
  }

  public getMarketingSendById(id: string): MarketingSend | undefined {
    return this.marketingSends.find((send) => send.id === id);
  }

  /**
   * The only way to create a send. It needs an existing influencer and carries no customer price,
   * payment, total or order type. A PAID send also records the fee paid to the creator.
   */
  public createMarketingSend(input: Omit<MarketingSend, 'id' | 'sendNumber' | 'createdAt' | 'status' | 'influencerName' | 'responsibleName'>): MarketingSend {
    const influencer = this.influencers.find((inf) => inf.id === input.influencerId);
    if (!influencer) throw new Error('Create the influencer first, then send from their profile.');
    if (!input.brandCodes.length) throw new Error('Choose at least one brand.');
    if (!input.items.length || input.items.some((item) => !Number.isSafeInteger(item.quantity) || item.quantity < 1)) throw new Error('Add at least one product with a whole-number quantity.');
    if (input.items.some((item) => !input.brandCodes.includes(item.brandCode))) throw new Error('Every product must belong to one of the selected brands.');
    if (input.expectedContentDateAd && input.expectedContentDateAd < input.sentDateAd) throw new Error('The expected content date cannot be earlier than the sent date.');
    const collaboration = collaborationProblem(input.collaborationType, input.creatorFee);
    if (collaboration) throw new Error(collaboration);
    const responsible = this.users.find((user) => user.id === input.responsibleId);
    const send: MarketingSend = {
      ...input,
      items: input.items.map((item) => ({ productId: item.productId, productName: item.productName, brandCode: item.brandCode, quantity: item.quantity, ...(item.isCombo ? { isCombo: true } : {}) })),
      id: this.generateId('send'),
      // Replaced by the server with the next MS number when the send is saved.
      sendNumber: pendingDocumentId(),
      influencerName: influencer.name,
      responsibleName: responsible?.fullName || this.currentUser.fullName,
      status: 'SENT',
      createdAt: new Date().toISOString(),
    };
    // The fee belongs to PAID sends only, so a stray value never rides along on a PR package.
    if (send.collaborationType !== 'PAID') delete send.creatorFee;
    this.marketingSends.unshift(send);
    if (canPerform(this.currentUser, 'marketing', 'EDIT')) {
      influencer.totalSends = this.marketingSends.filter((row) => row.influencerId === influencer.id && row.status !== 'CANCELLED').length;
      if (!influencer.lastSendDate || send.sentDateAd >= influencer.lastSendDate) { influencer.lastSendDate = send.sentDateAd; influencer.lastSendDateBs = send.sentDateBs; }
    }
    this.persistState();
    return send;
  }

  /**
   * Mark a send as a PR package or as paid content, or correct that mark. This is how sends recorded
   * before the type existed get their type. Paid needs the amount; PR clears any amount.
   */
  public setMarketingSendCollaboration(id: string, type: CollaborationType, fee?: number): MarketingSend | undefined {
    const send = this.marketingSends.find((row) => row.id === id);
    if (!send) return undefined;
    if (send.status === 'CANCELLED') throw new Error('A cancelled send cannot be changed.');
    const problem = collaborationProblem(type, fee);
    if (problem) throw new Error(problem);
    send.collaborationType = type;
    if (type === 'PAID') send.creatorFee = fee; else delete send.creatorFee;
    this.persistState();
    return send;
  }

  public cancelMarketingSend(id: string): MarketingSend | undefined {
    const send = this.marketingSends.find((row) => row.id === id);
    if (!send) return undefined;
    send.status = 'CANCELLED';
    this.persistState();
    return send;
  }

  // ----- Content pieces -----

  public getInfluencerContent(influencerId?: string): InfluencerContent[] {
    if (influencerId) {
      return this.influencerContent.filter((c) => c.influencerId === influencerId);
    }
    return this.influencerContent;
  }

  private refreshSendStatus(sendId?: string) {
    if (!sendId) return;
    const send = this.marketingSends.find((row) => row.id === sendId);
    if (!send || send.status === 'CANCELLED' || !canPerform(this.currentUser, 'marketing', 'EDIT')) return;
    send.status = this.influencerContent.some((piece) => piece.sendId === sendId) ? 'CONTENT_RECEIVED' : 'SENT';
  }

  private refreshInfluencerContentStats(influencerId: string) {
    const inf = this.influencers.find((i) => i.id === influencerId);
    if (!inf || !canPerform(this.currentUser, 'marketing', 'EDIT')) return;
    const own = this.influencerContent.filter((piece) => piece.influencerId === influencerId);
    const latest = own.reduce<InfluencerContent | null>((best, piece) => !best || piece.datePostedAd > best.datePostedAd ? piece : best, null);
    inf.totalContent = own.length;
    inf.lastContentDate = latest?.datePostedAd;
    inf.lastContentDateBs = latest?.datePostedBs;
  }

  public saveInfluencerContent(data: Omit<InfluencerContent, 'id' | 'createdAt'> & { id?: string }): InfluencerContent {
    if (!data.links?.length) throw new Error('Add at least one platform link.');
    if (!data.datePostedAd) throw new Error('The date posted is required.');
    const existing = data.id ? this.influencerContent.find((piece) => piece.id === data.id) : undefined;
    const previousSend = existing?.sendId;
    let saved: InfluencerContent;
    if (existing) {
      // Replace the legacy single-link fields with the new list on first edit.
      const { url: _url, platform: _platform, brandCode: _brand, productName: _product, ...kept } = existing;
      saved = { ...kept, ...data, id: existing.id, createdAt: existing.createdAt };
      this.influencerContent[this.influencerContent.indexOf(existing)] = saved;
    } else {
      saved = { ...data, id: this.generateId('cnt'), createdAt: new Date().toISOString() };
      this.influencerContent.unshift(saved);
    }
    this.refreshSendStatus(saved.sendId);
    if (previousSend && previousSend !== saved.sendId) this.refreshSendStatus(previousSend);
    this.refreshInfluencerContentStats(saved.influencerId);
    this.persistState();
    return saved;
  }

  public deleteInfluencerContent(id: string): boolean {
    const target = this.influencerContent.find((c) => c.id === id);
    if (!target) return false;
    this.influencerContent = this.influencerContent.filter((c) => c.id !== id);
    this.refreshSendStatus(target.sendId);
    this.refreshInfluencerContentStats(target.influencerId);
    this.persistState();
    return true;
  }

  /**
   * Link one content piece to a send, or unlink it (no send id). The send must be this influencer's own and
   * not cancelled, so content can never be attached to someone else's parcel by mistake.
   */
  public linkContentToSend(contentId: string, sendId?: string): InfluencerContent {
    const piece = this.influencerContent.find((row) => row.id === contentId);
    if (!piece) throw new Error('That content piece no longer exists.');
    if (sendId) this.assertSendAcceptsContent(sendId, piece.influencerId);
    const previous = piece.sendId;
    if (sendId) piece.sendId = sendId; else delete piece.sendId;
    this.refreshSendStatus(sendId);
    if (previous && previous !== sendId) this.refreshSendStatus(previous);
    this.persistState();
    return piece;
  }

  /**
   * Make exactly these content pieces the ones linked to a send: pieces in the list are linked, pieces that
   * were linked but are not in the list are unlinked. Content for the same send is moved from any other send.
   */
  public setSendContent(sendId: string, contentIds: string[]): { linked: number; unlinked: number } {
    const send = this.marketingSends.find((row) => row.id === sendId);
    if (!send) throw new Error('That send no longer exists.');
    this.assertSendAcceptsContent(sendId, send.influencerId);
    const wanted = new Set(contentIds);
    const touched = new Set<string>([sendId]);
    let linked = 0; let unlinked = 0;
    for (const piece of this.influencerContent) {
      if (piece.influencerId !== send.influencerId) {
        if (wanted.has(piece.id)) throw new Error('Content from a different influencer cannot be linked to this send.');
        continue;
      }
      if (wanted.has(piece.id) && piece.sendId !== sendId) {
        if (piece.sendId) touched.add(piece.sendId);
        piece.sendId = sendId; linked += 1;
      } else if (!wanted.has(piece.id) && piece.sendId === sendId) {
        delete piece.sendId; unlinked += 1;
      }
    }
    for (const id of touched) this.refreshSendStatus(id);
    this.persistState();
    return { linked, unlinked };
  }

  private assertSendAcceptsContent(sendId: string, influencerId: string) {
    const send = this.marketingSends.find((row) => row.id === sendId);
    if (!send) throw new Error('That send no longer exists.');
    if (send.influencerId !== influencerId) throw new Error('That send belongs to a different influencer.');
    if (send.status === 'CANCELLED') throw new Error('A cancelled send cannot receive content.');
  }

  /**
   * Remove a send that was recorded by mistake (for example under the wrong influencer). Content linked to it is
   * kept and simply unlinked, and the influencer's send totals are worked out again from what is left.
   */
  public deleteMarketingSend(id: string): { unlinked: number } | undefined {
    const send = this.marketingSends.find((row) => row.id === id);
    if (!send) return undefined;
    let unlinked = 0;
    for (const piece of this.influencerContent) if (piece.sendId === id) { delete piece.sendId; unlinked += 1; }
    this.marketingSends = this.marketingSends.filter((row) => row.id !== id);
    const influencer = this.influencers.find((row) => row.id === send.influencerId);
    if (influencer && canPerform(this.currentUser, 'marketing', 'EDIT')) {
      const own = this.marketingSends.filter((row) => row.influencerId === influencer.id && row.status !== 'CANCELLED');
      const last = own.reduce<MarketingSend | null>((best, row) => !best || row.sentDateAd > best.sentDateAd ? row : best, null);
      influencer.totalSends = own.length;
      influencer.lastSendDate = last?.sentDateAd; influencer.lastSendDateBs = last?.sentDateBs;
    }
    this.persistState();
    return { unlinked };
  }

  /** Orders still carrying the old marketing flag. Shown to admins until the data upgrade has moved them. */
  public getLegacyMarketingOrderCount(): number {
    return this.orders.filter((o) => o.isMarketing).length;
  }

  // ----- Preferences saved on the account -----

  public getMyPreferences(): UserPreferenceRecord {
    return this.userPreferences.find((row) => row.id === this.currentUser.id) || { id: this.currentUser.id };
  }

  public setMyPreferences(updates: Partial<Omit<UserPreferenceRecord, 'id'>>): void {
    if (!this.currentUser.id) return;
    const next = { ...this.getMyPreferences(), ...updates, id: this.currentUser.id, updatedAt: new Date().toISOString() };
    for (const key of Object.keys(next) as (keyof UserPreferenceRecord)[]) if (next[key] === undefined) delete next[key];
    const index = this.userPreferences.findIndex((row) => row.id === this.currentUser.id);
    if (index < 0) this.userPreferences.push(next); else this.userPreferences[index] = next;
    this.persistState();
  }

  /** True once the first server refresh has completed in this session, so screens can tell "empty" from "not loaded yet". */
  public isWorkspaceLoaded(): boolean { return this.server || this.workspaceLoaded; }

  // ----- Short order ID prefixes -----

  public getBrandPrefix(brandCode: string): string { return brandPrefix(brandCode, this.brandPrefixes); }
  public getBrandPrefixes(): Record<string, string> { return { ...this.brandPrefixes }; }

  public setBrandPrefix(brandCode: string, value: string): void {
    const code = brandCode.trim().toUpperCase();
    const prefix = validateBrandPrefix(value);
    const others = this.getBrands('ALL').filter((brand) => brand.code.toUpperCase() !== code);
    const clash = others.find((brand) => this.getBrandPrefix(brand.code) === prefix);
    if (clash) throw new Error(`${prefix} is already the prefix for ${clash.name}.`);
    // Save every brand's effective prefix so a later default can never collide with a saved one.
    const next: Record<string, string> = {};
    for (const brand of others) next[brand.code.toUpperCase()] = this.getBrandPrefix(brand.code);
    next[code] = prefix;
    this.brandPrefixes = next;
    this.persistState();
  }

  public reservedPrefixes(): string[] { return Object.values(RESERVED_PREFIXES); }

  // =========================================================================
  // FIX 62: DASHBOARD SALES MODE (ALL / D2C / B2B)
  // =========================================================================
  public getSalesMode(): DashboardSalesMode {
    return this.salesMode;
  }

  public setSalesMode(mode: DashboardSalesMode): void {
    this.salesMode = mode;
    this.persistState();
  }

  // =========================================================================
  // FIX 63: CUSTOM SHARED ACCESS LINKS
  // =========================================================================
  public getSharedAccessLinks(): SharedAccessLink[] {
    return this.sharedAccessLinks;
  }

  public createSharedAccessLink(
    data: Omit<SharedAccessLink, 'id' | 'token' | 'createdAt' | 'accessCount' | 'isActive'>
  ): SharedAccessLink {
    const token = 'bb_' + btoa(String.fromCharCode(...globalThis.crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const newLink: SharedAccessLink = {
      ...data,
      id: this.generateId('sh_link'),
      token,
      isActive: true,
      accessCount: 0,
      createdAt: new Date().toISOString(),
    };
    this.sharedAccessLinks.unshift(newLink);
    this.persistState();
    this.logActivity('Shared Access Link Created', 'SHARED_ACCESS', newLink.id, { name: newLink.name, token });
    return newLink;
  }

  public deactivateSharedAccessLink(id: string): boolean {
    const link = this.sharedAccessLinks.find((l) => l.id === id);
    if (!link) return false;
    link.isActive = false;
    this.persistState();
    this.logActivity('Shared Access Link Deactivated', 'SHARED_ACCESS', id);
    return true;
  }

  /** Set, change or remove (empty) the password on a shared link. The link itself stays the same. */
  public setSharedAccessPasscode(id: string, passcode: string): boolean {
    const link = this.sharedAccessLinks.find((l) => l.id === id);
    if (!link) return false;
    const clean = passcode.trim();
    if (clean) link.passcode = clean; else delete link.passcode;
    this.persistState();
    this.logActivity(clean ? 'Shared Access Password Set' : 'Shared Access Password Removed', 'SHARED_ACCESS', id);
    return true;
  }

  /** Change which stores and chains a link's B2B sheet covers. The link and its password stay the same. */
  public setSharedAccessStoreScope(id: string, scope: NonNullable<SharedAccessLink['storeScope']>): boolean {
    const link = this.sharedAccessLinks.find((l) => l.id === id);
    if (!link) return false;
    if (scope.mode === 'SELECTED' && !scope.ids.length) return false;
    link.storeScope = scope.mode === 'ALL' ? { mode: 'ALL' } : { mode: 'SELECTED', ids: [...new Set(scope.ids)] };
    this.persistState();
    this.logActivity('Shared Access Stores Changed', 'SHARED_ACCESS', id, { stores: scope.mode === 'ALL' ? 'All stores' : `${scope.ids.length} picked` });
    return true;
  }

  public getSharedAccessByToken(token: string): SharedAccessLink | undefined {
    return this.sharedAccessLinks.find((l) => l.token === token && l.isActive);
  }

  public recordSharedAccessAccess(token: string): SharedAccessLink | undefined {
    const link = this.sharedAccessLinks.find((l) => l.token === token);
    if (!link) return undefined;
    link.accessCount = (link.accessCount || 0) + 1;
    link.lastAccessedAt = new Date().toISOString();
    this.persistState();
    this.logActivity('Shared Access Link Viewed', 'SHARED_ACCESS', link.id, { token, count: link.accessCount });
    return link;
  }

  private logActivity(action: string, entityType: string, entityId: string, details?: Record<string, unknown>) {
    let id = this.generateId('act');
    while (this.activityLogs.some((existing) => existing.id === id)) id = this.generateId('act');
    const log: ActivityLog = {
      id,
      userName: this.currentUser.fullName,
      userRole: (this.currentUser.role as any) || 'STAFF',
      action,
      entityType,
      entityId,
      details,
      createdAt: new Date().toISOString(),
    };
    this.activityLogs.unshift(log);
    if (this.activityLogs.length > 200) {
      this.activityLogs.pop();
    }
    this.persistState();
  }
}

export const db = new DatabaseService();
