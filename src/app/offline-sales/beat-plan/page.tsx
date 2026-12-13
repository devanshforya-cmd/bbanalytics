'use client';

import BankSelect from '@/components/common/BankSelect';

import NumberInput from '@/components/common/NumberInput';
import StoredPhoto from '@/components/common/StoredPhoto';
import Portal from '@/components/common/Portal';
import React, { useRef, useState, useEffect, useMemo } from 'react';
import Link from '@/components/common/AccessLink';
import { useRouter } from 'next/navigation';
import {
  MapPin,
  CheckSquare,
  Plus,
  CheckCircle2,
  AlertTriangle,
  Calendar,
  Lightbulb,
  Camera,
  CreditCard,
  X,
  Navigation,
  UserCheck,
  Users,
  Search,
  Filter,
  Check,
} from 'lucide-react';
import {
  BeatItem,
  Task,
  DutyStatus,
  SkipReason,
  FieldOfficerDailySummary,
} from '@/lib/types';
import { db } from '@/lib/db/db-service';
import { recordGpsPing } from '@/lib/db/gps-service';
import { pinnedLocation, freshGpsFix, geolocationMessage, type GpsFix } from '@/lib/gps-validation';
import Breadcrumbs from '@/components/common/Breadcrumbs';
import PageGuard from '@/components/common/PageGuard';
import { canPerform, getScope, hasAccess, isSuperAdmin } from '@/lib/permissions';
import { toast } from '@/components/common/Toast';
import { SHELF_PHOTO_LIMIT, limitShelfPhotos } from '@/lib/shelf-photos';
import { capturePhoto } from '@/lib/photo-capture';
import { DEFAULT_RACK_SECTION, clearShelfDraft, flushVisitDrafts, loadShelfDraft, pendingDraftActions, saveShelfDraft, saveVisitShelf, type VisitStop } from '@/lib/visit-drafts';
import { usePhotoUploads } from '@/hooks/usePhotoUploads';
import { Loader2 } from 'lucide-react';

// 58a. Modular Beat Plan Sub-components
import BeatRouteList from './components/BeatRouteList';
import CheckInFlow from './components/CheckInFlow';
import CheckOutSummary from './components/CheckOutSummary';
import ShelfCountSheet from '@/components/stock/ShelfCountSheet';
import InlineOrderForm, { MultiProductOrderData } from './components/InlineOrderForm';
import EndOfDayModal from './components/EndOfDayModal';
import WeeklyRoutesBoard from './components/WeeklyRoutesBoard';
import { AssignJobPanel, DayJobsList, DeliveriesToAssign } from './components/DayJobs';
import type { DayJob } from '@/lib/weekly-beat';
import LiveCamera, { hasNativeCamera } from '@/components/common/LiveCamera';
import LeaveBoard from '@/components/field/LeaveBoard';
import { dayEndedKey } from '@/components/common/FieldGpsTracker';
import { nepalClock } from '@/lib/work-hours';
import { isFieldOfficer } from '@/lib/staff-roles';
import { isInNamedTeam } from '@/lib/team';
import TeamFilter from '@/components/common/TeamFilter';
import { getTodayAd } from '@/lib/nepali-calendar';
import { holderNames } from '@/lib/route-conflicts';
import { applyRouteChoices, useRouteConflicts } from './components/RouteConflictDialog';
import { WEEKDAY_SHORT } from '@/lib/weekly-beat';

