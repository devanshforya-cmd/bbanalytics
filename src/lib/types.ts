// Brand Bucket Command Center — Type Definitions (v2.2)

export type UserRole =
  | 'SUPER_ADMIN'
  | 'ADMIN'
  | 'BRAND_MANAGER'
  | 'SALES_OFFICER'
  | 'DATA_ENTRY'
  | 'VIEWER'
  | 'STAFF';

export type BrandCode = string;

export type DutyStatus = 'ONLINE' | 'IN_FIELD' | 'ON_BREAK' | 'OFFLINE' | 'ON_LEAVE';

import type { UserCustomPermissions } from './permissions';

export interface UserPermissions {
  canViewAnalytics: boolean;
  canExportSheets: boolean;
  canManageDispatches: boolean;
  canManageCheques: boolean;
  canApproveSkips: boolean;
  canManageStaff: boolean;
  canConfigureSettings: boolean;
}

export interface User {
  orderflowAssignable?: boolean;
  orderflowBrands?: string[];
  id: string;
  email: string;
  fullName: string;
  name?: string;
  role?: string;
  password?: string;
  passwordHash?: string;
  assignedBrands?: BrandCode[];
  assigned_brands?: string[];
  assignedArea?: string;
  territory?: string;
  phone: string;
  avatar?: string;
  active?: boolean;
  is_active?: boolean;
  deactivatedAt?: string;
  dutyStatus?: DutyStatus;
  dutyStartedAt?: string;
  isSuperAdmin?: boolean;
  is_super_admin?: boolean;
  permissions?: any;
  customPermissions?: any;
  calendarPreference?: 'BS' | 'AD' | 'BOTH';
  calendar_preference?: 'BS' | 'AD' | 'BOTH';
  reportsToId?: string;
  reports_to_id?: string | null;
  /** Every manager this person reports to (reportsToId is the first). */
  reportsToIds?: string[];
  /** The named teams this person is in (Settings > Staff > Teams). Sent by the server, never saved on the person. */
  teamIds?: string[];
  /** Stores and branches this person is limited to by their teams (ids), or missing when no team limits them. Sent by the server, never saved on the person. */
  storeLimitIds?: string[];
  /** The stores, branches and chains this person was appointed to by hand. Missing means no personal limit. */
  storeAccess?: { mode: 'ALL' } | { mode: 'SELECTED'; ids: string[] };
  /** Their own job title, shown instead of the role name ("Area sales manager"). */
  jobTitle?: string;
  /** Sent by the server: does this person work stores on beat routes? */
  fieldOfficer?: boolean;
  /**
   * Worked out from the reporting lines, never saved: does at least one active person report to this person?
   * Someone who does sees and plans for their whole line wherever their role would otherwise show only their own records.
   */
  leadsTeam?: boolean;
}

export type BrandCategory =
  | 'Cosmetics'
  | 'Personal Care'
  | 'Hygiene'
  | 'Baby Care'
  | 'Wellness'
  | 'Fragrance'
  | 'Other';

/** A product line inside a brand (Pee Safe → FURR, Comfort, Domina). Used to split reports; no separate numbering or access. */
export interface SubBrand {
  id: string;
  name: string;
  isActive: boolean;
}

export interface Brand {
  id: string;
  code: BrandCode;
  name: string;
  category?: BrandCategory;
  color: string;
  description: string;
  logoUrl?: string;
  principalCompany?: string;
  originCountry?: string;
  contractStartDate?: string;
  contractEndDate?: string;
  status?: 'ACTIVE' | 'PILOT' | 'PAUSED' | 'ARCHIVED';
  isActive?: boolean;
  marginStructure?: {
    distributorMarginPct: number;
    retailerMarginPct: number;
  };
  assignedManagerId?: string;
  assignedManagerName?: string;
  subBrands?: SubBrand[];
}

export interface Product {
  id: string;
  brandId: string;
  brandCode: BrandCode;
  sku: string;
  name: string;
  /** Short name shown in field forms (stock counts, order taking). Reports and documents keep the full name. */
  alias?: string;
  /** Sub-brand within the product's brand, if the brand has sub-brands. */
  subBrandId?: string;
  /** Barcode (EAN/UPC) printed on the pack. */
  barcode?: string;
  category: string;
  unitPrice: number;
  costPrice?: number;
  dtpPrice?: number; // Distributor Transfer Price (Wholesale)
  wholesalePrice?: number; // Retailer Purchase Price (RPP)
  mrp: number;
  caseSize?: number; // e.g. 24 units per box
  thresholdQty: number;
  keywords: string[];
  extractorKeywords?: string[];
  imageUrl?: string;
  isCombo?: boolean;
  comboItems?: { productId: string; productName: string; quantity: number }[];
  active?: boolean;
  stockQty?: number; // Current warehouse stock units
  orderUnitMode?: 'CASES' | 'PIECES' | 'BOTH';
}

export interface ComboItem {
  productId: string;
  productName: string;
  quantity: number;
  mrp: number;
}

export interface Combo {
  id: string;
  brandCode: BrandCode;
  name: string;
  sku: string;
  description: string;
  componentProductIds?: string[];
  items: ComboItem[];
  totalOriginalMrp: number;
  comboPrice: number;
  comboMrp?: number;
  savingsPct: number;
  extractorKeywords?: string[];
  priceDetectionEnabled?: boolean;
  imageUrl?: string;
  active: boolean;
  isActive?: boolean;
  createdAt: string;
  stockQty?: number; // Available assembled kits
  editHistory?: { timestamp: string; changedBy: string; note: string; previousMrp?: number; newMrp?: number }[];
}

export type ContactRole =
  | 'Owner'
  | 'Store Manager'
  | 'Floor Supervisor'
  | 'Accounts / Cheque'
  | 'Receiving Bay'
  | 'Sales Representative';

export interface VendorContact {
  id: string;
  name: string;
  role: ContactRole;
  phone: string;
  alternatePhone?: string;
  email?: string;
  isPrimary: boolean;
  isFlaggedForRemoval?: boolean;
  flaggedById?: string;
  flaggedByName?: string;
  flaggedReason?: string;
  flaggedAt?: string;
  addedById?: string;
  storeId?: string;
  branchId?: string;
}

/** See store-channels.ts: CHAIN_STORE is MT, SAMT is a single semi-modern-trade store, STANDALONE_RETAILER is a retail store. */
export type StoreType = 'DISTRIBUTOR' | 'CHAIN_STORE' | 'SAMT' | 'STANDALONE_RETAILER';
export type StoreMarginType = 'MARKUP' | 'MARKDOWN';

export interface StoreMargin {
  pct: number;
  type: StoreMarginType;
}

export type DefaultMargins = Record<string, StoreMargin>;

export interface StoreContact {
  id: string;
  storeId?: string;
  branchId?: string;
  name: string;
  role: string;
  phone: string;
  email?: string;
  isPrimary: boolean;
  isFlaggedForRemoval?: boolean;
  flaggedById?: string;
  flaggedByName?: string;
  flaggedReason?: string;
  flaggedAt?: string;
  addedById?: string;
  createdAt?: string;
}

