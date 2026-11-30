'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Camera, X } from 'lucide-react';
import Portal from '@/components/common/Portal';

/** Phones and tablets open their own camera from a file input; computers need the in-page camera. */
export const hasNativeCamera = () => typeof window !== 'undefined' && (window.matchMedia?.('(pointer: coarse)').matches || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent));

/**
 * Takes a photo with the device camera inside the page. Used where a photo must be taken now
 * (shelf photos) and choosing an old picture from the gallery is not allowed.
 */
export default function LiveCamera({ onPhoto, onClose, title = 'Take a photo' }: { onPhoto: (file: File) => void; onClose: () => void; title?: string }) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState('');
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let cancelled = false;
    if (!navigator.mediaDevices?.getUserMedia) { setError('This browser cannot open the camera. Use the app on your phone.'); return; }
    navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1920 } }, audio: false })
      .then((s) => {
        if (cancelled) { s.getTracks().forEach((t) => t.stop()); return; }
        stream = s;
        if (video.current) { video.current.srcObject = s; void video.current.play().then(() => setReady(true)).catch(() => setReady(true)); }
      })
      .catch((e: unknown) => setError(e instanceof DOMException && e.name === 'NotAllowedError'
        ? 'Camera access is blocked. Click the camera icon in the address bar, choose Allow, then try again.'
        : 'No camera was found on this device. Use the app on your phone.'));
    return () => { cancelled = true; stream?.getTracks().forEach((t) => t.stop()); };
  }, []);

  const snap = () => {
    const v = video.current;
    if (!v || !v.videoWidth) return;
    const canvas = document.createElement('canvas');
    canvas.width = v.videoWidth; canvas.height = v.videoHeight;
    canvas.getContext('2d')?.drawImage(v, 0, 0);
    canvas.toBlob((blob) => {
      if (!blob) return;
      onPhoto(new File([blob], `photo-${Date.now()}.jpg`, { type: 'image/jpeg', lastModified: Date.now() }));
      onClose();
    }, 'image/jpeg', 0.9);
  };

  return (
    <Portal><div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/80 p-4" role="dialog" aria-modal="true" aria-label={title}>
      <div className="w-full max-w-lg space-y-3 rounded-2xl bg-white p-4">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-slate-900">{title}</h3>
          <button type="button" onClick={onClose} aria-label="Close camera" className="rounded-lg p-1 text-slate-500 hover:bg-slate-100"><X className="h-5 w-5" /></button>
        </div>
        {error ? <p role="alert" className="rounded-lg bg-rose-50 p-3 text-xs text-rose-800">{error}</p> : (
          <video ref={video} playsInline muted className="aspect-[4/3] w-full rounded-xl bg-slate-900 object-cover" />
        )}
        <button type="button" onClick={snap} disabled={!ready || !!error} className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-blue-600 font-bold text-white hover:bg-blue-700 disabled:opacity-50">
          <Camera className="h-5 w-5" /> Take photo
        </button>
      </div>
    </div></Portal>
  );
}
