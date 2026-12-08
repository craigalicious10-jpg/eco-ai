import React from 'react';
import { AlertTriangle, Info, Leaf, Lightbulb, MapPin, Recycle, ShieldCheck } from 'lucide-react';
import type { ScanRecord } from '../../shared/types';
import { resolveApiUrl } from '../utils/api';
import { CATEGORY_META } from '../utils/waste';

interface ScanResultViewProps {
  scan: ScanRecord;
}

export const ScanResultView: React.FC<ScanResultViewProps> = ({ scan }) => {
  return (
    <section className="space-y-5" aria-labelledby="scan-result-heading">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h2 id="scan-result-heading" className="font-display text-xl font-bold text-slate-900 dark:text-white">
            Scan Result
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {new Date(scan.created_at).toLocaleString()}
          </p>
        </div>
        {scan.image_urls.length > 0 && (
          <div className="flex gap-2 overflow-x-auto">
            {scan.image_urls.map((url, idx) => (
              <img
                key={idx}
                src={resolveApiUrl(url)}
                alt={`Scanned waste ${idx + 1}`}
                referrerPolicy="no-referrer"
                onError={(e) => {
                  e.currentTarget.style.display = 'none';
                }}
                className="h-16 w-24 object-cover rounded-lg border border-slate-200 dark:border-slate-700 shrink-0"
              />
            ))}
          </div>
        )}
      </div>

      {(!scan.contains_waste || scan.needs_retake) && (
        <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-4 text-sm text-amber-900 dark:text-amber-200">
          {!scan.contains_waste
            ? 'No waste item was found in this photo. Please try taking a clearer photo of the waste.'
            : `Not completely sure — ${scan.retake_reason || 'please try taking a clearer photo in brighter light.'}`}
        </div>
      )}

      {scan.overall_notes && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
          {scan.overall_notes}
        </div>
      )}

      <div className="space-y-5">
        {scan.items.map((item) => {
          const meta = CATEGORY_META[item.category] || CATEGORY_META.unknown;
          const recyclableLabel =
            item.recyclable === 'yes'
              ? 'Recyclable'
              : item.recyclable === 'conditional'
              ? 'Sometimes recyclable'
              : 'Not recyclable';

          return (
            <article
              key={item.id}
              className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-200 dark:divide-slate-800"
            >
              {/* 1. Type of Waste & Explanation */}
              <div className="p-5 sm:p-6 space-y-3">
                <div className="flex items-center gap-2 text-xs font-semibold text-emerald-800 dark:text-emerald-400">
                  <Recycle className="w-4 h-4" />
                  <span>Type of waste</span>
                </div>
                <h3 className="font-display text-xl font-bold text-slate-900 dark:text-white">{item.name}</h3>
                <p className="text-sm text-slate-600 dark:text-slate-300">
                  <span className={`font-semibold ${meta.colorClass}`}>{meta.labelEn}</span>
                  {item.material_detail ? ` · ${item.material_detail}` : ''}
                  {' · '}
                  <span>{recyclableLabel}</span>
                </p>

                <div className="pt-2 space-y-1">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300">
                    <Info className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                    <span>About this waste</span>
                  </div>
                  <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                    {item.description ||
                      `${item.name} is classified as ${meta.labelEn.toLowerCase()}${
                        item.material_detail ? ` (${item.material_detail})` : ''
                      }.`}
                  </p>
                  {item.evidence.length > 0 && (
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Seen in photo: {item.evidence.join(' · ')}
                    </p>
                  )}
                </div>

                {item.confidence_tier === 'low' && (
                  <p className="text-xs text-amber-700 dark:text-amber-400">
                    Not 100% sure about this item — try taking a closer, clearer photo if it looks wrong.
                  </p>
                )}
              </div>

              {/* 2. Where to Dispose It */}
              <div className="p-5 sm:p-6 space-y-3">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300">
                  <MapPin className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                  <span>Where to dispose it</span>
                </div>

                {(meta.hazardous ||
                  (item.needs_special_handling &&
                    /never household bin|hazardous|biohazard|battery|e-waste/i.test(item.bin_colour_or_stream))) && (
                  <div className="rounded-xl border border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/40 p-3.5 text-xs text-red-800 dark:text-red-200 flex items-start gap-2.5">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>
                      <strong>Do not put in your regular household bin.</strong> Take this to a safe drop-off point.
                    </span>
                  </div>
                )}

                <div className="space-y-1">
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">
                    {item.bin_colour_or_stream}
                  </p>
                  {item.take_to_facility_type && (
                    <p className="text-sm text-slate-600 dark:text-slate-300">{item.take_to_facility_type}</p>
                  )}
                </div>

                {item.disposal_steps.length > 0 && (
                  <ol className="list-decimal list-inside space-y-1.5 text-sm text-slate-600 dark:text-slate-300">
                    {item.disposal_steps.map((step, i) => (
                      <li key={i}>{step}</li>
                    ))}
                  </ol>
                )}
              </div>

              {/* 3. Does It Harm the Environment & How to Protect It */}
              <div className="p-5 sm:p-6 space-y-3">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300">
                  <Leaf className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                  <span>Environmental impact &amp; how to protect it</span>
                </div>

                <div className="space-y-2 text-sm text-slate-700 dark:text-slate-300">
                  <p>
                    <strong className="text-slate-900 dark:text-white">
                      {item.harms_environment
                        ? 'Yes, this can harm the environment: '
                        : 'Low harm when handled properly: '}
                    </strong>
                    {item.environmental_impact || 'Improper disposal can pollute soil, water, or air.'}
                  </p>

                  <div className="flex items-start gap-2 pt-1">
                    <ShieldCheck className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
                    <p>
                      <strong className="text-slate-900 dark:text-white">How to protect the environment: </strong>
                      {item.how_to_protect}
                    </p>
                  </div>
                </div>
              </div>

              {/* 4. Interesting Fact */}
              <div className="p-5 sm:p-6 space-y-2 bg-emerald-50/60 dark:bg-emerald-950/20 rounded-b-2xl">
                <div className="flex items-center gap-2 text-xs font-semibold text-emerald-900 dark:text-emerald-300">
                  <Lightbulb className="w-4 h-4" />
                  <span>Interesting fact</span>
                </div>
                <p className="text-sm text-slate-800 dark:text-slate-200 leading-relaxed">
                  {item.interesting_fact}
                </p>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
};