export interface Distributor {
  id: string;
  name: string;
  type: 'Distributor' | 'Retail Chain' | 'Pharmacy Chain' | 'Wholesale';
  storeType?: StoreType;
  city: string;
  address?: string;
  province?: string;
  valley?: 'Inside' | 'Outside';
  lat?: number;
  lng?: number;
  contactName: string;
  contactRole: string;
  contactPhone: string;
  contactEmail: string;
  contacts: VendorContact[];
  brandsCarried: BrandCode[];
  defaultMargins?: DefaultMargins;
  vatRegistered?: boolean;
  healthScore?: number;
  hasBranches?: boolean;
  notes?: string;
  creditTerms?: string;
  /** Empty = no limit. */
  creditLimit?: number;
  /** For a distributor: the bigger distributor that supplies it, if any. */
  parentDistributorId?: string;
  parentDistributorName?: string;
}

export interface Branch {
  id: string;
  distributorId: string;
  distributorName: string;
  name: string;
  address: string;
  city?: string;
  area?: string;
  lat: number;
  lng: number;
  assignedOfficerId: string;
  assignedOfficerName: string;
  contactName: string;
  contactRole: string;
  contactPhone: string;
  contacts: VendorContact[];
  brandsAvailable: BrandCode[];
  defaultMargins?: DefaultMargins;
  /** The outlet's own payment terms; without them it follows its chain's. */
  creditTerms?: string;
  /** Empty = no limit. */
  creditLimit?: number;
  outstandingBalance?: number;
  overdueBalance?: number;
  overdueDays?: number;
  bouncedChequesCount?: number;
  isCreditLocked?: boolean;
  lastVisitDate?: string;
  lastVisitDaysAgo?: number;
}

export interface Retailer {
  id: string;
  name: string;
  type: 'GT' | 'Kirana' | 'Pharmacy' | 'Cosmetics' | 'Other';
  storeType?: StoreType;
  category?: string;
  city: string;
  area: string;
  province?: string;
  valley?: 'Inside' | 'Outside';
  address: string;
  lat: number;
  lng: number;
  distributorId?: string;
  distributorName?: string;
  assignedOfficerId: string;
  assignedOfficerName: string;
  contactName: string;
  contactRole: string;
  contactPhone: string;
  contacts: VendorContact[];
  brandsStocked: BrandCode[];
  defaultMargins?: DefaultMargins;
  vatRegistered?: boolean;
  healthScore?: number;
  notes?: string;
  creditTerms?: string;
  creditLimit?: number;
  outstandingBalance?: number;
  overdueBalance?: number;
  overdueDays?: number;
  bouncedChequesCount?: number;
  isCreditLocked?: boolean;
  lastVisitDate?: string;
  lastVisitDaysAgo?: number;
}

export type Weekday = 'SUN' | 'MON' | 'TUE' | 'WED' | 'THU' | 'FRI' | 'SAT';

/** A standing beat stop: this rider visits this store on these weekdays, until a manager changes it. */
export interface RecurringScheduleEntry {
  id: string;
  officerId: string;
  storeId: string;
  storeName: string;
  entityType: 'BRANCH' | 'RETAILER';
  daysOfWeek: Weekday[];
  priority: 'HIGH' | 'MEDIUM' | 'ROUTINE';
  managerNote?: string;
  /** Off pauses the stop without losing it. */
  active?: boolean;
  /** Optional window (AD). Without one it applies every week. */
  startDateAd?: string;
  endDateAd?: string;
  /** Dates (AD) this standing stop is skipped: it was moved to another rider for that day. */
  skipDatesAd?: string[];
}

/**
 * A rider's catch-up day: stores they did not visit on their route days (in the 7 days before it) are
 * added to this weekday automatically. No record means the rider has no catch-up day.
 */
export interface BeatCatchUp {
  /** `catchup_<officerId>`: one setting per rider. */
  id: string;
  officerId: string;
  day: Weekday;
  updatedAt?: string;
}

export interface SecondaryOrderItem {
  productId: string;
  productName: string;
  brandCode: BrandCode;
  /** Sub-brand when the order was placed; set by the server. */
  subBrandId?: string;
  cases: number;
  unitsPerCase: number;
  totalUnits: number;
  unitPrice: number;
  totalAmount: number;
  freeUnits?: number;
  appliedScheme?: string;
}

export interface SecondaryOrder {
  id: string;
  /** Short ID, SO-0108. Assigned by the server. */
  orderNumber: string;
  legacyOrderNumber?: string;
  beatId?: string;
  officerId: string;
  officerName: string;
  entityType: 'BRANCH' | 'RETAILER';
  entityId: string;
  storeName: string;
  contactName: string;
  contactPhone: string;
  orderDateAd: string;
  orderDateBs: string;
  items: SecondaryOrderItem[];
  totalAmount: number;
  totalUnits: number;
  status: 'PENDING_DISPATCH' | 'DISPATCHED' | 'DELIVERED' | 'CANCELLED';
  distributorId?: string;
  distributorName?: string;
  brandMargins?: Record<string, { pct: number; type: StoreMarginType; perUnitPrices?: Record<string, number> }>;
  paymentTerms?: string;
  notes?: string;
  proFormaUrl?: string;
  orderPhotoUrl?: string;
  /** The dispatch order made from this store order. */
  dispatchId?: string;
  dispatchNumber?: string;
  createdAt: string;
}

export interface FacingItem {
  brandName: string;
  isOwnBrand: boolean;
  facingCount: number;
}

export interface FacingAudit {
  id: string;
  storeId: string;
  storeName: string;
  officerId: string;
  dateAd: string;
  dateBs: string;
  facings: FacingItem[];
  ownSharePct: number;
  notes?: string;
  createdAt: string;
}

export type StoreEntity =
  | ({ entityType: 'BRANCH' } & Branch)
  | ({ entityType: 'RETAILER' } & Retailer);

export type BeatStatus = 'PENDING' | 'VISITED' | 'SKIPPED';
export type SkipReason =
  | 'Other task assigned'
  | 'Store closed'
  | 'Travel issue'
  | 'No time'
  | 'Already visited yesterday';

export interface BeatItem {
  id: string;
  officerId: string;
  dateAd: string;
  dateBs: string;
  sequence: number;
  entityType: 'BRANCH' | 'RETAILER';
  entityId: string;
  storeName: string;
  branchName?: string;
  storeType: string;
  address: string;
  /** The store's pinned location. Missing when the store has no pin: check-in then skips the distance check. */
  lat?: number;
  lng?: number;
  contactName: string;
  contactPhone: string;
  contacts: VendorContact[];
  lastVisitDaysAgo: number;
  pendingTasks: string[];
  status: BeatStatus;
  skipReason?: SkipReason;
  skipNotes?: string;
  checkedInAt?: string;
  checkedOutAt?: string;
  checkOutLat?: number;
  checkOutLng?: number;
  checkInDistanceM?: number;
  checkOutDistanceM?: number;
  idleTimeMinutes?: number;
  suspiciousFlags?: string[];
  checkInPhotoUrl?: string;
  oneTimeOverride?: boolean;
  /** Made from this standing weekly stop. */
  scheduleId?: string;
  /** A catch-up stop: the dates (AD) this store was on the rider's route but was not visited. */
  catchUpFor?: string[];
  priority?: 'HIGH' | 'MEDIUM' | 'ROUTINE';
  managerNotes?: string;
  urgencySignals?: {
    type: 'LOW_STOCK' | 'DORMANT' | 'TASK' | 'DISPATCH' | 'OFFER';
    label: string;
    color: 'red' | 'amber' | 'blue' | 'green';
  }[];
  estimatedVisitMinutes?: number;
  distanceFromPreviousKm?: number;
  /** DELIVERY: the stop is only to deliver orders (no shelf count or new order). Missing means a sales visit. */
  visitType?: 'SALES' | 'DELIVERY';
  /** Dispatch orders to deliver at this stop. A sales visit can carry deliveries too. */
  dispatchIds?: string[];
}

