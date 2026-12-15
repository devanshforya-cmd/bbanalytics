/**
 * The Brand Bucket Field Android app wraps this website and adds one thing a browser cannot do:
 * keep reporting the phone's position with the screen off. This file is the website's side of it:
 * recognising the app, handing it the private tracking key and the working schedule, and reading
 * back its state. Everything here is a no-op in an ordinary browser.
 */
import { useSyncExternalStore } from 'react';
import type { WorkHours } from './work-hours';

/** The app people install on Android. The file is served from /public/app. */
export const ANDROID_APP = { url: '/app/brandbucket-field.apk', version: '1.0.0', sizeLabel: 'about 5 MB' } as const;

export interface NativeStatus {
  native: true;
  sdk: number;
  appVersion: string;
  paired: boolean;
  userId: string;
  /** When the private key was made on this phone (ms). */
  pairedAt: number;
  authFailed: boolean;
  /** The schedule says this person's position should be shared at some time. */
  enabled: boolean;
  /** Right now is inside a sharing period. */
  trackingNow: boolean;
  serviceRunning: boolean;
  locationGranted: boolean;
  /** "Allow all the time". */
  backgroundGranted: boolean;
  notificationsGranted: boolean;
  /** No battery limits for the app: what keeps the phone from stopping it. */
  batteryUnrestricted: boolean;
  playServices: boolean;
  /** Positions saved on the phone, not yet sent. */
  queued: number;
  lastFixAt: number;
  lastAccuracyM: number;
  lastUploadAt: number;
  lastError: string;
  mockDropped: number;
}

/** What the phone is told: the same rules the website's own tracker follows. */
export interface NativeSchedule {
  enabled: boolean;
  /** Share around the clock until switched off ("on duty now"). */
  manual: boolean;
  /** Share automatically during working hours. */
  auto: boolean;
  start: string;
  end: string;
  offDays: number[];
  /** Holidays and leave days (AD, Nepal date) in the coming weeks. */
  offDates: string[];
  /** The Nepal date on which the person ended their day early. */
  pausedDate: string;
}

const PLUGIN = 'BBTracker';
/** How far ahead holidays and leave are sent; the app re-checks every time it is opened. */
const LOOKAHEAD_DAYS = 60;

interface CapacitorBridge {
  isNativePlatform?: () => boolean;
  PluginHeaders?: Array<{ name: string }>;
  nativePromise?: (plugin: string, method: string, options?: unknown) => Promise<unknown>;
}
const bridge = (): CapacitorBridge | undefined => (typeof window === 'undefined' ? undefined : (window as unknown as { Capacitor?: CapacitorBridge }).Capacitor);

/** True only inside the Android app, where the tracking plugin is present. */
export function nativeTrackerAvailable(): boolean {
  const cap = bridge();
  return Boolean(cap?.isNativePlatform?.() && typeof cap.nativePromise === 'function' && cap.PluginHeaders?.some((plugin) => plugin.name === PLUGIN));
}

async function call<T>(method: string, options?: unknown): Promise<T> {
  const cap = bridge();
  if (!nativeTrackerAvailable() || !cap?.nativePromise) throw new Error('Not running inside the Brand Bucket Field app.');
  return await cap.nativePromise(PLUGIN, method, options) as T;
}

export const nativeTracker = {
  status: () => call<NativeStatus>('status'),
  configure: (settings: { baseUrl: string; userId: string; token: string }) => call<NativeStatus>('configure', settings),
  setSchedule: (schedule: NativeSchedule) => call<NativeStatus>('setSchedule', schedule),
  reset: () => call<NativeStatus>('reset'),
  requestPermissions: () => call<NativeStatus>('requestPermissions'),
  requestBatteryExemption: () => call<NativeStatus>('requestBatteryExemption'),
  openSettings: () => call<void>('openSettings'),
  saveFile: (file: { name: string; mime: string; base64: string }) => call<{ saved: boolean; shared?: boolean }>('saveFile', file),
  shareFile: (file: { name: string; mime: string; base64: string; title?: string }) => call<void>('shareFile', file),
  printPage: () => call<void>('printPage'),
};

// ---- the schedule ------------------------------------------------------------------------

