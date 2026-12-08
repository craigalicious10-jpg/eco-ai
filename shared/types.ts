export const WASTE_CATEGORIES = [
  'plastic',
  'paper_cardboard',
  'glass',
  'metal',
  'organic',
  'e_waste',
  'battery',
  'medical',
  'textile',
  'construction',
  'hazardous',
  'mixed',
  'unknown',
] as const;

export type WasteCategory = (typeof WASTE_CATEGORIES)[number];

export type RecyclableStatus = 'yes' | 'no' | 'conditional';
export type ConfidenceTier = 'high' | 'medium' | 'low';

export interface ReuseIdeaDraft {
  title: string;
  difficulty: 'easy' | 'medium' | 'hard';
  materials: string[];
  tools: string[];
  estimated_time: string;
  steps: string[];
  safety_notes: string[];
}

export interface ScanItem {
  id: string;
  scan_id: string;
  name: string;
  category: WasteCategory;
  material_detail: string;
  confidence: number;
  confidence_tier: ConfidenceTier;
  evidence: string[];
  alternatives: string[];
  description: string;
  condition_flags: string[];
  recyclable: RecyclableStatus;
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
  harms_environment: boolean;
  how_to_protect: string;
  interesting_fact: string;
}

export interface ScanRecord {
  id: string;
  user_id: string;
  image_urls: string[];
  image_quality: 'good' | 'fair' | 'poor';
  contains_waste: boolean;
  overall_notes: string;
  needs_retake: boolean;
  retake_reason: string;
  country: string;
  disposal_confirmed: boolean;
  confirmed_at: string | null;
  created_at: string;
  from_duplicate_cache?: boolean;
  items: ScanItem[];
}

export type ReportType =
  | 'illegal_dumping'
  | 'overflowing_bins'
  | 'polluted_rivers'
  | 'burning_rubbish'
  | 'plastic_pollution'
  | 'blocked_drainage';

export type ReportStatus =
  | 'submitted'
  | 'under_review'
  | 'verified'
  | 'in_progress'
  | 'resolved'
  | 'rejected';

export interface ReportRecord {
  id: string;
  user_id: string;
  report_type: ReportType;
  description: string;
  photo_url: string | null;
  latitude: number | null;
  longitude: number | null;
  location_label: string;
  country: string;
  status: ReportStatus;
  moderation_flag: string | null;
  moderation_notes: string | null;
  points_awarded: number;
  created_at: string;
  updated_at: string;
}

export interface FacilityRecord {
  id: string;
  name: string;
  country: string;
  region: string;
  city: string;
  address: string;
  latitude: number;
  longitude: number;
  accepted_categories: string[];
  facility_type: string;
  phone: string | null;
  website: string | null;
  hours: string | null;
  source: 'openstreetmap' | 'admin_verified' | 'community_suggested' | 'google_places';
  verification_status: 'verified' | 'to_be_verified' | 'suggested';
  notes: string | null;
  distance_km?: number;
}

export interface UserProfile {
  id: string;
  email: string;
  full_name: string;
  nickname: string;
  country: string;
  region: string;
  language: 'en' | 'sw';
  theme: 'light' | 'dark';
  leaderboard_opt_out: boolean;
  location_sharing: boolean;
  email_verified: boolean;
  roles: Array<'super_admin' | 'moderator' | 'content_manager'>;
  total_points: number;
  created_at: string;
}
