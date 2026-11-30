'use client';

import React, { useEffect, useState } from 'react';
import { Bell } from 'lucide-react';
import { NOTIFICATION_EVENTS, type NotificationEvent, type NotificationRouting } from '@/lib/notification-events';
import { hasAccess } from '@/lib/permissions';
import { resolveAccess, type AccessMap } from '@/lib/roles';
import { PAGES } from '@/lib/access-catalog';
import { toast } from '@/components/common/Toast';

/**
 * The notifications one person gets, shown with their access so both are set in one place.
 * Ticks follow their access (a page they can open sends its notifications) plus any one-off
 * additions or stops for them, which are saved to Alerts & notifications.
 */
export default function PersonNotifications({ userId, access, superAdmin }: { userId?: string; access: AccessMap; superAdmin: boolean }) {
  const [routing, setRouting] = useState<NotificationRouting | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState('');
  useEffect(() => {
    fetch('/api/notifications/routing', { cache: 'no-store', credentials: 'same-origin' })
      .then((r) => r.json()).then((body) => { if (body?.success) setRouting(body.routing || {}); else setError('Notification settings could not be loaded.'); })
      .catch(() => setError('Notification settings could not be loaded.'));
  }, []);

  const resolved = resolveAccess({}, access, null);
  const person = { id: userId || 'new', customPermissions: resolved, isSuperAdmin: superAdmin } as any;
  const canOpen = (event: NotificationEvent) => superAdmin || !event.feature || hasAccess(person, event.feature);
  const pageName = (event: NotificationEvent) => PAGES.find((p) => p.feature === event.feature)?.label || 'the related page';

  const state = (event: NotificationEvent) => {
    const rules = routing?.[event.key] || {};
    const on = rules.enabled ?? event.enabledByDefault;
    const byDefault = event.audience === 'PERSON' || (event.audience === 'SUPER_ADMINS' && superAdmin) || (event.audience === 'PAGE' && (superAdmin || (!!event.feature && canOpen(event))));
    const added = !!userId && (rules.addUserIds || []).includes(userId);
    const muted = !!userId && (rules.muteUserIds || []).includes(userId);
    return { on, byDefault, receives: on && canOpen(event) && (byDefault || added) && !muted };
  };

  const toggle = async (event: NotificationEvent) => {
    if (!routing || !userId) return;
    const current = state(event);
    const rules = { addUserIds: [...(routing[event.key]?.addUserIds || [])], muteUserIds: [...(routing[event.key]?.muteUserIds || [])], ...(routing[event.key]?.enabled !== undefined ? { enabled: routing[event.key]!.enabled } : {}) };
    const without = (list: string[]) => list.filter((id) => id !== userId);
    if (current.receives) { rules.addUserIds = without(rules.addUserIds); if (current.byDefault) rules.muteUserIds = [...without(rules.muteUserIds), userId]; }
    else { rules.muteUserIds = without(rules.muteUserIds); if (!current.byDefault) rules.addUserIds = [...without(rules.addUserIds), userId]; }
    const next = { ...routing, [event.key]: rules };
    setSaving(event.key);
    try {
      const response = await fetch('/api/notifications/routing', { method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ routing: next }) });
      const body = await response.json();
      if (!response.ok || !body?.success) throw new Error(body?.error || 'Not saved.');
      setRouting(body.routing || next);
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Not saved.'); }
    finally { setSaving(''); }
  };

  return (
    <div className="space-y-2 rounded-2xl border border-slate-200 p-3 sm:p-4">
      <div className="flex items-start gap-2">
        <Bell className="mt-0.5 h-4 w-4 text-slate-500" />
        <div>
          <p className="text-sm font-semibold text-slate-900">Notifications for this person</p>
          <p className="text-xs text-slate-600">They follow the access above: each page they can open sends its notifications. Untick to stop one for this person, or tick to add one. Saved straight away.</p>
        </div>
      </div>
      {!userId ? <p className="rounded-lg bg-slate-50 p-2.5 text-xs text-slate-600">Create the account first; then choose extra notifications here. Until then they get the ones that come with their access.</p>
        : error ? <p className="rounded-lg bg-rose-50 p-2.5 text-xs text-rose-800">{error}</p>
        : !routing ? <p className="text-xs text-slate-500">Loading…</p> : (
          <ul className="divide-y divide-slate-100 text-xs">
            {NOTIFICATION_EVENTS.map((event) => {
              const s = state(event);
              const blocked = !canOpen(event);
              return (
                <li key={event.key} className="flex items-start gap-2.5 py-2">
                  <input type="checkbox" id={`notify-${event.key}`} checked={s.receives} disabled={blocked || !s.on || saving === event.key} onChange={() => void toggle(event)} className="mt-0.5 h-4 w-4 rounded border-slate-300 disabled:opacity-40" />
                  <label htmlFor={`notify-${event.key}`} className="min-w-0 flex-1">
                    <span className="font-semibold text-slate-800">{event.label}</span>
                    <span className="block text-[11px] text-slate-500">
                      {!s.on ? 'Switched off for everyone in Alerts & notifications.' : blocked ? `Needs access to ${pageName(event)}.` : event.audience === 'PERSON' ? `${event.when}, when it is about them.` : event.when}
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        )}
    </div>
  );
}