export default function BeatPlanPage() {
  const router = useRouter();
  const [currentUser, setCurrentUser] = useState(db.getCurrentUser());
  const [beatItems, setBeatItems] = useState<BeatItem[]>([]);
  const [activeBeatId, setActiveBeatId] = useState<string | null>(null);
  const [assignedTasks, setAssignedTasks] = useState<Task[]>([]);
  const [officerDuty, setOfficerDuty] = useState<DutyStatus>('ONLINE');

  // Modals & Flows State
  const [showCheckInModal, setShowCheckInModal] = useState(false);
  const [showCheckInOverlay, setShowCheckInOverlay] = useState(false);
  const [showStoreActionDashboard, setShowStoreActionDashboard] = useState(false);
  const [shelfCamera, setShelfCamera] = useState<'before' | 'after' | null>(null);
  const [showCheckOutSummary, setShowCheckOutSummary] = useState(false);
  const [checkingOut, setCheckingOut] = useState(false);
  const [completedActions, setCompletedActions] = useState<Set<string>>(new Set());
  const [activeCheckInTime, setActiveCheckInTime] = useState<string>('');
  const [targetBeat, setTargetBeat] = useState<BeatItem | null>(null);
  const [currentGpsCoords, setCurrentGpsCoords] = useState<GpsFix | null>(null);
  const [overrideReason, setOverrideReason] = useState('');
  // A stop with no pinned store location has no distance to check: the check-in is recorded where it happened.
  const targetPinned = !!targetBeat && pinnedLocation(targetBeat.lat, targetBeat.lng);
  // For a store with no location, the rider is asked first whether this spot should become the store's location.
  const [savePin, setSavePin] = useState(true);
  const canPinTarget = (() => {
    if (!targetBeat || targetPinned) return false;
    const store = db.getUnifiedStoreById(targetBeat.entityId);
    if (!store) return false;
    const ownOnly = !canPerform(currentUser, 'stores', 'DELETE') && getScope(currentUser, 'stores') === 'OWN';
    return isSuperAdmin(currentUser) || canPerform(currentUser, 'stores', 'EDIT') || canPerform(currentUser, 'distributors', 'EDIT')
      || (canPerform(currentUser, 'stores', 'CREATE') && (!ownOnly || store.assignedOfficerId === currentUser.id));
  })();
  const calculatedDistance = currentGpsCoords && targetBeat && targetPinned ? Math.round(db.calculateDistance(currentGpsCoords.lat, currentGpsCoords.lng, targetBeat.lat!, targetBeat.lng!)) : 0;

  // Slide-up Form States
  const [activeActionModal, setActiveActionModal] = useState<
    'NONE' | 'STOCK_COUNT' | 'SECONDARY_ORDER' | 'COLLECT_CHEQUE' | 'SHELF_PHOTOS'
  >('NONE');

  // Stock count form state

  // Secondary order form state
  const [orderProductId, setOrderProductId] = useState('');
  const [orderUnitType, setOrderUnitType] = useState<'CASES' | 'PIECES'>('CASES');
  const [orderCases, setOrderCases] = useState(1);
  const [orderPieces, setOrderPieces] = useState(12);
  const [orderScheme, setOrderScheme] = useState('NONE');
  const [orderNotes, setOrderNotes] = useState('');
  const [orderPhotoUrl, setOrderPhotoUrl] = useState('');

  // In-Store Cheque Collection Form State
  const [chequeNumber, setChequeNumber] = useState('');
  const [chequeAmount, setChequeAmount] = useState('');
  const [chequeBank, setChequeBank] = useState('');
  /** At an MT outlet: is the cheque for this outlet, or the whole chain (head office)? */
  const [chequeForChain, setChequeForChain] = useState(false);
  const [chequeCashDate, setChequeCashDate] = useState('');
  const [chequePhotoUrl, setChequePhotoUrl] = useState('');
  const [chequeNotes, setChequeNotes] = useState('');

  // In-Store Shelf Photos Form State
  const [shelfRackSection, setShelfRackSection] = useState(DEFAULT_RACK_SECTION);
  // Which visit the shelf form belongs to, and whether it has photos not saved yet (kept on the phone until Save or check-out).
  const [shelfFormVisit, setShelfFormVisit] = useState<string | null>(null);
  const [shelfDirty, setShelfDirty] = useState(false);
  const [shelfSavedTick, setShelfSavedTick] = useState(0);
  const [draftActions, setDraftActions] = useState<ReadonlySet<string>>(new Set());
  const [beforePhotoUrls, setBeforePhotoUrls] = useState<string[]>([]);
  const shelfUploading = usePhotoUploads('shelf_photos');
  const chequeUploading = usePhotoUploads('cheque_tracker');
  const [uploadingSide, setUploadingSide] = useState<{ before: number; after: number }>({ before: 0, after: 0 });
  const takeShelfPhoto = (side: 'before' | 'after', file?: File | null) => {
    if (!file) return;
    if ((side === 'before' ? beforePhotoUrls.length : afterPhotoUrls.length) + uploadingSide[side] >= SHELF_PHOTO_LIMIT) { toast.error(`You can add up to ${SHELF_PHOTO_LIMIT} ${side} photos.`); return; }
    setUploadingSide((c) => ({ ...c, [side]: c[side] + 1 }));
    void capturePhoto(file, 'shelf_photos', (url) => { setShelfDirty(true); (side === 'before' ? setBeforePhotoUrls : setAfterPhotoUrls)((prev) => limitShelfPhotos([...prev, url])); }, { store: targetBeat?.storeName })
      .finally(() => setUploadingSide((c) => ({ ...c, [side]: Math.max(0, c[side] - 1) })));
  };
  const [afterPhotoUrls, setAfterPhotoUrls] = useState<string[]>([]);

  // End Day Modal
  const [showEndDayModal, setShowEndDayModal] = useState(false);
  const [skipReasons, setSkipReasons] = useState<Record<string, SkipReason>>({});
  const [dailySummary, setDailySummary] = useState<FieldOfficerDailySummary | null>(null);
  const [showSummaryModal, setShowSummaryModal] = useState(false);
  const [isOptimizing, setIsOptimizing] = useState(false);

  // Admin Beat Route Planning & Leave Coverage
  // Planners: anyone whose role lets them create beat plans for their team or everyone (not only "Admin" titles).
  const isAdmin = isSuperAdmin(currentUser)
    || (canPerform(currentUser, 'beat_plans', 'CREATE') && getScope(currentUser, 'beat_plans') !== 'OWN');
  const [selectedStaffFilter, setSelectedStaffFilter] = useState<string>('ALL');
  // Team filter: limits the riders offered, and the stops shown, to one named team.
  const [teamFilter, setTeamFilter] = useState<string>('ALL');
  const [pageView, setPageView] = useState<'today' | 'weekly'>('today');
  const [showAssignJob, setShowAssignJob] = useState(false);

  // One-Time Beat Override State (Section 7)
  const [showOverrideModal, setShowOverrideModal] = useState(false);
  // Field staff this person plans for: field officers in their beat plan scope.
  const plannerScope = db.visibleOwners(currentUser, 'beat_plans');
  const fieldStaff = db.getUsers().filter((u) => isFieldOfficer(u) && (!plannerScope || plannerScope.has(u.id)) && (teamFilter === 'ALL' || isInNamedTeam(u, teamFilter))).sort((a, b) => a.fullName.localeCompare(b.fullName));
  const teamRiderIds = new Set(fieldStaff.map((u) => u.id));
  const shownBeatItems = isAdmin && teamFilter !== 'ALL' && selectedStaffFilter === 'ALL' ? beatItems.filter((b) => !b.officerId || teamRiderIds.has(b.officerId)) : beatItems;
  const firstStaff = () => (fieldStaff.some((u) => u.id === currentUser.id) ? currentUser.id : fieldStaff[0]?.id) || currentUser.id;
  const [overrideOfficerId, setOverrideOfficerId] = useState(currentUser.id);
  const [overrideStoreId, setOverrideStoreId] = useState('');
  const [overridePriority, setOverridePriority] = useState<'HIGH' | 'MEDIUM' | 'ROUTINE'>('HIGH');
  const [overrideNote, setOverrideNote] = useState('');

  // Assign Beat Route Modal State
  const [showAssignRouteModal, setShowAssignRouteModal] = useState(false);
  const [routeOfficerId, setRouteOfficerId] = useState(currentUser.id);
  const [routeDate, setRouteDate] = useState(() => getTodayAd());
  const [routePriority, setRoutePriority] = useState<'HIGH' | 'MEDIUM' | 'ROUTINE'>('HIGH');
  const [routeNotes, setRouteNotes] = useState('');
  const [selectedStoreIds, setSelectedStoreIds] = useState<Set<string>>(new Set());
  const [storeSearchTerm, setStoreSearchTerm] = useState('');
  const [storeAreaFilter, setStoreAreaFilter] = useState('ALL');
  // One store, one rider: asks what to do when a chosen store is already on another rider's route.
  const { confirm: confirmRoute, dialog: routeDialog } = useRouteConflicts();

  // Staff Leave & Relief Coverage Modal State
  const [showLeaveModal, setShowLeaveModal] = useState(false);
  const [leaveFromOfficerId, setLeaveFromOfficerId] = useState(currentUser.id);
  const [leaveStartDate, setLeaveStartDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [leaveEndDate, setLeaveEndDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [leaveReason, setLeaveReason] = useState('Sick Leave');
  const [leaveToOfficerId, setLeaveToOfficerId] = useState('');

  // Chains and distributors, standalone shops, and every outlet of a chain, so
  // a route can go to a single branch rather than only the chain head.
  // Recomputed when stores arrive or change (the page can open before the workspace has loaded).
  const storeKey = `${db.getRetailers().length}|${db.getBranches().length}|${db.getDistributors().length}`;
  const allStores = useMemo(() => {
    const heads = db.getStoresUnified();
    const outlets = db.getBranches().map((b) => ({
      id: b.id,
      name: b.name,
      storeType: 'BRANCH' as const,
      category: `Outlet of ${b.distributorName}`,
      city: b.city || '',
      area: b.area || b.city,
      address: b.address || [b.area, b.city].filter(Boolean).join(', '),
      chainName: b.distributorName,
    }));
    const rows = [...heads.map((h) => ({ ...h, chainName: h.hasBranches ? h.name : undefined })), ...outlets];
    // Keep each chain's outlets right after its head.
    return rows.sort((a, b) => {
      const ka = (a.chainName || a.name).toLowerCase();
      const kb = (b.chainName || b.name).toLowerCase();
      if (ka !== kb) return ka.localeCompare(kb);
      if (a.storeType === 'BRANCH' && b.storeType !== 'BRANCH') return 1;
      if (b.storeType === 'BRANCH' && a.storeType !== 'BRANCH') return -1;
      return a.name.localeCompare(b.name);
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storeKey]);
  const availableAreas = useMemo(() => {
    const areas = new Set<string>();
    allStores.forEach((s) => {
      if (s.area) areas.add(s.area);
      else if (s.city) areas.add(s.city);
    });
    return Array.from(areas);
  }, [allStores]);

  const filteredStoresForRoute = useMemo(() => {
    return allStores.filter((s) => {
      const q = storeSearchTerm.toLowerCase().trim();
      const matchSearch =
        !q ||
        s.name.toLowerCase().includes(q) ||
        (s.chainName || '').toLowerCase().includes(q) ||
        (s.address || '').toLowerCase().includes(q) ||
        (s.area && s.area.toLowerCase().includes(q));
      const matchArea = storeAreaFilter === 'ALL' || s.area === storeAreaFilter || s.city === storeAreaFilter;
      return matchSearch && matchArea;
    });
  }, [allStores, storeSearchTerm, storeAreaFilter]);

  // Stores another rider already has on the chosen day, to highlight them in the list.
  const heldByOthers = new Map<string, import('@/lib/route-conflicts').RouteHolder[]>(
    showAssignRouteModal ? db.findRouteConflicts({ officerId: routeOfficerId, storeIds: filteredStoresForRoute.map((store) => store.id), dateAd: routeDate }).map((conflict) => [conflict.storeId, conflict.holders] as [string, import('@/lib/route-conflicts').RouteHolder[]]) : []
  );
  const selectedHeld = showAssignRouteModal && selectedStoreIds.size ? db.findRouteConflicts({ officerId: routeOfficerId, storeIds: [...selectedStoreIds], dateAd: routeDate }).length : 0;

  const reloadBeatData = (targetStaff?: string) => {
    const filter = targetStaff !== undefined ? targetStaff : selectedStaffFilter;
    if (isAdmin && filter !== 'ALL') {
      setBeatItems([...db.getTodayBeat(filter)]);
    } else {
      setBeatItems([...db.getTodayBeat()]);
    }
  };

  const handleSaveOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!overrideStoreId) {
      toast.error('Please select a target store.');
      return;
    }
    const today = getTodayAd();
    let shared = false;
    const conflicts = db.findRouteConflicts({ officerId: overrideOfficerId, storeIds: [overrideStoreId], dateAd: today });
    if (conflicts.length) {
      const choices = await confirmRoute({ conflicts, assignee: db.getUsers().find((u) => u.id === overrideOfficerId)?.fullName || 'this rider', when: 'today' });
      if (!choices) return;
      try { shared = applyRouteChoices(choices, (storeId) => db.moveRouteToOfficer({ officerId: overrideOfficerId, storeId, dateAd: today })).length > 0; }
      catch (error) { toast.error(error instanceof Error ? error.message : 'The stop could not be moved.'); reloadBeatData(); return; }
    }
    try { db.addOneTimeBeatOverride(
      overrideOfficerId,
      overrideStoreId,
      today,
      overridePriority,
      overrideNote || undefined,
      shared
    ); } catch (error) { toast.error(error instanceof Error ? error.message : 'Beat stop could not be assigned.'); return; }
    setShowOverrideModal(false);
    setOverrideNote('');
    reloadBeatData();
    toast.success('Store added to today’s beat plan as an admin priority stop.');
  };

  const handleAssignBeatRoute = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedStoreIds.size === 0) {
      toast.error('Please select at least 1 retail store for this beat route.');
      return;
    }
    const targetUser = db.getUsers().find((u) => u.id === routeOfficerId);
    const storeIds = Array.from(selectedStoreIds);
    // A store another rider already has that day: ask whether to give it to both or move it.
    let sharedStoreIds: string[] = [];
    const conflicts = db.findRouteConflicts({ officerId: routeOfficerId, storeIds, dateAd: routeDate });
    if (conflicts.length) {
      const choices = await confirmRoute({ conflicts, assignee: targetUser?.fullName || 'this rider', when: `on ${routeDate}` });
      if (!choices) return;
      try { sharedStoreIds = applyRouteChoices(choices, (storeId) => db.moveRouteToOfficer({ officerId: routeOfficerId, storeId, dateAd: routeDate })); }
      catch (error) { toast.error(error instanceof Error ? error.message : 'The stop could not be moved.'); reloadBeatData(); return; }
    }
    try { db.createAndAssignBeatRoute({
      officerId: routeOfficerId,
      dateAd: routeDate,
      storeIds,
      priority: routePriority,
      managerNotes: routeNotes || undefined,
      sharedStoreIds,
    }); } catch (error) { toast.error(error instanceof Error ? error.message : 'Beat route could not be assigned.'); return; }
    setShowAssignRouteModal(false);
    setSelectedStoreIds(new Set());
    setRouteNotes('');
    reloadBeatData();
    const moved = conflicts.length - sharedStoreIds.length;
    toast.success(
      `Assigned beat route with ${storeIds.length} stops to ${targetUser?.fullName || 'Sales Staff'}!`,
      conflicts.length ? [sharedStoreIds.length ? `${sharedStoreIds.length} also stay${sharedStoreIds.length === 1 ? 's' : ''} with the other rider.` : '', moved ? `${moved} moved from the other rider.` : ''].filter(Boolean).join(' ') : undefined
    );
  };

  const handleConfirmLeaveReassign = (e: React.FormEvent) => {
    e.preventDefault();
    if (leaveToOfficerId && leaveFromOfficerId === leaveToOfficerId) {
      toast.error('Covering staff member cannot be the same person on leave.');
      return;
    }
    const fromUser = db.getUsers().find((u) => u.id === leaveFromOfficerId);
    const toUser = db.getUsers().find((u) => u.id === leaveToOfficerId);
    let result;
    try {
      result = db.addStaffLeave({ officerId: leaveFromOfficerId, fromAd: leaveStartDate, toAd: leaveEndDate, reason: leaveReason, coveringOfficerId: leaveToOfficerId || undefined });
    } catch (error) { toast.error(error instanceof Error ? error.message : 'Leave not saved.'); return; }
    setShowLeaveModal(false);
    reloadBeatData();
    refreshTasks();
    toast.success(toUser
      ? `Leave saved for ${fromUser?.fullName || 'staff'}. ${result.movedStops} stops and ${result.movedTasks} tasks on those days go to ${toUser.fullName}.`
      : `Leave saved for ${fromUser?.fullName || 'staff'}. Nobody is covering, so their weekly stops are paused on those days.`);
  };

  const refreshTasks = () => {
    const user = db.getCurrentUser();
    const all = db.getTasks();
    const uName = (user.fullName || '').toLowerCase();
    const uFirst = uName.split(' ')[0] || '';
    const myTasks = all.filter(
      (t) =>
        t.assignedTo === user.id ||
        (t.assignedToName &&
          (t.assignedToName.toLowerCase() === uName ||
            (uFirst.length > 2 && t.assignedToName.toLowerCase().includes(uFirst))))
    );
    setAssignedTasks(myTasks);
    setOfficerDuty(db.getOfficerDutyStatus(user.id) || 'ONLINE');
  };

  useEffect(() => {
    const refreshData = () => {
      const user = db.getCurrentUser();
      setCurrentUser(user);
      const todayBeats = db.getTodayBeat();
      setBeatItems(todayBeats);
      refreshTasks();
    };

    // Today's standing weekly stops join the route once (a manager adds them for the team, a rider for themselves).
    const addWeekly = () => { try { const me = db.getCurrentUser(); const manager = isSuperAdmin(me) || getScope(me, 'beat_plans') !== 'OWN'; db.ensureWeeklyBeats(getTodayAd(), manager ? undefined : [me.id]); db.ensureDeliveryStops(getTodayAd(), manager ? undefined : [me.id]); } catch { /* planning is best effort */ } };
    addWeekly();
    refreshData();
    if (typeof window !== 'undefined') {
      db.syncWithSupabase().catch(() => {}).then(() => { addWeekly(); refreshData(); });
      db.syncTasksFromSupabase().then(() => refreshTasks()).catch(() => {});
    }
    window.addEventListener('bb-db-updated', refreshData);
    return () => {
      window.removeEventListener('bb-db-updated', refreshData);
    };
  }, []);

  const [gpsError, setGpsError] = useState<string | null>(null);
  useEffect(() => {
    const receive = (event: Event) => {
      const fix = (event as CustomEvent<GpsFix & { userId: string }>).detail;
      if (fix?.userId === currentUser.id && freshGpsFix(fix)) { setCurrentGpsCoords(fix); setGpsError(null); }
    };
    window.addEventListener('bb-gps-fix', receive);
    return () => window.removeEventListener('bb-gps-fix', receive);
  }, [currentUser.id]);

  const dayEnded = typeof window !== 'undefined' && localStorage.getItem(dayEndedKey(currentUser.id)) === nepalClock().dateAd;
  const autoDuty = db.autoTrackingNow(currentUser.id) && !dayEnded;
  const handleToggleDuty = () => {
    const nextStatus: DutyStatus =
      officerDuty === 'ONLINE' ? 'OFFLINE' : officerDuty === 'OFFLINE' ? 'ONLINE' : 'ONLINE';
    db.setOfficerDutyStatus(currentUser.id, nextStatus);
    setOfficerDuty(nextStatus);
    toast.info(`Duty status updated to ${nextStatus}.`);
  };

  const handleToggleTask = (task: Task) => {
    const newStatus = task.status === 'COMPLETED' ? 'PENDING' : 'COMPLETED';
    db.updateTaskStatus(task.id, newStatus);
    refreshTasks();
    toast.success(newStatus === 'COMPLETED' ? 'Task marked complete.' : 'Task reopened.');
  };

  // GPS check-in: keep listening while the check-in window is open, so the position stays fresh
  // and gets more precise, however long the photo or the note takes.
  const gpsWatch = useRef<number | null>(null);
  const stopGpsWatch = () => { if (gpsWatch.current !== null && typeof navigator !== 'undefined') navigator.geolocation?.clearWatch(gpsWatch.current); gpsWatch.current = null; };
  useEffect(() => { if (!showCheckInModal) stopGpsWatch(); }, [showCheckInModal]);
  // Opening a visit (or coming back to it after a reload) shows what is still waiting to be saved.
  useEffect(() => { if (showStoreActionDashboard && targetBeat) setDraftActions(pendingDraftActions(currentUser.id, targetBeat.id)); }, [showStoreActionDashboard, targetBeat?.id, currentUser.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => stopGpsWatch(), []);
  const startGps = () => {
    stopGpsWatch();
    setCurrentGpsCoords(null); setGpsError('Finding your location… This can take up to 20 seconds.');
    if (typeof window === 'undefined' || !navigator.geolocation) { setGpsError('This browser cannot read your location. Use Chrome or Safari on your phone.'); return; }
    gpsWatch.current = navigator.geolocation.watchPosition(
      (position) => {
        const fix = { lat: position.coords.latitude, lng: position.coords.longitude, capturedAt: new Date(position.timestamp || Date.now()).toISOString(), accuracy: position.coords.accuracy };
        setCurrentGpsCoords((previous) => {
          // A newer reading replaces the old one unless it is much less precise and the old one is still fresh.
          if (previous && freshGpsFix(previous) && (previous.accuracy || 9999) < (fix.accuracy || 9999) / 2 && Date.now() - Date.parse(previous.capturedAt) < 60000) return previous;
          return fix;
        });
        setGpsError(null);
      },
      (error) => {
        setCurrentGpsCoords((previous) => {
          if (!previous) setGpsError(error.code === 1
            ? `Tap the lock icon in the address bar → Location → Allow, then tap Try again. ${geolocationMessage(1)}`
            : geolocationMessage(error.code));
          return previous;
        });
      },
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 15000 },
    );
  };
  const handleOpenCheckIn = (beat: BeatItem) => {
    setTargetBeat(beat);
    setShowCheckInModal(true);
    setOverrideReason('');
    setSavePin(true);
    startGps();
  };

  const handleConfirmArrival = (photoUrl?: string) => {
    if (!targetBeat) return;
    if (!freshGpsFix(currentGpsCoords)) { toast.error('Your location is not ready yet. Wait a moment or tap Try again.'); return; }
    const accuracy = currentGpsCoords.accuracy;
    // Distance that is certainly beyond the store, allowing for how precise the reading is.
    const certainlyAway = calculatedDistance - Math.min(accuracy || 0, 500) > 150;
    if (targetPinned && certainlyAway && !overrideReason.trim()) { toast.error('Enter why you are checking in away from the store.'); return; }
    const flags = accuracy !== undefined && accuracy > 200 ? [`Low location accuracy (±${Math.round(accuracy)} m)`] : [];
    const timeStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    setActiveCheckInTime(timeStr);

    const { lat, lng } = currentGpsCoords;
    stopGpsWatch();

    db.checkInBeat(
      targetBeat.id,
      lat,
      lng,
      targetPinned ? calculatedDistance : undefined,
      targetPinned && certainlyAway,
      targetPinned && certainlyAway ? overrideReason : undefined,
      photoUrl,
      flags
    );

    void recordGpsPing(
      currentUser.id,
      currentUser.fullName,
      lat,
      lng,
      'AT_STORE',
      targetBeat.storeName,
      undefined, currentGpsCoords.capturedAt, currentGpsCoords.accuracy
    );

    // A store with no pin gets one when the rider said yes at the start and the reading is precise, so the next visit has a distance check.
    let pinned = false;
    let tooRough = false;
    if (!targetPinned && canPinTarget && savePin) {
      if (accuracy !== undefined && accuracy <= 100) {
        const store = db.getUnifiedStoreById(targetBeat.entityId);
        const type = store?.type === 'BRANCH' ? 'BRANCH' : store?.type === 'DISTRIBUTOR' ? 'DISTRIBUTOR' : 'RETAILER';
        try { db.setStoreLocation(type, targetBeat.entityId, { lat, lng }); pinned = true; } catch { /* the check-in still counts */ }
      } else tooRough = true;
    }

    setBeatItems(db.getTodayBeat());
    setShowCheckInModal(false);
    setShowStoreActionDashboard(true);
    toast.success(`Checked in at ${targetBeat.storeName} (${timeStr}).`, pinned ? 'This spot is now saved as the store’s location.' : tooRough ? `Your location was too rough (about ${Math.round(accuracy || 0)} m) to save as the store’s location. Check in again outdoors to save it.` : undefined);
  };

  const handleActionComplete = (actionKey: string) => {
    setCompletedActions((prev) => new Set(prev).add(actionKey));
  };

  // Secondary order submit (Multi-product with live margins)
  const handleSaveSecondaryOrder = (orderData: MultiProductOrderData) => {
    if (!targetBeat) return;

    db.createSecondaryOrder({
      officerId: currentUser.id,
      officerName: currentUser.fullName,
      entityType: targetBeat.entityType,
      entityId: targetBeat.entityId,
      storeName: targetBeat.storeName,
      contactName: targetBeat.contactName,
      contactPhone: targetBeat.contactPhone,
      orderDateAd: targetBeat.dateAd,
      orderDateBs: targetBeat.dateBs,
      items: orderData.items,
      totalAmount: orderData.totalAmount,
      totalUnits: orderData.totalUnits,
      status: 'PENDING_DISPATCH',
      paymentTerms: orderData.paymentTerms,
      brandMargins: orderData.brandMargins,
      notes: orderData.notes,
      orderPhotoUrl: orderData.orderPhotoUrl,
    });

    setActiveActionModal('NONE');
    handleActionComplete('SECONDARY_ORDER');
    toast.success(`Order saved: ${orderData.totalUnits} units, ${orderData.items.length} ${orderData.items.length === 1 ? 'product' : 'products'}. It is now on Orders & dispatch as Order received.`);
  };

  // Cheque Collection submit
  const handleSaveCheque = () => {
    if (!targetBeat) return;
    if (!chequeNumber.trim() || !chequeAmount || !chequeCashDate) {
      toast.error('Please enter Cheque Number, Amount, and Expected Deposit Date.');
      return;
    }
    if (!chequeBank.trim()) { toast.error('Choose the bank the cheque is drawn on.'); return; }

    const outlet = targetBeat.entityType === 'BRANCH' ? db.getBranches().find((b) => b.id === targetBeat.entityId) : undefined;
    const chain = outlet?.distributorId ? (db.getDistributors().find((d) => d.id === outlet.distributorId) || { id: outlet.distributorId, name: outlet.distributorName || 'Chain' }) : undefined;
    const forChain = !!chain && chequeForChain;
    db.addCheque({
      entityType: forChain ? 'DISTRIBUTOR' : targetBeat.entityType,
      entityId: forChain ? chain!.id : targetBeat.entityId,
      ...(chain ? { chainId: chain.id, chainName: chain.name } : {}),
      storeName: forChain ? `${chain!.name} (whole chain)` : targetBeat.storeName,
      chequeNumber: chequeNumber.trim(),
      amount: parseFloat(chequeAmount) || 0,
      bankName: chequeBank,
      receivedDateAd: targetBeat.dateAd,
      receivedDateBs: targetBeat.dateBs,
      cashDateAd: chequeCashDate,
      cashDateBs: chequeCashDate,
      photoUrl: chequePhotoUrl || '',
      status: 'COLLECTED_IN_FIELD',
      notes: chequeNotes || undefined,
    });

    setActiveActionModal('NONE');
    setChequeNumber('');
    setChequeAmount('');
    setChequeCashDate('');
    setChequePhotoUrl('');
    setChequeNotes('');
    setChequeForChain(false);
    handleActionComplete('COLLECT_CHEQUE');
    toast.success(`Cheque recorded for ${forChain ? `${chain!.name} (whole chain)` : targetBeat.storeName}. Handover to office pending.`);
  };

  // Shelf photos: one saved record per rack section, kept open for more photos until check-out.
  const visitStop = (beat: BeatItem): VisitStop => ({ id: beat.id, entityId: beat.entityId, entityType: beat.entityType, storeName: beat.storeName, dateAd: beat.dateAd, dateBs: beat.dateBs });
  const refreshDraftActions = (beat: BeatItem | null = targetBeat) => setDraftActions(beat ? pendingDraftActions(currentUser.id, beat.id) : new Set());

  /** Fill the form from a saved section (or a blank one) and open it. */
  const loadShelfSection = (beat: BeatItem, section?: string) => {
    const saved = db.getVisitShelfPhotos(beat.id);
    const pick = section === undefined ? undefined : saved.find((entry) => (entry.rackSection || '').trim().toLowerCase() === section.trim().toLowerCase());
    setShelfFormVisit(beat.id);
    if (pick) { setShelfRackSection(pick.rackSection || DEFAULT_RACK_SECTION); setBeforePhotoUrls(pick.beforePhotoUrls); setAfterPhotoUrls(pick.afterPhotoUrls); }
    else { setShelfRackSection(section || (saved.length ? '' : DEFAULT_RACK_SECTION)); setBeforePhotoUrls([]); setAfterPhotoUrls([]); }
    setShelfDirty(false);
  };
  const openShelfPhotos = (beat: BeatItem) => {
    const draft = loadShelfDraft(currentUser.id, beat.id);
    if (draft && (draft.before.length || draft.after.length)) {
      setShelfFormVisit(beat.id); setShelfRackSection(draft.rackSection); setBeforePhotoUrls(draft.before); setAfterPhotoUrls(draft.after); setShelfDirty(true);
    } else {
      const saved = db.getVisitShelfPhotos(beat.id);
      loadShelfSection(beat, saved[0]?.rackSection);
    }
    setActiveActionModal('SHELF_PHOTOS');
  };
  // Photos not saved yet stay on the phone, so closing the form, the camera or a reload does not lose them.
  useEffect(() => {
    if (!shelfFormVisit || !shelfDirty) return;
    saveShelfDraft(currentUser.id, shelfFormVisit, { rackSection: shelfRackSection, before: beforePhotoUrls, after: afterPhotoUrls });
  }, [shelfFormVisit, shelfDirty, shelfRackSection, beforePhotoUrls, afterPhotoUrls, currentUser.id]);

  /** Save the form as it stands (a no-op when it holds no photos). */
  const saveShelfForm = (beat: BeatItem): boolean => {
    if (!beforePhotoUrls.length && !afterPhotoUrls.length) return false;
    if (!shelfRackSection.trim()) setShelfRackSection(DEFAULT_RACK_SECTION);
    saveVisitShelf(visitStop(beat), { rackSection: shelfRackSection, before: beforePhotoUrls, after: afterPhotoUrls });
    clearShelfDraft(currentUser.id, beat.id);
    setShelfDirty(false);
    setShelfSavedTick((n) => n + 1);
    return true;
  };
  const switchShelfSection = (section?: string) => {
    if (!targetBeat) return;
    if (shelfDirty) saveShelfForm(targetBeat);
    loadShelfSection(targetBeat, section);
  };
  const closeShelfPhotos = () => { setActiveActionModal('NONE'); refreshDraftActions(); };

  const handleSaveShelfPhotos = () => {
    if (!targetBeat) return;
    if (beforePhotoUrls.length === 0 && afterPhotoUrls.length === 0) {
      toast.error('Please capture or upload at least one Before or After shelf photo.');
      return;
    }
    saveShelfForm(targetBeat);
    setActiveActionModal('NONE');
    handleActionComplete('SHELF_PHOTOS');
    refreshDraftActions();
    toast.success(`Shelf photos saved for ${targetBeat.storeName}.`, 'You can add more photos until you check out.');
  };

  // Route Optimization (Haversine heuristic)
  const handleOptimizeRoute = () => {
    setIsOptimizing(true);
    setTimeout(() => {
      // Sort: High priority first, then medium, then routine
      const sorted = [...beatItems].sort((a, b) => {
        const pOrder: Record<string, number> = { HIGH: 1, MEDIUM: 2, ROUTINE: 3 };
        return (pOrder[a.priority || 'ROUTINE'] || 3) - (pOrder[b.priority || 'ROUTINE'] || 3);
      });
      setBeatItems(sorted);
      setIsOptimizing(false);
      toast.success('Route sequence optimized by priority tiers.');
    }, 400);
  };

  // Conclude store stop
  const handleConcludeStoreVisit = () => {
    if (!targetBeat) return;
    // Show loading overlay immediately so the screen never goes blank
    setCheckingOut(true);
    // Use requestAnimationFrame to let the loading overlay paint before running DB work
    requestAnimationFrame(() => {
      setTimeout(() => {
        // Anything typed or photographed but not saved yet is saved now, so check-out never loses it.
        let flushed = { stock: 0, shelf: 0 };
        try { if (shelfDirty && shelfFormVisit === targetBeat.id) saveShelfForm(targetBeat); flushed = flushVisitDrafts(currentUser.id, visitStop(targetBeat)); } catch { /* the check-out still goes ahead */ }
        if (flushed.stock) handleActionComplete('STOCK_COUNT');
        if (flushed.shelf || (shelfDirty && shelfFormVisit === targetBeat.id)) handleActionComplete('SHELF_PHOTOS');
        setShelfFormVisit(null); setShelfDirty(false); setDraftActions(new Set());
        db.checkOutBeat(
          targetBeat.id,
          undefined,
          freshGpsFix(currentGpsCoords) ? currentGpsCoords.lat : undefined,
          freshGpsFix(currentGpsCoords) ? currentGpsCoords.lng : undefined
        );
        const completedBeat = db.getTodayBeat(currentUser.id).find((beat) => beat.id === targetBeat.id) || targetBeat;
        setTargetBeat(completedBeat);
        setBeatItems(db.getTodayBeat(currentUser.id));
        setShowStoreActionDashboard(false);
        setShowCheckOutSummary(true);
        setCheckingOut(false);
      }, 0);
    });
  };

  const handleProceedNextStore = () => {
    setShowCheckOutSummary(false);
    setTargetBeat(null);
    setCompletedActions(new Set());
    const updatedBeats = db.getTodayBeat(currentUser.id);
    const nextStop = updatedBeats.find((beat) => beat.status === 'PENDING');
    setActiveBeatId(nextStop?.id || null);
    setBeatItems(updatedBeats);
    toast.info(nextStop ? `Next stop selected: ${nextStop.storeName}.` : 'All planned stops are complete.');
  };

  // End Day submit
  // "My day" is only this person's own stops, even when the list also shows the team's.
  const myBeatItems = beatItems.filter((b) => !b.officerId || b.officerId === currentUser.id);
  const handleEndMyDay = () => {
    const unvisited = myBeatItems.filter((b) => b.status === 'PENDING');
    unvisited.forEach((item) => {
      const reason = skipReasons[item.id] || 'Other task assigned';
      db.skipBeatItem(item.id, 'Other task assigned', reason);
    });

    // A store left checked in is checked out now, so time in stores is not left open overnight.
    myBeatItems.filter((b) => b.checkedInAt && !b.checkedOutAt).forEach((item) => {
      try { flushVisitDrafts(currentUser.id, visitStop(item)); } catch { /* the check-out still goes ahead */ }
      db.checkOutBeat(item.id, 'Checked out at end of day');
    });

    const summary = db.generateEndOfDaySummary(currentUser.id);
    setDailySummary(summary);
    setBeatItems(db.getTodayBeat());
    setShowEndDayModal(false);
    setShowSummaryModal(true);
    db.setOfficerDutyStatus(currentUser.id, 'OFFLINE');
    setOfficerDuty('OFFLINE');
    // Working-hours sharing stops for the rest of today too.
    try { localStorage.setItem(dayEndedKey(currentUser.id), nepalClock().dateAd); } catch { /* private mode */ }
    window.dispatchEvent(new Event('bb-db-updated'));
    toast.success('Day concluded. Field operations summary generated.');
  };

  // The day's plan for the rider being shown: stops with their jobs, and the other jobs in priority order.
  const planOfficerId = isAdmin && selectedStaffFilter !== 'ALL' ? selectedStaffFilter : currentUser.id;
  const plan = db.getDayPlan(planOfficerId);
  const jobsByBeat = Object.fromEntries(plan.stops.map((stop) => [stop.beat.id, stop.jobs]));
  const handleDeliver = (job: DayJob) => {
    if (!job.dispatchId) return;
    try {
      db.completeDelivery(job.dispatchId);
      toast.success(`${job.label.replace(/^Deliver /, '')} marked delivered${job.storeName ? ` at ${job.storeName}` : ''}.`);
      reloadBeatData();
    } catch (error) { toast.error(error instanceof Error ? error.message : 'Not saved.'); }
  };
  const today = getTodayAd();
  const laterTasks = db.getTasks().filter((t) => t.assignedTo === planOfficerId && t.status !== 'COMPLETED' && t.dueDateAd > today).length;
  const pendingTasksCount = plan.errands.length;
  const pendingBeatCount = beatItems.filter((b) => b.status === 'PENDING').length;

  return (
    <PageGuard feature="beat_plans">
      <div className="space-y-6 pb-36 sm:pb-12">
        {gpsError && <p role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">{gpsError}</p>}
        <Breadcrumbs
          items={[
            { label: 'Offline sales', href: '/offline-sales/stores' },
            { label: 'Beat plan' },
          ]}
        />

        {/* Page header */}
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <h1>Beat plan</h1>
            <p className="mt-1 text-[13px] text-slate-500">
              {hasAccess(currentUser, 'staff_scorecards') ? <Link href={`/offline-sales/scorecard?officer=${encodeURIComponent(currentUser.fullName)}`} className="text-slate-700 hover:underline">{currentUser.fullName}</Link> : <span className="text-slate-700">{currentUser.fullName}</span>}
              {' · '}{currentUser.territory || 'Kathmandu Central Beat'}{' · '}stores, tasks and cheques for today
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isAdmin && (
              <>
                <button type="button" onClick={() => { if (!fieldStaff.some((u) => u.id === leaveFromOfficerId)) setLeaveFromOfficerId(firstStaff()); setShowLeaveModal(true); }} className="btn btn-secondary">
                  <UserCheck />Staff leave
                </button>
                <button type="button" onClick={() => {
                    if (allStores[0]) setOverrideStoreId(allStores[0].id);
                    if (!fieldStaff.some((u) => u.id === overrideOfficerId)) setOverrideOfficerId(firstStaff());
                    setShowOverrideModal(true);
                  }} className="btn btn-secondary">
                  <MapPin />Add one-time stop
                </button>
                <button type="button" onClick={() => setShowAssignJob(true)} className="btn btn-secondary">
                  <CheckSquare />Give a job
                </button>
                <button type="button" onClick={() => { if (!fieldStaff.some((u) => u.id === routeOfficerId)) setRouteOfficerId(firstStaff()); setShowAssignRouteModal(true); }} className="btn btn-primary">
                  <Navigation />Assign beat route
                </button>
              </>
            )}

            {autoDuty ? (
              <span className="inline-flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800" title="Location is shared automatically during working hours">
                <span aria-hidden="true" className="h-2 w-2 rounded-full bg-emerald-500" />On duty · working hours {db.getWorkHours().start}–{db.getWorkHours().end}
              </span>
            ) : (
            <button type="button" onClick={handleToggleDuty} className="btn btn-secondary" aria-pressed={officerDuty === 'ONLINE'}>
              <span aria-hidden="true" className={`h-2 w-2 rounded-full ${officerDuty === 'ONLINE' ? 'bg-emerald-500' : 'bg-slate-300'}`} />
              {officerDuty === 'ONLINE' ? 'On duty' : 'Off duty'}
            </button>
            )}

            <button type="button" onClick={() => setShowEndDayModal(true)} disabled={officerDuty === 'OFFLINE' && !autoDuty} className={`btn ${officerDuty === 'OFFLINE' && !autoDuty ? 'btn-secondary opacity-60' : pendingBeatCount === 0 ? 'btn-primary' : 'btn-secondary'}`}>
              {officerDuty === 'OFFLINE' && !autoDuty ? 'Shift ended' : 'End my day'}
            </button>
          </div>
        </div>

        {isAdmin && (
          <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Beat plan view">
            {([['today', 'Today'], ['weekly', 'Weekly routes']] as const).map(([key, label]) => (
              <button key={key} type="button" role="tab" aria-selected={pageView === key} onClick={() => setPageView(key)}
                className={`rounded-xl px-3.5 py-2 text-xs font-bold transition ${pageView === key ? 'bg-slate-900 text-white' : 'border border-black/[0.08] bg-white text-slate-700 hover:border-slate-400'}`}>{label}</button>
            ))}
          </div>
        )}
        {isAdmin && pageView === 'weekly' && <WeeklyRoutesBoard initialOfficerId={selectedStaffFilter !== 'ALL' ? selectedStaffFilter : undefined} teamId={teamFilter} onTeamChange={setTeamFilter} />}
        {(!isAdmin || pageView === 'today') && <>
        {/* Manager/Admin Staff Filter Banner */}
        {isAdmin && db.getUsers().length > 1 && (
          <div className="flex flex-wrap items-center justify-between gap-3 text-[13px]">
            <div className="flex flex-wrap items-center gap-2.5">
              <TeamFilter id="beat-team" value={teamFilter} onChange={(teamId) => {
                setTeamFilter(teamId);
                // A rider outside the chosen team can no longer be the one shown.
                const stillIn = selectedStaffFilter === 'ALL' || teamId === 'ALL' || isInNamedTeam(db.getUsers().find((u) => u.id === selectedStaffFilter), teamId);
                if (!stillIn) { setSelectedStaffFilter('ALL'); reloadBeatData('ALL'); }
              }} />
              <label htmlFor="beat-staff" className="text-slate-500">Showing</label>
              <select
                value={selectedStaffFilter}
                onChange={(e) => {
                  const val = e.target.value;
                  setSelectedStaffFilter(val);
                  reloadBeatData(val);
                }}
                id="beat-staff"
                className="h-9 rounded-lg border border-black/[0.08] bg-white px-3 text-slate-800"
              >
                <option value="ALL">All field staff</option>
                {fieldStaff.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.fullName}{u.territory ? ` (${u.territory})` : ''}
                  </option>
                ))}
              </select>
            </div>
            <div className="text-slate-500 text-xs font-medium">
              Showing <span className="font-bold text-slate-800">{shownBeatItems.length}</span> planned stop{shownBeatItems.length === 1 ? '' : 's'}
            </div>
          </div>
        )}

        {/* The day's other jobs: cash clearing, document deposits, deliveries, tasks */}
        <div className="rounded-2xl border border-black/[0.08] bg-white p-4 sm:p-5 space-y-3.5">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-[15px] font-medium text-slate-900">Today&apos;s jobs</h2>
              {pendingTasksCount > 0 && <span className="font-mono text-xs text-slate-500">{pendingTasksCount} open</span>}
            </div>
            <p className="mt-0.5 text-[13px] text-slate-500">{isAdmin ? <>For <strong className="font-medium text-slate-700">{db.getUsers().find((u) => u.id === planOfficerId)?.fullName || 'you'}</strong>{selectedStaffFilter === 'ALL' ? ' (choose a rider above to see theirs)' : ''}. </> : null}Jobs that are not at one of today&apos;s stops, highest priority first. Jobs at a store on the route show on that stop.</p>
          </div>
          <DayJobsList jobs={plan.errands} laterCount={laterTasks} onDeliver={handleDeliver} onToggleTask={(taskId) => { const task = db.getTasks().find((t) => t.id === taskId); if (task) handleToggleTask(task); }} />
        </div>

        {isAdmin && <LeaveBoard onAdd={() => { if (!fieldStaff.some((u) => u.id === leaveFromOfficerId)) setLeaveFromOfficerId(firstStaff()); setShowLeaveModal(true); }} compact />}
        {!isAdmin && db.leaveOn(currentUser.id) && (
          <p className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900">You are on leave today ({db.leaveOn(currentUser.id)!.reason}). Your stops are paused or covered by {db.leaveOn(currentUser.id)!.coveringOfficerName || 'nobody'}.</p>
        )}
        {isAdmin && canPerform(currentUser, 'dispatches', 'EDIT') && <DeliveriesToAssign onChange={() => reloadBeatData()} />}

        {/* 58a. Modular Beat Route List */}
        <BeatRouteList
          beatItems={shownBeatItems}
          jobsByBeat={jobsByBeat}
          activeBeatId={activeBeatId}
          onSelectBeat={(item) => setActiveBeatId(item.id)}
          onOpenCheckIn={handleOpenCheckIn}
          onResumeWorkspace={(item) => {
            setTargetBeat(item);
            setShowStoreActionDashboard(true);
          }}
          onOptimizeRoute={handleOptimizeRoute}
          isOptimizing={isOptimizing}
        />
        </>}
        {showAssignJob && <AssignJobPanel defaultOfficerId={selectedStaffFilter !== 'ALL' ? selectedStaffFilter : undefined} onClose={() => setShowAssignJob(false)} onSaved={() => { setShowAssignJob(false); refreshTasks(); }} />}

        {/* Modular Flows and Modals */}
        <CheckInFlow
          showCheckInModal={showCheckInModal}
          showCheckInOverlay={showCheckInOverlay}
          showStoreActionDashboard={showStoreActionDashboard}
          targetBeat={targetBeat}
          calculatedDistance={calculatedDistance}
          storePinned={targetPinned}
          canSetStoreLocation={canPinTarget}
          saveStoreLocation={savePin}
          onSaveStoreLocationChange={setSavePin}
          gpsReady={freshGpsFix(currentGpsCoords)}
          gpsMessage={gpsError || (currentGpsCoords ? (currentGpsCoords.accuracy !== undefined && currentGpsCoords.accuracy > 200 ? `Location found, but only roughly (±${Math.round(currentGpsCoords.accuracy)} m). You can check in; it will be marked for review. Stepping outside makes it more precise.` : `Location found (±${Math.round(currentGpsCoords.accuracy || 0)} m)`) : 'Finding your location…')}
          gpsAccuracy={currentGpsCoords?.accuracy}
          onRetryGps={startGps}
          overrideReason={overrideReason}
          setOverrideReason={setOverrideReason}
          completedActions={completedActions}
          onConfirmArrival={handleConfirmArrival}
          onDismissCheckIn={() => setShowCheckInModal(false)}
          onOpenAction={(actionKey) => { if (actionKey === 'SHELF_PHOTOS' && targetBeat) openShelfPhotos(targetBeat); else setActiveActionModal(actionKey); }}
          draftActions={draftActions}
          onConcludeStoreVisit={handleConcludeStoreVisit}
          onMinimize={() => { setShowStoreActionDashboard(false); reloadBeatData(); }}
          onNotDelivered={(dispatchId, reason) => { try { db.recordFailedDelivery(dispatchId, reason); } catch { /* the check-out still goes ahead */ } }}
          deliveries={(targetBeat?.dispatchIds || []).map((id) => db.getDispatches().find((d) => d.id === id)).filter((d): d is NonNullable<typeof d> => !!d)}
          onDeliver={(dispatchId, photoUrl) => {
            try {
              const done = db.completeDelivery(dispatchId, undefined, photoUrl);
              handleActionComplete('DELIVERY');
              toast.success(`${done.dispatchNumber || 'Order'} delivered at ${targetBeat?.storeName || 'the store'}.`);
              reloadBeatData();
            } catch (error) { toast.error(error instanceof Error ? error.message : 'Not saved.'); }
          }}
        />

        {routeDialog}

        {/* Checkout loading overlay — covers the gap between dashboard close and summary open */}
        {checkingOut && (
          <Portal>
            <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-white/80 backdrop-blur-sm">
              <Loader2 className="h-10 w-10 animate-spin text-blue-600 mb-3" />
              <p className="text-sm font-semibold text-slate-700">Completing check-out…</p>
            </div>
          </Portal>
        )}

        <CheckOutSummary
          isOpen={showCheckOutSummary}
          targetBeat={targetBeat}
          checkInTime={activeCheckInTime}
          completedActions={completedActions}
          hasNextStop={beatItems.some((beat) => beat.status === 'PENDING')}
          onProceedNextStore={handleProceedNextStore}
          onClose={() => setShowCheckOutSummary(false)}
        />

        <ShelfCountSheet
          target={activeActionModal === 'STOCK_COUNT' && targetBeat ? { storeId: targetBeat.entityId, storeName: targetBeat.storeName, entityType: targetBeat.entityType, visitId: targetBeat.id, dateAd: targetBeat.dateAd, dateBs: targetBeat.dateBs } : null}
          onSaved={() => handleActionComplete('STOCK_COUNT')}
          onClose={() => { setActiveActionModal('NONE'); refreshDraftActions(); }}
        />

        <InlineOrderForm
          isOpen={activeActionModal === 'SECONDARY_ORDER'}
          targetBeat={targetBeat}
          onSaveOrder={handleSaveSecondaryOrder}
          onClose={() => setActiveActionModal('NONE')}
        />

        {/* In-Store Cheque Collection Modal */}
        {activeActionModal === 'COLLECT_CHEQUE' && targetBeat && (
          <Portal><div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 backdrop-blur-xs p-0 sm:p-4">
            <div className="w-full max-w-lg bg-white rounded-t-2xl sm:rounded-2xl shadow-xl flex flex-col max-h-[90vh] overflow-hidden animate-in slide-in-from-bottom duration-200">
              <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
                <div className="flex items-center gap-2.5">
                  <div className="p-2 rounded-xl bg-amber-50 text-amber-600">
                    <CreditCard className="w-5 h-5" />
                  </div>
                  <div>
                    <h2 className="text-base font-bold text-slate-900">Collect physical cheque</h2>
                    <p className="text-xs text-slate-500">{targetBeat.storeName}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveActionModal('NONE')}
                  className="p-1.5 text-slate-500 hover:text-slate-600 rounded-lg"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="p-5 space-y-4 text-xs overflow-y-auto">
                {(() => {
                  const outlet = targetBeat.entityType === 'BRANCH' ? db.getBranches().find((b) => b.id === targetBeat.entityId) : undefined;
                  if (!outlet?.distributorId) return null;
                  const chainName = outlet.distributorName || 'the chain';
                  const seg = (on: boolean) => `flex-1 rounded-lg px-3 py-2 text-left transition ${on ? 'bg-white font-bold text-slate-900 shadow-xs' : 'font-semibold text-slate-600 hover:text-slate-900'}`;
                  return (
                    <div role="radiogroup" aria-label="Who is the cheque for?" className="flex gap-1 rounded-xl bg-slate-100 p-1">
                      <button type="button" role="radio" aria-checked={!chequeForChain} onClick={() => setChequeForChain(false)} className={seg(!chequeForChain)}>This outlet<span className="block text-[11px] font-normal text-slate-500">{targetBeat.storeName}</span></button>
                      <button type="button" role="radio" aria-checked={chequeForChain} onClick={() => setChequeForChain(true)} className={seg(chequeForChain)}>Whole chain<span className="block text-[11px] font-normal text-slate-500">Head office of {chainName}</span></button>
                    </div>
                  );
                })()}
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="beat-plan-cheque-number" className="block font-semibold text-slate-700 mb-1">Cheque number *</label>
                    <input id="beat-plan-cheque-number"
                      type="text"
                      placeholder="e.g. 0049281"
                      value={chequeNumber}
                      onChange={(e) => setChequeNumber(e.target.value)}
                      className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono font-bold text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                      required
                    />
                  </div>
                  <div>
                    <label htmlFor="beat-plan-cheque-amount-npr" className="block font-semibold text-slate-700 mb-1">Cheque amount (NPR) *</label>
                    <NumberInput id="beat-plan-cheque-amount-npr"
                      type="number"
                      placeholder="25000"
                      value={chequeAmount}
                      onChange={(e) => setChequeAmount(e.target.value)}
                      className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-emerald-700 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                      required
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="col-span-2">
                    <BankSelect id="beat-plan-bank-name" label="Bank name *" value={chequeBank} onChange={setChequeBank} />
                  </div>
                  <div>
                    <label htmlFor="beat-plan-deposit-date" className="block font-semibold text-slate-700 mb-1">Deposit date *</label>
                    <input id="beat-plan-deposit-date"
                      type="date"
                      value={chequeCashDate}
                      onChange={(e) => setChequeCashDate(e.target.value)}
                      className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                      required
                    />
                  </div>
                </div>

                {/* Photo upload */}
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Cheque photo (front face)</label>
                  {chequePhotoUrl ? (
                    <div className="relative rounded-xl border border-slate-200 p-2 bg-slate-50 flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <StoredPhoto src={chequePhotoUrl} alt="Cheque" className="w-14 h-10 rounded-lg border border-slate-200" imgClassName="h-full w-full object-cover rounded-lg border border-slate-200" />
                        <span className="text-xs text-slate-700 font-medium">Cheque photo captured</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setChequePhotoUrl('')}
                        className="p-1.5 text-rose-600 hover:bg-rose-50 rounded-lg"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  ) : chequeUploading > 0 ? (
                    <div className="flex items-center justify-center gap-2 w-full p-3 rounded-xl border border-blue-200 bg-blue-50 text-xs font-semibold text-blue-800" aria-busy="true"><Loader2 className="h-4 w-4 animate-spin" />Uploading cheque photo…</div>
                  ) : (
                    <label className="flex items-center justify-center gap-2 w-full p-3 border border-dashed border-slate-300 hover:border-amber-500 hover:bg-amber-50/40 rounded-xl cursor-pointer transition text-slate-600 font-medium text-xs">
                      <Camera className="w-4 h-4 text-amber-600" />
                      <span>Take photo of cheque</span>
                      <input
                        type="file"
                        accept="image/*"
                        capture="environment"
                        className="hidden"
                        onChange={(e) => { void capturePhoto(e.target.files?.[0], 'cheque_tracker', setChequePhotoUrl, { store: targetBeat?.storeName }); e.target.value = ''; }}
                      />
                    </label>
                  )}
                </div>

                <div>
                  <label htmlFor="beat-plan-notes-remarks" className="block font-semibold text-slate-700 mb-1">Notes / remarks</label>
                  <input id="beat-plan-notes-remarks"
                    type="text"
                    placeholder="e.g. Against Invoice #9022"
                    value={chequeNotes}
                    onChange={(e) => setChequeNotes(e.target.value)}
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between px-5 py-3.5 border-t border-slate-200 bg-slate-50">
                <button
                  type="button"
                  onClick={() => setActiveActionModal('NONE')}
                  className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-200"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSaveCheque}
                  className="px-5 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold shadow-xs transition"
                >
                  Save &amp; queue cheque
                </button>
              </div>
            </div>
          </div></Portal>
        )}

        {/* In-Store Shelf Photos Modal */}
        {shelfCamera && <LiveCamera title={shelfCamera === 'before' ? 'Shelf before arranging' : 'Shelf after arranging'} onClose={() => setShelfCamera(null)} onPhoto={(file) => takeShelfPhoto(shelfCamera, file)} />}
        {activeActionModal === 'SHELF_PHOTOS' && targetBeat && (
          <Portal><div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 backdrop-blur-xs p-0 sm:p-4">
            <div className="w-full max-w-lg bg-white rounded-t-2xl sm:rounded-2xl shadow-xl flex flex-col max-h-[90vh] overflow-hidden animate-in slide-in-from-bottom duration-200">
              <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
                <div className="flex items-center gap-2.5">
                  <div className="p-2 rounded-xl bg-blue-50 text-blue-600">
                    <Camera className="w-5 h-5" />
                  </div>
                  <div>
                    <h2 className="text-base font-bold text-slate-900">Capture shelf photos</h2>
                    <p className="text-xs text-slate-500">{targetBeat.storeName}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={closeShelfPhotos}
                  className="p-1.5 text-slate-500 hover:text-slate-600 rounded-lg"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="p-5 space-y-4 text-xs overflow-y-auto">
                {(() => {
                  void shelfSavedTick;
                  const saved = db.getVisitShelfPhotos(targetBeat.id);
                  const current = shelfRackSection.trim().toLowerCase();
                  return (
                    <div className="space-y-2">
                      <p className="rounded-xl bg-blue-50 p-2.5 text-[11px] text-blue-900">
                        {shelfDirty ? 'Not saved yet. Your photos stay here until you save or check out.' : saved.length ? 'Saved. You can add or remove photos and save again until you check out.' : 'Photos stay here until you save or check out. A store can have several sections: save one, then add another.'}
                      </p>
                      {saved.length > 0 && (
                        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Sections saved on this visit">
                          {saved.map((entry) => {
                            const active = (entry.rackSection || '').trim().toLowerCase() === current;
                            return (
                              <button key={entry.id} type="button" aria-pressed={active} onClick={() => switchShelfSection(entry.rackSection)}
                                className={`rounded-full border px-3 py-1.5 text-[11px] font-semibold ${active ? 'border-blue-600 bg-blue-600 text-white' : 'border-slate-300 bg-white text-slate-700 hover:border-blue-400'}`}>
                                {entry.rackSection || 'Shelf'} · {entry.beforePhotoUrls.length}+{entry.afterPhotoUrls.length}
                              </button>
                            );
                          })}
                          <button type="button" onClick={() => switchShelfSection('')} className="rounded-full border border-dashed border-slate-400 bg-white px-3 py-1.5 text-[11px] font-semibold text-slate-700 hover:border-blue-400">+ Another section</button>
                        </div>
                      )}
                    </div>
                  );
                })()}
                <div>
                  <label htmlFor="beat-plan-rack-gondola-section" className="block font-semibold text-slate-700 mb-1">Rack / gondola section</label>
                  <input id="beat-plan-rack-gondola-section"
                    type="text"
                    value={shelfRackSection}
                    onChange={(e) => { setShelfRackSection(e.target.value); setShelfDirty(true); }}
                    placeholder="e.g. Main Eye-Level Rack, Cosmetic Bay, Countertop"
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>

                {/* Before Photos */}
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Before arranging photos <span className="font-medium text-slate-500">({beforePhotoUrls.length} / {SHELF_PHOTO_LIMIT})</span></label>
                  <div className="flex items-center gap-2 flex-wrap">
                    {beforePhotoUrls.map((url, idx) => (
                      <div key={idx} className="relative w-20 h-20 rounded-xl overflow-hidden border border-slate-200">
                        <StoredPhoto src={url} alt="Before shelf" imgClassName="w-full h-full object-cover" />
                        <button
                          type="button"
                          onClick={() => { setBeforePhotoUrls(beforePhotoUrls.filter((_, i) => i !== idx)); setShelfDirty(true); }}
                          className="absolute top-1 right-1 p-0.5 bg-black/60 rounded-full text-white"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                    {Array.from({ length: uploadingSide.before }, (_, i) => (
                      <div key={`up-before-${i}`} className="flex h-20 w-20 flex-col items-center justify-center gap-1 rounded-xl border border-blue-200 bg-blue-50 text-[11px] font-semibold text-blue-800" aria-busy="true">
                        <Loader2 className="h-5 w-5 animate-spin text-blue-600" />Uploading…
                      </div>
                    ))}
                    {beforePhotoUrls.length + uploadingSide.before < SHELF_PHOTO_LIMIT && (
                    <label onClick={(e) => { if (!hasNativeCamera()) { e.preventDefault(); setShelfCamera('before'); } }} className="w-20 h-20 flex flex-col items-center justify-center border border-dashed border-slate-300 hover:border-blue-500 rounded-xl cursor-pointer text-slate-500 text-[11px] gap-1 hover:bg-blue-50/30">
                      <Camera className="w-4 h-4 text-blue-600" />
                      <span>+ Before</span>
                      <input
                        type="file"
                        accept="image/*"
                        capture="environment"
                        className="hidden"
                        onChange={(e) => { takeShelfPhoto('before', e.target.files?.[0]); e.target.value = ''; }}
                      />
                    </label>
                    )}
                  </div>
                </div>

                {/* After Photos */}
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">After merchandising photos <span className="font-medium text-slate-500">({afterPhotoUrls.length} / {SHELF_PHOTO_LIMIT})</span></label>
                  <div className="flex items-center gap-2 flex-wrap">
                    {afterPhotoUrls.map((url, idx) => (
                      <div key={idx} className="relative w-20 h-20 rounded-xl overflow-hidden border border-slate-200">
                        <StoredPhoto src={url} alt="After shelf" imgClassName="w-full h-full object-cover" />
                        <button
                          type="button"
                          onClick={() => { setAfterPhotoUrls(afterPhotoUrls.filter((_, i) => i !== idx)); setShelfDirty(true); }}
                          className="absolute top-1 right-1 p-0.5 bg-black/60 rounded-full text-white"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                    {Array.from({ length: uploadingSide.after }, (_, i) => (
                      <div key={`up-after-${i}`} className="flex h-20 w-20 flex-col items-center justify-center gap-1 rounded-xl border border-blue-200 bg-blue-50 text-[11px] font-semibold text-blue-800" aria-busy="true">
                        <Loader2 className="h-5 w-5 animate-spin text-blue-600" />Uploading…
                      </div>
                    ))}
                    {afterPhotoUrls.length + uploadingSide.after < SHELF_PHOTO_LIMIT && (
                    <label onClick={(e) => { if (!hasNativeCamera()) { e.preventDefault(); setShelfCamera('after'); } }} className="w-20 h-20 flex flex-col items-center justify-center border border-dashed border-slate-300 hover:border-emerald-500 rounded-xl cursor-pointer text-slate-500 text-[11px] gap-1 hover:bg-emerald-50/30">
                      <Camera className="w-4 h-4 text-emerald-600" />
                      <span>+ After</span>
                      <input
                        type="file"
                        accept="image/*"
                        capture="environment"
                        className="hidden"
                        onChange={(e) => { takeShelfPhoto('after', e.target.files?.[0]); e.target.value = ''; }}
                      />
                    </label>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between px-5 py-3.5 border-t border-slate-200 bg-slate-50">
                <button
                  type="button"
                  onClick={closeShelfPhotos}
                  className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-200"
                >
                  Close
                </button>
                <button
                  type="button"
                  onClick={handleSaveShelfPhotos}
                  disabled={shelfUploading > 0}
                  className="btn btn-primary disabled:opacity-60"
                >
                  {shelfUploading > 0 ? <><Loader2 className="animate-spin" />Uploading photos…</> : 'Save shelf photos'}
                </button>
              </div>
            </div>
          </div></Portal>
        )}

        {/* Admin One-Time Beat Override Modal (Section 7) */}
        {showOverrideModal && (
          <Portal><div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs">
            <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl space-y-4">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div className="flex items-center gap-2">
                  <Lightbulb className="w-5 h-5 text-blue-600" />
                  <h2 className="font-bold text-slate-900 text-base">Add one-time beat stop</h2>
                </div>
                <button
                  onClick={() => setShowOverrideModal(false)}
                  className="rounded-lg p-1 text-slate-500 hover:bg-slate-100"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <form onSubmit={handleSaveOverride} className="space-y-3.5 text-xs">
                <div>
                  <label htmlFor="beat-plan-assign-to-officer" className="block font-bold text-slate-700 mb-1">Assign to officer</label>
                  <select id="beat-plan-assign-to-officer"
                    value={overrideOfficerId}
                    onChange={(e) => setOverrideOfficerId(e.target.value)}
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-medium"
                  >
                    {fieldStaff.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.fullName}{u.territory ? ` (${u.territory})` : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">Target store</label>
                  <select aria-label="Target store"
                    value={overrideStoreId}
                    onChange={(e) => setOverrideStoreId(e.target.value)}
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-medium"
                  >
                    {allStores.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.storeType === 'BRANCH' ? `   ↳ ${s.name} — outlet of ${s.chainName}` : s.name}{s.address ? ` (${s.address})` : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">Stop priority</label>
                  <select aria-label="Stop priority"
                    value={overridePriority}
                    onChange={(e) => setOverridePriority(e.target.value as any)}
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-medium"
                  >
                    <option value="HIGH">High (visit today)</option>
                    <option value="MEDIUM">Medium</option>
                    <option value="ROUTINE">Routine</option>
                  </select>
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">Manager note / instructions</label>
                  <input aria-label="Manager note / instructions"
                    type="text"
                    value={overrideNote}
                    onChange={(e) => setOverrideNote(e.target.value)}
                    placeholder="e.g. New Hair Serum launch pitch, collect overdue cheque…"
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl"
                  />
                </div>

                <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setShowOverrideModal(false)}
                    className="px-4 py-2.5 rounded-xl border border-slate-200 text-slate-600 font-semibold"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="btn btn-primary"
                  >
                    Add to today&apos;s beat
                  </button>
                </div>
              </form>
            </div>
          </div></Portal>
        )}

        {/* Manager Create & Assign Beat Route Modal */}
        {showAssignRouteModal && (
          <Portal><div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs">
            <div className="w-full max-w-xl max-h-[90vh] flex flex-col rounded-2xl bg-white shadow-2xl overflow-hidden">
              <div className="flex items-center justify-between border-b border-slate-100 p-5 bg-slate-50/50">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-blue-100 text-blue-600 flex items-center justify-center">
                    <Navigation className="w-5 h-5" />
                  </div>
                  <div>
                    <h2 className="font-bold text-slate-900 text-base">Create &amp; assign beat route</h2>
                    <p className="text-xs text-slate-500">Assign targeted store visits and priorities to sales officers</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowAssignRouteModal(false)}
                  className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <form onSubmit={handleAssignBeatRoute} className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label htmlFor="beat-plan-assign-to-sales-staff" className="block font-bold text-slate-700 mb-1">Assign to sales staff</label>
                    <select id="beat-plan-assign-to-sales-staff"
                      value={routeOfficerId}
                      onChange={(e) => setRouteOfficerId(e.target.value)}
                      className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-medium focus:ring-2 focus:ring-blue-500"
                    >
                      {fieldStaff.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.fullName}{u.territory ? ` (${u.territory})` : ''}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Beat route date</label>
                    <input aria-label="Beat route date"
                      type="date"
                      value={routeDate}
                      onChange={(e) => setRouteDate(e.target.value)}
                      className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-medium focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Route priority</label>
                    <select aria-label="Route priority"
                      value={routePriority}
                      onChange={(e) => setRoutePriority(e.target.value as any)}
                      className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-medium"
                    >
                      <option value="HIGH">High</option>
                      <option value="MEDIUM">Medium</option>
                      <option value="ROUTINE">Routine</option>
                    </select>
                  </div>

                  <div>
                    <label htmlFor="beat-plan-manager-directives-note-opti" className="block font-bold text-slate-700 mb-1">Manager directives / note (optional)</label>
                    <input id="beat-plan-manager-directives-note-opti"
                      type="text"
                      value={routeNotes}
                      onChange={(e) => setRouteNotes(e.target.value)}
                      placeholder="e.g. Focus on stocking new summer SKUs…"
                      className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl"
                    />
                  </div>
                </div>

                {/* Retail Store Multi-Selection */}
                <div className="pt-2 border-t border-slate-100">
                  <div className="flex items-center justify-between mb-2">
                    <label className="font-bold text-slate-800">
                      Select Retail Outlets ({selectedStoreIds.size} selected)
                    </label>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          const next = new Set(selectedStoreIds);
                          filteredStoresForRoute.forEach((s) => next.add(s.id));
                          setSelectedStoreIds(next);
                        }}
                        className="text-[11px] font-bold text-blue-600 hover:underline"
                      >
                        Select all filtered
                      </button>
                      <span className="text-slate-300">•</span>
                      <button
                        type="button"
                        onClick={() => setSelectedStoreIds(new Set())}
                        className="text-[11px] font-bold text-slate-500 hover:underline"
                      >
                        Clear all
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mb-2.5">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-3" />
                      <input
                        type="text"
                        value={storeSearchTerm}
                        onChange={(e) => setStoreSearchTerm(e.target.value)}
                        placeholder="Search outlet by name or street…"
                        className="w-full pl-8 pr-2.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs"
                      />
                    </div>
                    {availableAreas.length > 0 && (
                      <select
                        value={storeAreaFilter}
                        onChange={(e) => setStoreAreaFilter(e.target.value)}
                        className="w-full p-2 bg-slate-50 border border-slate-200 rounded-xl text-xs"
                      >
                        <option value="ALL">All areas / zones</option>
                        {availableAreas.map((area) => (
                          <option key={area} value={area}>
                            {area}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>

                  <div className="border border-slate-200 rounded-xl max-h-52 overflow-y-auto divide-y divide-slate-100 bg-white">
                    {filteredStoresForRoute.length === 0 ? (
                      <div className="p-6 text-center text-slate-500">
                        No stores found matching your search.
                      </div>
                    ) : (
                      filteredStoresForRoute.map((store) => {
                        const isChecked = selectedStoreIds.has(store.id);
                        const heldBy = heldByOthers.get(store.id);
                        return (
                          <label
                            key={store.id}
                            className={`flex items-start gap-3 p-2.5 hover:bg-slate-50 cursor-pointer transition ${
                              heldBy ? 'bg-amber-50 border-l-4 border-amber-400' : isChecked ? 'bg-blue-50/50' : ''
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={(e) => {
                                const next = new Set(selectedStoreIds);
                                if (e.target.checked) {
                                  next.add(store.id);
                                } else {
                                  next.delete(store.id);
                                }
                                setSelectedStoreIds(next);
                              }}
                              className="mt-0.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                            />
                            <div className="flex-1 min-w-0">
                              <p className="font-bold text-slate-900 truncate">{store.name}</p>
                              <p className="text-[11px] text-slate-500 truncate">
                                {store.address} {store.area ? `• ${store.area}` : ''}
                              </p>
                              {heldBy && (
                                <p className="mt-0.5 text-[11px] font-semibold text-amber-800">
                                  Already with {heldBy.map((holder, i) => `${i ? ', ' : ''}${holder.officerName}${holder.days.length ? ` (${holder.days.map((day) => WEEKDAY_SHORT[day]).join(', ')})` : ''}`).join('')}
                                </p>
                              )}
                            </div>
                            <span className="text-[11px] font-semibold text-slate-500 px-1.5 py-0.5 bg-slate-100 rounded-md">
                              {store.storeType === 'BRANCH' ? `Outlet · ${store.chainName}` : (store.storeType || 'STORE')}
                            </span>
                          </label>
                        );
                      })
                    )}
                  </div>
                </div>

                {selectedHeld > 0 && (
                  <p role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-2.5 text-[11px] font-medium text-amber-900">
                    {selectedHeld} of the selected {selectedHeld === 1 ? 'store is' : 'stores are'} already on another rider’s route that day. When you assign, you will choose to give {selectedHeld === 1 ? 'it' : 'them'} to both riders or move {selectedHeld === 1 ? 'it' : 'them'} to {db.getUsers().find((u) => u.id === routeOfficerId)?.fullName || 'this rider'}.
                  </p>
                )}
                <div className="flex items-center justify-between pt-3 border-t border-slate-100">
                  <span className="text-xs font-semibold text-slate-500">
                    {selectedStoreIds.size} outlet{selectedStoreIds.size === 1 ? '' : 's'} staged
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setShowAssignRouteModal(false)}
                      className="px-4 py-2.5 rounded-xl border border-slate-200 text-slate-600 font-semibold"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={selectedStoreIds.size === 0}
                      className="btn btn-primary disabled:opacity-50"
                    >
                      Assign beat plan
                    </button>
                  </div>
                </div>
              </form>
            </div>
          </div></Portal>
        )}

        {/* Staff Leave & Relief Coverage Reassignment Modal */}
        {showLeaveModal && (
          <Portal><div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs">
            <div className="w-full max-w-lg rounded-2xl bg-white shadow-2xl overflow-hidden">
              <div className="flex items-center justify-between border-b border-slate-100 p-5 bg-amber-50/50">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center">
                    <UserCheck className="w-5 h-5" />
                  </div>
                  <div>
                    <h2 className="font-bold text-slate-900 text-base">Staff leave &amp; relief coverage</h2>
                    <p className="text-xs text-slate-500">Reassign pending beat stops &amp; tasks to covering sales staff</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowLeaveModal(false)}
                  className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <form onSubmit={handleConfirmLeaveReassign} className="p-5 space-y-4 text-xs">
                <div>
                  <label htmlFor="beat-plan-staff-officer-taking-leave" className="block font-bold text-slate-700 mb-1">Staff officer taking leave</label>
                  <select id="beat-plan-staff-officer-taking-leave"
                    value={leaveFromOfficerId}
                    onChange={(e) => setLeaveFromOfficerId(e.target.value)}
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-medium focus:ring-2 focus:ring-blue-500"
                  >
                    {fieldStaff.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.fullName}{u.territory ? ` (${u.territory})` : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Leave start date</label>
                    <input aria-label="Leave start date"
                      type="date"
                      value={leaveStartDate}
                      onChange={(e) => setLeaveStartDate(e.target.value)}
                      className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-medium"
                    />
                  </div>

                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Leave end date</label>
                    <input aria-label="Leave end date"
                      type="date"
                      value={leaveEndDate}
                      onChange={(e) => setLeaveEndDate(e.target.value)}
                      className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-medium"
                    />
                  </div>
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">Reason for Leave</label>
                  <select aria-label="Reason for Leave"
                    value={leaveReason}
                    onChange={(e) => setLeaveReason(e.target.value)}
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-medium"
                  >
                    <option value="Sick Leave">Sick leave</option>
                    <option value="Emergency Leave">Emergency leave</option>
                    <option value="Annual Leave">Annual leave</option>
                    <option value="Casual Leave">Casual leave</option>
                    <option value="Festival / Holiday Leave">Festival / holiday leave</option>
                    <option value="Official Off-Duty / Travel">Official off-duty / travel</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="beat-plan-select-covering-reliever-sal" className="block font-bold text-slate-700 mb-1">
                    Select covering / reliever sales staff
                  </label>
                  <select id="beat-plan-select-covering-reliever-sal"
                    value={leaveToOfficerId}
                    onChange={(e) => setLeaveToOfficerId(e.target.value)}
                    className="w-full p-2.5 bg-amber-50/50 border border-amber-300 rounded-xl font-bold text-slate-800 focus:ring-2 focus:ring-amber-500"
                    required
                  >
                    <option value="">Nobody covers (pause their stops)</option>
                    {fieldStaff
                      .filter((u) => u.id !== leaveFromOfficerId)
                      .map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.fullName} ({u.territory || u.role})
                        </option>
                      ))}
                  </select>
                  <p className="text-[11px] text-slate-500 mt-1">
                    The chosen reliever will immediately take ownership of all pending beat routes and to-do items.
                  </p>
                </div>

                {/* Live Preview Box */}
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between text-xs">
                  <div>
                    <span className="font-bold text-slate-700 block">Pending assignments impacted:</span>
                    <span className="text-slate-500 text-[11px]">
                      {beatItems.filter((b) => b.officerId === leaveFromOfficerId && b.status === 'PENDING').length} store stops •{' '}
                      {db.getTasks().filter((t) => t.assignedTo === leaveFromOfficerId && t.status !== 'COMPLETED').length} active tasks
                    </span>
                  </div>
                  <span className="px-2.5 py-1 bg-amber-100 text-amber-800 font-bold rounded-lg text-[11px]">
                    Auto-reassigned
                  </span>
                </div>

                <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setShowLeaveModal(false)}
                    className="px-4 py-2.5 rounded-xl border border-slate-200 text-slate-600 font-semibold"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-5 py-2.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold shadow-xs transition"
                  >
                    Confirm leave &amp; reassign
                  </button>
                </div>
              </form>
            </div>
          </div></Portal>
        )}

        <EndOfDayModal
          isOpen={showEndDayModal}
          beatItems={myBeatItems}
          skipReasons={skipReasons}
          onSkipReasonChange={(storeId, reason) =>
            setSkipReasons((prev) => ({ ...prev, [storeId]: reason }))
          }
          onConfirmEndDay={handleEndMyDay}
          onClose={() => setShowEndDayModal(false)}
          dailySummary={dailySummary}
          showSummaryModal={showSummaryModal}
          onCloseSummaryModal={() => setShowSummaryModal(false)}
        />
      </div>
    </PageGuard>
  );
}
