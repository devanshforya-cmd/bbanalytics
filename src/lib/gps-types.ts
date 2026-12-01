/** Shapes shared by the GPS API routes and the pages that read them. */
import type { DayAnalysis, DaySummary, PlaceKind } from './gps-analysis';
import type { OfficeLocation } from './types';

export interface NowState { kind: 'AT_STOP' | 'MOVING' | 'NO_SIGNAL' | 'NONE'; placeName?: string; placeKind?: PlaceKind | null; sinceAt?: string; seconds?: number }

export interface LiveStaff {
  officerId: string; officerName: string; dutyStatus: string;
  /** Last reported position; null if this person has not reported at all. */
  position: { lat: number; lng: number; at: string; accuracyM: number | null; speedKmh: number | null; battery: number | null; source: string | null } | null;
  /** Today's numbers from the trail (Nepal day); null if nothing was reported today. */
  today: DaySummary | null;
  now: NowState;
}

export interface BeatVisit {
  id: string; storeName: string; entityId: string; status: string;
  checkedInAt: string | null; checkedOutAt: string | null;
  lat: number | null; lng: number | null; checkInDistanceM: number | null;
}

export interface DayReport {
  officerId: string; officerName: string; day: string;
  analysis: DayAnalysis; now: NowState; beats: BeatVisit[]; office: OfficeLocation | null;
}
