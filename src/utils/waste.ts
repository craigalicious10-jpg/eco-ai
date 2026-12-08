import type { WasteCategory } from '../../shared/types';

export interface CategoryMeta {
  labelEn: string;
  labelSw: string;
  colorClass: string;
  dotColor: string;
  hazardous: boolean;
}

export const CATEGORY_META: Record<WasteCategory, CategoryMeta> = {
  plastic: {
    labelEn: 'Plastic',
    labelSw: 'Plastiki',
    colorClass: 'text-sky-700 dark:text-sky-300',
    dotColor: '#0284c7',
    hazardous: false,
  },
  paper_cardboard: {
    labelEn: 'Paper & Cardboard',
    labelSw: 'Karatasi na Katoni',
    colorClass: 'text-amber-700 dark:text-amber-300',
    dotColor: '#d97706',
    hazardous: false,
  },
  glass: {
    labelEn: 'Glass',
    labelSw: 'Glasi',
    colorClass: 'text-teal-700 dark:text-teal-300',
    dotColor: '#0d9488',
    hazardous: false,
  },
  metal: {
    labelEn: 'Metal & Cans',
    labelSw: 'Chuma na Makopo',
    colorClass: 'text-slate-700 dark:text-slate-300',
    dotColor: '#475569',
    hazardous: false,
  },
  organic: {
    labelEn: 'Organic / Wet',
    labelSw: 'Kikaboni / Mbichi',
    colorClass: 'text-emerald-700 dark:text-emerald-300',
    dotColor: '#059669',
    hazardous: false,
  },
  e_waste: {
    labelEn: 'E-Waste',
    labelSw: 'Taka za Kielektroniki',
    colorClass: 'text-rose-700 dark:text-rose-300',
    dotColor: '#e11d48',
    hazardous: true,
  },
  battery: {
    labelEn: 'Battery',
    labelSw: 'Betri',
    colorClass: 'text-red-700 dark:text-red-300',
    dotColor: '#dc2626',
    hazardous: true,
  },
  medical: {
    labelEn: 'Medical Waste',
    labelSw: 'Taka za Hospitali',
    colorClass: 'text-red-800 dark:text-red-300',
    dotColor: '#991b1b',
    hazardous: true,
  },
  textile: {
    labelEn: 'Textile / Mitumba',
    labelSw: 'Nguo / Mitumba',
    colorClass: 'text-indigo-700 dark:text-indigo-300',
    dotColor: '#4f46e5',
    hazardous: false,
  },
  construction: {
    labelEn: 'Construction Debris',
    labelSw: 'Mabaki ya Ujenzi',
    colorClass: 'text-stone-700 dark:text-stone-300',
    dotColor: '#78716c',
    hazardous: false,
  },
  hazardous: {
    labelEn: 'Hazardous Chemical',
    labelSw: 'Kemikali Hatari',
    colorClass: 'text-red-700 dark:text-red-300',
    dotColor: '#b91c1c',
    hazardous: true,
  },
  mixed: {
    labelEn: 'Mixed Waste',
    labelSw: 'Taka Mchanganyiko',
    colorClass: 'text-orange-700 dark:text-orange-300',
    dotColor: '#ea580c',
    hazardous: false,
  },
  unknown: {
    labelEn: 'Unidentified',
    labelSw: 'Haijatambuliwa',
    colorClass: 'text-slate-600 dark:text-slate-400',
    dotColor: '#64748b',
    hazardous: false,
  },
};

export interface ImageQualityAssessment {
  ok: boolean;
  warnings: string[];
  avgBrightness: number;
  edgeVariance: number;
}

/**
 * Pure image quality check over RGBA pixel buffer (used before AI API call).
 */
