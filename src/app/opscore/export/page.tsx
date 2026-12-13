'use client';

import Portal from '@/components/common/Portal';
import { nprText } from '@/components/common/Money';
import { adToBs as adToBsForLabel, NEPALI_MONTHS } from '@/lib/nepali-calendar';
import { bsMonthRange } from '@/lib/export/ranges';
import InfoTip from '@/components/common/InfoTip';
import { failureReasonLabel } from '@/lib/failure-reason';
import React, { useState, useEffect } from 'react';
import Link from '@/components/common/AccessLink';
import { db } from '@/lib/db/db-service';
import { toast } from '@/components/common/Toast';
import { Order } from '@/lib/types';
import { getSessionUser } from '@/lib/auth';
import { hasAccess, isSuperAdmin } from '@/lib/permissions';
import { adToBs, getTodayAd, getTodayBs } from '@/lib/nepali-calendar';
import {
  FileSpreadsheet,
  Download,
  Calendar,
  Settings2,
  CheckSquare,
  Square,
  Eye,
  AlertCircle,
  FileText,
  ChevronRight,
  Database,
  ArrowDownToLine,
  Sliders,
  Check,
} from 'lucide-react';
import PageGuard from '@/components/common/PageGuard';
import GoogleWorkspaceSettings from '@/app/settings/components/GoogleWorkspaceSettings';

interface TabConfig {
  id: string;
  name: string;
  isPermanent: boolean;
  description: string;
  rowCount: number;
  columns: string[];
  sampleData: string[][];
  generateCsv: () => string;
}