/** A person away from work for one or more days. Their stops and jobs go to the person covering. */
export interface StaffLeave {
  id: string;
  officerId: string;
  officerName: string;
  fromAd: string;
  toAd: string;
  reason: string;
  coveringOfficerId?: string;
  coveringOfficerName?: string;
  note?: string;
  createdBy: string;
  createdAt: string;
  /** Called off before or during the leave. */
  cancelledAt?: string;
}

export interface Visit {
  id: string;
  officerId: string;
  officerName: string;
  entityType: 'BRANCH' | 'RETAILER';
  entityId: string;
  storeName: string;
  checkInTime: string;
  checkOutTime?: string;
  durationMinutes?: number;
  lat: number;
  lng: number;
  distanceMeters: number;
  overrideFlag: boolean;
  overrideReason?: string;
  dateAd: string;
  dateBs: string;
  notes?: string;
  /** Check-in photo. */
  photoUrl?: string;
}

export interface DispatchItem {
  productId: string;
  productName: string;
  brandCode: BrandCode;
  subBrandId?: string;
  quantity: number;
  quantityPcs?: number;
  /** Units ordered by the store, kept when quantities are corrected. */
  orderedQty?: number;
  /** Price per unit the store pays, when known. */
  unitPrice?: number;
  /** Units per carton used for this dispatch, when it was set on the order. */
  unitsPerCarton?: number;
}

/** Where a dispatch order is in its life. Older dispatches have no status and count as DISPATCHED. */
export type DispatchStatus = 'ORDER_RECEIVED' | 'PACKED' | 'DISPATCHED' | 'DELIVERED' | 'CANCELLED';

export interface DispatchStatusChange {
  status: DispatchStatus;
  at: string;
  byName: string;
  note?: string;
}

export interface Dispatch {
  id: string;
  /** Short ID, DP-0045. Assigned by the server. */
  dispatchNumber?: string;
  status?: DispatchStatus;
  statusHistory?: DispatchStatusChange[];
  /** The store order this came from, if any (SO-0108). */
  orderId?: string;
  orderNumber?: string;
  /** Who the stock goes to. distributorId/distributorName keep the account (or chain head office) for older screens. */
  storeId?: string;
  storeName?: string;
  entityType?: 'DISTRIBUTOR' | 'BRANCH' | 'RETAILER';
  /** Who delivers it: our warehouse, or the distributor that supplies the store. */
  fulfilledBy?: 'WAREHOUSE' | 'DISTRIBUTOR';
  fulfillerId?: string;
  fulfillerName?: string;
  orderDateAd?: string;
  deliveredDateAd?: string;
  /** Value of the lines at the store's price, when known. */
  totalAmount?: number;
  distributorId: string;
  distributorName: string;
  branchId?: string;
  branchName?: string;
  dispatchDateAd: string;
  dispatchDateBs: string;
  documentUrl?: string;
  /** Every signed challan photo (up to two from the rider), the main one first; `documentUrl` is the first. */
  documentUrls?: string[];
  notes?: string;
  items: DispatchItem[];
  createdBy: string;
  createdAt: string;
  edits?: DispatchEdit[];
  /** The person delivering it. Their day plan shows the delivery wherever their route goes. */
  riderId?: string;
  riderName?: string;
  /** Office changes to rates and terms, with the reason, for the history. */
  priceEdits?: DispatchPriceEdit[];
  paymentTerms?: string;
  paymentDueDateAd?: string;
  paymentDueDateBs?: string;
  paymentStatus?: 'PENDING' | 'PARTIAL' | 'COLLECTED' | 'OVERDUE';
  amountDue?: number;
  collectionDateAd?: string;
  collectionDateBs?: string;
  collectionMethod?: 'Bank Transfer' | 'Cash' | 'Cheque' | 'Other';
  collectedBy?: string;
  paymentDelayDays?: number;
}

export interface DispatchPriceEdit {
  id: string;
  /** A product's rate, or the order's payment terms. */
  field: 'RATE' | 'TERMS';
  productId?: string;
  productName?: string;
  from: string;
  to: string;
  changedBy: string;
  reason: string;
  createdAt: string;
}

export interface DispatchEdit {
  id: string;
  dispatchId: string;
  productId: string;
  productName: string;
  oldQty: number;
  newQty: number;
  changedBy: string;
  reason: string;
  createdAt: string;
}

export interface StockCountItem {
  productId: string;
  productName: string;
  brandCode: BrandCode;
  subBrandId?: string;
  shelfQty: number;
  previousQty: number;
  flaggedDrop: boolean; // >50% drop
  openingQty?: number;
  restockedQty?: number;
  damagedQty?: number;
  /** On a "Sold today" entry: units sold. shelfQty is then the balance after the sale. */
  soldQty?: number;
  /** On a shelf count: what the records showed in stock just before it. shelfQty minus this is the difference. */
  systemQty?: number;
}

export interface StockCount {
  id: string;
  visitId?: string;
  officerId: string;
  officerName: string;
  /** A distributor is counted too: its own stock, which goes down as orders are billed to the stores it supplies. */
  entityType: 'BRANCH' | 'RETAILER' | 'DISTRIBUTOR';
  entityId: string;
  storeName: string;
  dateAd: string;
  dateBs: string;
  items: StockCountItem[];
  /** COUNT (default): what is on the shelf now. SALES: what the store sold that day. */
  mode?: 'COUNT' | 'SALES';
  createdAt: string;
}

export interface ShelfPhoto {
  id: string;
  visitId?: string;
  officerId: string;
  officerName: string;
  entityType: 'BRANCH' | 'RETAILER';
  entityId: string;
  storeName: string;
  beforePhotoUrls: string[];
  afterPhotoUrls: string[];
  rackSection?: string; // e.g. "Main Eye-Level Rack", "Floor Display Stand"
  dateAd: string;
  dateBs: string;
  createdAt: string;
}

export type CallLabel =
  | 'Order Taking'
  | 'Payment Follow-up'
  | 'Stock Inquiry'
  | 'Complaint Resolution'
  | 'General Check-in'
  | 'No Answer'
  | 'Meeting Scheduled';

export type CallOutcome =
  | 'Order Received'
  | 'Payment Promised'
  | 'Issue Resolved'
  | 'Follow-up Needed'
  | 'Callback Requested'
  | 'No Outcome';

export interface CallLog {
  id: string;
  officerId: string;
  officerName: string;
  entityType?: 'BRANCH' | 'RETAILER';
  entityId?: string;
  storeName: string;
  contactName: string;
  contactPhone: string;
  durationSeconds: number;
  label: CallLabel;
  outcome: CallOutcome;
  isManual: boolean;
  screenshotUrl?: string;
  notes?: string;
  dateAd: string;
  dateBs: string;
  createdAt: string;
  createdOrderId?: string;
}

/** How an online customer call went. The follow-up plan decides what each one means. */
export type CustomerCallOutcome =
  | 'HAPPY' | 'ISSUE' | 'REORDER' | 'SPOKE'
  | 'CALL_BACK' | 'NO_ANSWER' | 'SWITCHED_OFF'
  | 'WRONG_NUMBER' | 'DO_NOT_CALL';

