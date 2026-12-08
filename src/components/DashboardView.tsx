import React, { useEffect, useState } from 'react';
import { Camera, ChevronDown, ChevronUp, Trash2 } from 'lucide-react';
import type { ScanRecord, UserProfile } from '../../shared/types';
import { apiFetch, resolveApiUrl } from '../utils/api';
import { ScanResultView } from './ScanResultView';

interface DashboardViewProps {
  user: UserProfile | null;
  onNavigateScan: () => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({ user, onNavigateScan }) => {
  const [scans, setScans] = useState<ScanRecord[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const HISTORY_CACHE_KEY = 'ecoai_scan_history_v1';

  const readCachedScans = (): ScanRecord[] => {
    try {
      return JSON.parse(localStorage.getItem(HISTORY_CACHE_KEY) || '[]') as ScanRecord[];
    } catch {
      return [];
    }
  };

  const writeCachedScans = (list: ScanRecord[]) => {
    try {
      localStorage.setItem(HISTORY_CACHE_KEY, JSON.stringify(list.slice(0, 20)));
    } catch {
      // Ignore storage quota errors
    }
  };

  const loadScans = async () => {
    setLoading(true);
    setError(null);
    const cached = readCachedScans();
    try {
      const res = await apiFetch<{ scans: ScanRecord[] }>('/api/scans');
      const byId = new Map<string, ScanRecord>();
      for (const s of res.scans) byId.set(s.id, s);
      for (const s of cached) {
        if (!byId.has(s.id)) byId.set(s.id, s);
      }
      const merged = Array.from(byId.values()).sort((a, b) => b.created_at.localeCompare(a.created_at));
      setScans(merged);
      writeCachedScans(merged);
      if (merged[0] && !selectedId) {
        setSelectedId(merged[0].id);
      }
    } catch (err) {
      if (cached.length > 0) {
        setScans(cached);
        if (!selectedId) setSelectedId(cached[0].id);
      } else {
        setError(err instanceof Error ? err.message : 'Failed to load scan history');
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadScans();
  }, [user?.id]);

  const deleteScan = async (scanId: string) => {
    try {
      await apiFetch(`/api/scans/${scanId}`, { method: 'DELETE' }).catch(() => {});
      setScans((prev) => {
        const next = prev.filter((s) => s.id !== scanId);
        writeCachedScans(next);
        if (selectedId === scanId) {
          setSelectedId(next[0]?.id ?? null);
        }
        return next;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete scan');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white">
            Scan History
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Your past waste scans. Select any scan to see its details.
          </p>
        </div>
        <button
          type="button"
          onClick={onNavigateScan}
          className="min-h-[44px] inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-900 text-white dark:bg-emerald-600 text-xs font-semibold hover:bg-emerald-800"
        >
          <Camera className="w-4 h-4" />
          New Scan
        </button>
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-red-300 bg-red-50 dark:bg-red-950/40 p-4 text-sm text-red-800 dark:text-red-200">
          {error}
        </div>
      )}

      {loading ? (
        <div className="space-y-3">
          {[...Array(3)].map((_, i) => (
            <div key={i} className="h-20 rounded-xl bg-slate-200 dark:bg-slate-800 animate-pulse" />
          ))}
        </div>
      ) : scans.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center space-y-3">
          <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">No scan history yet</h2>
          <p className="text-sm text-slate-600 dark:text-slate-400 max-w-md mx-auto">
            Take or upload a photo of any waste item to see what it is and save it here.
          </p>
          <button
            type="button"
            onClick={onNavigateScan}
            className="min-h-[44px] px-5 py-2.5 rounded-xl bg-emerald-900 text-white dark:bg-emerald-600 text-sm font-semibold"
          >
            Scan Waste
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="divide-y divide-slate-200 dark:divide-slate-800 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
            {scans.map((s) => {
              const isSelected = selectedId === s.id;
              const title = s.items.map((i) => i.name).join(', ') || 'No waste detected';
              return (
                <div key={s.id}>
                  <div className="p-4 flex items-center justify-between gap-4">
                    <button
                      type="button"
                      aria-expanded={isSelected}
                      onClick={() => setSelectedId(isSelected ? null : s.id)}
                      className="flex items-center gap-3 text-left min-w-0 flex-1"
                    >
                      {s.image_urls[0] ? (
                        <img
                          src={resolveApiUrl(s.image_urls[0])}
                          alt={title}
                          referrerPolicy="no-referrer"
                          onError={(e) => {
                            e.currentTarget.style.display = 'none';
                          }}
                          className="w-12 h-12 rounded-lg object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                        />
                      ) : (
                        <div className="w-12 h-12 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center shrink-0">
                          <Camera className="w-5 h-5 text-slate-400" />
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">{title}</div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                          {new Date(s.created_at).toLocaleDateString()} · {s.items.length}{' '}
                          {s.items.length === 1 ? 'item' : 'items'}
                        </div>
                      </div>
                      {isSelected ? (
                        <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
                      ) : (
                        <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                      )}
                    </button>

                    <button
                      type="button"
                      aria-label={`Delete scan ${title}`}
                      onClick={() => deleteScan(s.id)}
                      className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-500 hover:text-red-600 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>

                  {isSelected && (
                    <div className="p-4 sm:p-6 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50">
                      <ScanResultView scan={s} />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
