import { ConfidenceTier, WasteCategory } from '../shared/types';

export const MAX_UPLOAD_BYTES = 8 * 1024 * 1024; // 8 MB

export type AllowedImageMime = 'image/jpeg' | 'image/png' | 'image/webp' | 'image/heic';

/**
 * Verifies the real file type from binary magic bytes rather than trusting filename extensions.
 */
export function detectImageMimeFromBytes(buf: Buffer): AllowedImageMime | null {
  if (!buf || buf.length < 12) return null;

  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'image/png';
  }

  // WebP: RIFF....WEBP
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }

  // HEIC / HEIF ISO Base Media File Format: ....ftypheic / heix / mif1 / msf1
  if (buf.subarray(4, 8).toString('ascii') === 'ftyp') {
    const brand = buf.subarray(8, 12).toString('ascii').toLowerCase();
    if (['heic', 'heix', 'hevc', 'hevx', 'mif1', 'msf1'].includes(brand)) {
      return 'image/heic';
    }
  }

  return null;
}

export function getConfidenceTier(confidence: number): ConfidenceTier {
  if (confidence >= 0.8) return 'high';
  if (confidence >= 0.5) return 'medium';
  return 'low';
}

export interface RawScanItemInput {
  name: string;
  category: WasteCategory;
  material_detail: string;
  confidence: number;
  evidence: string[];
  alternatives: string[];
  description: string;
  condition_flags: string[];
  recyclable: 'yes' | 'no' | 'conditional';
  reusable: boolean;
  compostable: boolean;
  environmental_impact: string;
  disposal_steps: string[];
  preparation_steps: string[];
  bin_colour_or_stream: string;
  needs_special_handling: boolean;
  take_to_facility_type: string;
  never_mix_with: string[];
  safety_precautions: string[];
  recycling_opportunities: string[];
  reuse_ideas: string[];
  household_bin_allowed: boolean;
  harms_environment?: boolean;
  how_to_protect?: string;
  interesting_fact?: string;
}

const DANGER_CATEGORIES = new Set<WasteCategory>(['hazardous', 'medical', 'battery', 'e_waste']);

const DANGER_FLAG_REGEX =
  /\b(battery|li-ion|lithium|leaking battery|swollen battery|syringe|hypodermic|medical waste|biohazard|asbestos|chemical|pesticide|solvent|aerosol|mercury|hydrochloric|sulfuric|motor oil|engine oil|fuel)\b/i;

export const SAFE_DISPOSAL_TEMPLATES: Record<
  'battery' | 'e_waste' | 'medical' | 'hazardous',
  {
    bin_colour_or_stream: string;
    take_to_facility_type: string;
    disposal_steps: string[];
    safety_precautions: string[];
    never_mix_with: string[];
    how_to_protect: string;
  }
