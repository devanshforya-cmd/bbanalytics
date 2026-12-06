'use client';

import StoredPhoto from '@/components/common/StoredPhoto';
import PhotoLightbox from '@/components/common/PhotoLightbox';
import React, { useState, useRef, useEffect } from 'react';
import { compressImage, uploadImage, UploadResult, type PhotoFeature } from '@/lib/file-upload';
import { trustedCaptureTime } from '@/lib/photo-naming';
import { trackUpload } from '@/lib/photo-capture';
import LiveCamera, { hasNativeCamera } from '@/components/common/LiveCamera';
import {
  Camera,
  Upload,
  X,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Eye,
  Maximize2,
  Lightbulb,
} from 'lucide-react';

export interface CameraCaptureProps {
  onCapture?: (files: File[]) => void;
  onUpload?: (results: UploadResult[]) => void;
  maxFiles?: number;
  label?: string;
  sublabel?: string;
  folder?: string;
  existingUrls?: string[];
  onRemoveExisting?: (index: number) => void;
  autoCompress?: boolean;
  disabled?: boolean;
  className?: string;
  /** Told when photos start and finish uploading, so the form can wait before saving. */
  onBusyChange?: (busy: boolean) => void;
  /** Only a photo taken now: no choosing from the gallery or files. */
  cameraOnly?: boolean;
  /** The store the photo is of: it is filed in that store's folder in Drive and its name starts with it. */
  store?: string;
}

interface CapturedItem {
  id: string;
  file: File;
  previewUrl: string;
  originalSize: number;
  compressedSize: number;
  isCompressing: boolean;
}

