'use client';

import BrandLogo from '@/components/layout/BrandLogo';
import React, { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { AlertCircle, ArrowRight, Clock, Eye, EyeOff, Lock, Mail, Phone, ShieldAlert } from 'lucide-react';
import { loginWithMobile, getSessionUser, getRedirectPathForUser } from '@/lib/auth';
import { consumeSignOutNotice, type SignOutReason } from '@/lib/session-window';
import { LOGIN_WARN_AFTER_FAILURES, clearLoginGuard, formatCountdown, readLoginGuard, recordLoginFailure, recordLoginLock, secondsUntil, type LoginGuard } from '@/lib/login-lockout';

export default function LoginPage() {
  const router = useRouter();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [guard, setGuard] = useState<LoginGuard>({ failures: 0, firstFailureAt: 0, lockedUntil: 0 });
  const [now, setNow] = useState(() => Date.now());
  const [signedOut, setSignedOut] = useState<SignOutReason | null>(null);

  // Remember wrong attempts for this tab so the warning and countdown survive a reload.
  useEffect(() => { setGuard(readLoginGuard(window.sessionStorage)); }, []);
  useEffect(() => {
    if (guard.lockedUntil <= Date.now()) return;
    const timer = window.setInterval(() => {
      const current = Date.now();
      setNow(current);
      if (current >= guard.lockedUntil) { setGuard(readLoginGuard(window.sessionStorage, current)); window.clearInterval(timer); }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [guard.lockedUntil]);

  const lockSeconds = secondsUntil(guard.lockedUntil, now);
  const locked = lockSeconds > 0;
  const showWarning = !locked && guard.failures >= LOGIN_WARN_AFTER_FAILURES;

  // If already logged in, redirect directly to role landing page
  useEffect(() => {
    const existing = getSessionUser();
    if (existing) {
      window.location.href = getRedirectPathForUser(existing);
    }
  }, []);

  // Why the person is back here, if they were signed out rather than arriving fresh. Runs after the check above, which can end an old sign-in.
  useEffect(() => { setSignedOut(consumeSignOutNotice()); }, []);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading || locked) return;
    if (!identifier.trim() || !password.trim()) {
      setError('Enter your email or mobile number, and your password.');
      return;
    }

    setError(null);
    setLoading(true);

    try {
      const res = await loginWithMobile(identifier, password);
      if (!res.success || !res.user) {
        if (res.locked) {
          setNow(Date.now());
          setGuard(recordLoginLock(window.sessionStorage, res.retryAfterSeconds ?? 900));
          setError(null);
        } else {
          setGuard(recordLoginFailure(window.sessionStorage));
          setError(res.error || 'That email or number and password don’t match. Check both and try again.');
        }
        setLoading(false);
      } else {
        clearLoginGuard(window.sessionStorage);
        const dest = getRedirectPathForUser(res.user);
        window.location.href = dest;
      }
    } catch (err: any) {
      setError(err?.message || 'Authentication error.');
      setLoading(false);
    }
  };

  const isEmail = identifier.includes('@') || /[a-zA-Z]/.test(identifier);

  return (
    <main className="relative flex min-h-dvh flex-col text-slate-900">
      <div aria-hidden="true" className="bb-aurora" />
      <div className="relative flex flex-1 flex-col items-center justify-center px-5 py-12">
        <div className="bb-login-card w-full max-w-[420px] rounded-3xl bg-white px-6 pb-7 pt-8 shadow-[0_30px_80px_-24px_rgba(8,24,52,0.55)] sm:px-9 sm:pt-10">
          <div className="flex justify-center"><BrandLogo variant="full" priority className="h-11 sm:h-12" /></div>
          <h1 className="mt-8 text-center text-[26px] font-medium leading-tight text-slate-900">Sign in</h1>
          <p className="mt-1.5 text-center text-[15px] text-slate-500">Use your work email or mobile number.</p>

          <form onSubmit={handleLogin} className="mt-7 w-full" noValidate>
            {signedOut && !locked && (
              <div role="status" className="mb-4 flex items-start gap-3 rounded-xl border border-blue-200 bg-blue-50 px-3.5 py-3 text-[13px] text-blue-900">
                <Clock className="mt-0.5 h-4 w-4 shrink-0 text-blue-700" aria-hidden="true" />
                <div>
                  <p className="font-semibold">{signedOut === 'midnight' ? 'You were signed out at 12:00 am' : 'You were signed out'}</p>
                  <p className="mt-1">{signedOut === 'midnight' ? 'Everyone is signed out every night at 12:00 am Nepal time. Sign in again to carry on; anything you had not sent yet is still kept for you.' : 'Your sign-in ended. Sign in again to carry on; anything you had not sent yet is still kept for you.'}</p>
                </div>
              </div>
            )}
            {locked && (
              <div role="alert" className="mb-4 flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-3 text-[13px] text-amber-900">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
                <div>
                  <p className="font-semibold">Sign-in is paused</p>
                  <p className="mt-1">Too many wrong attempts. To keep the account safe, sign-in is paused for a few minutes. You can try again in <strong className="tabular-nums" aria-live="off">{formatCountdown(lockSeconds)}</strong>.</p>
                  <p className="mt-1 text-amber-800">Forgotten your password? Ask your admin to set a new one for you.</p>
                </div>
              </div>
            )}
            {showWarning && (
              <div className="mb-4 flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-3 text-[13px] text-amber-900">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
                <p>Several wrong attempts in a row will pause sign-in for 15 minutes to protect the account. Forgotten your password? Ask your admin to set a new one.</p>
              </div>
            )}
            {error && !locked && (
              <p role="alert" className="mb-4 flex items-start gap-2 rounded-xl bg-rose-50 px-3.5 py-3 text-[13px] text-rose-700">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" /> <span>{error}</span>
              </p>
            )}
            <div className="overflow-hidden rounded-2xl border border-black/[0.1] bg-white transition-[border-color,box-shadow] duration-200 focus-within:border-blue-500 focus-within:ring-4 focus-within:ring-blue-500/15">
              <label className="flex items-center gap-3 px-4">
                <span className="sr-only">Email or mobile number</span>
                {isEmail ? <Mail className="h-[18px] w-[18px] shrink-0 text-slate-400" aria-hidden="true" /> : <Phone className="h-[18px] w-[18px] shrink-0 text-slate-400" aria-hidden="true" />}
                <input
                  type="text" inputMode="email" autoComplete="username" autoCapitalize="none" spellCheck={false}
                  value={identifier} onChange={(e) => setIdentifier(e.target.value)}
                  placeholder="Email or mobile number"
                  className="h-[52px] w-full border-0 bg-transparent text-[16px] text-slate-900 placeholder:text-slate-500 focus:outline-none focus-visible:shadow-none"
                  required autoFocus
                />
              </label>
              <div className="ml-11 h-px bg-black/[0.08]" />
              <label className="flex items-center gap-3 px-4">
                <span className="sr-only">Password</span>
                <Lock className="h-[18px] w-[18px] shrink-0 text-slate-400" aria-hidden="true" />
                <input
                  type={showPassword ? 'text' : 'password'} autoComplete="current-password"
                  value={password} onChange={(e) => setPassword(e.target.value)}
                  placeholder="Password"
                  className="h-[52px] w-full border-0 bg-transparent text-[16px] text-slate-900 placeholder:text-slate-500 focus:outline-none focus-visible:shadow-none"
                  required
                />
                <button type="button" onClick={() => setShowPassword(!showPassword)} aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="-mr-1 rounded-full p-1.5 text-slate-500 hover:bg-black/[0.04] hover:text-slate-700">
                  {showPassword ? <EyeOff className="h-[18px] w-[18px]" /> : <Eye className="h-[18px] w-[18px]" />}
                </button>
              </label>
            </div>

            <button type="submit" disabled={loading || locked} aria-busy={loading}
              className="btn btn-primary mt-5 h-12 w-full rounded-xl text-[15px] disabled:opacity-70">
              {loading ? <><span className="bb-spinner" aria-hidden="true" /> Signing in…</> : locked ? <>Try again in {formatCountdown(lockSeconds)}</> : <>Sign in <ArrowRight aria-hidden="true" /></>}
            </button>
            <p className="mt-4 text-center text-xs text-slate-500">You stay signed in until 12:00 am Nepal time. Everyone is signed out then each night.</p>
          </form>
        </div>
      </div>

      <footer className="relative pb-6 text-center text-xs text-white/70">Brand Bucket Nepal Pvt. Ltd. · Kathmandu</footer>
    </main>
  );
}