const DAY_MS = 86400000;
const addDays = (dateAd: string, days: number) => new Date(Date.parse(`${dateAd}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

export interface ScheduleInput {
  /** This person's job includes field tracking at all. */
  allowed: boolean;
  /** A field officer: sharing is automatic inside working hours. */
  fieldOfficer: boolean;
  hours: WorkHours;
  /** Public holidays (AD). */
  holidayDates: Iterable<string>;
  /** This person's leave periods (AD, inclusive). */
  leaves: Array<{ fromAd: string; toAd: string }>;
  /** They switched sharing on by hand and are on duty. */
  manualOn: boolean;
  /** The Nepal date on which they ended their day early, if any. */
  dayEndedOn: string | null;
  /** Today's Nepal date (AD). */
  todayAd: string;
}

export function buildNativeSchedule(input: ScheduleInput): NativeSchedule {
  const auto = input.allowed && input.fieldOfficer && input.hours.autoTracking;
  const manual = input.allowed && input.manualOn;
  const offDates = new Set<string>();
  const last = addDays(input.todayAd, LOOKAHEAD_DAYS);
  if (input.hours.holidaysOff) for (const date of input.holidayDates) if (date >= input.todayAd && date <= last) offDates.add(date);
  for (const leave of input.leaves) {
    for (let date = leave.fromAd < input.todayAd ? input.todayAd : leave.fromAd; date <= leave.toAd && date <= last; date = addDays(date, 1)) offDates.add(date);
  }
  return {
    enabled: auto || manual,
    manual,
    auto,
    start: input.hours.start,
    end: input.hours.end,
    offDays: [...input.hours.offDays].sort(),
    offDates: [...offDates].sort(),
    pausedDate: input.dayEndedOn === input.todayAd ? input.todayAd : '',
  };
}

/** The key made on the website is replaced after this long, well before the server's 90-day expiry. */
export const KEY_RENEW_AFTER_MS = 60 * DAY_MS;

/** Does the phone need a (new) private key? */
export function needsPairing(status: Pick<NativeStatus, 'paired' | 'userId' | 'authFailed' | 'pairedAt'>, userId: string, now = Date.now()): boolean {
  return !status.paired || status.userId !== userId || status.authFailed || now - status.pairedAt > KEY_RENEW_AFTER_MS;
}

/** What still stops tracking from surviving a locked phone, in plain words (empty when all is well). */
export function trackingProblems(status: NativeStatus): string[] {
  const problems: string[] = [];
  if (!status.locationGranted) problems.push('Location is not allowed.');
  else if (!status.backgroundGranted) problems.push('Location is only allowed while the app is open. It must be "all the time".');
  if (!status.batteryUnrestricted) problems.push('Battery limits are on, so the phone may stop tracking in a pocket.');
  if (!status.notificationsGranted) problems.push('Notifications are off. Tracking still works, but its small status icon is hidden.');
  if (status.authFailed) problems.push('This phone is no longer connected to your account.');
  return problems;
}

let pairing: Promise<NativeStatus> | null = null;

/**
 * Make the private key through the signed-in session, and give it to the app. Only one at a time:
 * each new key replaces the last on the server, so two overlapping requests could leave the phone
 * holding the one the server has already thrown away.
 */
export function pairNativeTracker(userId: string): Promise<NativeStatus> {
  if (pairing) return pairing;
  pairing = (async () => {
    const response = await fetch('/api/gps/devices', { method: 'POST', credentials: 'same-origin', headers: { 'X-Workspace-User': userId } });
    const result = await response.json().catch(() => null);
    if (!response.ok || !result?.owntracks?.password) throw new Error(result?.error || 'Tracking could not be connected.');
    return nativeTracker.configure({ baseUrl: new URL(result.owntracks.url).origin, userId: result.owntracks.username, token: result.owntracks.password });
  })().finally(() => { pairing = null; });
  return pairing;
}

// ---- shared state for the screens that show it ----------------------------------------------

interface NativeState { available: boolean; status: NativeStatus | null; error: string }
const listeners = new Set<() => void>();
const SERVER_STATE: NativeState = { available: false, status: null, error: '' };
let state: NativeState = SERVER_STATE;

function publish(next: Partial<NativeState>) {
  const merged = { ...state, ...next };
  if (merged.available === state.available && merged.status === state.status && merged.error === state.error) return;
  state = merged;
  listeners.forEach((listener) => listener());
}

/** Reads the app's state and shares it with every screen that shows it. */
export async function refreshNativeTracker(): Promise<NativeStatus | null> {
  if (!nativeTrackerAvailable()) { publish({ available: false, status: null }); return null; }
  try {
    const status = await nativeTracker.status();
    publish({ available: true, status, error: '' });
    return status;
  } catch (error) {
    publish({ available: true, error: error instanceof Error ? error.message : 'The app could not be reached.' });
    return null;
  }
}

/** Runs one of the app's actions, then re-reads its state. */
export async function runNativeAction(action: () => Promise<NativeStatus | void>): Promise<void> {
  try { await action(); publish({ error: '' }); } catch (error) { publish({ error: error instanceof Error ? error.message : 'That did not work.' }); }
  await refreshNativeTracker();
}

export function reportNativeError(message: string) { publish({ error: message }); }

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export function useNativeTracker(): NativeState {
  return useSyncExternalStore(subscribe, () => {
    // The first client read decides whether this is the app; before that the server view (not the app) is used.
    if (!state.available && nativeTrackerAvailable()) state = { ...state, available: true };
    return state;
  }, () => SERVER_STATE);
}

/** Sign-out: the phone forgets the key and anything not yet sent, and stops. Never throws. */
export async function resetNativeTracker(): Promise<void> {
  try { if (nativeTrackerAvailable()) await nativeTracker.reset(); } catch { /* the website's sign-out must still finish */ }
}