/** A call to an online (D2C) customer. Kept apart from store calls (CallLog). */
export interface CustomerCall {
  id: string;
  orderId?: string;
  orderNumber?: string;
  brandCode?: string;
  customerName: string;
  customerPhone: string;
  /** Set when the call was a planned follow-up. */
  followUpStepId?: string;
  followUpStepLabel?: string;
  purpose: string;
  outcome: CustomerCallOutcome;
  /** When the customer asked to be called again (AD). */
  callbackDateAd?: string;
  durationMinutes?: number;
  notes?: string;
  officerId: string;
  officerName: string;
  dateAd: string;
  dateBs: string;
  createdAt: string;
}

/** One planned call: N days after the order is placed, or after it is delivered. */
export interface FollowUpStep {
  id: string;
  label: string;
  daysAfter: number;
  from: 'ORDER' | 'DELIVERY';
  /** What to talk about, shown to the caller. */
  script?: string;
}

export interface FollowUpPlan {
  enabled: boolean;
  steps: FollowUpStep[];
  /** Unanswered tries (no answer, switched off) before a call is marked not reached. */
  maxTries: number;
  /** Only orders placed on or after this date (AD) get follow-ups. */
  startFromAd: string;
  /** Brands that get follow-ups. Empty means every brand. */
  brandCodes: string[];
}

export type ChequeStatus =
  | 'COLLECTED_IN_FIELD'
  | 'HANDED_OVER_AT_OFFICE'
  | 'PENDING'
  | 'CASHED'
  | 'DELAYED'
  | 'BOUNCED'
  | 'LOST';

export interface ChequeHistory {
  id: string;
  previousStatus?: ChequeStatus;
  newStatus: ChequeStatus;
  changedBy: string;
  notes?: string;
  timestamp: string;
}

export interface Bank {
  id: string;
  name: string;
  isArchived: boolean;
  createdBy?: string;
  createdAt: string;
}

/** A place a customer bought from (Daraz, a shop, our own WhatsApp ...), offered on feedback and complaint forms. */
export interface PurchasePlatform {
  id: string;
  name: string;
  isArchived: boolean;
  createdBy?: string;
  createdAt: string;
}

export interface Cheque {
  id: string;
  /** DISTRIBUTOR: a distributor, or a whole MT chain (entityId = the chain). */
  entityType: 'BRANCH' | 'RETAILER' | 'DISTRIBUTOR';
  entityId: string;
  /** For an outlet or a whole chain: the chain. */
  chainId?: string;
  chainName?: string;
  brandCodes?: BrandCode[];
  storeName: string;
  officerId: string;
  officerName: string;
  chequeNumber: string;
  amount: number;
  bankName: string;
  receivedDateAd: string;
  receivedDateBs: string;
  cashDateAd: string;
  cashDateBs: string;
  photoUrl: string;
  status: ChequeStatus;
  handedOverTo?: string; // Name of office person
  handedOverToId?: string;
  handoverTimestamp?: string;
  delayedReason?: string;
  newExpectedDate?: string;
  notes?: string;
  history: ChequeHistory[];
  createdAt: string;
}

export interface CustodyEvent {
  id: string;
  action: 'COLLECTED' | 'HANDED_OVER' | 'FILED' | 'MISSING';
  actorName: string;
  recipientName?: string;
  locationOrFolder?: string;
  notes?: string;
  timestamp: string;
  formattedTime?: string;
  dateBs?: string;
}

export interface HandoverDocument {
  id: string;
  /** GENERAL: not a store document (entityId is empty; storeName says who it is from or about). */
  entityType: 'BRANCH' | 'RETAILER' | 'DISTRIBUTOR' | 'GENERAL';
  entityId: string;
  chainId?: string;
  chainName?: string;
  storeName: string;
  officerId: string;
  officerName: string;
  documentType: string;
  documentTypeId?: string;
  docDateAd: string;
  docDateBs: string;
  referenceNumber?: string;
  photoUrls: string[];
  pages?: string[];
  handedToUserName?: string;
  handoverDate?: string;
  filedLocation?: string;
  currentHolder?: string;
  timeline?: CustodyEvent[];
  status: 'COLLECTED' | 'HANDED_OVER' | 'FILED' | 'MISSING';
  notes?: string;
  createdAt: string;
}

export interface DocumentTypeConfig {
  id: string;
  name: string;
  isActive: boolean;
  /** Collected from a store: the form asks which store (or chain, or outlet). Missing = true. */
  storeBased?: boolean;
  createdAt?: string;
}

export interface StoreCategoryConfig {
  id: string;
  name: string;
  isActive: boolean;
  createdAt?: string;
}


export interface OrderItem {
  productId: string;
  productName: string;
  brandCode: BrandCode;
  /** Sub-brand when the order was placed; set by the server. */
  subBrandId?: string;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
  catalogUnitPrice?: number;
  discountAmount?: number;
  /** Price trail (sales and offers): the unit price after offers and before any one-off customer discount. */
  offerUnitPrice?: number;
  /** Line total taken off by offers (NPR), and by a one-off customer discount. MRP − offers − customer = net. */
  offerDiscount?: number;
  customerDiscount?: number;
  /** A free gift from an offer: NPR 0, its catalogue price kept for cost. */
  isGift?: boolean;
  giftOfferId?: string;
}

/** An offer that priced an order, kept as it was at the time so later edits to the offer never change history. */
export interface AppliedOffer {
  offerId: string;
  offerName: string;
  campaignId: string;
  campaignName: string;
  /** Discount it gave on this order (NPR). Gifts and free delivery are 0 here. */
  amount: number;
  giftItemId?: string;
  giftName?: string;
  giftQuantity?: number;
  /** Catalogue value of the gift (NPR), for cost. */
  giftValue?: number;
  freeDelivery?: boolean;
}

// Channel/provider labels are configured in Settings; historical attribution stays unchanged.
export type OrderPlatform = string;
export type DeliveryMethod = string;

export type OrderStatus =
  | 'PENDING'
  | 'DISPATCHED'
  | 'DELIVERED'
  | 'FAILED'
  | 'CANCELLED'
  | 'RETURNED'
  | 'EXCHANGED';

