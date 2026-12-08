import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const BASE_DIR = process.env.VERCEL ? path.join(os.tmpdir(), 'ecoai') : process.cwd();
const DATA_DIR = path.resolve(BASE_DIR, 'data');
const DB_PATH = path.join(DATA_DIR, 'ecoai.db');
export const STORAGE_DIR = path.resolve(BASE_DIR, 'storage', 'uploads');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(STORAGE_DIR, { recursive: true });

export const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, originalHash] = stored.split(':');
  if (!salt || !originalHash) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const originalBuf = Buffer.from(originalHash, 'hex');
  if (derived.length !== originalBuf.length) return false;
  return crypto.timingSafeEqual(derived, originalBuf);
}

export function initDatabase(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS profiles (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      full_name TEXT NOT NULL,
      nickname TEXT NOT NULL,
      country TEXT NOT NULL DEFAULT 'Kenya',
      region TEXT NOT NULL DEFAULT 'Nairobi',
      language TEXT NOT NULL DEFAULT 'en',
      theme TEXT NOT NULL DEFAULT 'light',
      leaderboard_opt_out INTEGER NOT NULL DEFAULT 0,
      location_sharing INTEGER NOT NULL DEFAULT 0,
      email_verified INTEGER NOT NULL DEFAULT 0,
      verification_token TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS user_roles (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK(role IN ('super_admin', 'moderator', 'content_manager')),
      granted_by TEXT,
      created_at TEXT NOT NULL,
      UNIQUE(user_id, role)
    );

    CREATE TABLE IF NOT EXISTS admin_bootstrap (
      id INTEGER PRIMARY KEY CHECK(id = 1),
      passcode_hash TEXT NOT NULL,
      claimed_by TEXT REFERENCES profiles(id) ON DELETE SET NULL,
      claimed_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      user_agent TEXT,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS password_resets (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL,
      used INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS scans (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      image_paths_json TEXT NOT NULL,
      image_hashes_json TEXT NOT NULL,
      primary_hash TEXT NOT NULL,
      image_quality TEXT NOT NULL,
      contains_waste INTEGER NOT NULL,
      overall_notes TEXT NOT NULL,
      needs_retake INTEGER NOT NULL DEFAULT 0,
      retake_reason TEXT NOT NULL DEFAULT '',
      country TEXT NOT NULL DEFAULT 'Kenya',
      status TEXT NOT NULL DEFAULT 'completed',
      disposal_confirmed INTEGER NOT NULL DEFAULT 0,
      confirmed_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_scans_user_hash ON scans(user_id, primary_hash, created_at);

    CREATE TABLE IF NOT EXISTS scan_items (
      id TEXT PRIMARY KEY,
      scan_id TEXT NOT NULL REFERENCES scans(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      material_detail TEXT NOT NULL,
      confidence REAL NOT NULL,
      confidence_tier TEXT NOT NULL,
      evidence_json TEXT NOT NULL,
      alternatives_json TEXT NOT NULL,
      description TEXT NOT NULL,
      condition_flags_json TEXT NOT NULL,
      recyclable TEXT NOT NULL,
      reusable INTEGER NOT NULL,
      compostable INTEGER NOT NULL,
      environmental_impact TEXT NOT NULL,
      disposal_steps_json TEXT NOT NULL,
      preparation_steps_json TEXT NOT NULL,
      bin_colour_or_stream TEXT NOT NULL,
      needs_special_handling INTEGER NOT NULL,
      take_to_facility_type TEXT NOT NULL,
      never_mix_with_json TEXT NOT NULL,
      safety_precautions_json TEXT NOT NULL,
      recycling_opportunities_json TEXT NOT NULL,
      reuse_ideas_json TEXT NOT NULL,
      household_bin_allowed INTEGER NOT NULL,
      harms_environment INTEGER NOT NULL DEFAULT 1,
      how_to_protect TEXT NOT NULL DEFAULT '',
      interesting_fact TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS scan_feedback (
      id TEXT PRIMARY KEY,
      scan_id TEXT NOT NULL REFERENCES scans(id) ON DELETE CASCADE,
      scan_item_id TEXT NOT NULL REFERENCES scan_items(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      original_category TEXT NOT NULL,
      corrected_category TEXT NOT NULL,
      corrected_name TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      reviewed_by TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS saved_guides (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      scan_item_id TEXT,
      title TEXT NOT NULL,
      category TEXT NOT NULL,
      bin_colour_or_stream TEXT NOT NULL,
      preparation_steps_json TEXT NOT NULL,
      disposal_steps_json TEXT NOT NULL,
      never_mix_with_json TEXT NOT NULL,
      safety_precautions_json TEXT NOT NULL,
      take_to_facility_type TEXT NOT NULL,
      household_bin_allowed INTEGER NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS saved_ideas (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      scan_item_id TEXT,
      title TEXT NOT NULL,
      difficulty TEXT NOT NULL,
      materials_json TEXT NOT NULL,
      tools_json TEXT NOT NULL,
      estimated_time TEXT NOT NULL,
      steps_json TEXT NOT NULL,
      safety_notes_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS reports (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      report_type TEXT NOT NULL,
      description TEXT NOT NULL,
      photo_path TEXT,
      photo_hash TEXT,
      latitude REAL,
      longitude REAL,
      location_label TEXT NOT NULL,
      country TEXT NOT NULL DEFAULT 'Kenya',
      status TEXT NOT NULL DEFAULT 'submitted',
      moderation_flag TEXT,
      moderation_notes TEXT,
      points_awarded INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS report_updates (
      id TEXT PRIMARY KEY,
      report_id TEXT NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
      actor_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      old_status TEXT NOT NULL,
      new_status TEXT NOT NULL,
      note TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS facilities (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      country TEXT NOT NULL DEFAULT 'Kenya',
      region TEXT NOT NULL DEFAULT '',
      city TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT '',
      latitude REAL NOT NULL,
      longitude REAL NOT NULL,
      accepted_categories_json TEXT NOT NULL,
      facility_type TEXT NOT NULL,
      phone TEXT,
      website TEXT,
      hours TEXT,
      source TEXT NOT NULL DEFAULT 'community_suggested',
      verification_status TEXT NOT NULL DEFAULT 'to_be_verified',
      notes TEXT,
      created_by TEXT REFERENCES profiles(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS points_ledger (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      action_type TEXT NOT NULL,
      points INTEGER NOT NULL,
      reference_id TEXT,
      description TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS achievements (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      title_en TEXT NOT NULL,
      title_sw TEXT NOT NULL,
      description_en TEXT NOT NULL,
      description_sw TEXT NOT NULL,
      icon TEXT NOT NULL,
      threshold INTEGER NOT NULL,
      metric_type TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS user_achievements (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      achievement_id TEXT NOT NULL REFERENCES achievements(id) ON DELETE CASCADE,
      unlocked_at TEXT NOT NULL,
      UNIQUE(user_id, achievement_id)
    );

    CREATE TABLE IF NOT EXISTS challenges (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      title_en TEXT NOT NULL,
      title_sw TEXT NOT NULL,
      description_en TEXT NOT NULL,
      description_sw TEXT NOT NULL,
      period TEXT NOT NULL CHECK(period IN ('daily', 'weekly')),
      target_count INTEGER NOT NULL,
      action_type TEXT NOT NULL,
      bonus_points INTEGER NOT NULL,
      active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS user_challenges (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      challenge_id TEXT NOT NULL REFERENCES challenges(id) ON DELETE CASCADE,
      progress INTEGER NOT NULL DEFAULT 0,
      completed INTEGER NOT NULL DEFAULT 0,
      period_key TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(user_id, challenge_id, period_key)
    );

    CREATE TABLE IF NOT EXISTS lessons (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      category TEXT NOT NULL,
      title_en TEXT NOT NULL,
      title_sw TEXT NOT NULL,
      summary_en TEXT NOT NULL,
      summary_sw TEXT NOT NULL,
      content_en TEXT NOT NULL,
      content_sw TEXT NOT NULL,
      sources_json TEXT NOT NULL,
      quiz_json TEXT NOT NULL,
      image_url TEXT NOT NULL,
      country TEXT NOT NULL DEFAULT 'Kenya',
      published INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS quiz_results (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      lesson_id TEXT NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
      score INTEGER NOT NULL,
      total INTEGER NOT NULL,
      passed INTEGER NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS chat_sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      scan_id TEXT REFERENCES scans(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS chat_messages (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK(role IN ('user', 'assistant')),
      content TEXT NOT NULL,
      image_path TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_log (
      id TEXT PRIMARY KEY,
      actor_id TEXT REFERENCES profiles(id) ON DELETE SET NULL,
      action TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id TEXT,
      details_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ai_usage_log (
      id TEXT PRIMARY KEY,
      user_id TEXT REFERENCES profiles(id) ON DELETE SET NULL,
      endpoint TEXT NOT NULL,
      model TEXT NOT NULL,
      status TEXT NOT NULL,
      latency_ms INTEGER NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS eval_cases (
      id TEXT PRIMARY KEY,
      label_name TEXT NOT NULL,
      expected_category TEXT NOT NULL,
      image_path TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      last_predicted_category TEXT,
      last_confidence REAL,
      last_passed INTEGER,
      last_run_at TEXT,
      created_at TEXT NOT NULL
    );
  `);

  // Safe migration for pre-existing databases
  const scanItemCols = (db.prepare('PRAGMA table_info(scan_items)').all() as Array<{ name: string }>).map(
    (c) => c.name
  );
  if (!scanItemCols.includes('harms_environment')) {
    db.exec('ALTER TABLE scan_items ADD COLUMN harms_environment INTEGER NOT NULL DEFAULT 1;');
  }
  if (!scanItemCols.includes('how_to_protect')) {
    db.exec("ALTER TABLE scan_items ADD COLUMN how_to_protect TEXT NOT NULL DEFAULT '';");
  }
  if (!scanItemCols.includes('interesting_fact')) {
    db.exec("ALTER TABLE scan_items ADD COLUMN interesting_fact TEXT NOT NULL DEFAULT '';");
  }

  seedInitialData();
}

function seedInitialData(): void {
  const now = new Date().toISOString();

  // Seed deterministic community demo user (no admin role; regular user only)
  const demoExists = db.prepare('SELECT id FROM profiles WHERE email = ?').get('demo@ecoai.ke') as { id: string } | undefined;
  if (!demoExists) {
    db.prepare(
      `INSERT INTO profiles (id, email, password_hash, full_name, nickname, country, region, language, theme, email_verified, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      'user_demo_kenya',
      'demo@ecoai.ke',
      hashPassword('EcoDemo2026!'),
      'Amani Wanjiku',
      'AmaniEco',
      'Kenya',
      'Nairobi',
      'en',
      'light',
      1,
      now
    );
  }

  // Seed achievements
  const achievements = [
    {
      id: 'ach_first_sort',
      slug: 'first_verified_sort',
      title_en: 'First Verified Sort',
      title_sw: 'Upangaji wa Kwanza Uliothibitishwa',
      description_en: 'Confirm your first waste scan and log responsible disposal.',
      description_sw: 'Thibitisha uchanganuzi wako wa kwanza wa taka na urekodi utupaji sahihi.',
      icon: 'leaf',
      threshold: 1,
      metric_type: 'disposals_logged',
    },
    {
      id: 'ach_five_sorts',
      slug: 'five_items_sorted',
      title_en: 'Five Items Diverted',
      title_sw: 'Vitu Vitano Vimeokolewa',
      description_en: 'Properly sort and log 5 waste items away from open dumping.',
      description_sw: 'Panga na urekodi vitu 5 vya taka mbali na utupaji holela.',
      icon: 'recycle',
      threshold: 5,
      metric_type: 'disposals_logged',
    },
    {
      id: 'ach_hazard_guardian',
      slug: 'hazard_guardian',
      title_en: 'Hazard Guardian',
      title_sw: 'Mlinzi wa Taka Hatari',
      description_en: 'Identify and confirm safe handling for e-waste, batteries, or hazardous waste.',
      description_sw: 'Tambua na uthibitishe utunzaji salama wa taka za kielektroniki au betri.',
      icon: 'shield',
      threshold: 1,
      metric_type: 'hazardous_handled',
    },
    {
      id: 'ach_community_eye',
      slug: 'community_reporter',
      title_en: 'Community Watchdog',
      title_sw: 'Mwangalizi wa Mazingira',
      description_en: 'Have a pollution report verified by a moderator.',
      description_sw: 'Ripoti yako ya uchafuzi ithibitishwe na msimamizi.',
      icon: 'map-pin',
      threshold: 1,
      metric_type: 'reports_verified',
    },
    {
      id: 'ach_academy_scholar',
      slug: 'academy_scholar',
      title_en: 'Eco Academy Scholar',
      title_sw: 'Mwanafunzi wa Mazingira',
      description_en: 'Pass 2 Environmental Academy quizzes.',
      description_sw: 'Faulu majaribio 2 ya Chuo cha Mazingira.',
      icon: 'book',
      threshold: 2,
      metric_type: 'quizzes_passed',
    },
  ];

  const insertAch = db.prepare(
    `INSERT OR IGNORE INTO achievements (id, slug, title_en, title_sw, description_en, description_sw, icon, threshold, metric_type)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  for (const a of achievements) {
    insertAch.run(a.id, a.slug, a.title_en, a.title_sw, a.description_en, a.description_sw, a.icon, a.threshold, a.metric_type);
  }

  // Seed challenges
  const challenges = [
    {
      id: 'chal_daily_sort',
      slug: 'daily_proper_sort',
      title_en: 'Daily Separation Check',
      title_sw: 'Ukaguzi wa Kila Siku wa Upangaji',
      description_en: 'Scan and log proper disposal for 2 items today.',
      description_sw: 'Changanua na urekodi utupaji sahihi wa vitu 2 leo.',
      period: 'daily',
      target_count: 2,
      action_type: 'disposal_logged',
      bonus_points: 20,
    },
    {
      id: 'chal_daily_learn',
      slug: 'daily_academy_quiz',
      title_en: 'Daily Circular Knowledge',
      title_sw: 'Maarifa ya Kila Siku',
      description_en: 'Complete and pass 1 Environmental Academy lesson quiz today.',
      description_sw: 'Kamilisha na ufaulu jaribio 1 la somo la Chuo cha Mazingira leo.',
      period: 'daily',
      target_count: 1,
      action_type: 'quiz_passed',
      bonus_points: 15,
    },
    {
      id: 'chal_weekly_five',
      slug: 'weekly_five_sorts',
      title_en: 'Weekly Zero-Landfill Sprint',
      title_sw: 'Shindano la Wiki la Kutotupa Taka',
      description_en: 'Log 5 verified sorting confirmations this week.',
      description_sw: 'Rekodi uthibitisho 5 wa upangaji sahihi wiki hii.',
      period: 'weekly',
      target_count: 5,
      action_type: 'disposal_logged',
      bonus_points: 45,
    },
    {
      id: 'chal_weekly_verify',
      slug: 'weekly_scan_confirm',
      title_en: 'Accuracy Contributor',
      title_sw: 'Mchangiaji wa Usahihi',
      description_en: 'Confirm or correct 3 AI waste scan classifications this week.',
      description_sw: 'Thibitisha au sahihisha matokeo 3 ya uchanganuzi wa AI wiki hii.',
      period: 'weekly',
      target_count: 3,
      action_type: 'scan_confirmed',
      bonus_points: 25,
    },
  ];

  const insertChal = db.prepare(
    `INSERT OR IGNORE INTO challenges (id, slug, title_en, title_sw, description_en, description_sw, period, target_count, action_type, bonus_points, active)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
  );
  for (const c of challenges) {
    insertChal.run(
      c.id,
      c.slug,
      c.title_en,
      c.title_sw,
      c.description_en,
      c.description_sw,
      c.period,
      c.target_count,
      c.action_type,
      c.bonus_points
    );
  }

  // Seed Environmental Academy Lessons (with factual sources)
  const lessons = [
    {
      id: 'lesson_ke_wet_dry',
      slug: 'kenya-wet-dry-separation',
      category: 'Policy & Sorting',
      title_en: "Kenya's Sustainable Waste Management Act & Wet/Dry Separation",
      title_sw: 'Sheria ya Usimamizi Endelevu wa Taka Kenya na Utenganishaji',
      summary_en: 'Learn why separating organic wet waste from dry recyclables at home prevents dumpsite methane and keeps plastics clean enough to recycle.',
      summary_sw: 'Jifunze kwa nini kutenganisha taka mbichi za kikaboni na taka kavu nyumbani huzuia gesi chafu na kuweka plastiki safi kwa urejelezaji.',
      content_en:
        "Under Kenya's Sustainable Waste Management Act (2022), households and institutions are required to segregate non-hazardous waste into organic (wet) and non-organic (dry) streams before collection.\n\n1. Organic / Wet Stream: Food peelings, ugali leftovers, tea leaves, fruit rinds, and garden trimmings. When mixed with plastics and paper in unlined dumpsites, wet waste decomposes without oxygen and emits methane while contaminating cardboard.\n\n2. Dry Recyclable Stream: Rinsed PET bottles (Resin Code 1), HDPE jerrycans (Code 2), flattened cartons, clean glass jars, and aluminum/tin cans. Keeping recyclables dry and residue-free is essential for informal waste pickers and county Material Recovery Facilities (MRFs).\n\n3. Banned Single-Use Carrier Bags: Since August 2017, NEMA Kenya enforces a strict ban on single-use plastic carrier bags and flat bags for household and commercial packaging, alongside restrictions in protected areas.",
      content_sw:
        "Chini ya Sheria ya Usimamizi Endelevu wa Taka ya Kenya (2022), kaya na taasisi zinahitajika kutenganisha taka zisizo hatari katika makundi mawili: taka mbichi (kikaboni) na taka kavu kabla ya ukusanyaji.\n\n1. Taka Mbichi (Kikaboni): Maganda ya vyakula, mabaki ya chakula, majani ya chai, na matawi ya bustani. Zikichanganywa na plastiki au karatasi kwenye madampo, huzalisha gesi ya methani na kuharibu karatasi.\n\n2. Taka Kavu Zinazoweza Kurejelezwa: Chupa za maji za PET (Nambari 1) zilizooshwa, mitungi ya HDPE (Nambari 2), katoni zilizokunjwa, chupa za glasi safi, na makopo ya chuma.\n\n3. Marufuku ya Mifuko ya Plastiki: Tangu Agosti 2017, NEMA Kenya inasimamia marufuku ya mifuko ya plastiki ya matumizi ya mara moja.",
      sources_json: JSON.stringify([
        { label: 'Kenya Sustainable Waste Management Act, 2022 (Kenya Law)', url: 'https://kenyalaw.org' },
        { label: 'National Environment Management Authority (NEMA Kenya)', url: 'https://www.nema.go.ke' },
      ]),
      quiz_json: JSON.stringify([
        {
          question_en: 'Why should organic food scraps be kept separate from cardboard and plastic?',
          question_sw: 'Kwa nini mabaki ya chakula yanapaswa kutenganishwa na katoni na plastiki?',
          options_en: [
            'Food moisture contaminates paper/plastics and creates methane in dumpsites',
            'Plastics dissolve inside food scraps within 24 hours',
            'It makes waste heavier for collection trucks',
          ],
          options_sw: [
            'Unyevu wa chakula huharibu karatasi/plastiki na hutengeneza methani kwenye dampo',
            'Plastiki huyeyuka ndani ya chakula ndani ya saa 24',
            'Hufanya taka kuwa nzito zaidi kwa malori',
          ],
          correct_index: 0,
        },
        {
          question_en: 'What are the two core household streams required under Kenya’s 2022 waste framework?',
          question_sw: 'Ni makundi gani makuu mawili ya kaya yanayohitajika chini ya mfumo wa 2022?',
          options_en: ['Organic (wet) and non-organic (dry)', 'Metal and glass only', 'Burning and burying'],
          options_sw: ['Taka mbichi (kikaboni) na taka kavu', 'Chuma na glasi pekee', 'Kuchoma na kuzika'],
          correct_index: 0,
        },
      ]),
      image_url: '/src/assets/images/hero_kenya_eco_scan_1796677704929.jpg',
      country: 'Kenya',
    },
    {
      id: 'lesson_plastic_resins',
      slug: 'plastic-resin-codes-1-to-7',
      category: 'Plastics',
      title_en: 'Decoding Plastic Resin Codes (1 to 7) & Preparation',
      title_sw: 'Kuelewa Nambari za Plastiki (1 hadi 7) na Maandalizi',
      summary_en: 'Not all plastics are equal. Identify PET #1, HDPE #2, PP #5, and low-value multilayer sachets.',
      summary_sw: 'Si plastiki zote zinazofanana. Tambua PET #1, HDPE #2, PP #5, na mifuko ya tabaka nyingi.',
      content_en:
        "Look at the triangle stamped on the bottom of plastic containers. The number inside (1–7) identifies the polymer resin, not automatically whether your local collector accepts it.\n\n• #1 PET (Polyethylene Terephthalate): Clear water and soda bottles. Widely collected across Nairobi, Mombasa, Kisumu, and Nakuru when emptied, rinsed, and crushed.\n• #2 HDPE (High-Density Polyethylene): Cooking oil jerrycans, detergent bottles, and milk jugs. High recovery value.\n• #3 PVC & #6 PS (Polystyrene): Rarely accepted by municipal recyclers; avoid burning as PVC releases toxic dioxins.\n• #4 LDPE & #5 PP: Bottle caps, yogurt tubs, woven sacks. Often separated from PET bottles before baling.\n• #7 Other / Multilayer Sachets: Crisp packets, soap sachets, and laminated pouches combine foil and plastic layers and are difficult to recycle mechanically.",
      content_sw:
        "Angalia pembetatu iliyochapishwa chini ya vyombo vya plastiki. Nambari iliyo ndani (1–7) hutambulisha aina ya polima.\n\n• #1 PET: Chupa za maji na soda. Hukusanywa kwa wingi zinaposafishwa na kubanwa.\n• #2 HDPE: Mitungi ya mafuta ya kupikia na chupa za sabuni. Ina thamani kubwa ya urejelezaji.\n• #3 PVC & #6 PS: Mara chache hukubaliwa; usichome kwa sababu hutoa gesi sumu.\n• #5 PP: Vifuniko vya chupa na vikombe vya mtindi. Tenganisha vifuniko na chupa za PET.\n• #7 Mifuko ya Tabaka Nyingi: Mifuko ya vitafunwa na sabuni ni ngumu kurejeleza.",
      sources_json: JSON.stringify([
        { label: 'UNEP Single-Use Plastics Roadmap', url: 'https://www.unep.org' },
        { label: 'ASTM D7611 Resin Identification Coding System', url: 'https://www.astm.org' },
      ]),
      quiz_json: JSON.stringify([
        {
          question_en: 'Which plastic resin code is most commonly used for clear drinking water bottles?',
          question_sw: 'Ni nambari ipi ya plastiki hutumika zaidi kwa chupa safi za maji ya kunywa?',
          options_en: ['#1 PET', '#3 PVC', '#6 Polystyrene'],
          options_sw: ['#1 PET', '#3 PVC', '#6 Polystyrene'],
          correct_index: 0,
        },
        {
          question_en: 'Why should you NEVER burn #3 PVC or mixed plastics in open fires?',
          question_sw: 'Kwa nini hupaswi kuchoma plastiki aina ya #3 PVC au taka mchanganyiko?',
          options_en: [
            'Burning PVC releases toxic dioxins and hydrochloric acid fumes',
            'It turns into glass',
            'It improves soil nutrients',
          ],
          options_sw: [
            'Kuchoma PVC hutoa gesi sumu za dioxin na asidi',
            'Hubadilika kuwa glasi',
            'Huboresha rutuba ya udongo',
          ],
          correct_index: 0,
        },
      ]),
      image_url: '/src/assets/images/community_cleanup_kenya_1796677706430.jpg',
      country: 'Kenya',
    },
    {
      id: 'lesson_ewaste_batteries',
      slug: 'safe-ewaste-and-battery-handling',
      category: 'Hazardous & E-Waste',
      title_en: 'Safe E-Waste & Lithium Battery Handling',
      title_sw: 'Utunzaji Salama wa Taka za Kielektroniki na Betri',
      summary_en: 'Why old feature phones, chargers, and Li-ion batteries must never enter household bins or open burn piles.',
      summary_sw: 'Kwa nini simu chakavu, chaja, na betri za Li-ion hazipaswi kuwekwa kwenye mapipa ya kawaida.',
      content_en:
        "Discarded electronics (WEEE) contain valuable recoverable copper, gold, and aluminium alongside hazardous substances such as lead, mercury, cadmium, and lithium electrolytes.\n\n• Fire Hazard: Punctured or crushed lithium-ion batteries in collection trucks or dumpsites can trigger thermal runaway fires.\n• Terminal Protection: Tape over battery contacts with clear or electrical tape before storing.\n• Never Smash or Burn: Informal open burning of cables to extract copper releases heavy-metal smoke and persistent organic pollutants that harm lungs and groundwater.\n• Data & Drop-off: Perform a factory reset on old smartphones or feature phones and deliver them to licensed e-waste collection hubs.",
      content_sw:
        "Vifaa vya kielektroniki vilivyoharibika vina madini ya thamani kama shaba pamoja na kemikali hatari kama risasi, zebaki, na lithiamu.\n\n• Hatari ya Moto: Betri za lithiamu zikibondeka kwenye malori ya taka zinaweza kusababisha moto mkali.\n• Funika Ncha za Betri: Tumia tepu kufunika ncha za betri kabla ya kuhifadhi.\n• Usichome Nyaya: Kuchoma nyaya za kielektroniki ili kupata shaba hutoa moshi wenye sumu kali.\n• Futa Taarifa na Peleka Kituoni: Futa taarifa binafsi na peleka vifaa kwenye vituo vilivyoidhinishwa vya e-waste.",
      sources_json: JSON.stringify([
        { label: 'Basel Convention E-Waste Guidelines', url: 'https://www.basel.int' },
        { label: 'WHO Children and Digital Dumpsites Report', url: 'https://www.who.int' },
      ]),
      quiz_json: JSON.stringify([
        {
          question_en: 'What should you do to exposed battery terminals before taking a used battery to a drop-off point?',
          question_sw: 'Unapaswa kufanya nini kwa ncha za betri kabla ya kuipeleka kituo cha ukusanyaji?',
          options_en: [
            'Tape over the terminals with non-conductive tape',
            'Drop them in water to discharge',
            'Mix them with aluminum cans',
          ],
          options_sw: [
            'Funga ncha kwa tepu isiyopitisha umeme',
            'Zitumbukize kwenye maji',
            'Zichanganye na makopo ya alumini',
          ],
          correct_index: 0,
        },
      ]),
      image_url: '/src/assets/images/academy_ewaste_kenya_1796677705723.jpg',
      country: 'Kenya',
    },
    {
      id: 'lesson_composting',
      slug: 'home-and-peri-urban-composting',
      category: 'Organics',
      title_en: 'Backyard & Balcony Composting: Greens vs Browns',
      title_sw: 'Kutengeneza Mboji Nyumbani: Kijani dhidi ya Kahawia',
      summary_en: 'Turn kitchen peelings and market scraps into dark, odour-free garden compost with the right carbon-to-nitrogen balance.',
      summary_sw: 'Badilisha maganda ya jikoni kuwa mboji yenye rutuba bila harufu mbaya.',
      content_en:
        "More than half of typical Kenyan urban household waste by weight is organic biodegradable matter. Composting returns nutrients to urban shambas and potted plants.\n\n1. Greens (Nitrogen-rich): Vegetable peelings, sukuma wiki stems, fruit scraps, coffee grounds, fresh grass.\n2. Browns (Carbon-rich): Dry leaves, shredded plain cardboard, sawdust from untreated wood, dry maize stalks.\n3. Golden Ratio: Aim for roughly 2 parts brown to 1 part green by volume to prevent foul odours and flies.\n4. Keep Out: Meat, dairy, cooking oil, pet waste, and treated/glossy paper—these attract pests and slow aerobic breakdown.",
      content_sw:
        "Zaidi ya nusu ya taka za kaya mijini ni taka za kikaboni. Kutengeneza mboji hurudisha virutubisho ardhini.\n\n1. Vitu vya Kijani (Nitrojeni): Maganda ya mboga na matunda, mabaki ya chai, nyasi mbichi.\n2. Vitu vya Kahawia (Kaboni): Majani makavu, katoni isiyo na rangi iliyokatwakatwa, vumbi la mbao.\n3. Uwiano Bora: Tumia takriban sehemu 2 za kahawia kwa sehemu 1 ya kijani ili kuzuia harufu mbaya.\n4. Usiweke: Nyama, maziwa, mafuta ya kupikia, na karatasi zenye plastiki.",
      sources_json: JSON.stringify([
        { label: 'FAO On-Farm Composting Methods', url: 'https://www.fao.org' },
      ]),
      quiz_json: JSON.stringify([
        {
          question_en: 'Which item should you AVOID putting in a basic home compost bin?',
          question_sw: 'Ni kitu kipi unapaswa KUEPUKA kuweka kwenye pipa la mboji nyumbani?',
          options_en: ['Cooked meat and excess cooking oil', 'Dry leaves and banana peels', 'Coffee grounds and eggshells'],
          options_sw: ['Nyama iliyopikwa na mafuta mengi', 'Majani makavu na maganda ya ndizi', 'Mabaki ya kahawa na maganda ya mayai'],
          correct_index: 0,
        },
      ]),
      image_url: '/src/assets/images/academy_composting_guide_1796677705641.jpg',
      country: 'Kenya',
    },
  ];

  const insertLesson = db.prepare(
    `INSERT OR IGNORE INTO lessons (id, slug, category, title_en, title_sw, summary_en, summary_sw, content_en, content_sw, sources_json, quiz_json, image_url, country, published, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
  );
  for (const l of lessons) {
    insertLesson.run(
      l.id,
      l.slug,
      l.category,
      l.title_en,
      l.title_sw,
      l.summary_en,
      l.summary_sw,
      l.content_en,
      l.content_sw,
      l.sources_json,
      l.quiz_json,
      l.image_url,
      l.country,
      now
    );
  }
}
