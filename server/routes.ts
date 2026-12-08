import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Express, Request, Response } from 'express';
import { z } from 'zod';
import { WASTE_CATEGORIES, type ReportStatus, type ScanItem, type ScanRecord } from '../shared/types';
import {
  AIConfigError,
  analyzeWasteImages,
  generateReuseIdeasForItem,
  moderateReportPhoto,
  streamAssistantChat,
} from './ai';
import {
  attachOptionalUser,
  checkRateLimit,
  createSession,
  getOrEnsureWorkspaceUser,
  loadUserById,
  requireAuth,
  requireRole,
  setSessionCookie,
  signPrivateFilePath,
  verifySignedFileQuery,
  writeAuditLog,
  type AuthedRequest,
} from './auth';
import { db, hashPassword, STORAGE_DIR, verifyPassword } from './db';
import {
  calculateVerifiedPoints,
  detectImageMimeFromBytes,
  haversineKm,
  isWithinDuplicateWindow,
  MAX_UPLOAD_BYTES,
  type VerifiedPointAction,
} from './safety';

function parseDataUrlOrBase64(input: string): Buffer {
  const commaIdx = input.indexOf(',');
  const base64 = input.startsWith('data:') && commaIdx !== -1 ? input.slice(commaIdx + 1) : input;
  return Buffer.from(base64, 'base64');
}

function getSafeStorageTarget(relPath: string): string | null {
  const normalized = relPath.replace(/^\/+/, '');
  const resolved = path.resolve(STORAGE_DIR, normalized);
  if (!resolved.startsWith(STORAGE_DIR + path.sep)) return null;
  return resolved;
}

function getTodayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function getWeekKey(): string {
  const d = new Date();
  const onejan = new Date(d.getFullYear(), 0, 1);
  const week = Math.ceil(((d.getTime() - onejan.getTime()) / 86400000 + onejan.getDay() + 1) / 7);
  return `${d.getFullYear()}-W${String(week).padStart(2, '0')}`;
}

