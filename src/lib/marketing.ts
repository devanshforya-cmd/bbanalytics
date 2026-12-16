import type { CollaborationType, ContentPlatformLink, Influencer, InfluencerContent, InfluencerContentType, InfluencerNiche, MarketingSend } from './types';

/** Pure helpers for the marketing module, shared by screens, the server and tests. */

export const DEFAULT_REACH_OUT_PLATFORMS = ['Instagram DM', 'WhatsApp', 'Email', 'Phone call', 'Agency'];
export const DEFAULT_CONTENT_PLATFORMS = ['Instagram', 'TikTok', 'YouTube', 'Facebook'];
export const DEFAULT_FAILURE_REASONS = ['Call not received', 'Address not found', 'Customer refused', 'Customer unavailable', 'Area not serviceable', 'Other'];

/** Stable ID from a name, so creating the same name twice cannot produce two records. */
export function lookupId(prefix: string, name: string): string {
  const slug = name.trim().toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  return `${prefix}_${slug || 'item'}`;
}

export function sameName(a: unknown, b: unknown): boolean {
  return String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();
}

/** Older content had one URL. Read every piece as one piece with a list of links. */
export function contentLinks(content: InfluencerContent): ContentPlatformLink[] {
  if (Array.isArray(content.links) && content.links.length) return content.links;
  return content.url ? [{ platform: content.platform || 'Other', url: content.url }] : [];
}

export function contentBrandCodes(content: InfluencerContent): string[] {
  if (Array.isArray(content.brandCodes) && content.brandCodes.length) return content.brandCodes;
  return content.brandCode ? [content.brandCode] : [];
}

export function contentProductNames(content: InfluencerContent): string[] {
  if (Array.isArray(content.productNames) && content.productNames.length) return content.productNames;
  return content.productName ? [content.productName] : [];
}

export const CONTENT_TYPE_LABEL: Record<InfluencerContentType, string> = { REEL: 'Reel', STORY: 'Story', POST: 'Feed post', VIDEO: 'Full video', SHORT: 'Short', BLOG: 'Blog or article', OTHER: 'Other' };

/** A short name for a piece of content, such as "Reel · Instagram + TikTok", for lists and pickers. */
export function contentSummary(content: InfluencerContent): string {
  const platforms = [...new Set(contentLinks(content).map((link) => link.platform).filter(Boolean))];
  return [CONTENT_TYPE_LABEL[content.contentType] || content.contentType, platforms.join(' + ')].filter(Boolean).join(' · ');
}

export function isDriveLink(url: string): boolean {
  try { return /(^|\.)drive\.google\.com$|(^|\.)docs\.google\.com$/.test(new URL(url).hostname); } catch { return false; }
}

export function isHttpUrl(url: string): boolean {
  try { return ['http:', 'https:'].includes(new URL(url).protocol); } catch { return false; }
}

export function detectPlatform(url: string): string | null {
  const value = url.toLowerCase();
  if (value.includes('instagram.com') || value.includes('instagr.am')) return 'Instagram';
  if (value.includes('tiktok.com')) return 'TikTok';
  if (value.includes('youtube.com') || value.includes('youtu.be')) return 'YouTube';
  if (value.includes('facebook.com') || value.includes('fb.watch')) return 'Facebook';
  return null;
}

/** Content is overdue when the expected date has passed and nothing is linked to the send. */
export function sendIsOverdue(send: MarketingSend, content: InfluencerContent[], todayAd: string): boolean {
  if (send.status !== 'SENT' || !send.expectedContentDateAd) return false;
  if (content.some((piece) => piece.sendId === send.id)) return false;
  return send.expectedContentDateAd < todayAd;
}

export function sendStatusLabel(send: MarketingSend, content: InfluencerContent[], todayAd: string): 'Content received' | 'Content overdue' | 'Awaiting content' | 'Cancelled' {
  if (send.status === 'CANCELLED') return 'Cancelled';
  if (send.status === 'CONTENT_RECEIVED' || content.some((piece) => piece.sendId === send.id)) return 'Content received';
  return sendIsOverdue(send, content, todayAd) ? 'Content overdue' : 'Awaiting content';
}