> = {
  battery: {
    bin_colour_or_stream: 'Battery & Hazardous Drop-Off Only (Never Household Bin)',
    take_to_facility_type: 'Certified E-Waste & Battery Collection Point',
    disposal_steps: [
      'Do NOT place in general household waste, burn pits, or recycling bins (risk of fire or toxic heavy-metal leaks).',
      'Tape over exposed terminals with non-conductive electrical or clear tape to prevent short circuits.',
      'Store in a cool, dry non-metal container away from heat and moisture.',
      'Deliver to a licensed e-waste or battery collection facility for safe recovery.',
    ],
    safety_precautions: [
      'Never puncture, crush, incinerate, or expose batteries to water.',
      'If swollen, hot, or leaking, handle with gloves and isolate outdoors in sand or a fire-safe container.',
    ],
    never_mix_with: ['General household rubbish', 'Combustibles or paper', 'Organic waste', 'Scrap metal crushers'],
    how_to_protect:
      'Tape the battery terminals, keep it dry and intact, and drop it off at an e-waste or battery collection point so toxic metals never leak into soil or water.',
  },
  e_waste: {
    bin_colour_or_stream: 'Certified E-Waste Recovery Stream (Never Household Bin)',
    take_to_facility_type: 'Licensed E-Waste Collection & Refurbishment Centre',
    disposal_steps: [
      'Do NOT throw electronics into regular household bins or open dumpsites where lead, mercury, and brominated flame retardants leach into soil.',
      'Remove removable batteries and wipe personal data from phones or storage devices if still functional.',
      'Keep cords and intact components together without smashing screens or circuit boards.',
      'Take to a licensed e-waste drop-off hub or manufacturer take-back channel.',
    ],
    safety_precautions: [
      'Avoid breaking CRT screens, LCD backlights, or lithium cells.',
      'Wash hands thoroughly after handling damaged circuit boards or corroded cables.',
    ],
    never_mix_with: ['General municipal waste', 'Organic compost', 'Open burning piles'],
    how_to_protect:
      'Never burn or smash electronics; take intact devices and cables to an e-waste recycler so lead and mercury stay out of groundwater and useful metals can be recovered.',
  },
  medical: {
    bin_colour_or_stream: 'Regulated Medical / Biohazard Stream (Never Household Bin)',
    take_to_facility_type: 'Licensed Clinic, Pharmacy Take-Back, or Medical Waste Facility',
    disposal_steps: [
      'Do NOT place sharps, syringes, bandages, or unused pharmaceuticals in household bins or flush down drains.',
      'Place sharps immediately into a rigid, puncture-proof container with a tight lid (never recap needles by hand).',
      'Return expired medicines or sealed sharps containers to a participating pharmacy, clinic, or county health facility.',
    ],
    safety_precautions: [
      'Wear thick protective gloves when handling unfamiliar medical items.',
      'Keep strictly out of reach of children and waste pickers.',
    ],
    never_mix_with: ['Household recycling', 'General rubbish bags', 'Drains or waterways'],
    how_to_protect:
      'Seal medical waste or sharps in a puncture-proof container and return it to a clinic or pharmacy so it never contaminates waterways or injures sanitation workers.',
  },
  hazardous: {
    bin_colour_or_stream: 'Hazardous Chemical Waste Stream (Never Household Bin)',
    take_to_facility_type: 'Licensed Hazardous Waste Handler or County Drop-Off',
    disposal_steps: [
      'Do NOT pour chemicals, oils, solvents, or pesticides down sinks, storm drains, or onto bare soil.',
      'Keep the substance in its original labeled container with the lid tightly sealed.',
      'Do not mix different chemical products together (risk of toxic fumes or reactions).',
      'Contact local county environment authorities or a licensed hazardous waste collector for safe collection.',
    ],
    safety_precautions: [
      'Use gloves and ensure strong ventilation; avoid inhaling vapours.',
      'Never burn pressurized aerosol cans or chemical containers.',
    ],
    never_mix_with: ['Household rubbish', 'Other chemicals or bleach', 'Stormwater drains', 'Open fires'],
    how_to_protect:
      'Keep chemicals sealed in their original container and take them to a hazardous waste drop-off instead of pouring them into drains or soil.',
  },
};

/**
 * Code-enforced safety post-processing.
 * Never relies solely on LLM output for hazardous/medical/battery/e-waste items.
 */
