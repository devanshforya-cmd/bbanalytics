/**
 * Administrator levels.
 *  - Super Admin: everything, both divisions (the account's "Super Admin" switch).
 *  - D2C Super Admin / B2B Super Admin: full access to that division's pages (plus the shared ones),
 *    set up as an ordinary role so what they can open is visible and editable under Roles.
 *    They do not manage staff, roles or teams: only a full Super Admin does.
 * D2C = online orders, reviews and returns, customers, marketing. B2B = offline (field) sales.
 */
export type AdminDivision = 'ALL' | 'D2C' | 'B2B';

export const DIVISION_ROLE_IDS: Record<'D2C' | 'B2B', string> = {
  D2C: 'role_division_d2c',
  B2B: 'role_division_b2b',
};
export const DIVISION_ROLE_NAMES: Record<'D2C' | 'B2B', string> = {
  D2C: 'D2C Super Admin',
  B2B: 'B2B Super Admin',
};
export const DIVISION_LABEL: Record<AdminDivision, string> = { ALL: 'Everything', D2C: 'D2C', B2B: 'B2B' };

type AdminLike = {
  is_super_admin?: boolean | null; isSuperAdmin?: boolean | null; role?: string | null; active?: boolean; is_active?: boolean | null;
  customPermissions?: { _role?: { id?: string } | null } | null; custom_permissions?: { _role?: { id?: string } | null } | null;
};

/** Which part of the business this account administers, or null for an ordinary account. */
export function adminDivisionOf(user: AdminLike | null | undefined): AdminDivision | null {
  if (!user) return null;
  if (user.is_super_admin || user.isSuperAdmin) return 'ALL';
  const roleId = (user.customPermissions || user.custom_permissions)?._role?.id;
  if (roleId === DIVISION_ROLE_IDS.D2C) return 'D2C';
  if (roleId === DIVISION_ROLE_IDS.B2B) return 'B2B';
  return null;
}

export function isAdminAccount(user: AdminLike | null | undefined): boolean {
  return adminDivisionOf(user) !== null;
}

export type AdminLevel = 'NONE' | AdminDivision;
export const ADMIN_LEVEL_LABEL: Record<AdminLevel, string> = { NONE: 'Regular account', ALL: 'Super Admin', D2C: 'D2C Super Admin', B2B: 'B2B Super Admin' };
