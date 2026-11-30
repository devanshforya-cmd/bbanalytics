import { after, NextResponse } from 'next/server';
import { readRouting } from '@/lib/notify-server';
import { eventRecipients } from '@/lib/notification-events';
import { flushUserPush } from '@/lib/push-server';
import { openSystemWorkspace } from '@/lib/db/server-workspace';
import { apiFailure } from '../../_workspace';
import { requireCronAuth } from '@/lib/cron-auth';
import { createHash } from 'node:crypto';
import { supabaseAdmin } from '@/lib/db/supabase-server';
import { isSuperAdmin } from '@/lib/permissions';
import { thresholdAlerts } from '@/lib/alert-rules';
import { sendIsOverdue } from '@/lib/marketing';
import { paymentReminders } from '@/lib/order-controls';
import { hasAccess } from '@/lib/permissions';
import { getTodayAd, getTodayBs } from '@/lib/nepali-calendar';

export const dynamic = 'force-dynamic';

/**
 * 56i & 57g. Combined Daily Vercel Cron Endpoint
 * - Smart Alerts (Cheque overdue, bounced, karma drop, urgent complaints)
 * - Reports the scheduled report/backup work that is not yet wired to storage/email
 * Protected by CRON_SECRET Bearer token
 */
export async function GET(request: Request) {
  const authError = requireCronAuth(request);
  if (authError) return authError;

  const url = new URL(request.url);
  const forceReport = url.searchParams.get('report') === 'true';

  try {
    const { db } = await openSystemWorkspace();
    const now = new Date();
    const isFriday = now.getDay() === 5; // 5 = Friday

    // --------------------------------------------------------------------------
    // A. EVALUATE SMART ALERTS
    // --------------------------------------------------------------------------
    const cheques = db.getCheques();
    const feedback = db.getFeedback();
    const customers = db.getCustomers();

    const redAlerts: string[] = [];
    const amberAlerts: string[] = [];

    // Cheques bounced
    const bounced = cheques.filter((c) => c.status === 'BOUNCED');
    if (bounced.length > 0) {
      redAlerts.push(`${bounced.length} cheque(s) marked BOUNCED! Immediate escalation required.`);
    }

    // Customer karma < 20
    const blacklisted = customers.filter((c) => c.karmaScore < 20);
    if (blacklisted.length > 0) {
      redAlerts.push(`${blacklisted.length} customer(s) karma below 20 (Blacklist risk).`);
    }

    // Urgent unassigned complaints
    const urgentUnassigned = feedback.filter(
      (f) => f.type === 'COMPLAINT' && f.priority === 'URGENT' && !f.assignedTo && f.complaintStatus !== 'RESOLVED'
    );
    if (urgentUnassigned.length > 0) {
      redAlerts.push(`${urgentUnassigned.length} URGENT complaint(s) with no assigned handler.`);
    }

    // Cheques delayed/overdue
    const delayed = cheques.filter((c) => c.status === 'DELAYED');
    if (delayed.length > 0) {
      amberAlerts.push(`${delayed.length} cheque(s) delayed or pending bank clearance.`);
    }
    amberAlerts.push(...thresholdAlerts({ cheques, stores: [...db.getRetailers(), ...db.getBranches()], visits: db.getVisits(), orders: db.getOrders(), deliveryFailures: db.getDeliveryFailures() }, db.getAlertRules(), now.getTime()));
    const administrators = db.getUsers().filter(user => user.active !== false && isSuperAdmin(user));
    const actor = administrators[0];
    // Who gets the daily alerts follows Settings → Alerts & notifications.
    const routing = await readRouting(true);
    const route = (key: 'daily_alerts' | 'content_overdue' | 'payment_reminder', personIds?: string[]) => eventRecipients(key, db.getUsers(), routing, { personIds, isSuperAdmin: (user) => isSuperAdmin(user), canOpen: (user, feature) => hasAccess(user, feature) });
    const notifications = route('daily_alerts').flatMap(user => [...redAlerts.map(message => ({ message, priority: 'URGENT' })), ...amberAlerts.map(message => ({ message, priority: 'MEDIUM' }))].map(alert => {
      const id = `daily_alert_${createHash('sha256').update(`${now.toISOString().slice(0, 10)}:${user.id}:${alert.message}`).digest('hex')}`;
      return { collection: 'notifications', id, created_by: actor.id, version: 1, last_mutation_id: id, data: { id, userId: user.id, title: 'Daily operations alert', ...alert, read: false, entityType: 'systemAlerts', kind: 'EVENT', event: 'daily_alerts', link: '/dashboard', createdAt: now.toISOString() } };
    }));
    if (notifications.length) {
      const { error } = await supabaseAdmin.from('workspace_records').upsert(notifications, { onConflict: 'collection,id', ignoreDuplicates: true });
      if (error) return NextResponse.json({ success: false, error: 'Daily alerts could not be saved.' }, { status: 503 });
    }
    // Marketing sends whose expected content date has passed with nothing linked:
    // one amber notification and one follow-up task for the responsible person, raised once per send.
    const today = getTodayAd();
    const content = db.getInfluencerContent();
    const overdueSends = db.getMarketingSends().filter(send => sendIsOverdue(send, content, today) && !send.overdueNotifiedAt);
    let overdueRaised = 0;
    for (const send of overdueSends) {
      const responsible = db.getUsers().find(user => user.id === send.responsibleId && user.active !== false);
      const recipients = route('content_overdue', responsible ? [responsible.id] : administrators.map((admin) => admin.id));
      const rows: Record<string, unknown>[] = recipients.map(user => {
        const id = `send_overdue_${createHash('sha256').update(`${send.id}:${user.id}`).digest('hex')}`;
        return { collection: 'notifications', id, created_by: actor.id, version: 1, last_mutation_id: id, data: { id, userId: user.id, title: `Content overdue: ${send.sendNumber}`,
          message: `${send.influencerName} was expected to post by ${send.expectedContentDateAd}. No content is linked to this send yet.`, priority: 'MEDIUM', read: false, entityType: 'marketingSends', entityId: send.id, kind: 'EVENT', event: 'content_overdue', link: '/marketing/sends', createdAt: now.toISOString() } };
      });
      if (responsible && hasAccess(responsible, 'tasks')) {
        const id = `task_send_overdue_${send.id}`.slice(0, 170);
        rows.push({ collection: 'tasks', id, created_by: actor.id, version: 1, last_mutation_id: id, data: { id, title: `Follow up content for ${send.sendNumber} (${send.influencerName})`,
          description: `Expected by ${send.expectedContentDateAd}. Link the content to the send on the influencer profile to close this.`, assignedTo: responsible.id, assignedToName: responsible.fullName, createdBy: 'System',
          priority: 'MEDIUM', dueDateAd: today, dueDateBs: getTodayBs(), relatedTo: send.sendNumber, relatedId: send.id, status: 'OPEN', autoCreated: true, autoTriggerType: 'MANUAL', createdAt: now.toISOString() } });
      }
      const saved = await supabaseAdmin.from('workspace_records').upsert(rows, { onConflict: 'collection,id', ignoreDuplicates: true });
      if (saved.error) continue;
      const version = db.getRecordVersion('marketingSends', send.id);
      await supabaseAdmin.from('workspace_records').update({ data: { ...send, overdueNotifiedAt: now.toISOString() }, version: version + 1, last_mutation_id: `send_overdue_mark_${send.id}`.slice(0, 170), updated_at: now.toISOString() })
        .eq('collection', 'marketingSends').eq('id', send.id).eq('version', version);
      overdueRaised++;
    }
    if (overdueSends.length) amberAlerts.push(`${overdueSends.length} marketing send(s) are past their expected content date.`);

    // Delivered store orders still unpaid N days after delivery: remind the chosen people once per order.
    const controls = db.getOrderControls();
    const reminders = paymentReminders(db.getDispatches(), controls, today);
    const reminded = controls.reminderUserIds.filter((id) => db.getUsers().some((user) => user.id === id && user.active !== false));
    const reminderPeople = route('payment_reminder', reminded.length ? reminded : administrators.map((admin) => admin.id));
    const reminderRows = reminders.flatMap(({ dispatch, daysSince }) => reminderPeople.map((user) => {
      const id = `pay_remind_${createHash('sha256').update(`${dispatch.id}:${user.id}:${controls.reminderDays}`).digest('hex')}`;
      const amount = dispatch.amountDue ?? dispatch.totalAmount;
      return { collection: 'notifications', id, created_by: actor.id, version: 1, last_mutation_id: id, data: { id, userId: user.id, title: `Collect payment: ${dispatch.dispatchNumber || dispatch.orderNumber || 'store order'}`,
        message: `${dispatch.storeName || dispatch.branchName || dispatch.distributorName} was delivered ${daysSince} days ago (${dispatch.deliveredDateAd})${amount ? `, NPR ${Math.round(amount).toLocaleString('en-IN')}` : ''}. Terms: ${dispatch.paymentTerms || 'none on file'}. Follow up the payment.`,
        priority: 'HIGH', read: false, entityType: 'systemAlerts', entityId: dispatch.id, kind: 'EVENT', event: 'payment_reminder', link: `/offline-sales/dispatch?q=${encodeURIComponent(dispatch.dispatchNumber || dispatch.id)}`, createdAt: now.toISOString() } };
    }));
    if (reminderRows.length) await supabaseAdmin.from('workspace_records').upsert(reminderRows, { onConflict: 'collection,id', ignoreDuplicates: true });
    after(async () => {
      for (const user of db.getUsers().filter(user => user.active !== false)) await flushUserPush(user);
      await supabaseAdmin.from('push_deliveries').delete().lt('updated_at', new Date(Date.now() - 7 * 86400000).toISOString());
    });

    // --------------------------------------------------------------------------
    // B. WEEKLY REPORT EVALUATION (FRIDAYS OR FORCED)
    // --------------------------------------------------------------------------
    let weeklyReportStatus = 'Skipped (Runs only on Fridays)';
    if (isFriday || forceReport) {
      weeklyReportStatus = 'Not sent (email dispatch is not implemented)';
    }

    return NextResponse.json({
      success: true,
      timestamp: now.toISOString(),
      cronJob: 'Daily health and in-app alerts',
      alerts: {
        redCount: redAlerts.length,
        amberCount: amberAlerts.length,
        redAlerts,
        amberAlerts,
      },
      marketingSendsOverdueRaised: overdueRaised,
      paymentReminders: reminders.length,
      weeklyReport: weeklyReportStatus,
      backup: {
        status: 'Not saved (backup storage is not implemented)',
      },
      dataSource: 'Supabase workspace records',
    });
  } catch (error) { return apiFailure(error, 'Scheduled operation failed.'); }
}