export function assessImagePixelsQuality(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): ImageQualityAssessment {
  const warnings: string[] = [];
  if (width < 220 || height < 220) {
    warnings.push('Image resolution is very small; move closer or use a clearer photo.');
  }

  let sumLum = 0;
  let count = 0;
  let edgeDiffSum = 0;
  let edgeCount = 0;

  const stride = Math.max(1, Math.floor((width * height) / 10000));
  for (let i = 0; i < rgba.length; i += 4 * stride) {
    const r = rgba[i];
    const g = rgba[i + 1];
    const b = rgba[i + 2];
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    sumLum += lum;
    count++;

    if (i + 4 < rgba.length) {
      const lumNext = 0.299 * rgba[i + 4] + 0.587 * rgba[i + 5] + 0.114 * rgba[i + 6];
      edgeDiffSum += Math.abs(lum - lumNext);
      edgeCount++;
    }
  }

  const avgBrightness = count > 0 ? sumLum / count : 0;
  const edgeVariance = edgeCount > 0 ? edgeDiffSum / edgeCount : 0;

  if (avgBrightness < 32) {
    warnings.push('Photo appears very dark; try scanning in brighter daylight or with flash.');
  } else if (avgBrightness > 246) {
    warnings.push('Photo appears overexposed; avoid direct glare on labels.');
  }

  if (edgeVariance < 2.2) {
    warnings.push('Photo looks blurry or flat; hold steady so the item outline and labels are sharp.');
  }

  return {
    ok: warnings.length === 0,
    warnings,
    avgBrightness: Math.round(avgBrightness),
    edgeVariance: Math.round(edgeVariance * 10) / 10,
  };
}

export async function compressAndInspectImage(
  file: File,
  maxDim = 1600
): Promise<{
  dataUrl: string;
  filename: string;
  originalBytes: number;
  compressedBytes: number;
  quality: ImageQualityAssessment;
}> {
  const allowedClientTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', ''];
  if (!allowedClientTypes.includes(file.type.toLowerCase()) && !/\.(jpe?g|png|webp|heic|heif)$/i.test(file.name)) {
    throw new Error(`Unsupported file "${file.name}". Please upload JPEG, PNG, WebP, or HEIC images.`);
  }
  if (file.size > 8 * 1024 * 1024) {
    throw new Error(`File "${file.name}" exceeds the 8 MB limit.`);
  }

  const bitmapUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error(`Could not decode "${file.name}" as an image.`));
      el.src = bitmapUrl;
    });

    const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
    const targetW = Math.max(1, Math.round(img.width * scale));
    const targetH = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable');

    // Drawing to canvas automatically strips EXIF metadata (including GPS)
    ctx.drawImage(img, 0, 0, targetW, targetH);

    const sampleW = Math.min(240, targetW);
    const sampleH = Math.min(240, targetH);
    const sampleCanvas = document.createElement('canvas');
    sampleCanvas.width = sampleW;
    sampleCanvas.height = sampleH;
    const sCtx = sampleCanvas.getContext('2d');
    let quality: ImageQualityAssessment = { ok: true, warnings: [], avgBrightness: 128, edgeVariance: 10 };
    if (sCtx) {
      sCtx.drawImage(canvas, 0, 0, sampleW, sampleH);
      const px = sCtx.getImageData(0, 0, sampleW, sampleH).data;
      quality = assessImagePixelsQuality(px, sampleW, sampleH);
    }

    const dataUrl = canvas.toDataURL('image/jpeg', 0.84);
    const base64Len = dataUrl.split(',')[1]?.length ?? 0;
    const compressedBytes = Math.round((base64Len * 3) / 4);

    return {
      dataUrl,
      filename: file.name,
      originalBytes: file.size,
      compressedBytes,
      quality,
    };
  } finally {
    URL.revokeObjectURL(bitmapUrl);
  }
}

// Offline queued scans storage
const OFFLINE_QUEUE_KEY = 'ecoai_offline_scan_queue_v1';

export interface QueuedOfflineScan {
  id: string;
  images: Array<{ dataUrl: string; filename: string }>;
  country: string;
  queuedAt: string;
}

export function getOfflineScanQueue(): QueuedOfflineScan[] {
  try {
    const raw = localStorage.getItem(OFFLINE_QUEUE_KEY);
    return raw ? (JSON.parse(raw) as QueuedOfflineScan[]) : [];
  } catch {
    return [];
  }
}

export function pushOfflineScanQueue(item: QueuedOfflineScan): void {
  const q = getOfflineScanQueue();
  q.push(item);
  localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(q.slice(0, 5)));
}

export function removeOfflineScanFromQueue(id: string): void {
  const q = getOfflineScanQueue().filter((x) => x.id !== id);
  localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(q));
}