export function applySafetyPostProcessing(
  item: RawScanItemInput
): RawScanItemInput & {
  confidence_tier: ConfidenceTier;
  harms_environment: boolean;
  how_to_protect: string;
  interesting_fact: string;
} {
  const confidence = Math.max(0, Math.min(1, Number(item.confidence) || 0));
  const confidence_tier = getConfidenceTier(confidence);
  const flagMatched = item.condition_flags.some((f) => DANGER_FLAG_REGEX.test(f));
  const textMatched = DANGER_FLAG_REGEX.test(`${item.name} ${item.material_detail} ${item.description}`);

  let effectiveDangerType: 'battery' | 'e_waste' | 'medical' | 'hazardous' | null = null;
  if (item.category === 'battery') effectiveDangerType = 'battery';
  else if (item.category === 'e_waste') effectiveDangerType = 'e_waste';
  else if (item.category === 'medical') effectiveDangerType = 'medical';
  else if (item.category === 'hazardous') effectiveDangerType = 'hazardous';
  else if (flagMatched || textMatched) {
    if (/(battery|li-ion|lithium)/i.test(`${item.name} ${item.condition_flags.join(' ')}`)) {
      effectiveDangerType = 'battery';
    } else if (/(syringe|needle|medical|biohazard)/i.test(`${item.name} ${item.condition_flags.join(' ')}`)) {
      effectiveDangerType = 'medical';
    } else {
      effectiveDangerType = 'hazardous';
    }
  }

  const fallbackDescription =
    item.description?.trim() ||
    `${item.name} is categorized as ${item.category.replace('_', ' ')}${
      item.material_detail ? ` (${item.material_detail})` : ''
    }. Follow the disposal steps below to handle it safely.`;

  if (effectiveDangerType && (DANGER_CATEGORIES.has(item.category) || flagMatched || textMatched)) {
    const template = SAFE_DISPOSAL_TEMPLATES[effectiveDangerType];
    return {
      ...item,
      description: fallbackDescription,
      confidence,
      confidence_tier,
      household_bin_allowed: false,
      needs_special_handling: true,
      harms_environment: true,
      reusable: effectiveDangerType === 'medical' || effectiveDangerType === 'hazardous' ? false : item.reusable,
      compostable: false,
      bin_colour_or_stream: template.bin_colour_or_stream,
      take_to_facility_type: template.take_to_facility_type,
      disposal_steps: template.disposal_steps,
      how_to_protect: item.how_to_protect?.trim() ? item.how_to_protect.trim() : template.how_to_protect,
      interesting_fact:
        item.interesting_fact?.trim() ||
        'Recycling electronics and batteries safely recovers valuable metals like copper and cobalt while preventing heavy metals from entering soil and water.',
      safety_precautions: Array.from(new Set([...template.safety_precautions, ...item.safety_precautions])),
      never_mix_with: Array.from(new Set([...template.never_mix_with, ...item.never_mix_with])),
      reuse_ideas:
        effectiveDangerType === 'medical' || effectiveDangerType === 'hazardous' || effectiveDangerType === 'battery'
          ? []
          : item.reuse_ideas,
    };
  }

  return {
    ...item,
    description: fallbackDescription,
    confidence,
    confidence_tier,
    needs_special_handling: item.category === 'construction' ? item.needs_special_handling : false,
    harms_environment: item.harms_environment ?? true,
    how_to_protect:
      item.how_to_protect?.trim() ||
      item.preparation_steps[0] ||
      'Keep clean, separate from wet garbage, and place in the right recycling or disposal bin.',
    interesting_fact:
      item.interesting_fact?.trim() ||
      'Sorting everyday waste by material type keeps recyclables clean and cuts down landfill pollution.',
  };
}

export type VerifiedPointAction =
  | 'scan_confirmed'
  | 'disposal_logged'
  | 'report_verified'
  | 'challenge_completed'
  | 'quiz_passed';

export const ACTION_POINT_VALUES: Record<VerifiedPointAction, number> = {
  scan_confirmed: 5,
  disposal_logged: 15,
  report_verified: 30,
  challenge_completed: 25,
  quiz_passed: 20,
};

export const DAILY_ACTION_CAPS: Partial<Record<VerifiedPointAction, number>> = {
  scan_confirmed: 50,
  disposal_logged: 75,
};

export function calculateVerifiedPoints(
  action: VerifiedPointAction,
  alreadyEarnedTodayForAction: number,
  overrideBonus?: number
): number {
  const base = overrideBonus ?? ACTION_POINT_VALUES[action];
  const cap = DAILY_ACTION_CAPS[action];
  if (cap === undefined) return Math.max(0, base);
  const remaining = Math.max(0, cap - alreadyEarnedTodayForAction);
  return Math.min(base, remaining);
}

export function isWithinDuplicateWindow(createdAtIso: string, nowMs: number, windowMinutes = 10): boolean {
  const createdMs = Date.parse(createdAtIso);
  if (Number.isNaN(createdMs)) return false;
  return nowMs - createdMs <= windowMinutes * 60 * 1000;
}

export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 100) / 100;
}

export const DEFAULT_GEMINI_MODEL = 'gemini-4-hydrogen';

const DEPRECATED_MODELS = new Set([
  'gemini-1.5-flash',
  'gemini-1.5-pro',
  'gemini-pro',
  'gemini-2.0-flash',
  'gemini-2.0-pro',
  'gemini-2.0-flash-thinking',
]);

/**
 * Validates an optional AI_MODEL env override and safely falls back to gemini-4-hydrogen
 * if the value is unset, invalid (e.g. "Open"), or deprecated.
 */
export function resolveSafeAIModel(rawModel?: string | null): string {
  const cleaned = (rawModel ?? '').trim().replace(/^models\//i, '');
  if (!cleaned) return DEFAULT_GEMINI_MODEL;
  if (DEPRECATED_MODELS.has(cleaned.toLowerCase())) return DEFAULT_GEMINI_MODEL;
  if (!/^gemini-[a-z0-9][a-z0-9._-]*$/i.test(cleaned)) {
    return DEFAULT_GEMINI_MODEL;
  }
  return cleaned;
}

