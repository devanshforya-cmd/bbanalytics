/**
 * Who does what, from what each person can do rather than their job title. Accounts made with roles
 * are saved as "Staff" whatever the role is, so the title cannot say who works in the field.
 */
import { getScope, hasAccess, isSuperAdmin } from './permissions';
import type { User } from './types';

/**
 * A field officer: works stores on beat routes. Anyone who can use beat plans for their own (or
 * their team's) stores, plus older "Sales officer" accounts. Admins and people who only plan
 * everyone's routes are planners, not officers. The server works this out (it sees everyone's
 * access) and sends it as `fieldOfficer`.
 */
export function isFieldOfficer(user: Partial<User> | null | undefined): boolean {
  if (!user || user.active === false) return false;
  if (typeof user.fieldOfficer === 'boolean') return user.fieldOfficer;
  if (user.role === 'SALES_OFFICER') return true;
  if (isSuperAdmin(user as User)) return false;
  return hasAccess(user as User, 'beat_plans') && getScope(user as User, 'beat_plans') !== 'ALL';
}

/** What to call someone: their own job title, else their role's name. */
export function roleLabel(user: Partial<User> | null | undefined): string {
  if (!user) return '';
  if (user.jobTitle) return user.jobTitle;
  const role = (user.customPermissions as any)?._role?.name;
  if (role) return role;
  if (isSuperAdmin(user as User)) return 'Super admin';
  return ({ SALES_OFFICER: 'Sales officer', BRAND_MANAGER: 'Brand manager', OFFICE_STAFF: 'Office staff', STAFF: 'Staff', VIEWER: 'Viewer', ADMIN: 'Admin' } as Record<string, string>)[user.role || ''] || 'Staff';
}

/**
 * People a job can be given to: everyone who works from the beat plan, field officers and sales staff
 * whose own access is set to "all" (so they count as route planners) alike. Limited to the people the
 * person giving the job can see, when `visible` is given (null or undefined means everyone).
 */
export function jobAssignees<T extends Parameters<typeof isFieldOfficer>[0] & { id: string; fullName: string }>(users: T[], visible?: Set<string> | null): T[] {
  return deliveryRiders(users).filter((user) => !visible || visible.has(user.id));
}

/** People a delivery can be given to: field staff and anyone who works from the beat plan. */
export function deliveryRiders<T extends Parameters<typeof isFieldOfficer>[0] & { id: string; fullName: string }>(users: T[]): T[] {
  return users.filter((user) => user && user.active !== false && !isSuperAdmin(user) && (isFieldOfficer(user) || hasAccess(user, 'beat_plans')))
    .sort((a, b) => a.fullName.localeCompare(b.fullName));
}
