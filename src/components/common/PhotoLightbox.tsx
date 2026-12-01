'use client';

import React, { useEffect, useState } from 'react';
import { ExternalLink, ImageOff, Loader2, X } from 'lucide-react';
import Portal from '@/components/common/Portal';
import { driveFileId, isInlineFile } from '@/lib/photo-links';
import { photoThumbUrl } from '@/lib/photo-thumb';

/**
 * A photo shown large. A saved photo opens straight away with its small copy (already on screen in
 * the tile that was tapped), then sharpens when the full photo has arrived. If the full photo cannot
 * load, the small copy stays and a note says so, instead of an empty box.
 */
export function FullPhoto({ src, alt, className = 'inline-block max-w-full', imgClassName = 'max-h-[80vh] w-auto max-w-full object-contain', style }: { src: string; alt: string; className?: string; imgClassName?: string; style?: React.CSSProperties }) {
  const small = photoThumbUrl(src);
  const hasSmallCopy = small !== src;
  const [phase, setPhase] = useState<'loading' | 'ready' | 'failed'>(hasSmallCopy ? 'loading' : 'ready');
  const [attempt, setAttempt] = useState(0);
  const [smallFailed, setSmallFailed] = useState(false);

  useEffect(() => { setPhase(hasSmallCopy ? 'loading' : 'ready'); setAttempt(0); setSmallFailed(false); }, [src, hasSmallCopy]);

  // Load the full photo in the background and swap it in when it is complete.
  useEffect(() => {
    if (!hasSmallCopy) return;
    let cancelled = false;
    const image = new window.Image();
    image.decoding = 'async';
    image.onload = () => { if (!cancelled) setPhase('ready'); };
    image.onerror = () => { if (!cancelled) { if (attempt === 0) setAttempt(1); else setPhase('failed'); } };
    image.src = attempt ? `${src}${src.includes('?') ? '&' : '?'}retry=${attempt}` : src;
    return () => { cancelled = true; image.onload = null; image.onerror = null; };
  }, [src, hasSmallCopy, attempt]);

  const id = driveFileId(src);
  const shown = phase === 'ready' ? (attempt && !isInlineFile(src) ? `${src}${src.includes('?') ? '&' : '?'}retry=${attempt}` : src) : small;
  const nothingToShow = phase === 'failed' && smallFailed;

  if (nothingToShow) return (
    <div className={`flex min-h-40 min-w-56 flex-col items-center justify-center gap-1.5 rounded-xl bg-slate-100 p-6 text-center text-xs text-slate-600 ${className}`} role="img" aria-label={`${alt}: could not load`}>
      <ImageOff className="h-6 w-6 text-slate-400" aria-hidden="true" />
      <span className="font-semibold">Photo could not load</span>
      <button type="button" onClick={() => { setSmallFailed(false); setAttempt((n) => n + 1); setPhase('loading'); }} className="font-semibold text-blue-700 underline">Try again</button>
      {id && <a href={`https://drive.google.com/file/d/${id}/view`} target="_blank" rel="noreferrer" className="font-semibold text-blue-700 underline">Open in Drive</a>}
    </div>
  );

  return (
    <div className={`relative ${className}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img key={shown} src={shown} alt={alt} decoding="async" fetchPriority="high" className={`${imgClassName} ${phase === 'loading' ? 'blur-[1px]' : ''}`} style={style}
        onError={() => { if (phase !== 'ready') setSmallFailed(true); }} />
      {phase === 'loading' && !smallFailed && (
        <span className="pointer-events-none absolute bottom-2 left-2 flex items-center gap-1.5 rounded-full bg-black/65 px-2.5 py-1 text-[11px] font-semibold text-white" role="status">
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> Loading full photo…
        </span>
      )}
      {phase === 'loading' && smallFailed && (
        <span className="absolute inset-0 flex items-center justify-center bg-slate-100/80" role="status"><Loader2 className="h-6 w-6 animate-spin text-slate-500" aria-hidden="true" /></span>
      )}
      {phase === 'failed' && (
        <span className="absolute inset-x-2 bottom-2 flex flex-wrap items-center justify-center gap-x-3 gap-y-0.5 rounded-lg bg-black/70 px-2.5 py-1.5 text-[11px] font-semibold text-white" role="status">
          Full photo could not load.
          <button type="button" onClick={() => { setPhase('loading'); setAttempt((n) => n + 1); }} className="underline">Try again</button>
          {id && <a href={`https://drive.google.com/file/d/${id}/view`} target="_blank" rel="noreferrer" className="underline">Open in Drive</a>}
        </span>
      )}
    </div>
  );
}

/** Full-screen viewer for one photo. Click outside, press Escape or use the button to close it. */
export default function PhotoLightbox({ src, alt, title, onClose }: { src: string; alt: string; title?: string; onClose: () => void }) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const opensInTab = /^(https?:|\/)/.test(src);
  return (
    <Portal>
      <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/85 p-3 sm:p-4" role="dialog" aria-modal="true" aria-label={title || alt} onClick={onClose}>
        <div className="relative flex max-h-full max-w-4xl flex-col items-center rounded-2xl bg-white p-2" onClick={(event) => event.stopPropagation()}>
          <div className="flex w-full items-center justify-between gap-3 px-2 pb-2">
            <p className="truncate text-sm font-semibold text-slate-900">{title || alt}</p>
            <div className="flex shrink-0 items-center gap-1.5">
              {opensInTab && <a href={src} target="_blank" rel="noreferrer" aria-label="Open the photo in a new tab" className="rounded-full bg-slate-100 p-1.5 text-slate-700 hover:bg-slate-200"><ExternalLink className="h-4 w-4" /></a>}
              <button type="button" onClick={onClose} aria-label="Close" className="rounded-full bg-slate-900/80 p-1.5 text-white hover:bg-slate-900"><X className="h-4 w-4" /></button>
            </div>
          </div>
          <div className="flex min-h-0 w-full flex-1 items-center justify-center overflow-auto rounded-xl bg-slate-50">
            <FullPhoto src={src} alt={alt} imgClassName="mx-auto max-h-[78vh] w-auto max-w-full object-contain" />
          </div>
        </div>
      </div>
    </Portal>
  );
}