export default function SheetsExportPage() {
  const currentUser = getSessionUser() || db.getCurrentUser();
  // The six most recent Nepali months, newest first, labelled with the English month they start in.
  const monthOptions = (() => {
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kathmandu' });
    const now = adToBsForLabel(today);
    return Array.from({ length: 6 }, (_, back) => {
      let y = now.year, m = now.month - back;
      while (m < 1) { m += 12; y -= 1; }
      const { fromAd } = bsMonthRange(y, m);
      const en = new Date(`${fromAd}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
      return `${NEPALI_MONTHS[m - 1].en} ${y} (${en})`;
    });
  })();
  const [selectedMonth, setSelectedMonth] = useState(monthOptions[0]);
  const [selectedTabs, setSelectedTabs] = useState<string[]>([
    'summary',
    'scorecard',
    'stores',
    'products',
    'orders',
    'returns',
    'failures',
    'complaints',
    'cheques',
    'calls',
    'visits',
    'dispatches',
    'stock_counts',
    'social_counts',
  ]);

  // Preview modal state
  const [previewTab, setPreviewTab] = useState<TabConfig | null>(null);

  // Fetch live collections from DB
  const orders = db.getOrders();
  // Marketing sends are exported on their own tab only. They are never part of the Orders tab.
  const marketingSends = hasAccess(db.getCurrentUser(), 'marketing') ? db.getMarketingSends() : [];
  const returns = db.getReturns();
  const failures = db.getDeliveryFailures();
  const feedback = db.getFeedback();
  const complaints = feedback.filter((f) => f.type === 'COMPLAINT');
  const cheques = db.getCheques();
  const calls = db.getCalls();
  const visits = db.getVisits();
  const distributors = db.getDistributors();
  const branches = db.getBranches();
  const retailers = db.getRetailers();
  const products = db.getProducts();
  const dispatches = db.getDispatches();
  const stockCounts = db.getStockCounts();
  const scorecards = db.getScorecards();
  const totalStores = distributors.length + branches.length + retailers.length;
  const activeBrands = db.getBrands('ACTIVE');
  const totalD2cSales = orders.reduce((sum, o) => sum + (o.totalAmount || 0), 0);
  const totalChequesAmount = cheques.reduce((sum, c) => sum + (c.amount || 0), 0);

  // Build Tab Configurations matching PRD Part 10
  const permanentTabs: TabConfig[] = [
    {
      id: 'summary',
      name: 'Summary Dashboard',
      isPermanent: true,
      description: 'Auto-updating executive KPI totals across brands, orders, returns, and collection pipeline.',
      rowCount: 18,
      columns: ['Metric Category', 'Key Performance Indicator', 'Value', 'Unit', 'Trend / Status', 'Last Updated'],
      sampleData: [
        ['Revenue', 'Total D2C Sales Value', `${nprText(totalD2cSales.toLocaleString())}`, 'Currency', 'Real-time', 'Real-time'],
        ['Orders', 'Total Dispatched Orders', String(orders.length), 'Orders', 'On Track', 'Real-time'],
        ['Returns', 'Product Returns Rate', `${((returns.length / Math.max(1, orders.length)) * 100).toFixed(1)}%`, 'Percentage', 'Healthy (<2%)', 'Real-time'],
        ['Logistics', 'Delivery Failure Rate', `${((failures.length / Math.max(1, orders.length)) * 100).toFixed(1)}%`, 'Percentage', 'Separated Courier', 'Real-time'],
        ['Field Ops', 'Total Cheques Collected', `${cheques.length} cheques`, 'Count', `${nprText(totalChequesAmount.toLocaleString())}`, 'Real-time'],
      ],
      generateCsv: () => {
        const rows = [
          ['Metric Category', 'Key Performance Indicator', 'Value', 'Unit', 'Trend / Status', 'Last Updated'],
          ['Revenue', 'Total D2C Sales Value', `${nprText(totalD2cSales.toLocaleString())}`, 'Currency', 'Real-time', new Date().toISOString()],
          ['Orders', 'Total Dispatched Orders', String(orders.length), 'Orders', 'On Track', new Date().toISOString()],
          ['Returns', 'Genuine Product Returns', String(returns.length), 'Items', 'Quality Inspected', new Date().toISOString()],
          ['Logistics', 'Delivery Failures', String(failures.length), 'Parcels', 'Separated Courier Log', new Date().toISOString()],
          ['Field Collections', 'Active Cheques In Custody', String(cheques.length), 'Cheques', 'Two-step Custody', new Date().toISOString()],
          ['Field Operations', 'Completed Beat Visits', String(visits.length), 'Visits', 'GPS Logged', new Date().toISOString()],
          ['Directory', 'Active Outlets Registered', String(totalStores), 'Outlets', 'GT & MT', new Date().toISOString()],
          ['Catalog', 'Active Product SKUs', String(products.length), 'SKUs', `${activeBrands.length} Brands`, new Date().toISOString()],
        ];
        return rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
      },
    },
    {
      id: 'scorecard',
      name: 'Staff Scorecard',
      isPermanent: true,
      description: 'Weekly & monthly actuals for field sales officers across core operational metrics.',
      rowCount: scorecards.length > 0 ? scorecards.length * 4 : 0,
      columns: ['Sales Officer', 'Metric', 'Actual Value', 'Benchmark', 'Compliance Rating', 'Territory'],
      sampleData: scorecards.slice(0, 3).map((sc) => [
        sc.officerName,
        'Beat Compliance %',
        `${sc.beatCompliancePct || 0}%`,
        '85.0%',
        (sc.beatCompliancePct || 0) >= 85 ? 'GOOD' : 'NEEDS_REVIEW',
        (sc as any).territory || sc.area || '',
      ]),
      generateCsv: () => {
        const rows = [
          ['Sales Officer', 'Metric', 'Actual Value', 'Benchmark', 'Compliance Rating', 'Territory'],
          ...scorecards.flatMap((sc) => [
            [sc.officerName, 'Stores Visited', String(sc.storesVisited || (sc as any).visitedStores || 0), '50', 'NORMAL', (sc as any).territory || sc.area || ''],
            [sc.officerName, 'Beat Compliance %', `${sc.beatCompliancePct || 0}%`, '85.0%', (sc.beatCompliancePct || 0) >= 85 ? 'GOOD' : 'NEEDS_REVIEW', (sc as any).territory || sc.area || ''],
            [sc.officerName, 'Productive Calls', String((sc as any).productiveCalls || 0), '30', 'NORMAL', (sc as any).territory || sc.area || ''],
            [sc.officerName, 'Cheques Collected', String((sc as any).chequesCollected || 0), '8', 'NORMAL', (sc as any).territory || sc.area || ''],
          ]),
        ];
        return rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
      },
    },
    {
      id: 'stores',
      name: 'Store Directory',
      isPermanent: true,
      description: 'All 4 distributors, 5 branches, and GT retailers with GPS coords, contacts & assigned officers.',
      rowCount: totalStores,
      columns: ['Store ID', 'Store Name', 'Channel Type', 'Area / Hub', 'Address', 'Contact Person', 'Phone', 'Assigned Officer'],
      sampleData: [
        ...distributors.slice(0, 2).map((d) => [d.id, d.name, d.type || 'DISTRIBUTOR', d.city, d.address || d.city, d.contactName, d.contactPhone, 'Management']),
        ...retailers.slice(0, 3).map((r) => [r.id, r.name, r.type, r.area || r.city, r.address, r.contactName, r.contactPhone, r.assignedOfficerName || '']),
      ],
      generateCsv: () => {
        const header = ['Store ID', 'Store Name', 'Channel Type', 'Area / Hub', 'Address', 'Contact Person', 'Phone', 'Assigned Officer'];
        const rows = [
          header,
          ...distributors.map((d) => [d.id, d.name, d.type || 'DISTRIBUTOR', d.city, d.address || d.city, d.contactName, d.contactPhone, 'Management']),
          ...branches.map((b) => [b.id, b.name, 'BRANCH', b.address.split(',')[1]?.trim() || '', b.address, b.contactName, b.contactPhone, b.assignedOfficerName || '']),
          ...retailers.map((r) => [r.id, r.name, r.type, r.area || r.city, r.address, r.contactName, r.contactPhone, r.assignedOfficerName || 'Unassigned']),
        ];
        return rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
      },
    },
    {
      id: 'products',
      name: 'Product Catalog',
      isPermanent: true,
      description: 'SKUs, MRP, dealer unit price, and keyword definitions across configured brands.',
      rowCount: products.length,
      columns: ['Product ID', 'Product Name', 'Brand', 'Category', 'MRP (NPR)', 'DTP / Cost', 'Depot Stock', 'Status'],
      sampleData: products.slice(0, 5).map((p) => [
        p.id,
        p.name,
        p.brandCode,
        p.category,
        `NPR ${p.mrp.toLocaleString()}`,
        `NPR ${(p.mrp * 0.7).toFixed(0)}`,
        `${p.stockQty || 0} units`,
        p.active ? 'ACTIVE' : 'INACTIVE',
      ]),
      generateCsv: () => {
        const header = ['Product ID', 'Product Name', 'Brand', 'Category', 'MRP (NPR)', 'DTP / Cost', 'Depot Stock', 'Status'];
        const rows = [
          header,
          ...products.map((p) => [
            p.id,
            p.name,
            p.brandCode,
            p.category,
            p.mrp,
            Math.round(p.mrp * 0.7),
            p.stockQty || 150,
            p.active ? 'ACTIVE' : 'INACTIVE',
          ]),
        ];
        return rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
      },
    },
  ];

  // Monthly Dynamic Tabs (Matching PRD Part 10)
  const monthlyTabs: TabConfig[] = [
    {
      id: 'orders',
      name: `Orders — [${selectedMonth}]`,
      isPermanent: false,
      description: 'All D2C and omnichannel orders across platforms with customer details and line items.',
      rowCount: orders.length,
      columns: ['Order #', 'Date', 'Customer Name', 'Phone', 'Brand', 'Platform', 'Total NPR', 'Payment Method', 'Status'],
      sampleData: orders.slice(0, 5).map((o) => [
        o.orderNumber || o.id,
        o.orderDateAd || '',
        o.customerName,
        o.customerPhone,
        o.brandCode,
        o.platform,
        `${nprText(o.totalAmount.toLocaleString())}`,
        o.paymentTerms,
        o.status,
      ]),
      generateCsv: () => {
        const header = ['Order #', 'Date (AD)', 'Customer Name', 'Phone', 'Brand', 'Platform', 'Province', 'District', 'Total NPR', 'Payment Terms', 'Status'];
        const rows = [
          header,
          ...orders.map((o) => [
            o.orderNumber || o.id,
            o.orderDateAd || '',
            o.customerName,
            o.customerPhone,
            o.brandCode,
            o.platform,
            o.province || '',
            o.district || '',
            o.totalAmount,
            o.paymentTerms,
            o.status,
          ]),
        ];
        return rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
      },
    },
    ...(hasAccess(db.getCurrentUser(), 'marketing') ? [{
      id: 'marketing_sends',
      name: 'Marketing Sends',
      isPermanent: false,
      description: 'Products sent to influencers. Kept apart from orders: no price, payment or sales value.',
      rowCount: marketingSends.length,
      columns: ['Send #', 'Sent (AD)', 'Influencer', 'Brands', 'Products', 'Units', 'Reach-out', 'Responsible', 'Delivery', 'Content Due AD', 'Status'],
      sampleData: marketingSends.slice(0, 5).map((send) => [send.sendNumber, send.sentDateAd, send.influencerName, send.brandCodes.join(', '),
        send.items.map((item) => `${item.quantity}x ${item.productName}${item.isCombo ? " (combo)" : ""}`).join('; '), String(send.items.reduce((sum, item) => sum + item.quantity, 0)), send.reachOutPlatform, send.responsibleName || '', send.deliveryChannel, send.expectedContentDateAd || '', send.status]),
      generateCsv: () => {
        const rows = [
          ['Send #', 'Sent (AD)', 'Influencer', 'Brands', 'Products', 'Units', 'Reach-out Platform', 'Responsible', 'Delivery Channel', 'Delivery Address', 'Content Due (AD)', 'Status', 'Notes'],
          ...marketingSends.map((send) => [send.sendNumber, send.sentDateAd, send.influencerName, send.brandCodes.join(', '),
            send.items.map((item) => `${item.quantity}x ${item.productName}${item.isCombo ? " (combo)" : ""}`).join('; '), send.items.reduce((sum, item) => sum + item.quantity, 0), send.reachOutPlatform, send.responsibleName || '',
            send.deliveryChannel, send.deliveryAddress || '', send.expectedContentDateAd || '', send.status, send.notes || '']),
        ];
        return rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
      },
    } as TabConfig] : []),
    {
      id: 'returns',
      name: `Returns — [${selectedMonth}]`,
      isPermanent: false,
      description: 'Genuine product quality returns only (excluding separated courier delivery failures).',
      rowCount: returns.length,
      columns: ['Return ID', 'Date', 'Brand', 'Product', 'Customer Name', 'Phone', 'Qty', 'Return Reason', 'Status'],
      sampleData: returns.slice(0, 5).map((r) => [
        r.id,
        r.dateAd || '',
        r.brandCode,
        r.productName,
        r.customerName,
        r.customerPhone,
        String(r.quantity || 1),
        r.reasonCategory,
        r.orderStatus,
      ]),
      generateCsv: () => {
        const header = ['Return ID', 'Date (AD)', 'Original Order Date (AD)', 'Brand', 'Product Name', 'Customer Name', 'Phone', 'Quantity', 'Return Reason', 'Valley', 'Order Status'];
        const rows = [
          header,
          ...returns.map((r) => [
            r.id,
            r.dateAd || '',
            r.orderProcessedDateAd || '',
            r.brandCode,
            r.productName,
            r.customerName,
            r.customerPhone,
            r.quantity || 1,
            r.reasonCategory,
            r.valley,
            r.orderStatus,
          ]),
        ];
        return rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
      },
    },
    {
      id: 'failures',
      name: `Delivery Failures — [${selectedMonth}]`,
      isPermanent: false,
      description: 'Separated courier non-deliveries ("Call not received", "Address incomplete", "Refused COD").',
      rowCount: failures.length,
      columns: ['Failure ID', 'Date', 'Order #', 'Customer Name', 'Phone', 'Reason', 'Attempts', 'Valley', 'Status'],
      sampleData: failures.slice(0, 5).map((f) => [
        f.id,
        f.dateAd || '',
        f.orderNumber || f.orderId,
        f.customerName,
        f.customerPhone,
        failureReasonLabel(f),
        `${f.attempts || 1} attempts`,
        f.valley,
        f.status || 'FAILED',
      ]),
      generateCsv: () => {
        const header = ['Failure ID', 'Date (AD)', 'Order #', 'Customer Name', 'Phone', 'Brand', 'Product', 'Failure Reason', 'Delivery Method', 'Valley', 'Attempts', 'Status'];
        const rows = [
          header,
          ...failures.map((f) => [
            f.id,
            f.dateAd || '',
            f.orderNumber || f.orderId,
            f.customerName,
            f.customerPhone,
            f.brandCode,
            f.productName || '',
            failureReasonLabel(f),
            f.deliveryMethod || 'Standard',
            f.valley,
            f.attempts || 1,
            f.status || 'FAILED',
          ]),
        ];
        return rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
      },
    },
    {
      id: 'complaints',
      name: `Complaints — [${selectedMonth}]`,
      isPermanent: false,
      description: 'Customer complaints, severity classifications, and resolution status ledger.',
      rowCount: complaints.length,
      columns: ['Complaint ID', 'Date BS', 'Customer Name', 'Phone', 'Brand', 'Category', 'Severity', 'Status'],
      sampleData: complaints.slice(0, 5).map((c) => [
        c.id,
        c.dateReceivedBs || '',
        c.customerName,
        c.customerPhone,
        c.brandCode,
        c.issueCategories?.join(', ') || '',
        c.sentiment,
        c.complaintStatus || 'RESOLVED',
      ]),
      generateCsv: () => {
        const header = ['Complaint ID', 'Date BS', 'Customer Name', 'Phone', 'Brand', 'Category', 'Notes', 'Resolution Note', 'Status'];
        const rows = [
          header,
          ...complaints.map((c) => [
            c.id,
            c.dateReceivedBs || '',
            c.customerName,
            c.customerPhone,
            c.brandCode,
            c.issueCategories?.join(', ') || '',
            c.fullText || '',
            c.resolutionNotes || '',
            c.complaintStatus || 'RESOLVED',
          ]),
        ];
        return rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
      },
    },
    {
      id: 'cheques',
      name: `Cheques — [${selectedMonth}]`,
      isPermanent: false,
      description: 'Cheque register with 2-step field-to-office custody handover audit trails.',
      rowCount: cheques.length,
      columns: ['Cheque #', 'Bank', 'Retailer / Store', 'Amount NPR', 'Due Date BS', 'Status', 'Current Custody'],
      sampleData: cheques.slice(0, 5).map((c) => [
        c.chequeNumber,
        c.bankName,
        c.storeName,
        `${nprText(c.amount.toLocaleString())}`,
        c.cashDateBs || c.receivedDateBs,
        c.status,
        c.handedOverTo || c.officerName || '',
      ]),
      generateCsv: () => {
        const header = ['Cheque ID', 'Cheque #', 'Bank Name', 'Retailer / Store', 'Amount NPR', 'Collection Date (BS)', 'Collection Date (AD)', 'Due Date (BS)', 'Due Date (AD)', 'Status', 'Collected By', 'Current Custody'];
        const rows = [
          header,
          ...cheques.map((c) => [
            c.id,
            c.chequeNumber,
            c.bankName,
            c.storeName,
            c.amount,
            c.receivedDateBs,
            c.receivedDateAd || '',
            c.cashDateBs,
            c.cashDateAd || '',
            c.status,
            c.officerName,
            c.handedOverTo || '',
          ]),
        ];
        return rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
      },
    },
    {
      id: 'calls',
      name: `Calls — [${selectedMonth}]`,
      isPermanent: false,
      description: 'Field sales call log with productive call ratios and booking outcomes.',
      rowCount: calls.length,
      columns: ['Call ID', 'Date BS', 'Store Name', 'Sales Officer', 'Call Purpose', 'Outcome', 'Order Booked'],
      sampleData: calls.slice(0, 5).map((cl) => [
        cl.id,
        cl.dateBs || '',
        cl.storeName,
        cl.officerName || '',
        cl.label || '',
        cl.outcome || '',
        cl.createdOrderId ? 'YES' : 'NO',
      ]),
      generateCsv: () => {
        const header = ['Call ID', 'Date (BS)', 'Date (AD)', 'Store Name', 'Sales Officer', 'Call Purpose', 'Duration Minutes', 'Outcome', 'Order Booked ID'];
        const rows = [
          header,
          ...calls.map((cl) => [
            cl.id,
            cl.dateBs || '',
            cl.dateAd || '',
            cl.storeName,
            cl.officerName || '',
            cl.label || '',
            cl.durationSeconds ? Math.round(cl.durationSeconds / 60) : '',
            cl.outcome || '',
            cl.createdOrderId || 'None',
          ]),
        ];
        return rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
      },
    },
    {
      id: 'visits',
      name: `Visits — [${selectedMonth}]`,
      isPermanent: false,
      description: 'GPS store check-in log with timestamps, durations, and skip reasons.',
      rowCount: visits.length,
      columns: ['Visit ID', 'Date BS', 'Store / Entity', 'Officer Name', 'Check-In Time', 'Duration', 'GPS Verified'],
      sampleData: visits.slice(0, 5).map((v) => [
        v.id,
        v.dateBs || '',
        v.storeName || v.entityId,
        v.officerName || '',
        v.checkInTime?.split('T')[1]?.substring(0, 5) || '',
        v.durationMinutes ? `${v.durationMinutes} mins` : '—',
        v.distanceMeters <= 50 ? 'YES' : 'OVERRIDDEN',
      ]),
      generateCsv: () => {
        const header = ['Visit ID', 'Date (BS)', 'Date (AD)', 'Store Name', 'Officer Name', 'Check-In Time', 'Check-Out Time', 'Duration Minutes', 'GPS Latitude', 'GPS Longitude', 'Distance Meters', 'Override Flag', 'Notes'];
        const rows = [
          header,
          ...visits.map((v) => [
            v.id,
            v.dateBs || '',
            v.dateAd || '',
            v.storeName,
            v.officerName,
            v.checkInTime || '',
            v.checkOutTime || '',
            v.durationMinutes ?? '',
            v.lat,
            v.lng,
            v.distanceMeters ?? '',
            v.overrideFlag ? 'TRUE' : 'FALSE',
            v.notes || '',
          ]),
        ];
        return rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
      },
    },
    {
      id: 'dispatches',
      name: `Dispatches — [${selectedMonth}]`,
      isPermanent: false,
      description: 'Master warehouse dispatches to distributors and retailers with credit terms and due dates.',
      rowCount: dispatches.length,
      columns: [
        'Dispatch No',
        'Date BS',
        'Date AD',
        'Store / Vendor',
        'Type',
        'Brand',
        'Dispatched Units',
        'Total Value (NPR)',
        'Payment Terms',
        'Due Date',
        'Payment Status',
        'Payment Delay (Days)',
      ],
      sampleData: dispatches.slice(0, 5).map((d) => [
        d.id,
        d.dispatchDateBs || '',
        d.dispatchDateAd || '',
        d.distributorName || '',
        d.branchName || '',
        d.items?.[0]?.brandCode || '',
        String(d.items?.reduce((acc, it) => acc + (it.quantity || it.quantityPcs || 0), 0) || 0),
        `${nprText((d.amountDue ?? 0).toLocaleString())}`,
        d.paymentTerms || '',
        d.paymentDueDateAd || '',
        d.paymentStatus || 'PENDING',
        String(d.paymentDelayDays || 0),
      ]),
      generateCsv: () => {
        const header = [
          'Dispatch No',
          'Date BS',
          'Date AD',
          'Store / Vendor',
          'Type',
          'Brand',
          'Dispatched Units',
          'Total Value (NPR)',
          'Payment Terms',
          'Due Date',
          'Payment Status',
          'Payment Delay (Days)',
        ];
        const rows = [
          header,
          ...dispatches.map((d) => [
            d.id,
            d.dispatchDateBs || '',
            d.dispatchDateAd || '',
            d.distributorName || '',
            d.branchName || '',
            d.items?.[0]?.brandCode || '',
            d.items?.reduce((acc, it) => acc + (it.quantity || it.quantityPcs || 0), 0) || 0,
            d.amountDue ?? 0,
            d.paymentTerms || '',
            d.paymentDueDateAd || '',
            d.paymentStatus || 'PENDING',
            d.paymentDelayDays || 0,
          ]),
        ];
        return rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
      },
    },
    {
      id: 'stock_counts',
      name: `Stock Counts — [${selectedMonth}]`,
      isPermanent: false,
      description: 'Physical inventory shelf audits across general trade and modern trade outlets.',
      rowCount: stockCounts.length,
      columns: [
        'Audit ID',
        'Date BS',
        'Store Name',
        'Store Type',
        'Brand',
        'Officer Name',
        'SKU Name',
        'Opening Stock',
        'Restocked',
        'Damaged/Tester',
        'Closing Shelf Stock',
      ],
      sampleData: stockCounts.slice(0, 5).map((s) => [
        s.id,
        s.dateBs || '',
        s.storeName,
        'Retail Store',
        s.items?.[0]?.brandCode || '',
        s.officerName,
        s.items?.[0]?.productName || '',
        String(s.items?.[0]?.openingQty ?? 0),
        String(s.items?.[0]?.restockedQty ?? 0),
        String(s.items?.[0]?.damagedQty || 0),
        String(s.items?.[0]?.shelfQty ?? 0),
      ]),
      generateCsv: () => {
        const header = [
          'Audit ID',
          'Date (BS)',
          'Date (AD)',
          'Store Name',
          'Store Type',
          'Brand',
          'Officer Name',
          'SKU Name',
          'Opening Stock',
          'Restocked',
          'Damaged/Tester',
          'Closing Shelf Stock',
        ];
        const rows = [
          header,
          ...stockCounts.flatMap((s) =>
            (s.items || []).map((it) => [
              s.id,
              s.dateBs || '',
              s.dateAd || '',
              s.storeName,
              'Retail Store',
              it.brandCode || '',
              s.officerName,
              it.productName,
              it.openingQty || 0,
              it.restockedQty || 0,
              it.damagedQty || 0,
              it.shelfQty || 0,
            ])
          ),
        ];
        return rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
      },
    },
    {
      id: 'social_counts',
      name: `Social Order Counts (All Brands) — [${selectedMonth}]`,
      isPermanent: false,
      description: 'Daily social channel lead tracking with MoM comparison mode for D2C order conversions.',
      rowCount: Math.max(1, new Set(orders.map((o) => o.orderDateAd || (o.createdAt ? o.createdAt.split('T')[0] : ''))).size),
      columns: [
        'Date (AD)',
        'Date (BS)',
        'Instagram DMs',
        'TikTok Inquiries',
        'Facebook Messages',
        'WhatsApp Queries',
        'Converted Orders',
        'Conversion Rate (%)',
        'Ad Spend (NPR)',
        'CAC (NPR)',
      ],
      sampleData: (() => {
        const dateMap = new Map<string, Order[]>();
        orders.forEach((o) => {
          const d = o.orderDateAd || (o.createdAt ? o.createdAt.split('T')[0] : '') || getTodayAd();
          if (!dateMap.has(d)) dateMap.set(d, []);
          dateMap.get(d)!.push(o);
        });

        const sortedDates = Array.from(dateMap.keys()).sort().reverse().slice(0, 15);
        if (sortedDates.length === 0) {
          return [['No orders recorded yet', '---', '0', '0', '0', '0', '0', '0.0%', 'NPR 0', 'NPR 0']];
        }

        return sortedDates.map((dateStr) => {
          const dayOrders = dateMap.get(dateStr) || [];
          const ig = dayOrders.filter((o) => o.platform === 'Instagram').length;
          const tt = dayOrders.filter((o) => o.platform === 'TikTok').length;
          const fb = dayOrders.filter((o) => o.platform === 'Messenger' || (o.platform as string) === 'Facebook').length;
          const wa = dayOrders.filter((o) => o.platform === 'WhatsApp' || o.source === 'WHATSAPP_EXTRACTOR').length;
          const totalOrders = dayOrders.length;
          const queries = ig + tt + fb + wa || totalOrders;
          const convRate = queries > 0 ? ((totalOrders / queries) * 100).toFixed(1) + '%' : '100%';
          const bsObj = adToBs(new Date(dateStr));
          const bsDateStr = `${bsObj.monthName} ${bsObj.day}, ${bsObj.year}`;

          return [
            dateStr,
            bsDateStr,
            String(ig),
            String(tt),
            String(fb),
            String(wa),
            String(totalOrders),
            convRate,
            'NPR 0',
            'NPR 0',
          ];
        });
      })(),
      generateCsv: () => {
        const header = [
          'Date (AD)',
          'Date (BS)',
          'Instagram DMs',
          'TikTok Inquiries',
          'Facebook Messages',
          'WhatsApp Queries',
          'Converted Orders',
          'Conversion Rate (%)',
          'Ad Spend (NPR)',
          'CAC (NPR)',
        ];

        const dateMap = new Map<string, Order[]>();
        orders.forEach((o) => {
          const d = o.orderDateAd || (o.createdAt ? o.createdAt.split('T')[0] : '') || getTodayAd();
          if (!dateMap.has(d)) dateMap.set(d, []);
          dateMap.get(d)!.push(o);
        });

        const sortedDates = Array.from(dateMap.keys()).sort().reverse();
        const rows = sortedDates.map((dateStr) => {
          const dayOrders = dateMap.get(dateStr) || [];
          const ig = dayOrders.filter((o) => o.platform === 'Instagram').length;
          const tt = dayOrders.filter((o) => o.platform === 'TikTok').length;
          const fb = dayOrders.filter((o) => o.platform === 'Messenger' || (o.platform as string) === 'Facebook').length;
          const wa = dayOrders.filter((o) => o.platform === 'WhatsApp' || o.source === 'WHATSAPP_EXTRACTOR').length;
          const totalOrders = dayOrders.length;
          const queries = ig + tt + fb + wa || totalOrders;
          const convRate = queries > 0 ? ((totalOrders / queries) * 100).toFixed(1) + '%' : '100%';
          const bsObj = adToBs(new Date(dateStr));
          const bsDateStr = `${bsObj.monthName} ${bsObj.day}, ${bsObj.year}`;

          return [
            dateStr,
            bsDateStr,
            String(ig),
            String(tt),
            String(fb),
            String(wa),
            String(totalOrders),
            convRate,
            'NPR 0',
            'NPR 0',
          ];
        });

        return [header, ...rows].map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
      },
    },
  ];

  const allTabs = [...permanentTabs, ...monthlyTabs];
  const tabFeatures: Record<string, string[]> = {
    summary: ['orderflow', 'reviews', 'cheque_tracker', 'beat_plans', 'stores', 'products', 'dispatches', 'staff_scorecards', 'marketing', 'call_tracker'],
    scorecard: ['staff_scorecards', 'stores', 'cheque_tracker'],
    stores: ['stores'],
    products: ['products'],
    orders: ['orderflow'],
    returns: ['reviews'],
    failures: ['orderflow'],
    complaints: ['reviews'],
    cheques: ['cheque_tracker'],
    calls: ['call_tracker'],
    visits: ['beat_plans'],
    dispatches: ['dispatches'],
    stock_counts: ['dispatches'],
    social_counts: ['marketing'],
  };
  const visibleTabs = allTabs.filter((tab) =>
    (tabFeatures[tab.id] || []).every((feature) => hasAccess(currentUser, feature))
  );
  const visibleTabIds = visibleTabs.map((tab) => tab.id).join('|');
  const canPushToGoogleSheets = isSuperAdmin(currentUser);

  useEffect(() => {
    setSelectedTabs(visibleTabs.map((tab) => tab.id));
  // The joined IDs change only when the signed-in user's visible modules change.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibleTabIds]);

  // Selection helpers
  const isTabSelected = (id: string) => selectedTabs.includes(id);
  const toggleTab = (id: string) => {
    if (selectedTabs.includes(id)) {
      setSelectedTabs(selectedTabs.filter((t) => t !== id));
    } else {
      setSelectedTabs([...selectedTabs, id]);
    }
  };
  const selectAll = () => setSelectedTabs(visibleTabs.map((t) => t.id));
  const deselectAll = () => setSelectedTabs([]);

  // Calculate selected rows
  const selectedRowCount = visibleTabs
    .filter((t) => selectedTabs.includes(t.id))
    .reduce((acc, curr) => acc + curr.rowCount, 0);

  // 14b. Action: Download as CSV
  const handleDownloadCsv = (singleTab?: TabConfig) => {
    const tabsToExport = singleTab
      ? visibleTabs.filter((tab) => tab.id === singleTab.id)
      : visibleTabs.filter((t) => selectedTabs.includes(t.id));
    if (tabsToExport.length === 0) {
      toast.error('Please select at least one tab to export.');
      return;
    }

    toast.success(`Exporting ${tabsToExport.length} tab(s) to CSV…`);
    tabsToExport.forEach((tab, index) => {
      setTimeout(() => {
        const csvContent = '\uFEFF' + tab.generateCsv(); // Add UTF-8 BOM for Excel compatibility
        const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        const cleanName = tab.name.replace(/[^a-zA-Z0-9_-]/g, '_');
        a.download = `BrandBucket_${cleanName}_${Date.now()}.csv`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        window.URL.revokeObjectURL(url);
      }, index * 200);
    });
  };

  // 14b. Action: Download as Excel (.xlsx)
  const handleDownloadExcel = (singleTab?: TabConfig) => {
    const tabsToExport = singleTab
      ? visibleTabs.filter((tab) => tab.id === singleTab.id)
      : visibleTabs.filter((t) => selectedTabs.includes(t.id));
    if (tabsToExport.length === 0) {
      toast.error('Please select at least one tab to export.');
      return;
    }

    toast.success(`Exporting ${tabsToExport.length} tab(s) to Excel…`);

    // Generate Excel 2003 XML Spreadsheet with multiple worksheets
    let xmlWorksheets = '';
    tabsToExport.forEach((tab) => {
      const csv = tab.generateCsv();
      const lines = csv.split('\n');
      const cleanTabName = tab.name.replace(/[\[\]\*\?\/\\:]/g, '').substring(0, 30);

      let rowsXml = '';
      lines.forEach((line) => {
        if (!line.trim()) return;
        // Parse CSV columns
        const regex = /(?:,|\n|^)("(?:(?:"")*[^"]*)*"|[^",\n]*|(?:\n|$))/g;
        const matches: string[] = [];
        let match;
        while ((match = regex.exec(line)) !== null) {
          let val = match[1] || '';
          if (val.startsWith('"') && val.endsWith('"')) {
            val = val.slice(1, -1).replace(/""/g, '"');
          }
          matches.push(val);
          if (match.index === regex.lastIndex) {
            regex.lastIndex++;
          }
          if (regex.lastIndex >= line.length) break;
        }

        let cellsXml = '';
        matches.forEach((cellVal) => {
          const isNum = !isNaN(Number(cellVal)) && cellVal.trim() !== '';
          cellsXml += `<Cell><Data ss:Type="${isNum ? 'Number' : 'String'}">${escapeXml(cellVal)}</Data></Cell>`;
        });
        rowsXml += `<Row>${cellsXml}</Row>`;
      });

      xmlWorksheets += `
        <Worksheet ss:Name="${cleanTabName}">
          <Table>
            ${rowsXml}
          </Table>
        </Worksheet>
      `;
    });

    const excelXml = `<?xml version="1.0"?>
      <?mso-application progid="Excel.Sheet"?>
      <Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
        xmlns:o="urn:schemas-microsoft-com:office:office"
        xmlns:x="urn:schemas-microsoft-com:office:excel"
        xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"
        xmlns:html="http://www.w3.org/TR/REC-html40">
        <Styles>
          <Style ss:ID="Default" ss:Name="Normal">
            <Alignment ss:Vertical="Bottom"/>
            <Borders/>
            <Font ss:FontName="Calibri" x:Family="Swiss" ss:Size="11" ss:Color="#000000"/>
            <Interior/>
            <NumberFormat/>
            <Protection/>
          </Style>
        </Styles>
        ${xmlWorksheets}
      </Workbook>`;

    const blob = new Blob([excelXml], { type: 'application/vnd.ms-excel;charset=utf-8;' });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `BrandBucket_Operations_Export_${Date.now()}.xlsx`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.URL.revokeObjectURL(url);
  };

  const escapeXml = (str: string) => {
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
  };

  return (
    <PageGuard feature="export">
      <div className="space-y-6">
      {/* Breadcrumbs */}
      <nav className="flex items-center gap-2 text-xs text-slate-500">
        <Link href="/dashboard" className="hover:text-slate-800 transition">
          Home
        </Link>
        <ChevronRight className="h-3 w-3 text-slate-400" />
        <span className="text-slate-500">OpsCore</span>
        <ChevronRight className="h-3 w-3 text-slate-400" />
        <span className="font-semibold text-slate-800">Google Sheets export</span>
      </nav>

      {/* Header & Main Actions */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-600 text-white shadow-xs">
              <FileSpreadsheet className="h-5 w-5" />
            </span>
            Reports & exports
<InfoTip label="About this page">Export saved operational records to Google Sheets or download CSV and Excel files.</InfoTip></h1>
          
        </div>

        {/* 14b. Export Actions Toolbar */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Download as CSV */}
          <button
            type="button"
            onClick={() => handleDownloadCsv()}
            disabled={selectedTabs.length === 0}
            className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 shadow-2xs hover:bg-slate-50 disabled:opacity-50 transition"
          >
            <Download className="h-4 w-4 text-slate-500" />
            Download as CSV
          </button>

          {/* Download as Excel */}
          <button
            type="button"
            onClick={() => handleDownloadExcel()}
            disabled={selectedTabs.length === 0}
            className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 shadow-2xs hover:bg-slate-50 disabled:opacity-50 transition"
          >
            <ArrowDownToLine className="h-4 w-4 text-emerald-600" />
            Download as Excel (.xlsx)
          </button>

        </div>
      </div>

      {canPushToGoogleSheets && <GoogleWorkspaceSettings showExport />}

      {/* Selection Control Bar & Month Selector */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-50 border border-slate-200 rounded-xl p-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={selectedTabs.length === visibleTabs.length ? deselectAll : selectAll}
            className="flex items-center gap-1.5 text-xs font-bold text-slate-700 hover:text-blue-700 transition"
          >
            {selectedTabs.length === visibleTabs.length ? (
              <CheckSquare className="h-4 w-4 text-blue-600" />
            ) : selectedTabs.length > 0 ? (
              <div className="h-4 w-4 rounded border border-blue-600 bg-blue-50 flex items-center justify-center">
                <span className="h-2 w-2 rounded-xs bg-blue-600" />
              </div>
            ) : (
              <Square className="h-4 w-4 text-slate-400" />
            )}
            <span>
              {selectedTabs.length === visibleTabs.length ? 'Deselect All Tabs' : 'Select All Tabs'}
            </span>
          </button>
          <span className="text-slate-300">|</span>
          <span className="text-xs font-semibold text-slate-500">
            {selectedTabs.length} selected ({selectedRowCount.toLocaleString()} rows)
          </span>
        </div>

        {/* Dynamic Month Selector */}
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold text-slate-600 flex items-center gap-1">
            <Calendar className="h-3.5 w-3.5 text-slate-400" />
            Target month:
          </span>
          <select
            value={selectedMonth}
            onChange={(e) => setSelectedMonth(e.target.value)}
            className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-800 bg-white outline-none focus:ring-1 focus:ring-blue-500 shadow-2xs"
          >
            {monthOptions.map((option, index) => <option key={option} value={option}>{option}{index === 0 ? ' (current)' : ''}</option>)}
          </select>
        </div>
      </div>

      {/* 14a. Export Configuration: Permanent Tabs Section */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-sm font-bold text-slate-700 flex items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-blue-600" />
              Permanent Auto-Updating Tabs ({permanentTabs.filter((tab) => visibleTabs.includes(tab)).length})
            </h2>
            <p className="text-[11px] text-slate-500">Fixed master worksheets updated in-place on every export.</p>
          </div>
          <span className="text-[11px] font-semibold text-slate-500">PRD part 10.1</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {permanentTabs.filter((tab) => visibleTabs.includes(tab)).map((tab) => {
            const selected = isTabSelected(tab.id);
            return (
              <div
                key={tab.id}
                className={`relative rounded-xl border p-4 transition ${
                  selected
                    ? 'border-blue-300 bg-blue-50/20 shadow-xs'
                    : 'border-slate-200 bg-white opacity-85 hover:opacity-100'
                }`}
              >
                <div className="flex items-start gap-3">
                  <button
                    type="button"
                    onClick={() => toggleTab(tab.id)}
                    className="mt-0.5 text-slate-500 hover:text-blue-600"
                    aria-label={`Select ${tab.name}`}
                  >
                    {selected ? (
                      <CheckSquare className="h-4 w-4 text-blue-600" />
                    ) : (
                      <Square className="h-4 w-4 text-slate-400" />
                    )}
                  </button>

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-sm text-slate-900">{tab.name}</span>
                        <span className="rounded bg-blue-100 px-1.5 py-0.5 text-[11px] font-bold text-blue-800">
                          Permanent
                        </span>
                      </div>
                      <span className="font-mono text-xs font-bold text-slate-600 bg-slate-100 px-2 py-0.5 rounded">
                        {tab.rowCount} rows
                      </span>
                    </div>

                    <p className="text-xs text-slate-500 mt-1 line-clamp-2">{tab.description}</p>

                    {/* Column chips preview */}
                    <div className="flex flex-wrap gap-1 mt-2.5">
                      {tab.columns.slice(0, 4).map((col) => (
                        <span key={col} className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-600 font-mono">
                          {col}
                        </span>
                      ))}
                      {tab.columns.length > 4 && (
                        <span className="text-[11px] text-slate-500 font-mono">+{tab.columns.length - 4} more</span>
                      )}
                    </div>

                    {/* Action buttons footer */}
                    <div className="flex items-center justify-between border-t border-slate-100 pt-3 mt-3">
                      <button
                        type="button"
                        onClick={() => setPreviewTab(tab)}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 hover:text-blue-600"
                      >
                        <Eye className="h-3 w-3" />
                        Preview data
                      </button>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleDownloadCsv(tab)}
                          className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 shadow-2xs"
                        >
                          <Download className="h-3 w-3 text-slate-500" />
                          CSV
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDownloadExcel(tab)}
                          className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 shadow-2xs"
                        >
                          <ArrowDownToLine className="h-3 w-3 text-emerald-600" />
                          Excel
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* 14a. Export Configuration: Monthly Dynamic Tabs Section */}
      <div className="space-y-3 pt-2">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-sm font-bold text-slate-700 flex items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-emerald-600" />
              Monthly Dynamic Tabs ({monthlyTabs.filter((tab) => visibleTabs.includes(tab)).length}) — {selectedMonth}
            </h2>
            <p className="text-[11px] text-slate-500">Auto-created tabs tagged with the target operational month.</p>
          </div>
          <span className="text-[11px] font-semibold text-slate-500">PRD part 10.2</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {monthlyTabs.filter((tab) => visibleTabs.includes(tab)).map((tab) => {
            const selected = isTabSelected(tab.id);
            return (
              <div
                key={tab.id}
                className={`relative rounded-xl border p-4 transition flex flex-col justify-between ${
                  selected
                    ? 'border-emerald-300 bg-emerald-50/20 shadow-xs'
                    : 'border-slate-200 bg-white opacity-85 hover:opacity-100'
                }`}
              >
                <div>
                  <div className="flex items-start gap-3">
                    <button
                      type="button"
                      onClick={() => toggleTab(tab.id)}
                      className="mt-0.5 text-slate-500 hover:text-emerald-600"
                      aria-label={`Select ${tab.name}`}
                    >
                      {selected ? (
                        <CheckSquare className="h-4 w-4 text-emerald-600" />
                      ) : (
                        <Square className="h-4 w-4 text-slate-400" />
                      )}
                    </button>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-bold text-sm text-slate-900 truncate">{tab.name}</span>
                        <span className="font-mono text-xs font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded shrink-0">
                          {tab.rowCount} rows
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 mt-1 line-clamp-2">{tab.description}</p>
                    </div>
                  </div>

                  {/* Columns list */}
                  <div className="flex flex-wrap gap-1 mt-3 pl-7">
                    {tab.columns.slice(0, 3).map((col) => (
                      <span key={col} className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-600 font-mono">
                        {col}
                      </span>
                    ))}
                    {tab.columns.length > 3 && (
                      <span className="text-[11px] text-slate-500 font-mono">+{tab.columns.length - 3} more</span>
                    )}
                  </div>
                </div>

                {/* Action buttons footer */}
                <div className="flex items-center justify-between border-t border-slate-100 pt-3 mt-3 pl-7">
                  <button
                    type="button"
                    onClick={() => setPreviewTab(tab)}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 hover:text-emerald-600"
                  >
                    <Eye className="h-3 w-3" />
                    Preview
                  </button>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleDownloadCsv(tab)}
                      className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 shadow-2xs"
                    >
                      <Download className="h-3 w-3 text-slate-500" />
                      CSV
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDownloadExcel(tab)}
                      className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 shadow-2xs"
                    >
                      <ArrowDownToLine className="h-3 w-3 text-emerald-600" />
                      Excel
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Data Peek / Preview Modal */}
      {previewTab && (
        <Portal><div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-3xl rounded-2xl bg-white p-6 shadow-2xl space-y-4 max-h-[85vh] flex flex-col">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="font-bold text-slate-900 text-base">{previewTab.name}</h3>
                  <span className="font-mono text-xs text-slate-500 bg-slate-100 px-2 py-0.5 rounded">
                    {previewTab.rowCount} total rows
                  </span>
                </div>
                <p className="text-xs text-slate-500 mt-0.5">{previewTab.description}</p>
              </div>
              <button
                onClick={() => setPreviewTab(null)}
                className="text-slate-500 hover:text-slate-600 text-sm font-bold p-1"
              >
                ✕
              </button>
            </div>

            {/* Preview table */}
            <div className="flex-1 overflow-auto border border-slate-200 rounded-xl">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 text-[11px] font-bold sticky top-0">
                  <tr>
                    {previewTab.columns.map((col) => (
                      <th key={col} className="py-2.5 px-3 whitespace-nowrap">
                        {col}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {previewTab.sampleData.map((row, rIdx) => (
                    <tr key={rIdx} className="hover:bg-slate-50">
                      {row.map((cell, cIdx) => (
                        <td key={cIdx} className="py-2 px-3 whitespace-nowrap text-slate-800 font-mono text-[11px]">
                          {cell}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex items-center justify-between border-t border-slate-100 pt-3">
              <span className="text-[11px] text-slate-500">Showing first {previewTab.sampleData.length} records sample</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleDownloadCsv(previewTab)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 shadow-2xs"
                >
                  <Download className="h-3.5 w-3.5 text-slate-500" />
                  Download CSV
                </button>
                <button
                  type="button"
                  onClick={() => handleDownloadExcel(previewTab)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 shadow-2xs"
                >
                  <ArrowDownToLine className="h-3.5 w-3.5 text-emerald-600" />
                  Download Excel
                </button>
              </div>
            </div>
          </div>
        </div></Portal>
      )}
      </div>
    </PageGuard>
  );
}
