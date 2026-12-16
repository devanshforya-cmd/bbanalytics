'use client';

import React, { useEffect, useState } from 'react';
import { Link2, Plus, X } from 'lucide-react';
import Portal from '@/components/common/Portal';
import { db } from '@/lib/db/db-service';
import type { InfluencerContent, MarketingSend } from '@/lib/types';
import { contentSummary } from '@/lib/marketing';
import { displayDocumentId } from '@/lib/document-ids';
import { useCalendarPreference } from '@/lib/hooks/useCalendarPreference';
import { syncManager } from '@/lib/offline-sync';
import { toast } from '@/components/common/Toast';

const shell = 'fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-sm';

function useEscape(onClose: () => void) {
  useEffect(() => {
    const handler = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [onClose]);
}

const sync = async () => { try { await syncManager.forceSyncNow(); } catch { /* The change stays queued on this device. */ } };
const sendLine = (send: MarketingSend) => send.items.map((item) => `${item.quantity}× ${item.productName}${item.isCombo ? ' (combo)' : ''}`).join(', ');

/**
 * From a send: tick the content pieces that belong to it. Ticked pieces are linked, unticked ones that were
 * linked are released. Only this influencer's own content is listed, so nothing can be mixed up.
 */
export function LinkContentToSendModal({ send, content, sends, onAddNew, onClose }: {
  send: MarketingSend; content: InfluencerContent[]; sends: MarketingSend[]; onAddNew: () => void; onClose: () => void;
}) {
  const { formatDate } = useCalendarPreference();
  useEscape(onClose);
  const [picked, setPicked] = useState<Set<string>>(() => new Set(content.filter((piece) => piece.sendId === send.id).map((piece) => piece.id)));
  const [saving, setSaving] = useState(false);
  const otherSend = (piece: InfluencerContent) => piece.sendId && piece.sendId !== send.id ? sends.find((entry) => entry.id === piece.sendId) : undefined;
  const toggle = (id: string) => setPicked((current) => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const before = new Set(content.filter((piece) => piece.sendId === send.id).map((piece) => piece.id));
  const changed = picked.size !== before.size || [...picked].some((id) => !before.has(id));

  const save = async () => {
    setSaving(true);
    try {
      const result = db.setSendContent(send.id, [...picked]);
      await sync();
      const parts = [result.linked ? `${result.linked} linked` : '', result.unlinked ? `${result.unlinked} unlinked` : ''].filter(Boolean);
      toast.success('Send updated', parts.join(', ') || undefined);
      onClose();
    } catch (problem) { toast.error(problem instanceof Error ? problem.message : 'The link could not be saved.'); setSaving(false); }
  };

  return (
    <Portal><div className={shell} role="dialog" aria-modal="true" aria-label={`Link content to ${displayDocumentId(send.sendNumber)}`}>
      <div className="flex max-h-[88vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
        <div className="flex items-start justify-between gap-3 p-5 pb-3">
          <div className="flex items-start gap-3">
            <div className="shrink-0 rounded-xl bg-blue-100 p-2.5 text-blue-600"><Link2 className="h-5 w-5" /></div>
            <div>
              <h3 className="text-base font-bold leading-tight text-slate-900">Link content to {displayDocumentId(send.sendNumber)}</h3>
              <p className="mt-1 text-xs leading-relaxed text-slate-500">{sendLine(send)}. Tick the pieces that were made for this send.</p>
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="shrink-0 rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"><X className="h-4 w-4" /></button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-4">
          {!content.length ? (
            <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 p-6 text-center">
              <p className="text-sm font-bold text-slate-700">No content saved for this influencer yet</p>
              <p className="mt-0.5 text-xs text-slate-500">Add the content now and it will be linked to this send.</p>
            </div>
          ) : (
            <ul className="space-y-2">
              {content.map((piece) => {
                const elsewhere = otherSend(piece);
                const on = picked.has(piece.id);
                return (
                  <li key={piece.id}>
                    <label className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 text-xs transition ${on ? 'border-blue-400 bg-blue-50/60' : 'border-slate-200 hover:bg-slate-50'}`}>
                      <input type="checkbox" checked={on} onChange={() => toggle(piece.id)} className="mt-0.5 h-4 w-4 rounded border-slate-300" />
                      <span className="min-w-0 flex-1">
                        <span className="block font-bold text-slate-900">{contentSummary(piece)}</span>
                        <span className="block text-[11px] text-slate-500">Posted {formatDate(piece.datePostedAd, piece.datePostedBs)}{piece.productNames?.length ? ` · ${piece.productNames.join(', ')}` : ''}</span>
                        {piece.sendId === send.id && <span className="mt-1 inline-block rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-bold text-emerald-700">Linked to this send</span>}
                        {elsewhere && <span className="mt-1 block text-[11px] font-semibold text-amber-700">{on ? 'Will move here from' : 'Now linked to'} {displayDocumentId(elsewhere.sendNumber)}</span>}
                        {!piece.sendId && <span className="mt-1 inline-block rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">Not linked to any send</span>}
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/50 px-5 py-4">
          <button type="button" onClick={onAddNew} className="inline-flex items-center gap-1 text-xs font-bold text-blue-700 hover:underline"><Plus className="h-3.5 w-3.5" /> Add new content instead</button>
          <div className="flex gap-2">
            <button type="button" onClick={onClose} className="rounded-lg border border-slate-200 px-4 py-2.5 text-xs font-semibold text-slate-600 hover:bg-slate-100">Cancel</button>
            <button type="button" onClick={() => void save()} disabled={saving || !changed} className="rounded-lg bg-blue-600 px-5 py-2.5 text-xs font-bold text-white shadow hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-blue-300">{saving ? 'Saving…' : 'Save links'}</button>
          </div>
        </div>
      </div>
    </div></Portal>
  );
}

/**
 * From a piece of content: choose which send it belongs to, or none. Only this influencer's own sends are listed.
 */
export function LinkSendToContentModal({ piece, sends, content, onClose }: {
  piece: InfluencerContent; sends: MarketingSend[]; content: InfluencerContent[]; onClose: () => void;
}) {
  const { formatDate } = useCalendarPreference();
  useEscape(onClose);
  const [chosen, setChosen] = useState(piece.sendId || '');
  const [saving, setSaving] = useState(false);
  const live = sends.filter((send) => send.status !== 'CANCELLED' || send.id === piece.sendId);

  const save = async () => {
    setSaving(true);
    try {
      db.linkContentToSend(piece.id, chosen || undefined);
      await sync();
      toast.success(chosen ? 'Content linked' : 'Content unlinked', chosen ? 'The send is now marked Content received.' : undefined);
      onClose();
    } catch (problem) { toast.error(problem instanceof Error ? problem.message : 'The link could not be saved.'); setSaving(false); }
  };

  return (
    <Portal><div className={shell} role="dialog" aria-modal="true" aria-label="Link this content to a send">
      <div className="flex max-h-[88vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
        <div className="flex items-start justify-between gap-3 p-5 pb-3">
          <div className="flex items-start gap-3">
            <div className="shrink-0 rounded-xl bg-blue-100 p-2.5 text-blue-600"><Link2 className="h-5 w-5" /></div>
            <div>
              <h3 className="text-base font-bold leading-tight text-slate-900">Which send is this content for?</h3>
              <p className="mt-1 text-xs leading-relaxed text-slate-500">{contentSummary(piece)} · posted {formatDate(piece.datePostedAd, piece.datePostedBs)}</p>
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="shrink-0 rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"><X className="h-4 w-4" /></button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-4">
          <ul className="space-y-2" role="radiogroup" aria-label="Sends">
            <li>
              <label className={`flex cursor-pointer items-center gap-3 rounded-xl border p-3 text-xs ${chosen === '' ? 'border-blue-400 bg-blue-50/60' : 'border-slate-200 hover:bg-slate-50'}`}>
                <input type="radio" name="send" checked={chosen === ''} onChange={() => setChosen('')} className="h-4 w-4" />
                <span className="font-bold text-slate-800">Not linked to any send</span>
              </label>
            </li>
            {live.map((send) => {
              const others = content.filter((entry) => entry.sendId === send.id && entry.id !== piece.id).length;
              return (
                <li key={send.id}>
                  <label className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 text-xs ${chosen === send.id ? 'border-blue-400 bg-blue-50/60' : 'border-slate-200 hover:bg-slate-50'}`}>
                    <input type="radio" name="send" checked={chosen === send.id} onChange={() => setChosen(send.id)} className="mt-0.5 h-4 w-4" />
                    <span className="min-w-0 flex-1">
                      <span className="block"><span className="font-mono font-black text-slate-900">{displayDocumentId(send.sendNumber)}</span> <span className="text-slate-500">· sent {formatDate(send.sentDateAd, send.sentDateBs)}</span></span>
                      <span className="block text-slate-700">{sendLine(send)}</span>
                      {others > 0 && <span className="mt-0.5 block text-[11px] text-slate-500">Already has {others} other content piece{others === 1 ? '' : 's'}</span>}
                      {send.status === 'CANCELLED' && <span className="mt-0.5 block text-[11px] font-semibold text-amber-700">This send is cancelled</span>}
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
          {!live.length && <p className="mt-3 text-xs text-slate-500">This influencer has no sends to link to. Record one with Send products first.</p>}
        </div>

        <div className="flex justify-end gap-2 border-t border-slate-100 bg-slate-50/50 px-5 py-4">
          <button type="button" onClick={onClose} className="rounded-lg border border-slate-200 px-4 py-2.5 text-xs font-semibold text-slate-600 hover:bg-slate-100">Cancel</button>
          <button type="button" onClick={() => void save()} disabled={saving || chosen === (piece.sendId || '')} className="rounded-lg bg-blue-600 px-5 py-2.5 text-xs font-bold text-white shadow hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-blue-300">{saving ? 'Saving…' : 'Save'}</button>
        </div>
      </div>
    </div></Portal>
  );
}