function awardVerifiedPointsAndProgress(
  userId: string,
  action: VerifiedPointAction,
  referenceId: string | null,
  description: string,
  overrideBonus?: number
): { awarded: number; unlockedAchievements: string[]; completedChallenges: string[] } {
  const today = getTodayKey();
  const earnedTodayRow = db
    .prepare(
      `SELECT COALESCE(SUM(points), 0) AS total
       FROM points_ledger
       WHERE user_id = ? AND action_type = ? AND substr(created_at, 1, 10) = ?`
    )
    .get(userId, action, today) as { total: number };

  const awarded = calculateVerifiedPoints(action, Number(earnedTodayRow?.total ?? 0), overrideBonus);
  const now = new Date().toISOString();

  if (awarded > 0) {
    db.prepare(
      `INSERT INTO points_ledger (id, user_id, action_type, points, reference_id, description, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(`pts_${crypto.randomUUID()}`, userId, action, awarded, referenceId, description, now);
  }

  // Update active challenges matching action
  const completedChallenges: string[] = [];
  const activeChallenges = db
    .prepare('SELECT * FROM challenges WHERE active = 1 AND action_type = ?')
    .all(action) as Array<{
    id: string;
    title_en: string;
    period: 'daily' | 'weekly';
    target_count: number;
    bonus_points: number;
  }>;

  for (const ch of activeChallenges) {
    const periodKey = ch.period === 'daily' ? today : getWeekKey();
    const existing = db
      .prepare('SELECT id, progress, completed FROM user_challenges WHERE user_id = ? AND challenge_id = ? AND period_key = ?')
      .get(userId, ch.id, periodKey) as { id: string; progress: number; completed: number } | undefined;

    if (existing && existing.completed) continue;

    const nextProgress = (existing?.progress ?? 0) + 1;
    const isNowComplete = nextProgress >= ch.target_count ? 1 : 0;

    if (existing) {
      db.prepare('UPDATE user_challenges SET progress = ?, completed = ?, updated_at = ? WHERE id = ?').run(
        nextProgress,
        isNowComplete,
        now,
        existing.id
      );
    } else {
      db.prepare(
        `INSERT INTO user_challenges (id, user_id, challenge_id, progress, completed, period_key, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(`uc_${crypto.randomUUID()}`, userId, ch.id, nextProgress, isNowComplete, periodKey, now);
    }

    if (isNowComplete) {
      db.prepare(
        `INSERT INTO points_ledger (id, user_id, action_type, points, reference_id, description, created_at)
         VALUES (?, ?, 'challenge_completed', ?, ?, ?, ?)`
      ).run(`pts_${crypto.randomUUID()}`, userId, ch.bonus_points, ch.id, `Challenge completed: ${ch.title_en}`, now);
      completedChallenges.push(ch.title_en);
    }
  }

  // Check achievement unlocks
  const unlockedAchievements: string[] = [];
  const metrics = {
    disposals_logged: Number(
      (db.prepare("SELECT COUNT(*) AS c FROM points_ledger WHERE user_id = ? AND action_type = 'disposal_logged'").get(userId) as { c: number })
        .c
    ),
    hazardous_handled: Number(
      (
        db
          .prepare(
            `SELECT COUNT(DISTINCT s.id) AS c FROM scans s
             JOIN scan_items si ON si.scan_id = s.id
             WHERE s.user_id = ? AND s.disposal_confirmed = 1 AND si.category IN ('hazardous','medical','battery','e_waste')`
          )
          .get(userId) as { c: number }
      ).c
    ),
    reports_verified: Number(
      (db.prepare("SELECT COUNT(*) AS c FROM reports WHERE user_id = ? AND status IN ('verified','resolved')").get(userId) as { c: number }).c
    ),
    quizzes_passed: Number(
      (db.prepare('SELECT COUNT(DISTINCT lesson_id) AS c FROM quiz_results WHERE user_id = ? AND passed = 1').get(userId) as { c: number }).c
    ),
  };

  const allAch = db.prepare('SELECT * FROM achievements').all() as Array<{
    id: string;
    title_en: string;
    threshold: number;
    metric_type: keyof typeof metrics;
  }>;

  for (const ach of allAch) {
    const val = metrics[ach.metric_type] ?? 0;
    if (val >= ach.threshold) {
      const already = db
        .prepare('SELECT id FROM user_achievements WHERE user_id = ? AND achievement_id = ?')
        .get(userId, ach.id);
      if (!already) {
        db.prepare('INSERT INTO user_achievements (id, user_id, achievement_id, unlocked_at) VALUES (?, ?, ?, ?)').run(
          `ua_${crypto.randomUUID()}`,
          userId,
          ach.id,
          now
        );
        unlockedAchievements.push(ach.title_en);
      }
    }
  }

  return { awarded, unlockedAchievements, completedChallenges };
}

function hydrateScanRecord(scanRow: Record<string, unknown>): ScanRecord {
  const relPaths = JSON.parse(String(scanRow.image_paths_json || '[]')) as string[];
  const image_urls = relPaths.map((p) => signPrivateFilePath(p, String(scanRow.user_id)));
  const itemRows = db.prepare('SELECT * FROM scan_items WHERE scan_id = ? ORDER BY rowid ASC').all(String(scanRow.id)) as Array<
    Record<string, unknown>
  >;

  const items: ScanItem[] = itemRows.map((r) => ({
    id: String(r.id),
    scan_id: String(r.scan_id),
    name: String(r.name),
    category: String(r.category) as ScanItem['category'],
    material_detail: String(r.material_detail),
    confidence: Number(r.confidence),
    confidence_tier: String(r.confidence_tier) as ScanItem['confidence_tier'],
    evidence: JSON.parse(String(r.evidence_json || '[]')),
    alternatives: JSON.parse(String(r.alternatives_json || '[]')),
    description: String(r.description),
    condition_flags: JSON.parse(String(r.condition_flags_json || '[]')),
    recyclable: String(r.recyclable) as ScanItem['recyclable'],
    reusable: Boolean(r.reusable),
    compostable: Boolean(r.compostable),
    environmental_impact: String(r.environmental_impact),
    disposal_steps: JSON.parse(String(r.disposal_steps_json || '[]')),
    preparation_steps: JSON.parse(String(r.preparation_steps_json || '[]')),
    bin_colour_or_stream: String(r.bin_colour_or_stream),
    needs_special_handling: Boolean(r.needs_special_handling),
    take_to_facility_type: String(r.take_to_facility_type),
    never_mix_with: JSON.parse(String(r.never_mix_with_json || '[]')),
    safety_precautions: JSON.parse(String(r.safety_precautions_json || '[]')),
    recycling_opportunities: JSON.parse(String(r.recycling_opportunities_json || '[]')),
    reuse_ideas: JSON.parse(String(r.reuse_ideas_json || '[]')),
    household_bin_allowed: Boolean(r.household_bin_allowed),
    harms_environment: r.harms_environment === undefined ? true : Boolean(r.harms_environment),
    how_to_protect:
      String(r.how_to_protect || '').trim() ||
      (JSON.parse(String(r.preparation_steps_json || '[]')) as string[])[0] ||
      'Sort this item properly, keep it out of waterways or open fires, and send recyclables to the right collection bin.',
    interesting_fact:
      String(r.interesting_fact || '').trim() ||
      'Proper waste sorting keeps reusable materials clean and dramatically lowers landfill pollution and greenhouse gases.',
  }));

  return {
    id: String(scanRow.id),
    user_id: String(scanRow.user_id),
    image_urls,
    image_quality: String(scanRow.image_quality) as ScanRecord['image_quality'],
    contains_waste: Boolean(scanRow.contains_waste),
    overall_notes: String(scanRow.overall_notes),
    needs_retake: Boolean(scanRow.needs_retake),
    retake_reason: String(scanRow.retake_reason),
    country: String(scanRow.country),
    disposal_confirmed: Boolean(scanRow.disposal_confirmed),
    confirmed_at: scanRow.confirmed_at ? String(scanRow.confirmed_at) : null,
    created_at: String(scanRow.created_at),
    items,
  };
}

export function registerApiRoutes(app: Express): void {
  // Health & config status
  app.get('/api/health', (_req: Request, res: Response) => {
    const adminRow = db.prepare('SELECT COUNT(*) AS c FROM user_roles WHERE role = ?').get('super_admin') as { c: number };
    const bootstrapRow = db.prepare('SELECT id FROM admin_bootstrap WHERE id = 1').get();
    res.json({
      ok: true,
      appUrl: process.env.APP_URL || 'https://ecoai.ai.studio',
      aiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
      googlePlacesConfigured: Boolean(process.env.GOOGLE_PLACES_KEY?.trim()),
      adminPasscodeEnvSet: Boolean(process.env.ADMIN_PASSCODE?.trim()),
      adminBootstrapClaimed: Boolean(bootstrapRow) || Number(adminRow.c) > 0,
    });
  });

  // Active workspace profile (no sign-in / login required)
  app.get('/api/auth/me', attachOptionalUser, (req: AuthedRequest, res: Response) => {
    const user = req.user || getOrEnsureWorkspaceUser();
    if (!req.sessionToken) {
      const { token } = createSession(user.id, req.headers['user-agent'] || '');
      setSessionCookie(req, res, token);
      res.json({ user, token });
      return;
    }
    res.json({ user, token: req.sessionToken });
  });

  // Profile & privacy controls
  app.patch('/api/profile', requireAuth, (req: AuthedRequest, res: Response) => {
    const schema = z.object({
      full_name: z.string().min(2).max(80).optional(),
      nickname: z.string().min(2).max(40).optional(),
      country: z.string().min(2).max(60).optional(),
      region: z.string().max(60).optional(),
      language: z.enum(['en', 'sw']).optional(),
      theme: z.enum(['light', 'dark']).optional(),
      leaderboard_opt_out: z.boolean().optional(),
      location_sharing: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid profile settings' });
      return;
    }
    const u = req.user!;
    const d = parsed.data;
    db.prepare(
      `UPDATE profiles SET full_name = ?, nickname = ?, country = ?, region = ?, language = ?, theme = ?, leaderboard_opt_out = ?, location_sharing = ?
       WHERE id = ?`
    ).run(
      d.full_name ?? u.full_name,
      d.nickname ?? u.nickname,
      d.country ?? u.country,
      d.region ?? u.region,
      d.language ?? u.language,
      d.theme ?? u.theme,
      d.leaderboard_opt_out === undefined ? (u.leaderboard_opt_out ? 1 : 0) : d.leaderboard_opt_out ? 1 : 0,
      d.location_sharing === undefined ? (u.location_sharing ? 1 : 0) : d.location_sharing ? 1 : 0,
      u.id
    );
    res.json({ user: loadUserById(u.id) });
  });

  app.delete('/api/profile/images', requireAuth, (req: AuthedRequest, res: Response) => {
    const userDir = getSafeStorageTarget(req.user!.id);
    if (userDir && fs.existsSync(userDir)) {
      fs.rmSync(userDir, { recursive: true, force: true });
    }
    db.prepare("UPDATE scans SET image_paths_json = '[]' WHERE user_id = ?").run(req.user!.id);
    db.prepare('UPDATE reports SET photo_path = NULL WHERE user_id = ?').run(req.user!.id);
    writeAuditLog(req.user!.id, 'delete_my_images', 'profile', req.user!.id, {});
    res.json({ ok: true });
  });

  app.delete('/api/profile/data', requireAuth, (req: AuthedRequest, res: Response) => {
    const userDir = getSafeStorageTarget(req.user!.id);
    if (userDir && fs.existsSync(userDir)) {
      fs.rmSync(userDir, { recursive: true, force: true });
    }
    db.prepare('DELETE FROM profiles WHERE id = ?').run(req.user!.id);
    const freshUser = getOrEnsureWorkspaceUser();
    const { token } = createSession(freshUser.id, req.headers['user-agent'] || '');
    setSessionCookie(req, res, token);
    res.json({ ok: true, user: freshUser, token });
  });

  // Private signed file serving
  app.get('/api/files', attachOptionalUser, (req: AuthedRequest, res: Response) => {
    const relPath = String(req.query.path || '');
    const uid = String(req.query.uid || '');
    const exp = String(req.query.exp || '');
    const sig = String(req.query.sig || '');

    if (!verifySignedFileQuery(relPath, uid, exp, sig)) {
      res.status(403).json({ error: 'Signed file URL is invalid or expired.' });
      return;
    }

    if (!req.user) {
      res.status(401).json({ error: 'Authentication required to access private files.' });
      return;
    }

    const isAdmin = req.user.roles.some((r) => ['super_admin', 'moderator'].includes(r));
    if (req.user.id !== uid && !isAdmin) {
      res.status(403).json({ error: 'Forbidden: you cannot access another user’s private image.' });
      return;
    }

    const resolved = getSafeStorageTarget(relPath);
    if (!resolved || !fs.existsSync(resolved)) {
      res.status(404).json({ error: 'Image file not found.' });
      return;
    }
    res.sendFile(resolved);
  });

  // AI Waste Scanner
  app.post('/api/scans', requireAuth, async (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const rl = checkRateLimit(`scan:${user.id}`, 20, 60 * 60 * 1000);
    if (!rl.allowed) {
      res.status(429).json({ error: `Scan rate limit reached (20/hour). Retry in ${rl.retryAfterSec}s.` });
      return;
    }

    const schema = z.object({
      images: z
        .array(
          z.object({
            dataUrl: z.string().min(20),
            filename: z.string().optional(),
          })
        )
        .min(1, 'At least 1 image is required')
        .max(5, 'Maximum 5 images per scan'),
      country: z.string().optional(),
    });

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid scan upload payload' });
      return;
    }

    const decodedImages: Array<{ buffer: Buffer; mimeType: 'image/jpeg' | 'image/png' | 'image/webp' | 'image/heic'; hash: string }> = [];
    for (const img of parsed.data.images) {
      const buf = parseDataUrlOrBase64(img.dataUrl);
      if (buf.length === 0 || buf.length > MAX_UPLOAD_BYTES) {
        res.status(400).json({ error: `Each image must be non-empty and under 8 MB (${img.filename || 'file'}).` });
        return;
      }
      const detectedMime = detectImageMimeFromBytes(buf);
      if (!detectedMime) {
        res.status(400).json({
          error: `Unsupported or invalid file content for "${img.filename || 'upload'}". Only real JPEG, PNG, WebP, or HEIC images are allowed.`,
        });
        return;
      }
      const hash = crypto.createHash('sha256').update(buf).digest('hex');
      decodedImages.push({ buffer: buf, mimeType: detectedMime, hash });
    }

    const primaryHash = crypto
      .createHash('sha256')
      .update(decodedImages.map((i) => i.hash).join(':'))
      .digest('hex');

    // Duplicate prevention: identical image(s) submitted by same user within 10 minutes
    const recentDup = db
      .prepare('SELECT * FROM scans WHERE user_id = ? AND primary_hash = ? ORDER BY created_at DESC LIMIT 1')
      .get(user.id, primaryHash) as Record<string, unknown> | undefined;

    if (recentDup && isWithinDuplicateWindow(String(recentDup.created_at), Date.now(), 10)) {
      const hydrated = hydrateScanRecord(recentDup);
      hydrated.from_duplicate_cache = true;
      res.json({ scan: hydrated });
      return;
    }

    const country = parsed.data.country || user.country || 'Kenya';
    try {
      const aiResult = await analyzeWasteImages({
        userId: user.id,
        images: decodedImages.map((i) => ({ buffer: i.buffer, mimeType: i.mimeType })),
        country,
        language: user.language,
      });

      const scanId = `scn_${crypto.randomUUID()}`;
      const scanDir = getSafeStorageTarget(path.join(user.id, scanId));
      if (!scanDir) {
        res.status(500).json({ error: 'Storage path failure' });
        return;
      }
      fs.mkdirSync(scanDir, { recursive: true });

      const relPaths: string[] = [];
      decodedImages.forEach((img, idx) => {
        const ext = img.mimeType === 'image/png' ? 'png' : img.mimeType === 'image/webp' ? 'webp' : 'jpg';
        const fileName = `img_${idx}.${ext}`;
        const rel = path.posix.join(user.id, scanId, fileName);
        fs.writeFileSync(path.join(scanDir, fileName), img.buffer);
        relPaths.push(rel);
      });

      const now = new Date().toISOString();
      db.prepare(
        `INSERT INTO scans (id, user_id, image_paths_json, image_hashes_json, primary_hash, image_quality, contains_waste, overall_notes, needs_retake, retake_reason, country, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'completed', ?)`
      ).run(
        scanId,
        user.id,
        JSON.stringify(relPaths),
        JSON.stringify(decodedImages.map((i) => i.hash)),
        primaryHash,
        aiResult.image_quality,
        aiResult.contains_waste ? 1 : 0,
        aiResult.overall_notes,
        aiResult.needs_retake ? 1 : 0,
        aiResult.retake_reason,
        country,
        now
      );

      const insertItem = db.prepare(
        `INSERT INTO scan_items (
          id, scan_id, name, category, material_detail, confidence, confidence_tier,
          evidence_json, alternatives_json, description, condition_flags_json,
          recyclable, reusable, compostable, environmental_impact,
          disposal_steps_json, preparation_steps_json, bin_colour_or_stream,
          needs_special_handling, take_to_facility_type, never_mix_with_json,
          safety_precautions_json, recycling_opportunities_json, reuse_ideas_json,
          household_bin_allowed, harms_environment, how_to_protect, interesting_fact, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );

      for (const item of aiResult.items) {
        insertItem.run(
          `itm_${crypto.randomUUID()}`,
          scanId,
          item.name,
          item.category,
          item.material_detail,
          item.confidence,
          item.confidence_tier,
          JSON.stringify(item.evidence),
          JSON.stringify(item.alternatives),
          item.description,
          JSON.stringify(item.condition_flags),
          item.recyclable,
          item.reusable ? 1 : 0,
          item.compostable ? 1 : 0,
          item.environmental_impact,
          JSON.stringify(item.disposal_steps),
          JSON.stringify(item.preparation_steps),
          item.bin_colour_or_stream,
          item.needs_special_handling ? 1 : 0,
          item.take_to_facility_type,
          JSON.stringify(item.never_mix_with),
          JSON.stringify(item.safety_precautions),
          JSON.stringify(item.recycling_opportunities),
          JSON.stringify(item.reuse_ideas),
          item.household_bin_allowed ? 1 : 0,
          item.harms_environment ? 1 : 0,
          item.how_to_protect,
          item.interesting_fact,
          now
        );
      }

      const savedRow = db.prepare('SELECT * FROM scans WHERE id = ?').get(scanId) as Record<string, unknown>;
      res.status(201).json({ scan: hydrateScanRecord(savedRow) });
    } catch (err) {
      if (err instanceof AIConfigError) {
        res.status(503).json({ error: err.message, missingEnv: err.missingEnv });
        return;
      }
      console.error('Scan error:', err);
      const rawMsg = err instanceof Error ? err.message : String(err);
      const safeMsg = rawMsg.replace(/AIza[0-9A-Za-z_-]{20,}/g, '[redacted]').slice(0, 300);
      res.status(502).json({ error: safeMsg || 'AI waste analysis failed. Please try again.' });
    }
  });

  app.get('/api/scans', requireAuth, (req: AuthedRequest, res: Response) => {
    const rows = db
      .prepare('SELECT * FROM scans WHERE user_id = ? ORDER BY created_at DESC LIMIT 40')
      .all(req.user!.id) as Array<Record<string, unknown>>;
    res.json({ scans: rows.map(hydrateScanRecord) });
  });

  app.get('/api/scans/:id', requireAuth, (req: AuthedRequest, res: Response) => {
    const row = db.prepare('SELECT * FROM scans WHERE id = ?').get(String(req.params.id)) as Record<string, unknown> | undefined;
    if (!row) {
      res.status(404).json({ error: 'Scan not found.' });
      return;
    }
    const isAdmin = req.user!.roles.includes('super_admin') || req.user!.roles.includes('moderator');
    if (String(row.user_id) !== req.user!.id && !isAdmin) {
      res.status(403).json({ error: 'Forbidden: you cannot access another user’s scan.' });
      return;
    }
    res.json({ scan: hydrateScanRecord(row) });
  });

  app.delete('/api/scans/:id', requireAuth, (req: AuthedRequest, res: Response) => {
    const row = db.prepare('SELECT id, user_id FROM scans WHERE id = ?').get(String(req.params.id)) as
      | { id: string; user_id: string }
      | undefined;
    if (!row) {
      res.status(404).json({ error: 'Scan not found.' });
      return;
    }
    if (row.user_id !== req.user!.id) {
      res.status(403).json({ error: 'Forbidden.' });
      return;
    }
    const scanDir = getSafeStorageTarget(path.join(row.user_id, row.id));
    if (scanDir && fs.existsSync(scanDir)) {
      fs.rmSync(scanDir, { recursive: true, force: true });
    }
    db.prepare('DELETE FROM scans WHERE id = ?').run(row.id);
    res.json({ ok: true });
  });

  // Confirm scan result or log proper disposal (verified points)
  app.post('/api/scans/:id/confirm', requireAuth, (req: AuthedRequest, res: Response) => {
    const scanRow = db.prepare('SELECT * FROM scans WHERE id = ?').get(String(req.params.id)) as Record<string, unknown> | undefined;
    if (!scanRow || String(scanRow.user_id) !== req.user!.id) {
      res.status(404).json({ error: 'Scan not found.' });
      return;
    }
    if (!Boolean(scanRow.contains_waste)) {
      res.status(400).json({ error: 'Cannot award disposal points for a scan without identified waste.' });
      return;
    }

    const type = String(req.body?.type || 'log_disposal');
    if (type === 'log_disposal') {
      if (Boolean(scanRow.disposal_confirmed)) {
        res.status(409).json({ error: 'Proper disposal has already been logged for this scan.' });
        return;
      }
      const now = new Date().toISOString();
      db.prepare('UPDATE scans SET disposal_confirmed = 1, confirmed_at = ? WHERE id = ?').run(now, String(scanRow.id));
      const result = awardVerifiedPointsAndProgress(
        req.user!.id,
        'disposal_logged',
        String(scanRow.id),
        'Confirmed proper sorting & disposal of scanned items'
      );
      const updated = db.prepare('SELECT * FROM scans WHERE id = ?').get(String(scanRow.id)) as Record<string, unknown>;
      res.json({ scan: hydrateScanRecord(updated), ...result, user: loadUserById(req.user!.id) });
      return;
    }

    // Confirm AI accuracy
    const alreadyConfirmed = db
      .prepare("SELECT id FROM points_ledger WHERE user_id = ? AND action_type = 'scan_confirmed' AND reference_id = ?")
      .get(req.user!.id, String(scanRow.id));
    if (alreadyConfirmed) {
      res.json({ awarded: 0, unlockedAchievements: [], completedChallenges: [], user: loadUserById(req.user!.id) });
      return;
    }
    const result = awardVerifiedPointsAndProgress(
      req.user!.id,
      'scan_confirmed',
      String(scanRow.id),
      'Confirmed AI waste classification result'
    );
    res.json({ ...result, user: loadUserById(req.user!.id) });
  });

  // "Correct this" feedback
  app.post('/api/scans/:id/feedback', requireAuth, (req: AuthedRequest, res: Response) => {
    const scanId = String(req.params.id);
    const scanRow = db.prepare('SELECT id, user_id FROM scans WHERE id = ?').get(scanId) as
      | { id: string; user_id: string }
      | undefined;
    if (!scanRow || scanRow.user_id !== req.user!.id) {
      res.status(404).json({ error: 'Scan not found.' });
      return;
    }

    const schema = z.object({
      scanItemId: z.string().min(1),
      correctedCategory: z.enum(WASTE_CATEGORIES),
      correctedName: z.string().min(1).max(120),
      notes: z.string().max(400).default(''),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid correction details.' });
      return;
    }

    const itemRow = db
      .prepare('SELECT id, category FROM scan_items WHERE id = ? AND scan_id = ?')
      .get(parsed.data.scanItemId, scanId) as { id: string; category: string } | undefined;
    if (!itemRow) {
      res.status(404).json({ error: 'Scan item not found.' });
      return;
    }

    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO scan_feedback (id, scan_id, scan_item_id, user_id, original_category, corrected_category, corrected_name, notes, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      `fb_${crypto.randomUUID()}`,
      scanId,
      itemRow.id,
      req.user!.id,
      itemRow.category,
      parsed.data.correctedCategory,
      parsed.data.correctedName.trim(),
      parsed.data.notes.trim(),
      now
    );

    db.prepare('UPDATE scan_items SET category = ?, name = ? WHERE id = ?').run(
      parsed.data.correctedCategory,
      parsed.data.correctedName.trim(),
      itemRow.id
    );

    const pts = awardVerifiedPointsAndProgress(
      req.user!.id,
      'scan_confirmed',
      scanId,
      `Submitted classification correction (${parsed.data.correctedName})`
    );
    const updatedScan = db.prepare('SELECT * FROM scans WHERE id = ?').get(scanId) as Record<string, unknown>;
    res.json({ scan: hydrateScanRecord(updatedScan), ...pts, user: loadUserById(req.user!.id) });
  });

  // Saved Disposal Guides
  app.get('/api/guides', requireAuth, (req: AuthedRequest, res: Response) => {
    const rows = db.prepare('SELECT * FROM saved_guides WHERE user_id = ? ORDER BY created_at DESC').all(req.user!.id) as Array<
      Record<string, unknown>
    >;
    res.json({
      guides: rows.map((r) => ({
        id: String(r.id),
        scan_item_id: r.scan_item_id ? String(r.scan_item_id) : null,
        title: String(r.title),
        category: String(r.category),
        bin_colour_or_stream: String(r.bin_colour_or_stream),
        preparation_steps: JSON.parse(String(r.preparation_steps_json || '[]')),
        disposal_steps: JSON.parse(String(r.disposal_steps_json || '[]')),
        never_mix_with: JSON.parse(String(r.never_mix_with_json || '[]')),
        safety_precautions: JSON.parse(String(r.safety_precautions_json || '[]')),
        take_to_facility_type: String(r.take_to_facility_type),
        household_bin_allowed: Boolean(r.household_bin_allowed),
        created_at: String(r.created_at),
      })),
    });
  });

  app.post('/api/guides', requireAuth, (req: AuthedRequest, res: Response) => {
    const schema = z.object({
      scanItemId: z.string().optional(),
      title: z.string().min(1),
      category: z.string().min(1),
      bin_colour_or_stream: z.string().default(''),
      preparation_steps: z.array(z.string()).default([]),
      disposal_steps: z.array(z.string()).default([]),
      never_mix_with: z.array(z.string()).default([]),
      safety_precautions: z.array(z.string()).default([]),
      take_to_facility_type: z.string().default(''),
      household_bin_allowed: z.boolean().default(true),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid guide data.' });
      return;
    }
    const d = parsed.data;
    const isHazard = ['hazardous', 'medical', 'battery', 'e_waste'].includes(d.category);
    const id = `gd_${crypto.randomUUID()}`;
    db.prepare(
      `INSERT INTO saved_guides (id, user_id, scan_item_id, title, category, bin_colour_or_stream, preparation_steps_json, disposal_steps_json, never_mix_with_json, safety_precautions_json, take_to_facility_type, household_bin_allowed, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      req.user!.id,
      d.scanItemId || null,
      d.title,
      d.category,
      d.bin_colour_or_stream,
      JSON.stringify(d.preparation_steps),
      JSON.stringify(d.disposal_steps),
      JSON.stringify(d.never_mix_with),
      JSON.stringify(d.safety_precautions),
      d.take_to_facility_type,
      isHazard ? 0 : d.household_bin_allowed ? 1 : 0,
      new Date().toISOString()
    );
    res.status(201).json({ id });
  });

  app.delete('/api/guides/:id', requireAuth, (req: AuthedRequest, res: Response) => {
    db.prepare('DELETE FROM saved_guides WHERE id = ? AND user_id = ?').run(String(req.params.id), req.user!.id);
    res.json({ ok: true });
  });

  // Reuse Ideas (generate & save)
  app.post('/api/ideas/generate', requireAuth, async (req: AuthedRequest, res: Response) => {
    const schema = z.object({ scanItemId: z.string().min(1) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'scanItemId is required.' });
      return;
    }

    const row = db
      .prepare(
        `SELECT si.*, s.user_id, s.image_paths_json
         FROM scan_items si JOIN scans s ON s.id = si.scan_id
         WHERE si.id = ?`
      )
      .get(parsed.data.scanItemId) as Record<string, unknown> | undefined;

    if (!row || String(row.user_id) !== req.user!.id) {
      res.status(404).json({ error: 'Scan item not found.' });
      return;
    }

    let imgBuffer: Buffer | undefined;
    let imgMime: string | undefined;
    const paths = JSON.parse(String(row.image_paths_json || '[]')) as string[];
    if (paths[0]) {
      const target = getSafeStorageTarget(paths[0]);
      if (target && fs.existsSync(target)) {
        imgBuffer = fs.readFileSync(target);
        imgMime = detectImageMimeFromBytes(imgBuffer) || 'image/jpeg';
      }
    }

    try {
      const out = await generateReuseIdeasForItem({
        userId: req.user!.id,
        itemName: String(row.name),
        category: String(row.category),
        materialDetail: String(row.material_detail),
        country: req.user!.country,
        language: req.user!.language,
        imageBuffer: imgBuffer,
        imageMime: imgMime,
      });
      res.json(out);
    } catch (err) {
      if (err instanceof AIConfigError) {
        res.status(503).json({ error: err.message, missingEnv: err.missingEnv });
        return;
      }
      res.status(502).json({ error: 'Could not generate reuse ideas. Please retry.' });
    }
  });

  app.get('/api/ideas', requireAuth, (req: AuthedRequest, res: Response) => {
    const rows = db.prepare('SELECT * FROM saved_ideas WHERE user_id = ? ORDER BY created_at DESC').all(req.user!.id) as Array<
      Record<string, unknown>
    >;
    res.json({
      ideas: rows.map((r) => ({
        id: String(r.id),
        scan_item_id: r.scan_item_id ? String(r.scan_item_id) : null,
        title: String(r.title),
        difficulty: String(r.difficulty),
        materials: JSON.parse(String(r.materials_json || '[]')),
        tools: JSON.parse(String(r.tools_json || '[]')),
        estimated_time: String(r.estimated_time),
        steps: JSON.parse(String(r.steps_json || '[]')),
        safety_notes: JSON.parse(String(r.safety_notes_json || '[]')),
        created_at: String(r.created_at),
      })),
    });
  });

  app.post('/api/ideas', requireAuth, (req: AuthedRequest, res: Response) => {
    const schema = z.object({
      scanItemId: z.string().optional(),
      title: z.string().min(1),
      difficulty: z.enum(['easy', 'medium', 'hard']),
      materials: z.array(z.string()).default([]),
      tools: z.array(z.string()).default([]),
      estimated_time: z.string().default('20 mins'),
      steps: z.array(z.string()).default([]),
      safety_notes: z.array(z.string()).default([]),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid reuse idea payload.' });
      return;
    }
    const d = parsed.data;
    const id = `idea_${crypto.randomUUID()}`;
    db.prepare(
      `INSERT INTO saved_ideas (id, user_id, scan_item_id, title, difficulty, materials_json, tools_json, estimated_time, steps_json, safety_notes_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      req.user!.id,
      d.scanItemId || null,
      d.title,
      d.difficulty,
      JSON.stringify(d.materials),
      JSON.stringify(d.tools),
      d.estimated_time,
      JSON.stringify(d.steps),
      JSON.stringify(d.safety_notes),
      new Date().toISOString()
    );
    res.status(201).json({ id });
  });

  app.delete('/api/ideas/:id', requireAuth, (req: AuthedRequest, res: Response) => {
    db.prepare('DELETE FROM saved_ideas WHERE id = ? AND user_id = ?').run(String(req.params.id), req.user!.id);
    res.json({ ok: true });
  });

  // AI Assistant Chat (Streaming SSE)
  app.get('/api/chat/sessions', requireAuth, (req: AuthedRequest, res: Response) => {
    const rows = db
      .prepare('SELECT * FROM chat_sessions WHERE user_id = ? ORDER BY created_at DESC LIMIT 25')
      .all(req.user!.id);
    res.json({ sessions: rows });
  });

  app.get('/api/chat/sessions/:id/messages', requireAuth, (req: AuthedRequest, res: Response) => {
    const sess = db
      .prepare('SELECT id, user_id FROM chat_sessions WHERE id = ?')
      .get(String(req.params.id)) as { id: string; user_id: string } | undefined;
    if (!sess || sess.user_id !== req.user!.id) {
      res.status(404).json({ error: 'Chat session not found.' });
      return;
    }
    const msgs = db
      .prepare('SELECT id, role, content, created_at FROM chat_messages WHERE session_id = ? ORDER BY created_at ASC')
      .all(sess.id);
    res.json({ messages: msgs });
  });

  app.post('/api/chat/stream', requireAuth, async (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const rl = checkRateLimit(`chat:${user.id}`, 40, 60 * 60 * 1000);
    if (!rl.allowed) {
      res.status(429).json({ error: `Chat rate limit reached. Retry in ${rl.retryAfterSec}s.` });
      return;
    }

    const schema = z.object({
      sessionId: z.string().optional(),
      scanId: z.string().optional(),
      message: z.string().min(1).max(2000),
      imageDataUrl: z.string().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Message text is required.' });
      return;
    }

    let imagePayload: { buffer: Buffer; mimeType: string } | undefined;
    if (parsed.data.imageDataUrl) {
      const buf = parseDataUrlOrBase64(parsed.data.imageDataUrl);
      const mime = detectImageMimeFromBytes(buf);
      if (!mime || buf.length > MAX_UPLOAD_BYTES) {
        res.status(400).json({ error: 'Attached chat image must be a valid JPEG, PNG, WebP, or HEIC under 8 MB.' });
        return;
      }
      imagePayload = { buffer: buf, mimeType: mime };
    }

    let sessionId = parsed.data.sessionId;
    if (sessionId) {
      const existing = db.prepare('SELECT id, user_id FROM chat_sessions WHERE id = ?').get(sessionId) as
        | { id: string; user_id: string }
        | undefined;
      if (!existing || existing.user_id !== user.id) {
        res.status(404).json({ error: 'Chat session not found.' });
        return;
      }
    } else {
      sessionId = `chat_${crypto.randomUUID()}`;
      db.prepare('INSERT INTO chat_sessions (id, user_id, title, scan_id, created_at) VALUES (?, ?, ?, ?, ?)').run(
        sessionId,
        user.id,
        parsed.data.message.slice(0, 60),
        parsed.data.scanId || null,
        new Date().toISOString()
      );
    }

    let scanContextSummary: string | undefined;
    const effectiveScanId =
      parsed.data.scanId ||
      ((db.prepare('SELECT scan_id FROM chat_sessions WHERE id = ?').get(sessionId) as { scan_id: string | null } | undefined)?.scan_id ??
        undefined);
    if (effectiveScanId) {
      const scanRow = db.prepare('SELECT * FROM scans WHERE id = ? AND user_id = ?').get(effectiveScanId, user.id) as
        | Record<string, unknown>
        | undefined;
      if (scanRow) {
        const hydrated = hydrateScanRecord(scanRow);
        scanContextSummary = JSON.stringify({
          overall_notes: hydrated.overall_notes,
          items: hydrated.items.map((i) => ({
            name: i.name,
            category: i.category,
            material_detail: i.material_detail,
            confidence: i.confidence,
            bin_colour_or_stream: i.bin_colour_or_stream,
            household_bin_allowed: i.household_bin_allowed,
            disposal_steps: i.disposal_steps,
            safety_precautions: i.safety_precautions,
          })),
        });
      }
    }

    const historyRows = db
      .prepare('SELECT role, content FROM chat_messages WHERE session_id = ? ORDER BY created_at ASC')
      .all(sessionId) as Array<{ role: 'user' | 'assistant'; content: string }>;

    db.prepare('INSERT INTO chat_messages (id, session_id, role, content, created_at) VALUES (?, ?, ?, ?, ?)').run(
      `msg_${crypto.randomUUID()}`,
      sessionId,
      'user',
      parsed.data.message,
      new Date().toISOString()
    );

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.write(`data: ${JSON.stringify({ type: 'session', sessionId })}\n\n`);

    try {
      const reply = await streamAssistantChat({
        userId: user.id,
        history: historyRows,
        message: parsed.data.message,
        image: imagePayload,
        scanContextSummary,
        country: user.country,
        language: user.language,
        onChunk: (chunk) => {
          res.write(`data: ${JSON.stringify({ type: 'chunk', text: chunk })}\n\n`);
        },
      });

      db.prepare('INSERT INTO chat_messages (id, session_id, role, content, created_at) VALUES (?, ?, ?, ?, ?)').run(
        `msg_${crypto.randomUUID()}`,
        sessionId,
        'assistant',
        reply,
        new Date().toISOString()
      );
      res.write(`data: ${JSON.stringify({ type: 'done' })}\n\n`);
      res.end();
    } catch (err) {
      const message =
        err instanceof AIConfigError
          ? err.message
          : 'AI Assistant could not complete the reply. Please retry.';
      res.write(`data: ${JSON.stringify({ type: 'error', error: message })}\n\n`);
      res.end();
    }
  });

  // Pollution Reporting
  app.get('/api/reports', requireAuth, (req: AuthedRequest, res: Response) => {
    const rows = db.prepare('SELECT * FROM reports WHERE user_id = ? ORDER BY created_at DESC').all(req.user!.id) as Array<
      Record<string, unknown>
    >;
    res.json({
      reports: rows.map((r) => ({
        id: String(r.id),
        user_id: String(r.user_id),
        report_type: String(r.report_type),
        description: String(r.description),
        photo_url: r.photo_path ? signPrivateFilePath(String(r.photo_path), String(r.user_id)) : null,
        latitude: r.latitude !== null ? Number(r.latitude) : null,
        longitude: r.longitude !== null ? Number(r.longitude) : null,
        location_label: String(r.location_label),
        country: String(r.country),
        status: String(r.status),
        moderation_flag: r.moderation_flag ? String(r.moderation_flag) : null,
        moderation_notes: r.moderation_notes ? String(r.moderation_notes) : null,
        points_awarded: Number(r.points_awarded),
        created_at: String(r.created_at),
        updated_at: String(r.updated_at),
      })),
    });
  });

  app.post('/api/reports', requireAuth, async (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const rl = checkRateLimit(`report:${user.id}`, 10, 60 * 60 * 1000);
    if (!rl.allowed) {
      res.status(429).json({ error: `Report rate limit reached. Retry in ${rl.retryAfterSec}s.` });
      return;
    }

    const schema = z.object({
      report_type: z.enum([
        'illegal_dumping',
        'overflowing_bins',
        'polluted_rivers',
        'burning_rubbish',
        'plastic_pollution',
        'blocked_drainage',
      ]),
      description: z.string().min(10, 'Please provide a descriptive summary (at least 10 characters).').max(1000),
      latitude: z.number().min(-90).max(90).nullable().optional(),
      longitude: z.number().min(-180).max(180).nullable().optional(),
      location_label: z.string().min(2).max(160),
      photoDataUrl: z.string().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid pollution report fields.' });
      return;
    }

    const latVal = parsed.data.latitude ?? null;
    const lngVal = parsed.data.longitude ?? null;

    // Duplicate check by location + time (within 2 hours)
    const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
    if (latVal !== null && lngVal !== null) {
      const recentNearby = db
        .prepare('SELECT id, latitude, longitude FROM reports WHERE created_at >= ? AND latitude IS NOT NULL AND longitude IS NOT NULL')
        .all(twoHoursAgo) as Array<{ id: string; latitude: number; longitude: number }>;
      for (const r of recentNearby) {
        if (haversineKm(latVal, lngVal, r.latitude, r.longitude) < 0.15) {
          res.status(409).json({ error: 'A pollution report for this exact location was already submitted within the last 2 hours.' });
          return;
        }
      }
    } else {
      const recentSameLabel = db
        .prepare('SELECT id FROM reports WHERE user_id = ? AND LOWER(location_label) = ? AND created_at >= ?')
        .get(user.id, parsed.data.location_label.trim().toLowerCase(), twoHoursAgo);
      if (recentSameLabel) {
        res.status(409).json({ error: 'A pollution report for this location was already submitted within the last 2 hours.' });
        return;
      }
    }

    let photoPath: string | null = null;
    let photoHash: string | null = null;
    let modFlag = 'clean';
    let modNotes = 'Text-only report queued for moderator verification.';

    const reportId = `rep_${crypto.randomUUID()}`;
    if (parsed.data.photoDataUrl) {
      const buf = parseDataUrlOrBase64(parsed.data.photoDataUrl);
      const mime = detectImageMimeFromBytes(buf);
      if (!mime || buf.length > MAX_UPLOAD_BYTES) {
        res.status(400).json({ error: 'Invalid report photo. Must be JPEG, PNG, WebP, or HEIC under 8 MB.' });
        return;
      }
      photoHash = crypto.createHash('sha256').update(buf).digest('hex');
      const repDir = getSafeStorageTarget(path.join(user.id, 'reports', reportId));
      if (repDir) {
        fs.mkdirSync(repDir, { recursive: true });
        const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
        fs.writeFileSync(path.join(repDir, `evidence.${ext}`), buf);
        photoPath = path.posix.join(user.id, 'reports', reportId, `evidence.${ext}`);
      }
      const mod = await moderateReportPhoto(user.id, buf, mime, parsed.data.description);
      modFlag = mod.flag;
      modNotes = mod.note;
    }

    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO reports (id, user_id, report_type, description, photo_path, photo_hash, latitude, longitude, location_label, country, status, moderation_flag, moderation_notes, points_awarded, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'submitted', ?, ?, 0, ?, ?)`
    ).run(
      reportId,
      user.id,
      parsed.data.report_type,
      parsed.data.description.trim(),
      photoPath,
      photoHash,
      latVal,
      lngVal,
      parsed.data.location_label.trim(),
      user.country,
      modFlag,
      modNotes,
      now,
      now
    );

    db.prepare(
      `INSERT INTO report_updates (id, report_id, actor_id, old_status, new_status, note, created_at)
       VALUES (?, ?, ?, 'none', 'submitted', 'Report submitted by citizen', ?)`
    ).run(`ru_${crypto.randomUUID()}`, reportId, user.id, now);

    res.status(201).json({ id: reportId, moderation_flag: modFlag, moderation_notes: modNotes });
  });

  // Personal Dashboard (Real Data Only)
  app.get('/api/dashboard', requireAuth, (req: AuthedRequest, res: Response) => {
    const userId = req.user!.id;
    const totalScans = Number((db.prepare('SELECT COUNT(*) AS c FROM scans WHERE user_id = ?').get(userId) as { c: number }).c);
    const totalItems = Number(
      (db.prepare('SELECT COUNT(*) AS c FROM scan_items si JOIN scans s ON s.id = si.scan_id WHERE s.user_id = ?').get(userId) as { c: number })
        .c
    );
    const recyclableItems = Number(
      (
        db
          .prepare(
            "SELECT COUNT(*) AS c FROM scan_items si JOIN scans s ON s.id = si.scan_id WHERE s.user_id = ? AND si.recyclable IN ('yes','conditional')"
          )
          .get(userId) as { c: number }
      ).c
    );
    const properlySortedScans = Number(
      (db.prepare('SELECT COUNT(*) AS c FROM scans WHERE user_id = ? AND disposal_confirmed = 1').get(userId) as { c: number }).c
    );
    const reportsSubmitted = Number((db.prepare('SELECT COUNT(*) AS c FROM reports WHERE user_id = ?').get(userId) as { c: number }).c);

    const categoryRows = db
      .prepare(
        `SELECT si.category, COUNT(*) AS count
         FROM scan_items si JOIN scans s ON s.id = si.scan_id
         WHERE s.user_id = ?
         GROUP BY si.category ORDER BY count DESC`
      )
      .all(userId) as Array<{ category: string; count: number }>;

    // Last 7 days real activity & points trend
    const activityDays: Array<{ date: string; scans: number; points: number }> = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
      const dayScans = Number(
        (db.prepare('SELECT COUNT(*) AS c FROM scans WHERE user_id = ? AND substr(created_at,1,10) = ?').get(userId, d) as { c: number }).c
      );
      const dayPoints = Number(
        (
          db
            .prepare('SELECT COALESCE(SUM(points), 0) AS p FROM points_ledger WHERE user_id = ? AND substr(created_at,1,10) = ?')
            .get(userId, d) as { p: number }
        ).p
      );
      activityDays.push({ date: d.slice(5), scans: dayScans, points: dayPoints });
    }

    const recentScans = (
      db.prepare('SELECT * FROM scans WHERE user_id = ? ORDER BY created_at DESC LIMIT 5').all(userId) as Array<Record<string, unknown>>
    ).map(hydrateScanRecord);

    const achievements = db
      .prepare(
        `SELECT a.*, ua.unlocked_at
         FROM achievements a
         LEFT JOIN user_achievements ua ON ua.achievement_id = a.id AND ua.user_id = ?`
      )
      .all(userId);

    const recentPoints = db
      .prepare('SELECT * FROM points_ledger WHERE user_id = ? ORDER BY created_at DESC LIMIT 12')
      .all(userId);

    res.json({
      stats: {
        totalScans,
        totalItems,
        recyclableItems,
        properlySortedScans,
        reportsSubmitted,
        totalPoints: req.user!.total_points,
      },
      categoryBreakdown: categoryRows,
      weeklyActivity: activityDays,
      recentScans,
      achievements,
      recentPoints,
    });
  });

  // Eco Challenges & Leaderboard
  app.get('/api/challenges', requireAuth, (req: AuthedRequest, res: Response) => {
    const today = getTodayKey();
    const week = getWeekKey();
    const rows = db.prepare('SELECT * FROM challenges WHERE active = 1').all() as Array<Record<string, unknown>>;
    const hydrated = rows.map((c) => {
      const periodKey = c.period === 'daily' ? today : week;
      const prog = db
        .prepare('SELECT progress, completed FROM user_challenges WHERE user_id = ? AND challenge_id = ? AND period_key = ?')
        .get(req.user!.id, String(c.id), periodKey) as { progress: number; completed: number } | undefined;
      return {
        ...c,
        progress: prog?.progress ?? 0,
        completed: Boolean(prog?.completed),
        period_key: periodKey,
      };
    });
    res.json({ challenges: hydrated });
  });

  app.get('/api/leaderboard', attachOptionalUser, (req: AuthedRequest, res: Response) => {
    const rows = db
      .prepare(
        `SELECT p.id, p.nickname, p.country, p.region, COALESCE(SUM(pl.points), 0) AS total_points
         FROM profiles p
         LEFT JOIN points_ledger pl ON pl.user_id = p.id
         WHERE p.leaderboard_opt_out = 0
         GROUP BY p.id
         ORDER BY total_points DESC, p.created_at ASC
         LIMIT 25`
      )
      .all() as Array<{ id: string; nickname: string; country: string; region: string; total_points: number }>;
    res.json({
      leaderboard: rows.map((r, idx) => ({
        rank: idx + 1,
        nickname: r.nickname,
        country: r.country,
        region: r.region,
        total_points: Number(r.total_points),
        is_me: req.user ? r.id === req.user.id : false,
      })),
    });
  });

  // Environmental Academy
  app.get('/api/academy/lessons', attachOptionalUser, (req: AuthedRequest, res: Response) => {
    const rows = db.prepare('SELECT * FROM lessons WHERE published = 1 ORDER BY created_at ASC').all() as Array<Record<string, unknown>>;
    const passedSet = new Set<string>();
    if (req.user) {
      const qr = db.prepare('SELECT DISTINCT lesson_id FROM quiz_results WHERE user_id = ? AND passed = 1').all(req.user.id) as Array<{
        lesson_id: string;
      }>;
      qr.forEach((x) => passedSet.add(x.lesson_id));
    }
    res.json({
      lessons: rows.map((l) => ({
        id: String(l.id),
        slug: String(l.slug),
        category: String(l.category),
        title_en: String(l.title_en),
        title_sw: String(l.title_sw),
        summary_en: String(l.summary_en),
        summary_sw: String(l.summary_sw),
        content_en: String(l.content_en),
        content_sw: String(l.content_sw),
        sources: JSON.parse(String(l.sources_json || '[]')),
        quiz: JSON.parse(String(l.quiz_json || '[]')),
        image_url: String(l.image_url),
        country: String(l.country),
        passed: passedSet.has(String(l.id)),
      })),
    });
  });

  app.post('/api/academy/lessons/:id/quiz', requireAuth, (req: AuthedRequest, res: Response) => {
    const lesson = db.prepare('SELECT id, title_en, quiz_json FROM lessons WHERE id = ? AND published = 1').get(String(req.params.id)) as
      | { id: string; title_en: string; quiz_json: string }
      | undefined;
    if (!lesson) {
      res.status(404).json({ error: 'Lesson not found.' });
      return;
    }
    const answers = Array.isArray(req.body?.answers) ? (req.body.answers as number[]) : [];
    const quiz = JSON.parse(lesson.quiz_json) as Array<{ correct_index: number }>;
    if (quiz.length === 0) {
      res.status(400).json({ error: 'Lesson has no quiz questions.' });
      return;
    }

    let score = 0;
    quiz.forEach((q, idx) => {
      if (answers[idx] === q.correct_index) score++;
    });
    const passed = score === quiz.length ? 1 : 0;

    const alreadyPassed = db
      .prepare('SELECT id FROM quiz_results WHERE user_id = ? AND lesson_id = ? AND passed = 1')
      .get(req.user!.id, lesson.id);

    db.prepare('INSERT INTO quiz_results (id, user_id, lesson_id, score, total, passed, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
      `qr_${crypto.randomUUID()}`,
      req.user!.id,
      lesson.id,
      score,
      quiz.length,
      passed,
      new Date().toISOString()
    );

    let ptsResult = { awarded: 0, unlockedAchievements: [] as string[], completedChallenges: [] as string[] };
    if (passed && !alreadyPassed) {
      ptsResult = awardVerifiedPointsAndProgress(req.user!.id, 'quiz_passed', lesson.id, `Passed Academy quiz: ${lesson.title_en}`);
    }

    res.json({ score, total: quiz.length, passed: Boolean(passed), ...ptsResult, user: loadUserById(req.user!.id) });
  });

  // Admin Claim / Unlock (Server-enforced, following securecoder-persona)
  app.post('/api/admin/claim', requireAuth, (req: AuthedRequest, res: Response) => {
    const passcode = String(req.body?.passcode || '').trim();
    if (passcode.length < 6) {
      res.status(400).json({ error: 'Passcode must be at least 6 characters.' });
      return;
    }

    const envPasscode = process.env.ADMIN_PASSCODE?.trim();
    const bootstrap = db.prepare('SELECT passcode_hash FROM admin_bootstrap WHERE id = 1').get() as
      | { passcode_hash: string }
      | undefined;

    if (envPasscode) {
      const a = Buffer.from(passcode);
      const b = Buffer.from(envPasscode);
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        res.status(403).json({ error: 'Invalid admin passcode.' });
        return;
      }
    } else if (!bootstrap) {
      // One-time atomic first-run admin claim
      db.prepare('INSERT INTO admin_bootstrap (id, passcode_hash, claimed_by, claimed_at) VALUES (1, ?, ?, ?)').run(
        hashPassword(passcode),
        req.user!.id,
        new Date().toISOString()
      );
    } else if (!verifyPassword(passcode, bootstrap.passcode_hash)) {
      res.status(403).json({ error: 'Invalid admin passcode.' });
      return;
    }

    db.prepare('INSERT OR IGNORE INTO user_roles (id, user_id, role, granted_by, created_at) VALUES (?, ?, ?, ?, ?)').run(
      `ur_${crypto.randomUUID()}`,
      req.user!.id,
      'super_admin',
      req.user!.id,
      new Date().toISOString()
    );
    writeAuditLog(req.user!.id, 'claim_super_admin', 'user_roles', req.user!.id, {});
    res.json({ user: loadUserById(req.user!.id) });
  });

  // Admin Routes
  app.get('/api/admin/overview', requireRole(['super_admin', 'moderator', 'content_manager']), (_req: AuthedRequest, res: Response) => {
    const counts = {
      users: Number((db.prepare('SELECT COUNT(*) AS c FROM profiles').get() as { c: number }).c),
      scans: Number((db.prepare('SELECT COUNT(*) AS c FROM scans').get() as { c: number }).c),
      reportsPending: Number(
        (db.prepare("SELECT COUNT(*) AS c FROM reports WHERE status IN ('submitted','under_review')").get() as { c: number }).c
      ),
      facilitiesSuggested: Number(
        (db.prepare("SELECT COUNT(*) AS c FROM facilities WHERE verification_status = 'suggested'").get() as { c: number }).c
      ),
      corrections: Number((db.prepare('SELECT COUNT(*) AS c FROM scan_feedback').get() as { c: number }).c),
      aiCalls24h: Number(
        (
          db
            .prepare('SELECT COUNT(*) AS c FROM ai_usage_log WHERE created_at >= ?')
            .get(new Date(Date.now() - 86400000).toISOString()) as { c: number }
        ).c
      ),
    };
    const recentUsage = db.prepare('SELECT * FROM ai_usage_log ORDER BY created_at DESC LIMIT 20').all();
    const auditLogs = db
      .prepare(
        `SELECT a.*, p.email AS actor_email
         FROM audit_log a LEFT JOIN profiles p ON p.id = a.actor_id
         ORDER BY a.created_at DESC LIMIT 30`
      )
      .all();
    res.json({ counts, recentUsage, auditLogs });
  });

  app.get('/api/admin/users', requireRole(['super_admin']), (_req: AuthedRequest, res: Response) => {
    const users = db
      .prepare(
        `SELECT p.id, p.email, p.full_name, p.nickname, p.country, p.region, p.created_at,
                (SELECT COUNT(*) FROM scans s WHERE s.user_id = p.id) AS scan_count,
                (SELECT COALESCE(SUM(points), 0) FROM points_ledger pl WHERE pl.user_id = p.id) AS total_points
         FROM profiles p ORDER BY p.created_at DESC LIMIT 100`
      )
      .all() as Array<Record<string, unknown>>;

    const roles = db.prepare('SELECT user_id, role FROM user_roles').all() as Array<{ user_id: string; role: string }>;
    const roleMap = new Map<string, string[]>();
    for (const r of roles) {
      roleMap.set(r.user_id, [...(roleMap.get(r.user_id) || []), r.role]);
    }
    res.json({
      users: users.map((u) => ({ ...u, roles: roleMap.get(String(u.id)) || [] })),
    });
  });

  app.post('/api/admin/users/:id/role', requireRole(['super_admin']), (req: AuthedRequest, res: Response) => {
    const schema = z.object({ role: z.enum(['super_admin', 'moderator', 'content_manager']), grant: z.boolean() });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid role payload.' });
      return;
    }
    const targetId = String(req.params.id);
    if (parsed.data.grant) {
      db.prepare('INSERT OR IGNORE INTO user_roles (id, user_id, role, granted_by, created_at) VALUES (?, ?, ?, ?, ?)').run(
        `ur_${crypto.randomUUID()}`,
        targetId,
        parsed.data.role,
        req.user!.id,
        new Date().toISOString()
      );
    } else {
      db.prepare('DELETE FROM user_roles WHERE user_id = ? AND role = ?').run(targetId, parsed.data.role);
    }
    writeAuditLog(req.user!.id, parsed.data.grant ? 'grant_role' : 'revoke_role', 'user', targetId, { role: parsed.data.role });
    res.json({ ok: true });
  });

  app.get('/api/admin/reports', requireRole(['super_admin', 'moderator']), (_req: AuthedRequest, res: Response) => {
    const rows = db
      .prepare(
        `SELECT r.*, p.email AS reporter_email, p.nickname AS reporter_nickname
         FROM reports r JOIN profiles p ON p.id = r.user_id
         ORDER BY r.created_at DESC LIMIT 100`
      )
      .all() as Array<Record<string, unknown>>;
    res.json({
      reports: rows.map((r) => ({
        ...r,
        photo_url: r.photo_path ? signPrivateFilePath(String(r.photo_path), String(r.user_id)) : null,
      })),
    });
  });

  app.patch('/api/admin/reports/:id', requireRole(['super_admin', 'moderator']), (req: AuthedRequest, res: Response) => {
    const schema = z.object({
      status: z.enum(['submitted', 'under_review', 'verified', 'in_progress', 'resolved', 'rejected']),
      note: z.string().max(400).default(''),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid status update.' });
      return;
    }
    const reportId = String(req.params.id);
    const existing = db.prepare('SELECT * FROM reports WHERE id = ?').get(reportId) as
      | { id: string; user_id: string; status: ReportStatus; points_awarded: number }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Report not found.' });
      return;
    }

    const now = new Date().toISOString();
    let awardedNow = existing.points_awarded;
    if (['verified', 'resolved'].includes(parsed.data.status) && existing.points_awarded === 0) {
      const pts = awardVerifiedPointsAndProgress(
        existing.user_id,
        'report_verified',
        existing.id,
        `Pollution report verified by moderator (${parsed.data.status})`
      );
      awardedNow = pts.awarded;
    }

    db.prepare('UPDATE reports SET status = ?, points_awarded = ?, updated_at = ? WHERE id = ?').run(
      parsed.data.status,
      awardedNow,
      now,
      reportId
    );
    db.prepare(
      `INSERT INTO report_updates (id, report_id, actor_id, old_status, new_status, note, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(`ru_${crypto.randomUUID()}`, reportId, req.user!.id, existing.status, parsed.data.status, parsed.data.note, now);
    writeAuditLog(req.user!.id, 'update_report_status', 'report', reportId, {
      old_status: existing.status,
      new_status: parsed.data.status,
      note: parsed.data.note,
    });
    res.json({ ok: true });
  });

  app.get('/api/admin/lessons', requireRole(['super_admin', 'content_manager']), (_req: AuthedRequest, res: Response) => {
    const rows = db.prepare('SELECT * FROM lessons ORDER BY created_at DESC').all();
    res.json({ lessons: rows });
  });

  app.post('/api/admin/lessons', requireRole(['super_admin', 'content_manager']), (req: AuthedRequest, res: Response) => {
    const schema = z.object({
      category: z.string().min(2),
      title_en: z.string().min(3),
      title_sw: z.string().min(3),
      summary_en: z.string().min(5),
      summary_sw: z.string().min(5),
      content_en: z.string().min(20),
      content_sw: z.string().min(20),
      source_label: z.string().min(2),
      source_url: z.string().url(),
      country: z.string().default('Kenya'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please complete all bilingual lesson and source fields.' });
      return;
    }
    const d = parsed.data;
    const id = `les_${crypto.randomUUID()}`;
    const slug = `${d.title_en.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${id.slice(4, 10)}`;
    db.prepare(
      `INSERT INTO lessons (id, slug, category, title_en, title_sw, summary_en, summary_sw, content_en, content_sw, sources_json, quiz_json, image_url, country, published, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '/src/assets/images/community_cleanup_kenya_1796677706430.jpg', ?, 1, ?)`
    ).run(
      id,
      slug,
      d.category,
      d.title_en,
      d.title_sw,
      d.summary_en,
      d.summary_sw,
      d.content_en,
      d.content_sw,
      JSON.stringify([{ label: d.source_label, url: d.source_url }]),
      JSON.stringify([]),
      d.country,
      new Date().toISOString()
    );
    writeAuditLog(req.user!.id, 'create_lesson', 'lesson', id, { title_en: d.title_en });
    res.status(201).json({ id });
  });

  app.get('/api/admin/feedback', requireRole(['super_admin', 'moderator', 'content_manager']), (_req: AuthedRequest, res: Response) => {
    const rows = db
      .prepare(
        `SELECT sf.*, p.email AS user_email
         FROM scan_feedback sf JOIN profiles p ON p.id = sf.user_id
         ORDER BY sf.created_at DESC LIMIT 100`
      )
      .all();
    const topCorrected = db
      .prepare(
        `SELECT original_category, corrected_category, COUNT(*) AS count
         FROM scan_feedback GROUP BY original_category, corrected_category ORDER BY count DESC LIMIT 15`
      )
      .all();
    res.json({ feedback: rows, topCorrected });
  });

  // Admin AI Evaluation Workbench
  app.get('/api/admin/eval', requireRole(['super_admin', 'moderator']), (req: AuthedRequest, res: Response) => {
    const cases = db.prepare('SELECT * FROM eval_cases ORDER BY created_at DESC').all() as Array<Record<string, unknown>>;
    res.json({
      cases: cases.map((c) => ({
        ...c,
        image_url: signPrivateFilePath(String(c.image_path), req.user!.id),
      })),
    });
  });

  app.post('/api/admin/eval', requireRole(['super_admin', 'moderator']), (req: AuthedRequest, res: Response) => {
    const schema = z.object({
      label_name: z.string().min(2),
      expected_category: z.enum(WASTE_CATEGORIES),
      imageDataUrl: z.string().min(20),
      notes: z.string().max(300).default(''),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid evaluation case payload.' });
      return;
    }
    const buf = parseDataUrlOrBase64(parsed.data.imageDataUrl);
    const mime = detectImageMimeFromBytes(buf);
    if (!mime || buf.length > MAX_UPLOAD_BYTES) {
      res.status(400).json({ error: 'Invalid image file for evaluation case.' });
      return;
    }
    const id = `eval_${crypto.randomUUID()}`;
    const dir = getSafeStorageTarget(path.join('eval', id));
    if (!dir) {
      res.status(500).json({ error: 'Storage path failure.' });
      return;
    }
    fs.mkdirSync(dir, { recursive: true });
    const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
    const relPath = path.posix.join('eval', id, `sample.${ext}`);
    fs.writeFileSync(path.join(dir, `sample.${ext}`), buf);

    db.prepare(
      `INSERT INTO eval_cases (id, label_name, expected_category, image_path, notes, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(id, parsed.data.label_name, parsed.data.expected_category, relPath, parsed.data.notes, new Date().toISOString());

    res.status(201).json({ id });
  });

  app.post('/api/admin/eval/:id/run', requireRole(['super_admin', 'moderator']), async (req: AuthedRequest, res: Response) => {
    const row = db.prepare('SELECT * FROM eval_cases WHERE id = ?').get(String(req.params.id)) as Record<string, unknown> | undefined;
    if (!row) {
      res.status(404).json({ error: 'Evaluation case not found.' });
      return;
    }
    const target = getSafeStorageTarget(String(row.image_path));
    if (!target || !fs.existsSync(target)) {
      res.status(404).json({ error: 'Evaluation image file missing.' });
      return;
    }
    const buf = fs.readFileSync(target);
    const mime = detectImageMimeFromBytes(buf) || 'image/jpeg';
    try {
      const result = await analyzeWasteImages({
        userId: req.user!.id,
        images: [{ buffer: buf, mimeType: mime }],
        country: 'Kenya',
        language: 'en',
      });
      const predicted = result.items[0]?.category || 'unknown';
      const confidence = result.items[0]?.confidence ?? 0;
      const passed = predicted === String(row.expected_category) ? 1 : 0;
      db.prepare(
        `UPDATE eval_cases SET last_predicted_category = ?, last_confidence = ?, last_passed = ?, last_run_at = ? WHERE id = ?`
      ).run(predicted, confidence, passed, new Date().toISOString(), String(row.id));
      res.json({ predicted, confidence, passed: Boolean(passed) });
    } catch (err) {
      if (err instanceof AIConfigError) {
        res.status(503).json({ error: err.message, missingEnv: err.missingEnv });
        return;
      }
      res.status(502).json({ error: 'Evaluation AI call failed.' });
    }
  });
}
