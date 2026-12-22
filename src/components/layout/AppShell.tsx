'use client';

import ProgressRing from '@/components/common/ProgressRing';
import React, { useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import BrandFilterBanner from './BrandFilterBanner';
import SyncConflictDialog from './SyncConflictDialog';
import Header from './Header';
import Sidebar from './Sidebar';
import MobileNav from './MobileNav';
import PWAInstallBanner from '@/components/common/PWAInstallBanner';
import { ToastContainer } from '@/components/common/Toast';
import UploadIndicator from '@/components/common/UploadIndicator';
import { ConfirmHost } from '@/components/common/confirm';
import OfflineBar from '@/components/common/OfflineBar';
import FieldGpsTracker from '@/components/common/FieldGpsTracker';
import NativeTrackerSync from '@/components/common/NativeTrackerSync';
import { confirmSessionWithServer, getSessionUser, logout } from '@/lib/auth';
import { firstAllowedPath, hasAccess, isSuperAdmin, setActivePage } from '@/lib/permissions';
import SessionEndWatcher from './SessionEndWatcher';
import { OPEN_PATHS, OPEN_PREFIXES, PAGES, pageForPath } from '@/lib/access-catalog';
import type { User } from '@/lib/types';
import { db } from '@/lib/db/db-service';

export default function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const isLoginPage = pathname === '/login';
  /** Shared links and the public about, privacy and terms pages open without signing in. */
  const isSharedPage = pathname.startsWith('/shared/') || ['/about', '/privacy', '/terms'].includes(pathname);
  const [authorized, setAuthorized] = useState<boolean | null>(null);
  /** True once the server has confirmed who is signed in and what they may open (or we are offline). */
  const [confirmed, setConfirmed] = useState(false);
  const [user, setUser] = useState<User | null>(null);

  useEffect(() => {
    if (isLoginPage || isSharedPage) { setAuthorized(true); return; }
    const sessionUser = getSessionUser();
    if (!sessionUser) { setAuthorized(false); router.replace('/login'); return; }
    if (db.getCurrentUser().id !== sessionUser.id) db.setCurrentUser(sessionUser.id);
    setUser(sessionUser);
    setAuthorized(true);
    let cancelled = false;
    void confirmSessionWithServer().then(({ user: fresh }) => {
      if (cancelled) return;
      if (!fresh) { logout(); return; }
      setUser(fresh);
      setConfirmed(true);
    });
    const onUpdate = () => {
      const latest = getSessionUser();
      // Signed out while the page was open (the nightly sign-out, or another tab): sign out fully, including this phone's tracker.
      if (!latest) { setAuthorized(false); logout(); return; }
      setUser(latest);
    };
    window.addEventListener('bb-db-updated', onUpdate);
    return () => { cancelled = true; window.removeEventListener('bb-db-updated', onUpdate); };
    // Only an account change needs a new server check; page changes reuse it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLoginPage, isSharedPage]);

  // Every page is checked here, so a page someone was not given never shows, even for a moment.
  const page = pageForPath(pathname);
  const isSettings = pathname === '/settings' || pathname.startsWith('/settings/');
  const pageAllowed = !user ? false
    : isSuperAdmin(user) || OPEN_PATHS.includes(pathname) || OPEN_PREFIXES.some((prefix) => pathname.startsWith(prefix)) ? true
    : isSettings ? PAGES.some((entry) => entry.settingsTab && hasAccess(user, entry.key))
    : page ? hasAccess(user, page.key) : true;

  useEffect(() => {
    setActivePage(null);
    if (confirmed && user && !pageAllowed && !isLoginPage && !isSharedPage) router.replace(firstAllowedPath(user));
  }, [confirmed, user, pageAllowed, pathname, router, isLoginPage, isSharedPage]);

  useEffect(() => {
    if (isLoginPage || isSharedPage) return;
    const refresh = () => {
      if (document.visibilityState === 'visible' && navigator.onLine && getSessionUser()) {
        void db.syncWithSupabase();
        if ('Notification' in window && Notification.permission === 'granted') void fetch('/api/push/flush', { method: 'POST' }).catch(() => undefined);
      }
    };
    const interval = window.setInterval(refresh, 30000);
    const onPush = (event: MessageEvent) => { if (event.data?.type === 'PUSH_RECEIVED') refresh(); };
    navigator.serviceWorker?.addEventListener('message', onPush);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => { window.clearInterval(interval); window.removeEventListener('focus', refresh); document.removeEventListener('visibilitychange', refresh); navigator.serviceWorker?.removeEventListener('message', onPush); };
  }, [isLoginPage, isSharedPage]);

  if (isLoginPage || isSharedPage) {
    return (
      <>
        {children}
        <ToastContainer />
      <ConfirmHost />
      </>
    );
  }

  if (authorized === null) {
    return (
      <div className="flex h-dvh w-full items-center justify-center bg-slate-50 text-slate-900">
        <div className="flex flex-col items-center gap-3">
          <ProgressRing estimateMs={1200} size={64} label="Opening Brand Bucket" />
        </div>
      </div>
    );
  }

  if (!authorized) {
    return (
      <div className="flex h-dvh w-full items-center justify-center bg-slate-50 text-slate-900">
        <span className="text-xs font-semibold text-slate-500">Redirecting to sign in…</span>
      </div>
    );
  }

  return (
    <div className="app-frame relative flex h-dvh w-full overflow-hidden bg-slate-50 pt-[env(safe-area-inset-top)] text-slate-900 antialiased">
      <a href="#main-content" className="skip-link">Skip to main content</a>
      <div className="app-chrome contents"><Sidebar pending={!confirmed} /></div>
      <div className="app-body relative flex min-w-0 flex-1 flex-col overflow-hidden">
        <div className="app-chrome contents"><Header /></div>
        <main id="main-content" tabIndex={-1} className="relative flex-1 overflow-y-auto focus:outline-none p-4 pb-[calc(6rem+env(safe-area-inset-bottom))] sm:p-6 sm:pb-[calc(6rem+env(safe-area-inset-bottom))] lg:p-8 lg:pb-8">
          <FieldGpsTracker />
          <NativeTrackerSync />
          {confirmed && pageAllowed && <BrandFilterBanner />}
          {confirmed && <SyncConflictDialog />}
          {confirmed && pageAllowed ? <div key={pathname} className="bb-page">{children}</div> : (
            <div role="status" aria-live="polite" className="flex h-64 items-center justify-center">
              <ProgressRing estimateMs={confirmed ? 600 : 1200} size={52} label={confirmed ? 'Opening your page' : 'Checking your access'} />
            </div>
          )}
        </main>
        <div className="app-chrome contents"><MobileNav pending={!confirmed} /></div>
      </div>
      <SessionEndWatcher />
      <PWAInstallBanner />
      <UploadIndicator />
      <OfflineBar />
      <ToastContainer />
      <ConfirmHost />
    </div>
  );
}