export default function CameraCapture({
  onCapture,
  onUpload,
  maxFiles = 4,
  label = 'Capture Photo Evidence',
  sublabel,
  folder = 'beat_plans',
  existingUrls = [],
  onRemoveExisting,
  autoCompress = true,
  disabled = false,
  className = '',
  onBusyChange,
  cameraOnly = false,
  store,
}: CameraCaptureProps) {
  const [liveCamera, setLiveCamera] = useState(false);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [capturedItems, setCapturedItems] = useState<CapturedItem[]>([]);
  const [isProcessing, setIsProcessing] = useState(false);
  const [uploadError, setUploadError] = useState('');
  /** What the last save did, e.g. "2 photos saved to Drive · 9.8 MB → 610 KB". */
  const [savedNote, setSavedNote] = useState('');
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  /** Photos being prepared and sent to Drive right now, shown as tiles with a spinner. */
  const [pending, setPending] = useState<{ id: string; previewUrl: string; step: 'preparing' | 'uploading' }[]>([]);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  useEffect(() => { onBusyChange?.(isProcessing); }, [isProcessing, onBusyChange]);

  const totalCount = existingUrls.length + capturedItems.length;
  const canAddMore = totalCount < maxFiles;

  const handleFilesSelected = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0 || disabled) return;

    const rawFiles = Array.from(fileList);
    const availableSlots = maxFiles - totalCount;
    const filesToProcess = rawFiles.slice(0, availableSlots);

    if (filesToProcess.length === 0) return;

    // Show every chosen photo straight away, with a spinner until it is saved.
    const tiles = filesToProcess.map((file, index) => ({ id: `up-${Date.now()}-${index}`, previewUrl: URL.createObjectURL(file), step: 'preparing' as const }));
    if (onUpload) setPending((current) => [...current, ...tiles]);
    setProgress({ done: 0, total: filesToProcess.length });
    setIsProcessing(true);
    setUploadError('');
    setSavedNote('');

    const newItems: CapturedItem[] = [];
    const processedFiles: File[] = [];
    const savedBytes = { original: 0, final: 0, offline: 0 };
    const uploadResults: UploadResult[] = [];

    for (const [fileIndex, rawFile] of filesToProcess.entries()) {
      const originalSize = rawFile.size;
      const tile = tiles[fileIndex];
      let finalFile = rawFile;

      if (autoCompress && rawFile.type.startsWith('image/')) {
        try {
          finalFile = await compressImage(rawFile);
        } catch {
          finalFile = rawFile;
        }
      }

      processedFiles.push(finalFile);

      // Create object URL for instant preview
      const previewUrl = URL.createObjectURL(finalFile);
      const itemId = `cap-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;

      newItems.push({
        id: itemId,
        file: finalFile,
        previewUrl,
        originalSize,
        compressedSize: finalFile.size,
        isCompressing: false,
      });

      if (onUpload) {
        // Saved photos are shown by the form through existingUrls, so they are not kept here too.
        const shown = newItems.pop();
        if (shown) URL.revokeObjectURL(shown.previewUrl);
        processedFiles.pop();
        setPending((current) => current.map((entry) => entry.id === tile.id ? { ...entry, step: 'uploading' } : entry));
        try {
          const res = await trackUpload(folder as PhotoFeature, () => uploadImage(finalFile, folder, false, { store, capturedAt: trustedCaptureTime(rawFile.lastModified) }));
          uploadResults.push(res);
          savedBytes.original += originalSize; savedBytes.final += res.size;
          if (!res.savedToDrive) savedBytes.offline += 1;
        } catch (e) {
          setUploadError(e instanceof Error ? e.message : 'Upload failed. Please try again.');
        }
        setPending((current) => current.filter((entry) => entry.id !== tile.id));
        URL.revokeObjectURL(tile.previewUrl);
        setProgress((current) => ({ ...current, done: current.done + 1 }));
      }
    }
    if (uploadResults.length) {
      const sizes = savedBytes.original > savedBytes.final * 1.1 ? ` · ${formatFileSize(savedBytes.original)} → ${formatFileSize(savedBytes.final)}` : '';
      const where = savedBytes.offline === uploadResults.length ? 'kept on this phone until there is signal, then moved to Drive' : 'saved to Drive';
      setSavedNote(`${uploadResults.length} ${uploadResults.length === 1 ? 'photo' : 'photos'} ${where}${sizes}`);
    }

    const updated = [...capturedItems, ...newItems];
    setCapturedItems(updated);
    setIsProcessing(false);

    // Call callbacks
    if (onCapture) {
      onCapture(updated.map((item) => item.file));
    }
    if (onUpload && uploadResults.length > 0) {
      onUpload(uploadResults);
    }
  };

  const handleRemoveCaptured = (indexToRemove: number) => {
    const itemToRemove = capturedItems[indexToRemove];
    if (itemToRemove?.previewUrl) {
      URL.revokeObjectURL(itemToRemove.previewUrl);
    }

    const nextItems = capturedItems.filter((_, idx) => idx !== indexToRemove);
    setCapturedItems(nextItems);

    if (onCapture) {
      onCapture(nextItems.map((item) => item.file));
    }
  };

  const formatFileSize = (bytes: number): string => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  return (
    <div className={`space-y-3 ${className}`}>
      {/* Hidden inputs: Mobile Camera (capture="environment") & Desktop File Picker */}
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        disabled={disabled || !canAddMore}
        onChange={(e) => {
          handleFilesSelected(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple={maxFiles > 1}
        className="hidden"
        disabled={disabled || !canAddMore}
        onChange={(e) => {
          handleFilesSelected(e.target.files);
          e.target.value = '';
        }}
      />

      {/* Header and Trigger Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 p-3 bg-slate-50 border border-slate-200 rounded-xl">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-xs font-bold text-slate-800">{label}</span>
            <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-slate-200 text-slate-700">
              {totalCount} / {maxFiles}
            </span>
          </div>
          {sublabel && <p className="text-[11px] text-slate-500 mt-0.5">{sublabel}</p>}
        </div>

        {/* Action Buttons */}
        <div className="flex items-center gap-2">
          {/* Snap with native camera */}
          <button
            type="button"
            onClick={() => { if (hasNativeCamera()) cameraInputRef.current?.click(); else setLiveCamera(true); }}
            disabled={disabled || !canAddMore || isProcessing}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-semibold shadow-2xs transition disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
            aria-label="Open camera"
          >
            <Camera className="w-3.5 h-3.5" />
            <span>Camera</span>
          </button>

          {/* Browse file picker */}
          {!cameraOnly && <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={disabled || !canAddMore || isProcessing}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 rounded-lg text-xs font-semibold shadow-2xs transition disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
            aria-label="Choose image file"
          >
            <Upload className="w-3.5 h-3.5 text-slate-500" />
            <span>Browse</span>
          </button>}
        </div>
      </div>

      {liveCamera && <LiveCamera title={label} onClose={() => setLiveCamera(false)} onPhoto={(file) => { const list = new DataTransfer(); list.items.add(file); handleFilesSelected(list.files); }} />}
      {uploadError && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-xs text-rose-800">{uploadError}</p>}
      {savedNote && !isProcessing && <p role="status" className="flex items-center gap-1.5 text-[11px] font-medium text-emerald-700"><CheckCircle2 className="h-3.5 w-3.5" />{savedNote}</p>}

      {/* Processing indicator */}
      {isProcessing && (
        <div className="flex items-center gap-2 p-2.5 bg-blue-50/60 border border-blue-200 rounded-lg text-xs text-blue-800">
          <Loader2 className="w-4 h-4 animate-spin text-blue-600 shrink-0" />
          <span className="font-medium">{progress.total > 1 ? `Uploading photo ${Math.min(progress.done + 1, progress.total)} of ${progress.total} to Drive…` : 'Uploading photo to Drive…'} Keep this screen open.</span>
        </div>
      )}

      {/* Thumbnails Grid */}
      {(existingUrls.length > 0 || capturedItems.length > 0 || pending.length > 0) && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          {/* Existing URLs */}
          {existingUrls.map((url, idx) => (
            <div
              key={`exist-${idx}`}
              className="group relative aspect-4/3 rounded-xl overflow-hidden border border-slate-200 bg-slate-100 shadow-2xs"
            >
              <StoredPhoto src={url} alt={`Saved Photo ${idx + 1}`} imgClassName="w-full h-full object-cover" />
              {/* Tapping the photo itself opens it large (hover is not available on a phone). */}
              <button type="button" onClick={() => setLightboxUrl(url)} className="absolute inset-0 cursor-zoom-in" aria-label={`View saved photo ${idx + 1} large`} />

              <div className="pointer-events-none absolute inset-0 bg-slate-900/40 opacity-0 group-hover:opacity-100 pointer-coarse:bg-transparent pointer-coarse:opacity-100 transition-opacity flex items-center justify-center gap-1.5 pointer-coarse:items-start pointer-coarse:justify-end pointer-coarse:p-1">
                <button
                  type="button"
                  onClick={() => setLightboxUrl(url)}
                  className="pointer-events-auto p-1.5 bg-white/90 hover:bg-white text-slate-800 rounded-lg text-xs font-bold transition shadow-xs"
                  aria-label="View large photo"
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                </button>
                {onRemoveExisting && (
                  <button
                    type="button"
                    onClick={() => onRemoveExisting(idx)}
                    className="pointer-events-auto p-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded-lg text-xs font-bold transition shadow-xs"
                    aria-label="Delete photo"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="absolute bottom-1 left-1 bg-black/60 backdrop-blur-xs text-white text-[11px] font-semibold px-1.5 py-0.5 rounded">
                Attached #{idx + 1}
              </div>
            </div>
          ))}

          {/* Photos still uploading */}
          {pending.map((entry) => (
            <div key={entry.id} className="relative aspect-4/3 overflow-hidden rounded-xl border border-blue-300 bg-slate-100" aria-busy="true">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={entry.previewUrl} alt="Photo uploading" className="h-full w-full object-cover opacity-60" />
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-white/40 text-[11px] font-bold text-blue-900">
                <Loader2 className="h-6 w-6 animate-spin text-blue-600" />
                {entry.step === 'preparing' ? 'Preparing…' : 'Uploading…'}
              </div>
              <div className="absolute inset-x-0 bottom-0 h-1 overflow-hidden bg-blue-100"><div className={`h-full bg-blue-600 transition-all duration-700 ${entry.step === 'preparing' ? 'w-1/4' : 'w-3/4 animate-pulse'}`} /></div>
            </div>
          ))}

          {/* Newly Captured & Compressed Items */}
          {capturedItems.map((item, idx) => {
            const savingsPct =
              item.originalSize > 0
                ? Math.round(((item.originalSize - item.compressedSize) / item.originalSize) * 100)
                : 0;

            return (
              <div
                key={item.id}
                className="group relative aspect-4/3 rounded-xl overflow-hidden border border-blue-300 bg-slate-100 shadow-2xs"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={item.previewUrl}
                  alt={`Captured Photo ${idx + 1}`}
                  className="w-full h-full object-cover"
                />
                <button type="button" onClick={() => setLightboxUrl(item.previewUrl)} className="absolute inset-0 cursor-zoom-in" aria-label={`View captured photo ${idx + 1} large`} />

                {/* Hover overlay actions (always shown on touch screens) */}
                <div className="pointer-events-none absolute inset-0 bg-slate-900/40 opacity-0 group-hover:opacity-100 pointer-coarse:bg-transparent pointer-coarse:opacity-100 transition-opacity flex items-center justify-center gap-1.5 pointer-coarse:items-start pointer-coarse:justify-end pointer-coarse:p-1">
                  <button
                    type="button"
                    onClick={() => setLightboxUrl(item.previewUrl)}
                    className="pointer-events-auto p-1.5 bg-white/90 hover:bg-white text-slate-800 rounded-lg text-xs font-bold transition shadow-xs"
                    aria-label="View large photo"
                  >
                    <Maximize2 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRemoveCaptured(idx)}
                    className="pointer-events-auto p-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded-lg text-xs font-bold transition shadow-xs"
                    aria-label="Delete captured photo"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>

                {/* Compression Pill Badge */}
                <div className="absolute bottom-1 left-1 right-1 flex items-center justify-between pointer-events-none">
                  <span className="bg-blue-900/80 backdrop-blur-xs text-white text-[11px] font-bold px-1.5 py-0.5 rounded shadow-2xs">
                    {formatFileSize(item.compressedSize)}
                  </span>
                  {savingsPct > 10 && (
                    <span className="bg-emerald-600/90 text-white text-[11px] font-bold px-1 py-0.5 rounded shadow-2xs">
                      -{savingsPct}%
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Lightbox Modal */}
      {lightboxUrl && <PhotoLightbox src={lightboxUrl} alt="Photo preview" title="Photo" onClose={() => setLightboxUrl(null)} />}
    </div>
  );
}