export interface Order {
  id: string;
  orderNumber: string;
  brandCode: BrandCode;
  orderDateAd: string;
  orderDateBs: string;
  platform: OrderPlatform;
  customerName: string;
  customerPhone: string;
  alternatePhone?: string;
  extractorRequestHash?: string;
  /** The website's own order number (for example FN-4199), when the order came from the website shipping CSV. */
  websiteOrderNumber?: string;
  province: string;
  district: string;
  address: string;
  deliveryMethod: DeliveryMethod;
  paymentTerms: 'COD' | 'Prepaid' | 'Credit 15 days' | 'Credit 30 days' | 'Advance';
  orderType: 'NEW' | 'REPEAT';
  items: OrderItem[];
  totalAmount: number;
  statedPrice?: number;
  discountPercent?: number;
  assignedToId?: string;
  assignedToName?: string;
  status: OrderStatus;
  source: 'WHATSAPP_EXTRACTOR' | 'WEBSITE_CSV' | 'MANUAL' | 'FIELD_CALL' | 'Extractor' | 'Manual' | 'Field';
  linkedCallId?: string;
  orderDocUrl?: string;
  notes?: string;
  isMarketing?: boolean;
  influencerId?: string;
  influencerHandle?: string;
  contentReceived?: boolean;
  /** The ID this order carried before short IDs. Searchable, never shown as the main ID. */
  legacyOrderNumber?: string;
  /** Set by the server when an order starts Dispatched on its own: the moment it will be marked Delivered unless someone changes it first. */
  autoDeliverAt?: string;
  /** True when the Delivered status came from the 24-hour timer, not from a person. */
  autoDelivered?: boolean;
  /** Set when staff mark the order Dispatched, Delivered or Cancelled (AD dates). */
  dispatchedDateAd?: string;
  deliveredDateAd?: string;
  cancelledDateAd?: string;
  /** A replacement order sent for a return: the original order and the return it settles. */
  exchangeOfOrderId?: string;
  exchangeReturnId?: string;
  /** Saved from a WhatsApp "exchange:" message. Not a sale; it waits until it is linked to a logged return. */
  exchangeRequested?: boolean;
  /** WhatsApp "order added" messages merged into this order, so a repeated save never adds them twice. */
  extractorAddOns?: { clientId: string; hash: string; addedAt: string; total: number }[];
  /** WhatsApp "order changed" messages that replaced this order's items and details, oldest first. */
  extractorChanges?: { clientId: string; hash: string; changedAt: string; previousTotal: number; previousItems: string }[];
  /** Time of day the order was placed (HH:mm, Nepal time), when known. Offers with hours need it. */
  orderTime?: string;
  /** Sales and offers that priced this order. */
  appliedOffers?: AppliedOffer[];
  campaignIds?: string[];
  /** Taken off on top of offers for this customer only (NPR), and why. */
  customerDiscount?: number;
  customerDiscountReason?: string;
  /** Written by the server only. Each entry is one changed field. */
  editHistory?: OrderEditEntry[];
  createdAt: string;
  deliveryProof?: {
    photoUrl: string;
    deliveredBy: string;
    recipientName?: string;
    deliveryDateAd: string;
    deliveryDateBs: string;
    deliveryTime?: string;
    notes?: string;
    uploadedAt?: string;
  };
}

export interface OrderEditEntry {
  timestamp: string;
  changedBy: string;
  changedById?: string;
  /** Legacy free-text entries only have a note. */
  note?: string;
  field?: string;
  oldValue?: string;
  newValue?: string;
  reason?: string;
  /** Set when this save replaced a version the editor had not seen. */
  overwroteVersionBy?: string;
}

export type DeliveryFailureStatus =
  | 'FAILED'
  | 'REATTEMPT_SCHEDULED'
  | 'DELIVERED'
  | 'RETURNED_TO_WAREHOUSE'
  | 'CANCELLED';

export interface DeliveryFailure {
  id: string;
  orderId: string;
  orderNumber: string;
  brandCode: BrandCode;
  customerName: string;
  customerPhone: string;
  productName?: string;
  deliveryMethod?: DeliveryMethod;
  dateAd: string;
  dateBs: string;
  /** Reasons are managed in Settings; historical labels are kept as saved. */
  reason: string;
  /** The typed explanation when the reason is "Other". */
  reasonDetail?: string;
  valley: 'Inside' | 'Outside';
  attempts?: number;
  attemptLog?: DeliveryAttempt[];
  address?: string;
  district?: string;
  platform?: OrderPlatform;
  orderDateAd?: string;
  products?: { productName: string; quantity: number }[];
  status?: DeliveryFailureStatus;
  reattemptDateAd?: string;
  reattemptDateBs?: string;
  assignedTo?: string;
  remarks?: string;
  /** When the parcel was marked returned to the warehouse (AD). */
  rtoDateAd?: string;
  /** Each time someone asked the courier where a returning parcel is. */
  rtoChases?: { dateAd: string; byName: string; note: string }[];
  createdAt: string;
}

export interface DeliveryAttempt {
  attempt: number;
  dateAd: string;
  dateBs: string;
  reason: string;
  reasonDetail?: string;
  remarks?: string;
  loggedBy: string;
  loggedAt: string;
}

export interface FailureReason {
  id: string;
  name: string;
  isArchived: boolean;
  createdBy?: string;
  createdAt: string;
}

export type ReturnReason =
  | 'Damage'
  | 'Wrong product sent'
  | 'Product not as described'
  | 'Allergic reaction'
  | 'Quality defect'
  | 'Size issue'
  | 'Color mismatch'
  | 'Changed mind'
  /** Our side, logged as order-issue tickets rather than customer returns. */
  | 'Short shipped'
  | 'Wrong item packed'
  | 'Returned to origin'
  /** Reasons staff added in Settings or on the return form are plain text too. */
  | (string & Record<never, never>);

/** A reason offered on the return form: the standard ones plus any staff added. Saved returns keep the text they were logged with. */
export interface ReturnReasonOption {
  id: string;
  name: string;
  isArchived: boolean;
  createdBy?: string;
  createdAt: string;
}

export interface ReturnEntry {
  id: string;
  orderId?: string;
  orderNumber?: string;
  brandCode: BrandCode;
  productId: string;
  productName: string;
  customerName: string;
  customerPhone: string;
  dateAd: string;
  dateBs: string;
  orderProcessedDateAd?: string;
  orderProcessedDateBs?: string;
  platform: OrderPlatform;
  quantity: number;
  reasonCategory: ReturnReason;
  orderStatus: 'Exchanged' | 'Returned' | 'Refunded' | 'Pending' | 'Rejected';
  valley: 'Inside' | 'Outside';
  issueCategories: string[];
  evidenceUrl?: string;
  remarks?: string;
  /** Exchange resolution: the replacement order sent for this return. */
  exchangeOrderId?: string;
  exchangeOrderNumber?: string;
  /** Set when one product of a combo came back: productId/productName are that product, these name the combo. */
  comboId?: string;
  comboName?: string;
  /** When the resolution was last decided (AD). */
  resolvedDateAd?: string;
  // Ticket fields (see lib/order-tickets). Rows saved before tickets have none of them.
  ticketType?: import('./order-tickets').TicketType;
  stage?: import('./order-tickets').TicketStage;
  lines?: import('./order-tickets').TicketLine[];
  expectGoodsBack?: boolean;
  fault?: import('./order-tickets').TicketFault;
  /** Who packed the parcel, for packing errors. */
  packedBy?: string;
  courier?: string;
  pickupTrackingNo?: string;
  pickupDateAd?: string;
  /** Goods checked in at the warehouse. */
  receivedDateAd?: string;
  receivedBy?: string;
  resolution?: import('./order-tickets').TicketResolution;
  /** Order sent to put a packing error right (NPR 0, not a sale). */
  resendOrderId?: string;
  resendOrderNumber?: string;
  deliveryFailureId?: string;
  assignedTo?: string;
  timeline?: import('./order-tickets').TicketEvent[];
  ticketNo?: string;
  createdAt: string;
}

export interface ReviewCategory {
  id: string;
  name: string;
  tickCount: number;
  isArchived: boolean;
  mergedIntoId?: string;
  createdBy?: string;
  createdAt?: string;
  lastUsedDate?: string;
}

export type FeedbackType = 'REVIEW' | 'FEEDBACK' | 'COMPLAINT';
export type Sentiment = 'POSITIVE' | 'NEUTRAL' | 'NEGATIVE';
export type Priority = 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';
export type ComplaintStatus = 'OPEN' | 'IN_PROGRESS' | 'RESOLVED' | 'CLOSED';

export interface FeedbackStatusHistory {
  id: string;
  previousStatus?: ComplaintStatus;
  newStatus: ComplaintStatus;
  changedBy: string;
  notes?: string;
  timestamp: string;
}

