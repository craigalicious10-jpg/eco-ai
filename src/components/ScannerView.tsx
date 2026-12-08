import React, { useEffect, useRef, useState } from 'react';
import { Camera, History, RefreshCw, Upload, X } from 'lucide-react';
import type { ScanRecord, UserProfile } from '../../shared/types';
import { useOnlineStatus } from '../hooks/usePWAInstall';
import { apiFetch } from '../utils/api';
import { t, type Lang } from '../utils/i18n';
import {
  compressAndInspectImage,
  getOfflineScanQueue,
  pushOfflineScanQueue,
  removeOfflineScanFromQueue,
  type ImageQualityAssessment,
} from '../utils/waste';
import { ScanResultView } from './ScanResultView';

interface PendingImage {
  id: string;
  dataUrl: string;
  filename: string;
  quality: ImageQualityAssessment;
}

interface ScannerViewProps {
  lang: Lang;
  user: UserProfile | null;
  onNavigateDashboard: () => void;
}

export const ScannerView: React.FC<ScannerViewProps> = ({ lang, user, onNavigateDashboard }) => {
  const isOnline = useOnlineStatus();
  const [pendingImages, setPendingImages] = useState<PendingImage[]>([]);
  const [stageIndex, setStageIndex] = useState<number>(-1);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [activeScan, setActiveScan] = useState<ScanRecord | null>(null);

  const [cameraOpen, setCameraOpen] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const captureInputRef = useRef<HTMLInputElement | null>(null);

  const stages = [
    t(lang, 'stage_uploading'),
    t(lang, 'stage_analysing'),
    t(lang, 'stage_identifying'),
    t(lang, 'stage_preparing'),
  ];

  // Flush offline queued scans automatically when back online
  useEffect(() => {
    if (!isOnline || !user) return;
    const queued = getOfflineScanQueue();
    if (queued.length === 0) return;

    (async () => {
      for (const q of queued) {
        try {
          const res = await apiFetch<{ scan: ScanRecord }>('/api/scans', {
            method: 'POST',
            body: JSON.stringify({ images: q.images, country: q.country }),
          });
          removeOfflineScanFromQueue(q.id);
          setActiveScan(res.scan);
          setNotice('Your saved offline scan is ready.');
        } catch {
          // Keep in queue if still failing
        }
      }
    })();
  }, [isOnline, user?.id]);

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((tr) => tr.stop());
      streamRef.current = null;
    }
    setCameraOpen(false);
  };

  useEffect(() => {
    return () => stopCamera();
  }, []);

  const openCamera = async () => {
    setError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      captureInputRef.current?.click();
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } },
        audio: false,
      });
      streamRef.current = stream;
      setCameraOpen(true);
      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
        }
      }, 50);
    } catch {
      captureInputRef.current?.click();
    }
  };

  const captureFromCamera = async () => {
    if (!videoRef.current) return;
    const video = videoRef.current;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth || 1280;
    canvas.height = video.videoHeight || 720;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.88));
    if (blob) {
      const file = new File([blob], `camera_${Date.now()}.jpg`, { type: 'image/jpeg' });
      await handleFiles([file]);
    }
    stopCamera();
  };

  const handleFiles = async (files: FileList | File[]) => {
    setError(null);
    setNotice(null);
    const arr = Array.from(files);
    if (pendingImages.length + arr.length > 5) {
      setError('You can upload up to 5 photos at a time.');
      return;
    }

    const processed: PendingImage[] = [];
    for (const file of arr) {
      try {
        const res = await compressAndInspectImage(file, 1600);
        processed.push({
          id: `p_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          dataUrl: res.dataUrl,
          filename: res.filename,
          quality: res.quality,
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Invalid image file');
      }
    }
    if (processed.length > 0) {
      setPendingImages((prev) => [...prev, ...processed].slice(0, 5));
    }
  };

  const runScan = async () => {
    if (pendingImages.length === 0) return;
    setError(null);
    setNotice(null);

    const payloadImages = pendingImages.map((p) => ({ dataUrl: p.dataUrl, filename: p.filename }));

    if (!isOnline) {
      pushOfflineScanQueue({
        id: `q_${Date.now()}`,
        images: payloadImages,
        country: user?.country || 'Kenya',
        queuedAt: new Date().toISOString(),
      });
      setPendingImages([]);
      setNotice('You are offline. Your photo is saved and will scan when internet returns.');
      return;
    }

    setStageIndex(0);
    const timer = window.setInterval(() => {
      setStageIndex((prev) => (prev < 3 ? prev + 1 : prev));
    }, 1000);

    try {
      const res = await apiFetch<{ scan: ScanRecord }>('/api/scans', {
        method: 'POST',
        body: JSON.stringify({ images: payloadImages, country: user?.country || 'Kenya' }),
      });
      setActiveScan(res.scan);
      setPendingImages([]);
      try {
        const key = 'ecoai_scan_history_v1';
        const existing = JSON.parse(localStorage.getItem(key) || '[]') as ScanRecord[];
        const next = [res.scan, ...existing.filter((x) => x.id !== res.scan.id)].slice(0, 20);
        localStorage.setItem(key, JSON.stringify(next));
      } catch {
        // Ignore storage quota issues
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Scan failed. Please try again.');
    } finally {
      window.clearInterval(timer);
      setStageIndex(-1);
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white">
            {t(lang, 'scanner_title')}
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{t(lang, 'scanner_sub')}</p>
        </div>
        <button
          type="button"
          onClick={onNavigateDashboard}
          className="min-h-[40px] inline-flex items-center gap-1.5 text-sm font-medium text-emerald-800 dark:text-emerald-400 hover:underline self-start sm:self-auto"
        >
          <History className="w-4 h-4" />
          View Scan History
        </button>
      </div>

      {/* Upload / Camera Area */}
      <section
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          if (e.dataTransfer.files.length) handleFiles(e.dataTransfer.files);
        }}
        className="rounded-2xl border-2 border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-6 sm:p-10"
      >
        <input
          ref={fileInputRef}
          type="file"
          aria-label="Upload waste photo"
          accept="image/jpeg,image/png,image/webp,image/heic"
          multiple
          className="hidden"
          onChange={(e) => {
            if (e.target.files) handleFiles(e.target.files);
            e.target.value = '';
          }}
        />
        <input
          ref={captureInputRef}
          type="file"
          aria-label="Capture waste photo"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={(e) => {
            if (e.target.files) handleFiles(e.target.files);
            e.target.value = '';
          }}
        />

        <div className="text-center space-y-5">
          <div className="w-12 h-12 rounded-xl bg-emerald-50 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-400 flex items-center justify-center mx-auto">
            <Camera className="w-6 h-6" />
          </div>
          <p className="text-sm font-medium text-slate-800 dark:text-slate-200">{t(lang, 'upload_drop')}</p>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={openCamera}
              className="min-h-[44px] inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-900 text-white dark:bg-emerald-600 text-sm font-semibold hover:bg-emerald-800 transition-colors"
            >
              <Camera className="w-4 h-4" />
              {t(lang, 'btn_camera')}
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="min-h-[44px] inline-flex items-center gap-2 px-5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 text-sm font-semibold hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <Upload className="w-4 h-4" />
              {t(lang, 'btn_gallery')}
            </button>
          </div>
        </div>

        {/* Pending Photos */}
        {pendingImages.length > 0 && (
          <div className="mt-6 pt-6 border-t border-slate-200 dark:border-slate-800 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {pendingImages.map((img) => (
                <div
                  key={img.id}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden bg-slate-50 dark:bg-slate-950"
                >
                  <div className="aspect-video relative bg-slate-200 dark:bg-slate-800">
                    <img
                      src={img.dataUrl}
                      alt={img.filename}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                    <button
                      type="button"
                      aria-label={`Remove ${img.filename}`}
                      onClick={() => setPendingImages((prev) => prev.filter((p) => p.id !== img.id))}
                      className="absolute top-2 right-2 w-8 h-8 rounded-lg bg-black/70 text-white flex items-center justify-center hover:bg-black"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  {!img.quality.ok && (
                    <p className="p-3 text-xs text-amber-700 dark:text-amber-400 font-medium">
                      {img.quality.warnings.join(' ')}
                    </p>
                  )}
                </div>
              ))}
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={runScan}
                disabled={stageIndex >= 0}
                className="min-h-[44px] inline-flex items-center gap-2 px-6 py-2.5 rounded-xl bg-emerald-900 text-white dark:bg-emerald-600 text-sm font-semibold hover:bg-emerald-800 disabled:opacity-50"
              >
                {stageIndex >= 0 ? stages[stageIndex] : t(lang, 'btn_analyze')}
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Camera Modal */}
      {cameraOpen && (
        <div className="fixed inset-0 z-50 bg-black/85 flex flex-col items-center justify-center p-4">
          <div className="w-full max-w-xl rounded-2xl overflow-hidden bg-slate-900 border border-slate-700">
            <video ref={videoRef} playsInline muted className="w-full aspect-video object-cover bg-black" />
            <div className="p-4 flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={stopCamera}
                className="min-h-[44px] px-4 py-2 rounded-lg border border-slate-600 text-slate-200 text-sm font-medium"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={captureFromCamera}
                className="min-h-[44px] px-6 py-2 rounded-lg bg-emerald-600 text-white text-sm font-semibold"
              >
                Capture Photo
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Progress */}
      {stageIndex >= 0 && (
        <div role="status" className="rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 p-4 space-y-2">
          <div className="flex items-center justify-between text-sm font-semibold text-emerald-900 dark:text-emerald-300">
            <span>{stages[stageIndex]}</span>
            <span className="tabular-nums">{Math.min(100, (stageIndex + 1) * 25)}%</span>
          </div>
          <div className="h-2 rounded-full bg-emerald-200 dark:bg-emerald-900 overflow-hidden">
            <div
              className="h-full bg-emerald-700 dark:bg-emerald-400 transition-all duration-500"
              style={{ width: `${Math.min(100, (stageIndex + 1) * 25)}%` }}
            />
          </div>
        </div>
      )}

      {error && (
        <div role="alert" className="rounded-xl border border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="text-sm text-red-800 dark:text-red-200">{error}</div>
          {pendingImages.length > 0 && (
            <button
              type="button"
              onClick={runScan}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-red-700 text-white text-xs font-semibold shrink-0"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              {t(lang, 'btn_retry')}
            </button>
          )}
        </div>
      )}

      {notice && (
        <div role="status" className="rounded-xl border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 p-4 text-sm text-emerald-900 dark:text-emerald-200">
          {notice}
        </div>
      )}

      {activeScan && (
        <div className="space-y-4">
          <ScanResultView scan={activeScan} />
          <p className="text-xs text-slate-500 dark:text-slate-400">{t(lang, 'ai_disclaimer')}</p>
        </div>
      )}
    </div>
  );
};
