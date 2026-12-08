import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { db } from './db';

const EPHEMERAL_FALLBACK_SECRET = crypto.randomBytes(32).toString('hex');

export function getSigningSecret(): string {
  return process.env.SESSION_SECRET || EPHEMERAL_FALLBACK_SECRET;
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export interface AuthUser {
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

export interface AuthedRequest extends Request {
  user?: AuthUser;
  sessionToken?: string;
}

export function loadUserById(userId: string): AuthUser | null {
  const row = db
    .prepare(
      `SELECT id, email, full_name, nickname, country, region, language, theme,
              leaderboard_opt_out, location_sharing, email_verified, created_at
       FROM profiles WHERE id = ?`
    )
    .get(userId) as Record<string, unknown> | undefined;

  if (!row) return null;

  const roleRows = db
    .prepare('SELECT role FROM user_roles WHERE user_id = ?')
    .all(userId) as Array<{ role: 'super_admin' | 'moderator' | 'content_manager' }>;

  const ptsRow = db
    .prepare('SELECT COALESCE(SUM(points), 0) AS total FROM points_ledger WHERE user_id = ?')
    .get(userId) as { total: number };

  return {
    id: String(row.id),
    email: String(row.email),
    full_name: String(row.full_name),
    nickname: String(row.nickname),
    country: String(row.country),
    region: String(row.region),
    language: row.language === 'sw' ? 'sw' : 'en',
    theme: row.theme === 'dark' ? 'dark' : 'light',
    leaderboard_opt_out: Boolean(row.leaderboard_opt_out),
    location_sharing: Boolean(row.location_sharing),
    email_verified: Boolean(row.email_verified),
    roles: roleRows.map((r) => r.role),
    total_points: Number(ptsRow?.total ?? 0),
    created_at: String(row.created_at),
  };
}

export function createSession(userId: string, userAgent = ''): { token: string; expiresAt: string } {
  const token = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(token);
  const id = `sess_${crypto.randomUUID()}`;
  const now = new Date();
  const expires = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
  db.prepare(
    `INSERT INTO sessions (id, user_id, token_hash, user_agent, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(id, userId, tokenHash, userAgent.slice(0, 200), expires.toISOString(), now.toISOString());
  return { token, expiresAt: expires.toISOString() };
}

export function extractBearerOrCookieToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) return token;
  }
  const cookieHeader = req.headers.cookie;
  if (cookieHeader) {
    for (const part of cookieHeader.split(';')) {
      const [k, ...rest] = part.trim().split('=');
      if (k === 'eco_session') {
        return decodeURIComponent(rest.join('='));
      }
    }
  }
  return null;
}

export function setSessionCookie(req: Request, res: Response, token: string): void {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const flags = [`eco_session=${encodeURIComponent(token)}`, 'Path=/', 'HttpOnly', `Max-Age=${7 * 24 * 3600}`];
  if (isHttps) {
    flags.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    flags.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', flags.join('; '));
}

export function clearSessionCookie(req: Request, res: Response): void {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const flags = ['eco_session=', 'Path=/', 'HttpOnly', 'Max-Age=0'];
  if (isHttps) {
    flags.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    flags.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', flags.join('; '));
}

export function getOrEnsureWorkspaceUser(): AuthUser {
  const existing = loadUserById('user_demo_kenya');
  if (existing) return existing;

  const now = new Date().toISOString();
  const placeholderHash = `nologin:${crypto.randomBytes(16).toString('hex')}`;
  db.prepare(
    `INSERT OR IGNORE INTO profiles (id, email, password_hash, full_name, nickname, country, region, language, theme, email_verified, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    'user_demo_kenya',
    'community@ecoai.local',
    placeholderHash,
    'Amani Wanjiku',
    'AmaniEco',
    'Kenya',
    'Nairobi',
    'en',
    'light',
    1,
    now
  );
  return loadUserById('user_demo_kenya')!;
}

export function attachOptionalUser(req: AuthedRequest, _res: Response, next: NextFunction): void {
  const token = extractBearerOrCookieToken(req);
  if (token) {
    const tokenHash = hashToken(token);
    const sess = db
      .prepare('SELECT user_id, expires_at FROM sessions WHERE token_hash = ?')
      .get(tokenHash) as { user_id: string; expires_at: string } | undefined;

    if (sess && Date.parse(sess.expires_at) >= Date.now()) {
      const user = loadUserById(sess.user_id);
      if (user) {
        req.user = user;
        req.sessionToken = token;
        next();
        return;
      }
    }
  }

  req.user = getOrEnsureWorkspaceUser();
  next();
}

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  // CSRF check for cookie-authenticated mutations
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    const hasCustomHeader = req.headers['x-requested-with'] === 'ECO-AI';
    const hasBearer = Boolean(req.headers.authorization?.startsWith('Bearer '));
    const origin = req.headers.origin;
    const host = (req.headers['x-forwarded-host'] as string | undefined) || req.headers.host;
    const sameOrigin = origin && host ? new URL(origin).host === host : false;
    if (!hasCustomHeader && !hasBearer && !sameOrigin) {
      res.status(403).json({ error: 'CSRF check failed: missing X-Requested-With header or matching origin.' });
      return;
    }
  }

  attachOptionalUser(req, res, () => {
    if (!req.user) {
      req.user = getOrEnsureWorkspaceUser();
    }
    next();
  });
}

export function requireRole(allowedRoles: Array<'super_admin' | 'moderator' | 'content_manager'>) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    requireAuth(req, res, () => {
      const user = req.user;
      if (!user) return;
      const hasRole = user.roles.some((r) => allowedRoles.includes(r));
      if (!hasRole) {
        res.status(403).json({ error: 'Forbidden: insufficient administrative permissions.' });
        return;
      }
      next();
    });
  };
}

/**
 * Signed short-lived URLs for private storage files.
 */
export function signPrivateFilePath(relativePath: string, userId: string, ttlSeconds = 900): string {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const payload = `${relativePath}:${userId}:${exp}`;
  const sig = crypto.createHmac('sha256', getSigningSecret()).update(payload).digest('hex');
  return `/api/files?path=${encodeURIComponent(relativePath)}&uid=${encodeURIComponent(userId)}&exp=${exp}&sig=${sig}`;
}

export function verifySignedFileQuery(relativePath: string, userId: string, expStr: string, sig: string): boolean {
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return false;
  const payload = `${relativePath}:${userId}:${exp}`;
  const expected = crypto.createHmac('sha256', getSigningSecret()).update(payload).digest('hex');
  const a = Buffer.from(expected, 'hex');
  const b = Buffer.from(sig || '', 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

// Simple sliding-window in-memory rate limiter
const rateBuckets = new Map<string, number[]>();

export function checkRateLimit(key: string, maxRequests: number, windowMs: number): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const cutoff = now - windowMs;
  const existing = (rateBuckets.get(key) || []).filter((ts) => ts > cutoff);
  if (existing.length >= maxRequests) {
    const oldest = existing[0] ?? now;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    rateBuckets.set(key, existing);
    return { allowed: false, retryAfterSec };
  }
  existing.push(now);
  rateBuckets.set(key, existing);
  return { allowed: true, retryAfterSec: 0 };
}

export function writeAuditLog(
  actorId: string | null,
  action: string,
  targetType: string,
  targetId: string | null,
  details: Record<string, unknown> = {}
): void {
  db.prepare(
    `INSERT INTO audit_log (id, actor_id, action, target_type, target_id, details_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(`aud_${crypto.randomUUID()}`, actorId, action, targetType, targetId, JSON.stringify(details), new Date().toISOString());
}