export function influencerNicheNames(influencer: Influencer, niches: InfluencerNiche[]): string[] {
  if (Array.isArray(influencer.nicheIds)) {
    return influencer.nicheIds.map((id) => niches.find((niche) => niche.id === id)?.name).filter((name): name is string => !!name);
  }
  return influencer.category ? [influencer.category] : [];
}

/** Totals are derived from the saved sends, so they cannot drift from the history. */
export function influencerSendStats(influencerId: string, sends: MarketingSend[]) {
  const own = sends.filter((send) => send.influencerId === influencerId && send.status !== 'CANCELLED');
  const last = own.reduce<MarketingSend | null>((latest, send) => !latest || send.sentDateAd > latest.sentDateAd ? send : latest, null);
  return { totalSends: own.length, lastSendDate: last?.sentDateAd, lastSendDateBs: last?.sentDateBs };
}


// ---------------------------------------------------------------- PR packages and paid content

export const COLLABORATION_LABEL: Record<CollaborationType, string> = { PR: 'PR package', PAID: 'Paid content' };
export const COLLABORATION_HELP: Record<CollaborationType, string> = {
  PR: 'We sent the products and they made the content for free.',
  PAID: 'We sent the products and also paid them a fee for the content.',
};
/** The largest fee one send can carry. A typo (an extra zero or three) is caught here. */
export const MAX_CREATOR_FEE = 10_000_000;

export function isCollaborationType(value: unknown): value is CollaborationType {
  return value === 'PR' || value === 'PAID';
}

/**
 * Checks the type and fee that go together on a send. A send with no type at all is allowed (it was
 * recorded before the type existed). Returns the message to show, or null when it is fine.
 */
export function collaborationProblem(type: unknown, fee: unknown): string | null {
  if (type === undefined || type === null || type === '') return fee === undefined || fee === null || fee === 0 ? null : 'A fee can only be recorded together with Paid content.';
  if (!isCollaborationType(type)) return 'Choose PR package or Paid content.';
  if (type === 'PR') return fee === undefined || fee === null || fee === 0 ? null : 'A PR package has no fee. Choose Paid content if you paid them.';
  if (typeof fee !== 'number' || !Number.isFinite(fee) || fee <= 0) return 'Enter the amount you paid, more than zero.';
  if (fee > MAX_CREATOR_FEE) return 'That amount looks too large. Check the digits.';
  return null;
}

export interface CollaborationCounts {
  pr: number;
  paid: number;
  /** Sends recorded before the type existed, so they are in neither count. */
  unmarked: number;
  lastPrDateAd?: string;
  lastPaidDateAd?: string;
  /** Total of the fees paid, in rupees. */
  paidTotal: number;
}

/** How many PR packages and paid collaborations an influencer has had. Cancelled sends do not count. */
export function collaborationCounts(sends: MarketingSend[]): CollaborationCounts {
  const counts: CollaborationCounts = { pr: 0, paid: 0, unmarked: 0, paidTotal: 0 };
  for (const send of sends) {
    if (send.status === 'CANCELLED') continue;
    if (send.collaborationType === 'PR') {
      counts.pr += 1;
      if (!counts.lastPrDateAd || send.sentDateAd > counts.lastPrDateAd) counts.lastPrDateAd = send.sentDateAd;
    } else if (send.collaborationType === 'PAID') {
      counts.paid += 1;
      counts.paidTotal += Number(send.creatorFee) || 0;
      if (!counts.lastPaidDateAd || send.sentDateAd > counts.lastPaidDateAd) counts.lastPaidDateAd = send.sentDateAd;
    } else counts.unmarked += 1;
  }
  return counts;
}

/** Any: no filter. Has: one or more. None: not even one. */
export type CountFilter = 'ANY' | 'HAS' | 'NONE';

export interface CollaborationFilter { paid: CountFilter; pr: CountFilter; unmarkedOnly?: boolean }

const passes = (filter: CountFilter, count: number) => filter === 'ANY' || (filter === 'HAS' ? count > 0 : count === 0);

/** Used by the influencer directory, for example Paid = None and PR = Has is "done PR, never paid". */
export function matchesCollaborationFilter(counts: CollaborationCounts, filter: CollaborationFilter): boolean {
  if (filter.unmarkedOnly && counts.unmarked === 0) return false;
  return passes(filter.paid, counts.paid) && passes(filter.pr, counts.pr);
}
