'use client';

import NextLink from 'next/link';
import { useSyncExternalStore, type ComponentProps } from 'react';
import { db } from '@/lib/db/db-service';
import { pageForPath } from '@/lib/access-catalog';
import { hasAccess } from '@/lib/permissions';

/**
 * A drop-in replacement for next/link for links that can point at another page.
 *
 * When the signed-in person's role does not include the page the link opens, nothing is
 * clickable: the text stays (a store name is still a store name) but it is plain text, with no
 * underline, no hover colour and no "no access" message. A link drawn as a button or chip is
 * not drawn at all. Addresses outside the staff pages
 * (the public site, external links, "#" anchors) always stay links.
 */
type LinkProps = ComponentProps<typeof NextLink>;

function targetPath(href: LinkProps['href']): string | null {
  const raw = typeof href === 'string' ? href : href.pathname || '';
  if (!raw.startsWith('/') || raw.startsWith('//')) return null;
  return raw.split(/[?#]/)[0] || null;
}

/** True when the person may open the page that owns this path; unknown paths count as open. */
export function canOpenPath(href: LinkProps['href']): boolean {
  const path = targetPath(href);
  if (!path) return true;
  const user = db.getCurrentUser();
  if (!user) return true;
  const page = pageForPath(path);
  if (!page) return true;
  return hasAccess(user, page.key);
}

function subscribe(onChange: () => void) {
  window.addEventListener('bb-db-updated', onChange);
  return () => window.removeEventListener('bb-db-updated', onChange);
}

export default function AccessLink({ href, children, className, title, prefetch, replace, scroll, onClick, target, rel, ...rest }: LinkProps) {
  // The server and the first paint always draw the link; the check runs once the page is live.
  const allowed = useSyncExternalStore(subscribe, () => canOpenPath(href), () => true);
  if (allowed) return <NextLink href={href} className={className} title={title} prefetch={prefetch} replace={replace} scroll={scroll} onClick={onClick} target={target} rel={rel} {...rest}>{children}</NextLink>;
  // A link drawn as a button or a chip has no text-only form, so it is simply not drawn.
  if (className && /(^|\s)(btn|border|bg-[a-z]+-\d+)(\s|-|$)/.test(className)) return null;
  const aria = rest['aria-label' as keyof typeof rest] as string | undefined;
  return <span className={stripLinkLook(className)} title={title} aria-label={aria}>{children}</span>;
}

/** Keeps layout classes, drops the colours and effects that say "you can click this". */
function stripLinkLook(className?: string): string | undefined {
  if (!className) return className;
  return className
    .split(/\s+/)
    .filter((name) => name && !/^(hover:|focus:|group-hover:|underline|decoration-|cursor-pointer)/.test(name))
    .filter((name) => !/^(text-(blue|indigo|violet|purple)-\d+)$/.test(name))
    .join(' ');
}
