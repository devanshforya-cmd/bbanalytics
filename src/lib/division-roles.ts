/**
 * The built-in roles behind "D2C Super Admin" and "B2B Super Admin": full access to every page of
 * that division plus the shared areas, generated from the page catalog so new pages are picked up.
 * They are ordinary roles in storage, but managed here, not under Roles.
 */
import { PAGES, type AreaKey, type PageKey, type SensitiveKey } from './access-catalog';
import { DIVISION_ROLE_IDS, DIVISION_ROLE_NAMES } from './admin-level';
import { normalizePagePermission, normalizeSensitive, type AccessMap } from './roles';

type Division = 'D2C' | 'B2B';

const DIVISION_AREAS: Record<Division, AreaKey[]> = {
  D2C: ['online', 'reviews', 'customers', 'marketing'],
  B2B: ['offline'],
};
const SHARED_AREAS: AreaKey[] = ['overview', 'operations'];
/** Settings pages by who they are for. Anything not listed (Google connection, data repairs, shared links) stays with the full Super Admin. */
const SETTINGS_FOR: Partial<Record<PageKey, Division | 'BOTH'>> = {
  'p.settings_brands': 'BOTH', 'p.settings_lists': 'BOTH', 'p.settings_alerts': 'BOTH', 'p.settings_holidays': 'BOTH',
  'p.settings_task_templates': 'BOTH', 'p.settings_import': 'BOTH',
  'p.settings_channels': 'D2C', 'p.settings_follow_ups': 'D2C',
  'p.settings_promotions': 'B2B', 'p.settings_beats': 'B2B',
};
const SENSITIVE_FOR: Record<Division, SensitiveKey[]> = {
  D2C: ['s.money', 's.customers', 's.influencers', 's.download'],
  B2B: ['s.money', 's.customers', 's.download'],
};
const COLORS: Record<Division, string> = { D2C: '#1470b0', B2B: '#a15500' };
const DESCRIPTIONS: Record<Division, string> = {
  D2C: 'Runs everything in online orders, reviews, customers and marketing, plus the shared pages. Does not manage staff, roles or teams.',
  B2B: 'Runs everything in offline (field) sales, plus the shared pages. Does not manage staff, roles or teams.',
};

export function isReservedRoleId(id: unknown): boolean {
  return id === DIVISION_ROLE_IDS.D2C || id === DIVISION_ROLE_IDS.B2B;
}

export function divisionRole(division: Division): { id: string; name: string; description: string; color: string; permissions: AccessMap } {
  const permissions: AccessMap = {};
  for (const def of PAGES) {
    const settingsFor = SETTINGS_FOR[def.key];
    const included = def.area === 'settings' ? settingsFor === 'BOTH' || settingsFor === division : [...SHARED_AREAS, ...DIVISION_AREAS[division]].includes(def.area);
    if (!included) continue;
    permissions[def.key] = normalizePagePermission(def.key, { access: 'FULL', scope: def.scoped ? 'ALL' : null, actions: def.actions });
  }
  for (const key of SENSITIVE_FOR[division]) permissions[key] = normalizeSensitive({ access: 'VIEW_ONLY' });
  return { id: DIVISION_ROLE_IDS[division], name: DIVISION_ROLE_NAMES[division], description: DESCRIPTIONS[division], color: COLORS[division], permissions };
}