export interface FeedbackEntry {
  id: string;
  customerName: string;
  customerPhone: string;
  brandCode: BrandCode;
  /** The first product; productIds lists every product the entry is about. */
  productId: string;
  /** Every product's name, comma separated. */
  productName: string;
  productIds?: string[];
  type: FeedbackType;
  channel: string;
  orderId?: string;
  orderNumber?: string;
  /** LINKED to an existing customer, NEW profile created from this entry, or UNLINKED (no phone yet). */
  customerLink?: 'LINKED' | 'NEW' | 'UNLINKED';
  /** Name or social handle, kept when no phone number was available. */
  customerHandle?: string;
  /** Where the customer bought it: one of our own sales channels, or somewhere else (Daraz, a shop ...). Optional. */
  purchasePlatform?: string;
  dateReceivedAd: string;
  dateReceivedBs: string;
  fullText: string;
  screenshotUrls: string[];
  issueCategories: string[];
  sentiment: Sentiment;
  /** How the customer rated us, 1 to 5, when they gave a rating. */
  rating?: 1 | 2 | 3 | 4 | 5;
  hasScreenshot: boolean;
  usedInDesign: boolean;
  postedOnWebsite: boolean;
  priority?: Priority;
  assignedTo?: string;
  assignedToName?: string;
  complaintStatus?: ComplaintStatus;
  resolutionNotes?: string;
  history?: FeedbackStatusHistory[];
  createdAt: string;
}

export interface KarmaEvent {
  id: string;
  customerPhone: string;
  eventType: string;
  points: number;
  balanceAfter: number;
  notes?: string;
  createdAt: string;
}

export type CustomerSegment =
  | 'VIP'
  | 'LOYAL'
  | 'REGULAR'
  | 'NEW'
  | 'AT_RISK'
  | 'BLACKLISTED';

export interface Customer {
  id: string;
  phone: string;
  name: string;
  city: string;
  province: string;
  firstOrderDate?: string;
  lastOrderDate?: string;
  totalOrders: number;
  totalDelivered: number;
  totalReturns: number;
  totalDeliveryFailures: number;
  totalCancellations: number;
  totalComplaints: number;
  totalReviews: number;
  karmaScore: number;
  segment: CustomerSegment;
  activeFlags: string[];
  brandsPurchased: BrandCode[];
}

export type TaskStatus = 'OPEN' | 'PENDING' | 'IN_PROGRESS' | 'COMPLETED' | 'OVERDUE';

export interface Task {
  id: string;
  title: string;
  description?: string;
  assignedTo: string;
  assignedToName: string;
  createdBy: string;
  priority: Priority;
  dueDateAd: string;
  dueDateBs: string;
  relatedTo?: string;
  relatedId?: string;
  relatedEntityType?: 'STORE' | 'CHEQUE' | 'COMPLAINT' | 'CALL';
  /** Field jobs: shown on the rider's day plan in priority order. */
  kind?: 'CASH_CLEARING' | 'DOCUMENT_DEPOSIT' | 'ORDER_DISPATCH' | 'COLLECT_PAYMENT' | 'VISIT' | 'OTHER';
  /** The store it is done at, if any. It joins that stop when the store is on the day's route. */
  storeId?: string;
  storeName?: string;
  status: TaskStatus;
  autoCreated: boolean;
  autoTriggerType?: 'CHEQUE_OVERDUE' | 'STORE_DORMANT' | 'CALL_FOLLOWUP' | 'COMPLAINT_ASSIGNED' | 'MANUAL';
  createdAt: string;
}

export interface Notification {
  id: string;
  userId: string;
  title: string;
  message: string;
  priority: Priority;
  read: boolean;
  entityType?: string;
  entityId?: string;
  /** What caused it (see notification-events.ts), e.g. "store_order_new". */
  event?: string;
  /** A message someone wrote, or something that happened to a record. */
  kind?: 'MESSAGE' | 'EVENT';
  /** Where clicking it goes (the order, the store, the task). Messages open in place instead. */
  link?: string;
  senderId?: string;
  senderName?: string;
  createdAt: string;
}

export type NotificationItem = Notification;
export type CustomerProfile = Customer;
export interface CustomerTimelineEvent {
  id: string;
  customerPhone?: string;
  eventType?: string;
  description?: string;
  dateAd?: string;
  dateBs?: string;
  createdAt?: string;
  [key: string]: any;
}

export interface ActivityLog {
  id: string;
  userName: string;
  userRole: UserRole;
  action: string;
  entityType: string;
  entityId?: string;
  details?: Record<string, unknown>;
  createdAt: string;
}

export interface OfficerScorecard {
  officerId: string;
  officerName: string;
  area: string;
  storesVisited: number;
  beatCompliancePct: number;
  storesSkipped: number;
  skipReasonsBreakdown: Record<string, number>;
  avgVisitDurationMinutes: number;
  callsMade: number;
  productiveCalls: number;
  callToOrderRatioPct: number;
  ordersCollected: number;
  chequesCollected: number;
  chequesOverdue: number;
  avgChequeHandoverDays: number;
  shelfPhotosTaken: number;
  documentsCollected: number;
  stockCountsDone: number;
  pendingTasks: number;
  responseTimeHours?: number;
}

// Real-Time Staff Tracking Model (PRD v2.2)
export type StaffLiveStatus = 'AT_STORE' | 'IN_TRANSIT' | 'IDLE' | 'DAY_ENDED';

export interface StaffRoutePoint {
  storeName: string;
  arrivedAt: string;
  departedAt?: string;
  durationMinutes?: number;
  status: 'COMPLETED' | 'IN_PROGRESS';
  lat?: number;
  lng?: number;
}

export interface StaffLiveLocation {
  officerId: string;
  officerName: string;
  currentLat: number;
  currentLng: number;
  lastPingTimestamp: string;
  status: StaffLiveStatus;
  currentStoreName?: string;
  timeAtCurrentStoreMinutes?: number;
  batteryLevel: number;
  isOnline: boolean;
  dutyStatus?: DutyStatus;
  todayDistanceKm: number;
  todayRoute: StaffRoutePoint[];
}

// ── Attendance ──────────────────────────────────────────────────

/** A single clock-in / clock-out pair for one staff member on one day. */
export interface AttendanceRecord {
  id: string;
  officerId: string;
  officerName: string;
  /** AD date: YYYY-MM-DD */
  dateAd: string;
  clockInAt: string;       // ISO timestamp
  clockInLat?: number;
  clockInLng?: number;
  /** Was the clock-in within the office geofence? */
  clockInAtOffice: boolean;
  clockOutAt?: string;     // ISO timestamp
  clockOutLat?: number;
  clockOutLng?: number;
  /** Was the clock-out within the office geofence? */
  clockOutAtOffice?: boolean;
  /** Minutes late beyond the work-hours start time. 0 = on time. */
  delayMinutes: number;
  /** Total working minutes (clock-out − clock-in). */
  workedMinutes?: number;
  note?: string;
}

/** The office GPS coordinates used to decide "at office" vs. "remote". */
export interface OfficeLocation {
  lat: number;
  lng: number;
  /** Geofence radius in metres. Staff within this radius count as "at office". */
  radiusMetres: number;
  label?: string;
}

// Multi-Dimension Filter Criteria
export interface FilterCriteria {
  dateExact?: string; // YYYY-MM-DD
  dayOfWeek?: string; // Sunday, Monday, etc.
  month?: string; // Bhadra, Ashwin or Sep, Oct
  year?: string; // 2083 or 2026
  dateFrom?: string;
  dateTo?: string;
  calendarMode?: 'BS' | 'AD';
  province?: string;
  valley?: 'ALL' | 'Inside' | 'Outside';
  city?: string;
  brand?: BrandCode;
  officerId?: string;
  outletType?: string;
}

