'use client';

import React, { useState } from 'react';
import MobileBottomSheet from '@/components/common/MobileBottomSheet';
import { canSeeMoney } from '@/components/common/Money';
import { toast } from '@/components/common/Toast';
import { db } from '@/lib/db/db-service';
import { syncManager } from '@/lib/offline-sync';
import { useSubmitGuard } from '@/hooks/useSubmitGuard';
import { displayDocumentId } from '@/lib/document-ids';
import { collaborationProblem, COLLABORATION_LABEL } from '@/lib/marketing';
import type { CollaborationType, MarketingSend } from '@/lib/types';
import CollaborationTypeField from './CollaborationTypeField';

/**
 * Marks a send as a PR package or as paid content. This is how sends recorded before the type
 * existed get one, and how a wrong mark is corrected.
 */
export default function CollaborationEditor({ send, onClose, onSaved }: { send: MarketingSend; onClose: () => void; onSaved: () => void }) {
  const moneyVisible = canSeeMoney();
  const { isSubmitting, guardedSubmit } = useSubmitGuard();
  const [type, setType] = useState<CollaborationType | ''>(send.collaborationType || '');
  const [fee, setFee] = useState(moneyVisible && send.creatorFee ? String(send.creatorFee) : '');
  const [errors, setErrors] = useState<{ type?: string; fee?: string }>({});

  const save = () => guardedSubmit(async () => {
    if (!type) { setErrors({ type: 'Choose PR package or Paid content.' }); return; }
    const amount = type === 'PAID' ? Number(fee) : undefined;
    const problem = collaborationProblem(type, amount);
    if (problem) { setErrors({ fee: problem }); return; }
    try {
      db.setMarketingSendCollaboration(send.id, type, amount);
      try { await syncManager.forceSyncNow(); } catch { /* The change stays in the sync queue. */ }
      toast.success(`${displayDocumentId(send.sendNumber)} marked as ${COLLABORATION_LABEL[type]}`);
      onSaved();
    } catch (problemSaving) { toast.error(problemSaving instanceof Error ? problemSaving.message : 'The change could not be saved.'); }
  });

  return (
    <MobileBottomSheet isOpen onClose={() => { if (!isSubmitting) onClose(); }} title={`Mark ${displayDocumentId(send.sendNumber)}`} subtitle={`${send.influencerName} · was this PR or paid?`}
      footer={(
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} disabled={isSubmitting} className="btn btn-secondary">Cancel</button>
          <button type="button" onClick={save} disabled={isSubmitting || !type} className="rounded-lg bg-purple-600 px-5 py-2 text-xs font-bold text-white shadow-xs hover:bg-purple-700 disabled:cursor-not-allowed disabled:bg-purple-300">{isSubmitting ? 'Saving…' : 'Save'}</button>
        </div>
      )}>
      <div className="p-5 text-xs">
        <CollaborationTypeField idPrefix="mark-collab" label="Type of collaboration" type={type} fee={fee}
          onType={(next) => { setType(next); setErrors({}); }} onFee={(next) => { setFee(next); setErrors({}); }} error={errors.type} feeError={errors.fee}
          paidDisabledNote={moneyVisible ? undefined : 'Your role does not include money, so only PR package can be chosen here. Ask someone whose role includes money to mark paid ones.'} />
      </div>
    </MobileBottomSheet>
  );
}