// Holiday Model (Fix 33)
export type HolidayType = 'PUBLIC' | 'COMPANY' | 'OPTIONAL';

export interface Holiday {
  id: string;
  name: string;
  dateBs: string; // e.g. 2083-06-08
  dateAd: string; // e.g. 2026-09-24
  type: HolidayType;
  yearBs: number; // e.g. 2083
  notes?: string;
}

// Seasonal Pattern Detection Model (Fix 35)
export interface SeasonalPattern {
  id: string;
  metric: 'orders' | 'delivery_failures' | 'returns' | 'channel_volume' | 'day_of_week';
  product?: string;
  brandCode?: BrandCode;
  direction: 'UP' | 'DOWN';
  pct: number;
  peakMonthsBs: string[];
  troughMonthsBs: string[];
  description: string;
  evidence: string;
  suggestedAction: string;
}

// Task Template Model (Fix 37)
export interface TaskTemplateStep {
  id?: string;
  title: string;
  description: string;
  dueDaysOffset: number;
}

export interface TaskTemplate {
  id: string;
  name: string;
  category: 'ONBOARDING' | 'RECOVERY' | 'COMPLAINT' | 'AUDIT' | 'CUSTOM';
  description: string;
  active: boolean;
  steps: TaskTemplateStep[];
  createdAt: string;
}

// Store Health Score Model (Fix 34 & Fix 45b)
export interface StoreHealthScore {
  overall: number; // 0-100
  tier: 'TIER_1' | 'TIER_2' | 'TIER_3';
  orderRegularity: number; // 0-30 or 0-25
  paymentDiscipline: number; // 0-25
  stockMaintenance: number; // 0-25 or 0-20
  visitCooperation: number; // 0-20 or 0-15
  issueRate: number; // 0-15
  trend: 'UP' | 'DOWN' | 'STABLE';
  previousScore: number;
  lastCalculatedAt: string;
  score?: number;
  breakdown?: {
    orderVelocityScore: number;
    paymentScore: number;
    visitFrequencyScore: number;
    stockFreshnessScore: number;
  };
}

// Promotion / Offer Model (Fix 46d)
export interface Promotion {
  id: string;
  name: string;
  brandCode: BrandCode;
  productIds: string[];
  productNames: string[];
  offerType: 'BUY_X_GET_Y' | 'PERCENTAGE_OFF' | 'COMBO' | 'FREE_SAMPLE' | 'NEW_LAUNCH';
  validFromBs: string;
  validToBs: string;
  validFromAd: string;
  validToAd: string;
  applicableStoreTypes: 'ALL' | 'GT' | 'MT' | 'SPECIFIC';
  applicableStoreIds?: string[];
  description: string;
  active: boolean;
}

// Comparison Mode (Fix 36)
export type ComparisonMode = 'OFF' | 'LAST_MONTH' | 'SAME_MONTH_LAST_YEAR' | 'CUSTOM';

// Field Officer Daily Summary (Fix 38)
export interface FieldOfficerDailySummary {
  id: string;
  officerId: string;
  officerName: string;
  dateAd: string;
  dateBs: string;
  storesVisited: number;
  totalStores: number;
  compliancePct: number;
  skippedStores: { storeName: string; reason: string }[];
  callsMade: number;
  productiveCalls: number;
  ordersCollected: number;
  chequesCollected: number;
  chequeTotalAmount: number;
  shelfPhotoSets: number;
  stockCountsCompleted: number;
  documentsUploaded: number;
  startTime: string;
  endTime: string;
  durationFormatted: string;
  createdAt: string;
}

// Data Import Types (Fix 39)
export type ImportSourceType = 'ORDERS' | 'RETURNS' | 'OFFLINE_SALES' | 'DAILY_COUNTS';

export interface DataImportRecord {
  id: string;
  importedAt: string;
  sourceType: ImportSourceType;
  fileName: string;
  brandCode?: BrandCode;
  totalRows: number;
  importedCount: number;
  skippedCount: number;
  skippedRows: { rowNumber: number; data: Record<string, unknown>; reason: string }[];
  rolledBack?: boolean;
  persistence?: 'CONFIRMED';
  requestHash?: string;
  importedRecordIds?: { collection: 'orders' | 'returns' | 'dispatches'; id: string }[];
}

// Influencer & Marketing Tracking Types (Fix 60 & 61)
/** Platform names come from the content-platform list managed in Settings. */
export type InfluencerPlatformType = string;

export interface InfluencerPlatform {
  platform: InfluencerPlatformType;
  handle: string;
  followers?: number;
}

export type InfluencerQualityRating = 'GREAT' | 'AVERAGE' | 'POOR' | 'NOT_RATED';

/** Legacy single category. Kept only so older records still read correctly. */
export type InfluencerCategory = string;

/** A niche can be attached to any number of influencers. Managed in Settings. */
export interface InfluencerNiche {
  id: string;
  name: string;
  isArchived: boolean;
  mergedIntoId?: string;
  createdBy?: string;
  createdAt: string;
}

/** Two separate lists: where we reached out, and where content is posted. */
export type MarketingOptionList = 'REACH_OUT' | 'CONTENT_PLATFORM';
export interface MarketingOption {
  id: string;
  list: MarketingOptionList;
  name: string;
  isArchived: boolean;
  createdBy?: string;
  createdAt: string;
}

export interface Influencer {
  id: string;
  name: string;
  phone?: string;
  email?: string;
  /** Parcels need an address. */
  address?: string;
  platforms: InfluencerPlatform[];
  city?: string;
  /** Legacy single category; replaced by nicheIds. */
  category?: InfluencerCategory;
  nicheIds?: string[];
  qualityRating: InfluencerQualityRating;
  totalSends: number;
  totalContent: number;
  lastSendDate?: string;
  lastSendDateBs?: string;
  lastContentDate?: string;
  lastContentDateBs?: string;
  notes?: string;
  isActive: boolean;
  createdAt: string;
}

export interface MarketingSendItem {
  /** A product id, or a combo id when isCombo is true. */
  productId: string;
  productName: string;
  brandCode: BrandCode;
  quantity: number;
  /** True when this line is a combo (kit) rather than a single product. */
  isCombo?: boolean;
}

export type MarketingSendStatus = 'SENT' | 'CONTENT_RECEIVED' | 'CANCELLED';

/**
 * What the creator got for the content. PR: only the products, and the content is free.
 * PAID: the products and a fee as well. A send recorded before this was asked has neither.
 */
export type CollaborationType = 'PR' | 'PAID';

/**
 * A marketing send is NOT an order. It lives in its own collection and
 * deliberately has no customer price, payment, total or order-type fields.
 * The one amount it can carry is the fee paid to the creator on a PAID send.
 */
export interface MarketingSend {
  id: string;
  /** Short ID, MS-0012. Assigned by the server. */
  sendNumber: string;
  influencerId: string;
  influencerName: string;
  brandCodes: BrandCode[];
  reachOutPlatform: string;
  responsibleId: string;
  responsibleName: string;
  sentDateAd: string;
  sentDateBs: string;
  expectedContentDateAd?: string;
  expectedContentDateBs?: string;
  items: MarketingSendItem[];
  deliveryChannel: string;
  deliveryAddress?: string;
  deliveryPhone?: string;
  notes?: string;
  /** PR package or paid content. Missing on sends recorded before this was added. */
  collaborationType?: CollaborationType;
  /** What we paid the creator, in rupees. Only on PAID sends. Hidden from roles without money. */
  creatorFee?: number;
  status: MarketingSendStatus;
  /** Set by the overdue reminder so it is raised once. */
  overdueNotifiedAt?: string;
  /** The order ID this send had when it was stored as a flagged order. */
  legacyOrderNumber?: string;
  createdAt: string;
  createdById?: string;
}

export type InfluencerContentType =
  | 'REEL'
  | 'STORY'
  | 'POST'
  | 'VIDEO'
  | 'SHORT'
  | 'BLOG'
  | 'OTHER';

export interface ContentPlatformLink {
  platform: string;
  url: string;
  /** Only when this platform went up on a different day from the piece. */
  datePostedAd?: string;
  datePostedBs?: string;
}

export type ContentPostStatus = 'LIVE' | 'REMOVED' | 'UNKNOWN';

/** One content piece is one piece of work (a single reel), possibly posted on several platforms. */
export interface InfluencerContent {
  id: string;
  influencerId: string;
  contentType: InfluencerContentType;
  links?: ContentPlatformLink[];
  /** Google Drive backup of the clip. */
  driveUrl?: string;
  datePostedAd: string;
  datePostedBs?: string;
  productIds?: string[];
  productNames?: string[];
  brandCodes?: BrandCode[];
  sendId?: string;
  postStatus?: ContentPostStatus;
  postStatusCheckedAd?: string;
  postStatusCheckedBs?: string;
  notes?: string;
  createdAt: string;
  /** Legacy single-link fields, read through normalizeContent(). */
  url?: string;
  platform?: string;
  brandCode?: BrandCode;
  productName?: string;
}

/** Per-user choices saved on the account rather than in one browser. */
export interface ReportPreset {
  id: string;
  name: string;
  datasets: string[];
  range: string;
  fromAd?: string;
  toAd?: string;
  brandCode?: string;
  subBrandId?: string;
  storeId?: string;
  officerId?: string;
}

export interface UserPreferenceRecord {
  id: string;
  setupGuideDismissedAt?: string;
  /** Saved report-builder setups, newest first. */
  reportPresets?: ReportPreset[];
  /** Personal dashboards (see lib/metrics/dashboards). */
  dashboards?: import('./metrics/dashboards').DashboardPrefs;
  updatedAt?: string;
}

// Custom Shared Access Link Types (Fix 63)
export type SharedAccessAllowedPage =
  | 'DASHBOARD_OVERVIEW'
  | 'DAILY_ORDER_COUNTS'
  | 'PRODUCT_PERFORMANCE'
  | 'CHANNEL_PERFORMANCE'
  | 'RETURNS_FAILURES'
  | 'COMPLAINTS'
  | 'STORE_VISITS'
  | 'SCORECARDS'
  | 'CUSTOMER_360'
  | 'DISTRIBUTOR_HEALTH'
  | 'dashboard'
  | 'products'
  | 'delivery-failures'
  | 'returns'
  | 'monthly-sales'
  | 'b2b-monthly-sales';

export interface SharedAccessLink {
  id: string;
  token: string;
  name: string;
  createdById?: string;
  createdBy?: string;
  brandScope?: 'ALL' | BrandCode[];
  brandFilter: BrandCode[];
  allowedPages: SharedAccessAllowedPage[];
  showCustomerDetails: boolean;
  showStaffDetails: boolean;
  showOrderRows: boolean;
  showProductNames: boolean;
  showComboDetails: boolean;
  dateRangeType: 'LIVE' | 'FIXED';
  dateFrom?: string;
  dateTo?: string;
  expiresAt?: string;
  passcode?: string;
  maskCustomerPii?: boolean;
  hideFinancials?: boolean;
  /** Monthly sales sheet: show rupee amounts (MRP, discounts, net sales), not only orders and units. */
  showSalesAmounts?: boolean;
  /**
   * B2B monthly sheet: the stores and chains the link covers. A chain covers every branch under it, including
   * branches added later. Missing or ALL means every store.
   */
  storeScope?: { mode: 'ALL' } | { mode: 'SELECTED'; ids: string[] };
  isActive: boolean;
  lastAccessedAt?: string;
  accessCount: number;
  createdAt: string;
}

// Dashboard Sales Mode (Fix 62)
export type DashboardSalesMode = 'ALL' | 'D2C' | 'B2B';

// Feature Flag & A/B Testing Types



// ---------------------------------------------------------------------------
// Sales and offers (online). A campaign is the scheduled umbrella; it holds any number of offers.
// ---------------------------------------------------------------------------
export type OfferTargetMode = 'ALL' | 'COMBOS' | 'SINGLES' | 'CATEGORY' | 'ITEMS' | 'EXCEPT';
export interface OfferTarget { mode: OfferTargetMode; itemIds?: string[]; categories?: string[] }
export interface OfferCondition {
  minUnits?: number;
  minOrderValue?: number;
  /** All of these products or combos must be in the order. */
  requiresAll?: string[];
  firstOrderOnly?: boolean;
  /** Only these customers (10-digit mobiles). */
  customerPhones?: string[];
  /** A word that must appear in the message, e.g. DASHAIN10. */
  codeWord?: string;
  /** Daily hours, Nepal time, e.g. 18:00–21:00. */
  hours?: { from: string; to: string };
}
export type OfferReward =
  | { type: 'PERCENT_OFF'; percent: number }
  | { type: 'AMOUNT_OFF_EACH'; amount: number }
  | { type: 'FIXED_PRICE'; price: number }
  | { type: 'ORDER_AMOUNT_OFF'; amount: number }
  | { type: 'BUY_X_GET_Y'; buy: number; get: number; percent: number }
  | { type: 'BUNDLE_PRICE'; pick: number; price: number }
  | { type: 'TIERED'; basis: 'ORDER_VALUE' | 'UNITS'; tiers: { min: number; percent: number }[] }
  | { type: 'FREE_GIFT'; giftItemId: string; quantity: number }
  | { type: 'FREE_DELIVERY' };
export type OfferStacking = 'STACK' | 'BEST' | 'EXCLUSIVE';
export interface SaleOffer {
  id: string;
  name: string;
  enabled: boolean;
  /** Narrower window inside the campaign (Nepal time, YYYY-MM-DDTHH:mm). */
  startsAt?: string;
  endsAt?: string;
  target: OfferTarget;
  condition: OfferCondition;
  reward: OfferReward;
  stacking: OfferStacking;
  /** Lower runs first. */
  priority: number;
  limits?: { perCustomer?: number; totalUses?: number; giftStock?: number };
  /** Never sell an item below this share of its MRP (%), whatever stacks. */
  floorPercent?: number;
  /** Coupon code on the website, for the website order import. */
  websiteCode?: string;
  notes?: string;
}
export type CampaignStatus = 'DRAFT' | 'SCHEDULED' | 'PAUSED' | 'ENDED';
export interface SaleCampaign {
  id: string;
  name: string;
  /** Brands it covers. */
  brandCodes: string[];
  /** Sales channels it covers; empty means every channel. */
  channels: string[];
  /** Nepal time, YYYY-MM-DDTHH:mm. */
  startsAt: string;
  endsAt: string;
  status: CampaignStatus;
  offers: SaleOffer[];
  /** A saved template, never applied to orders. */
  isTemplate?: boolean;
  notes?: string;
  /** When it was ended early by hand. */
  endedAt?: string;
  createdAt: string;
  createdBy?: string;
  updatedAt?: string;
}
