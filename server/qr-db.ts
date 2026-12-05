/* ═══════════════════════════════════════════════════════════════════════════
   NERVE — DYNAMIC QR SYSTEM (Phase 1: redirect QR core)

   The one promise every dynamic QR must keep: the printed code never changes.
   We encode a platform-controlled resolver URL (/q/{token}) whose opaque token
   is immutable; the destination it points to is stored and versioned
   separately, so editing where a QR goes never regenerates the image.

   Tables
     qr_codes     one row per code: immutable token + current destination,
                  lifetime (permanent/temporary) and lifecycle state.
     qr_versions  every destination a code has pointed at, newest last — so a
                  rollback is just republishing an old row's URL.
     qr_audit     append-only record of who changed what (QR-04/AT-17).
     qr_events    minimal resolver hit log (scan analytics come in a later
                  phase; this is enough to prove the resolver records traffic).

   Department access (which teams a Super Admin has switched the module on for)
   lives in the shared app_settings key-value store, not here — see
   getEnabledTeams/setEnabledTeams.
   ═══════════════════════════════════════════════════════════════════════════ */

import { randomBytes, randomUUID } from "node:crypto";
import { pool } from "./db.js";
import { getSetting, setSetting } from "./settings-db.js";

export type QrLifetimeMode = "permanent" | "temporary";
export type QrState = "draft" | "active" | "paused" | "expired" | "archived" | "suspended";

/** The kind of thing a code resolves to (CT-01…06). */
export type QrDestinationType = "url" | "profile" | "contact" | "file" | "form";

/**
 * Creator-controlled usage policy (QR-11…22). All modes count SUCCESSFUL grants,
 * not camera scans. Strict per-authenticated-person limits (QR-13) need a public
 * SSO identity Nerve does not have for anonymous visitors, so the enforceable
 * modes here are all global counters:
 *   unlimited  — no cap (default; resolves directly, no gate)
 *   single     — one successful redemption, ever (bearer)
 *   total      — a fixed number of redemptions, ever
 *   recurring  — a number per calendar day / week / month, in a timezone
 */
export type QrUsageMode = "unlimited" | "single" | "total" | "recurring";
export type QrResetPeriod = "none" | "day" | "week" | "month";

/** QR artwork branding (UX-01). */
/** Stored artwork style — see QrStyle in qr-style.ts (validated there). */
export type QrAppearance = Partial<import("./qr-style.js").QrStyle>;
export type QrDurationUnit = "minute" | "hour" | "day" | "week" | "month";

/** Minutes for a duration unit (months ≈ 30d; a precise month needs calendar math, QR-20). */
export function computeExpiry(value: number, unit: QrDurationUnit, from: Date = new Date()): string {
  const perUnit: Record<QrDurationUnit, number> = { minute: 60000, hour: 3600000, day: 86400000, week: 604800000, month: 2592000000 };
  return new Date(from.getTime() + value * perUnit[unit]).toISOString();
}

/** A single link card on a profile / link-hub (CT-03). */
export interface QrLink { label: string; url: string; platform?: string }

/** A form field schema entry (CT-06). */
export interface QrFormField { key: string; label: string; type: "text" | "email" | "tel" | "textarea"; required: boolean }

/**
 * Type-specific content, versioned alongside the code. Only the block matching
 * destination_type is meaningful; the rest stay undefined.
 */
export interface QrDestinationConfig {
  // url
  url?: string;
  // profile / link-hub
  displayName?: string;
  headline?: string;
  bio?: string;
  avatarUrl?: string;
  links?: QrLink[];
  // contact card
  contact?: {
    name?: string; title?: string; org?: string;
    email?: string; phone?: string; website?: string; address?: string;
  };
  // file
  file?: { title?: string; url?: string; format?: string; sizeLabel?: string };
  // form
  form?: { intro?: string; fields?: QrFormField[]; successMessage?: string };
}

export interface QrCode {
  qr_id: string;
  public_token: string;
  title: string;
  destination_type: QrDestinationType;
  destination_url: string;
  destination_config: QrDestinationConfig;
  appearance: QrAppearance;
  lifetime_mode: QrLifetimeMode;
  expires_at: string | null;
  start_rule: string | null;
  duration_minutes: number | null;
  first_access_at: string | null;
  state: QrState;
  usage_mode: QrUsageMode;
  usage_limit: number | null;
  reset_period: QrResetPeriod;
  quota_timezone: string;
  used_total: number;
  period_key: string | null;
  period_used: number;
  team: string | null;
  owner_id: string | null;
  created_by: string | null;
  current_version_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface QrVersion {
  version_id: string;
  qr_id: string;
  destination_type: QrDestinationType;
  destination_url: string;
  destination_config: QrDestinationConfig;
  created_by: string | null;
  created_at: string;
}

export interface QrSubmission {
  id: string;
  qr_id: string;
  data: Record<string, string>;
  created_at: string;
}

export interface QrAuditEntry {
  id: string;
  qr_id: string;
  actor_id: string | null;
  action: string;
  before_val: string | null;
  after_val: string | null;
  reason: string | null;
  created_at: string;
}

const ENABLED_TEAMS_KEY = "qr.enabled_teams";

/* ─── schema ─────────────────────────────────────────────────────────────── */

export async function bootstrapQrDatabase(): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS qr_codes (
        qr_id              TEXT PRIMARY KEY,
        public_token       TEXT NOT NULL UNIQUE,
        title              TEXT NOT NULL,
        destination_url    TEXT NOT NULL,
        lifetime_mode      TEXT NOT NULL DEFAULT 'permanent',
        expires_at         TIMESTAMPTZ,
        state              TEXT NOT NULL DEFAULT 'active',
        team               TEXT,
        owner_id           TEXT,
        created_by         TEXT,
        current_version_id TEXT,
        created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_qr_codes_team ON qr_codes(team, updated_at DESC)`);

    await client.query(`
      CREATE TABLE IF NOT EXISTS qr_versions (
        version_id      TEXT PRIMARY KEY,
        qr_id           TEXT NOT NULL REFERENCES qr_codes(qr_id) ON DELETE CASCADE,
        destination_url TEXT NOT NULL,
        created_by      TEXT,
        created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_qr_versions_qr ON qr_versions(qr_id, created_at DESC)`);

    await client.query(`
      CREATE TABLE IF NOT EXISTS qr_audit (
        id         BIGSERIAL PRIMARY KEY,
        qr_id      TEXT NOT NULL,
        actor_id   TEXT,
        action     TEXT NOT NULL,
        before_val TEXT,
        after_val  TEXT,
        reason     TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_qr_audit_qr ON qr_audit(qr_id, created_at DESC)`);

    await client.query(`
      CREATE TABLE IF NOT EXISTS qr_events (
        id          BIGSERIAL PRIMARY KEY,
        qr_id       TEXT NOT NULL,
        event_type  TEXT NOT NULL,
        status      TEXT,
        occurred_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_qr_events_qr ON qr_events(qr_id, occurred_at DESC)`);

    // Typed, versioned destinations (CT-01…06) — added over the Phase 1 schema.
    await client.query(`ALTER TABLE qr_codes    ADD COLUMN IF NOT EXISTS destination_type   TEXT  NOT NULL DEFAULT 'url'`);
    await client.query(`ALTER TABLE qr_codes    ADD COLUMN IF NOT EXISTS destination_config JSONB NOT NULL DEFAULT '{}'::jsonb`);
    await client.query(`ALTER TABLE qr_versions ADD COLUMN IF NOT EXISTS destination_type   TEXT  NOT NULL DEFAULT 'url'`);
    await client.query(`ALTER TABLE qr_versions ADD COLUMN IF NOT EXISTS destination_config JSONB NOT NULL DEFAULT '{}'::jsonb`);

    await client.query(`
      CREATE TABLE IF NOT EXISTS qr_form_submissions (
        id         TEXT PRIMARY KEY,
        qr_id      TEXT NOT NULL REFERENCES qr_codes(qr_id) ON DELETE CASCADE,
        data       JSONB NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_qr_submissions_qr ON qr_form_submissions(qr_id, created_at DESC)`);

    // Appearance / branding of the QR artwork (UX-01).
    await client.query(`ALTER TABLE qr_codes ADD COLUMN IF NOT EXISTS appearance JSONB NOT NULL DEFAULT '{}'::jsonb`);

    // Stable external reference for bulk upsert (BL-02).
    await client.query(`ALTER TABLE qr_codes ADD COLUMN IF NOT EXISTS external_ref TEXT`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_qr_external_ref ON qr_codes(team, external_ref)`);

    // First-access timer (QR-19): expiry begins on first successful open.
    await client.query(`ALTER TABLE qr_codes ADD COLUMN IF NOT EXISTS start_rule       TEXT`);
    await client.query(`ALTER TABLE qr_codes ADD COLUMN IF NOT EXISTS duration_minutes INTEGER`);
    await client.query(`ALTER TABLE qr_codes ADD COLUMN IF NOT EXISTS first_access_at  TIMESTAMPTZ`);

    // Usage / redemption policy (QR-11…22), added over the earlier schema.
    await client.query(`ALTER TABLE qr_codes ADD COLUMN IF NOT EXISTS usage_mode     TEXT    NOT NULL DEFAULT 'unlimited'`);
    await client.query(`ALTER TABLE qr_codes ADD COLUMN IF NOT EXISTS usage_limit    INTEGER`);
    await client.query(`ALTER TABLE qr_codes ADD COLUMN IF NOT EXISTS reset_period   TEXT    NOT NULL DEFAULT 'none'`);
    await client.query(`ALTER TABLE qr_codes ADD COLUMN IF NOT EXISTS quota_timezone TEXT    NOT NULL DEFAULT 'Asia/Kolkata'`);
    await client.query(`ALTER TABLE qr_codes ADD COLUMN IF NOT EXISTS used_total     INTEGER NOT NULL DEFAULT 0`);
    await client.query(`ALTER TABLE qr_codes ADD COLUMN IF NOT EXISTS period_key     TEXT`);
    await client.query(`ALTER TABLE qr_codes ADD COLUMN IF NOT EXISTS period_used    INTEGER NOT NULL DEFAULT 0`);

    // One-time gate nonces give redemption idempotency: a refresh or retry
    // re-presents the same nonce and never debits twice (QR-14).
    await client.query(`
      CREATE TABLE IF NOT EXISTS qr_quota_nonces (
        nonce      TEXT PRIMARY KEY,
        qr_id      TEXT NOT NULL REFERENCES qr_codes(qr_id) ON DELETE CASCADE,
        redeemed   BOOLEAN NOT NULL DEFAULT false,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);

    // Per-user grants a department admin/manager hands out within their team,
    // once a Super Admin has switched the department on.
    await client.query(`
      CREATE TABLE IF NOT EXISTS qr_user_grants (
        user_id    TEXT PRIMARY KEY,
        team       TEXT,
        granted_by TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);

    // Destination changes held for approval (step 6 — no self-approval).
    await client.query(`
      CREATE TABLE IF NOT EXISTS qr_pending_changes (
        id                 TEXT PRIMARY KEY,
        qr_id              TEXT NOT NULL REFERENCES qr_codes(qr_id) ON DELETE CASCADE,
        destination_type   TEXT  NOT NULL,
        destination_url    TEXT  NOT NULL,
        destination_config JSONB NOT NULL,
        requested_by       TEXT,
        status             TEXT  NOT NULL DEFAULT 'pending',
        reviewed_by        TEXT,
        reason             TEXT,
        created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_qr_pending_status ON qr_pending_changes(status, created_at DESC)`);
  } finally {
    client.release();
  }
}

/* ─── destination safety (SEC-02/03, pure + unit-tested) ─────────────────── */

/** Internal / loopback / link-local hosts the resolver must never send a visitor to. */
function isPrivateHost(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, "");
  if (h === "localhost" || h.endsWith(".local") || h.endsWith(".internal") || h.endsWith(".localhost")) return true;
  if (h === "::1" || h.startsWith("fe80:") || h.startsWith("fc") || h.startsWith("fd")) return true;
  const m = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (m) {
    const a = Number(m[1]), b = Number(m[2]);
    if (a === 127 || a === 10 || a === 0) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 169 && b === 254) return true; // link-local / cloud metadata
  }
  return false;
}

/**
 * A destination we are willing to store and redirect to: http(s) only, never
 * javascript:/data:/file:, and never an internal/loopback/link-local host
 * (SSRF-safe, SEC-02/03). `denylist` holds Super-Admin-blocked hostnames
 * (exact or any subdomain).
 */
export function isSafeDestinationUrl(raw: unknown, denylist: string[] = []): raw is string {
  if (typeof raw !== "string" || raw.trim() === "") return false;
  let u: URL;
  try { u = new URL(raw.trim()); } catch { return false; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return false;
  if (isPrivateHost(u.hostname)) return false;
  const host = u.hostname.toLowerCase();
  if (denylist.some(d => { const x = d.toLowerCase().trim(); return x && (host === x || host.endsWith(`.${x}`)); })) return false;
  return true;
}

const BLOCKED_HOSTS_KEY = "qr.blocked_hosts";

export async function getBlockedHosts(): Promise<string[]> {
  const raw = await getSetting(BLOCKED_HOSTS_KEY);
  if (!raw) return [];
  try { const p = JSON.parse(raw); return Array.isArray(p) ? p.filter((x): x is string => typeof x === "string") : []; }
  catch { return []; }
}

export async function setBlockedHosts(hosts: string[]): Promise<string[]> {
  const clean = Array.from(new Set(hosts.map(h => h.trim().toLowerCase()).filter(Boolean)));
  await setSetting(BLOCKED_HOSTS_KEY, JSON.stringify(clean));
  return clean;
}

/* ─── pure helpers (unit-tested without a database) ──────────────────────── */

/**
 * An unpredictable, non-sequential opaque token: 128 bits of randomness as
 * URL-safe base64 (22 chars, no padding). Never derived from the row id or any
 * personal data, so it reveals nothing and cannot be enumerated (QR-01, PR-01).
 */
export function generateToken(): string {
  return randomBytes(16).toString("base64url");
}

/**
 * What the resolver should do with a code right now. State and expiry are hard
 * gates that always override everything else (section 6): a paused or archived
 * code never redirects, and a temporary code past its expiry shows a status
 * page rather than its old target.
 */
export function resolveStatus(
  qr: Pick<QrCode, "state" | "lifetime_mode" | "expires_at">,
  now: Date = new Date(),
): "redirect" | "paused" | "archived" | "expired" | "draft" | "suspended" {
  if (qr.state === "draft") return "draft";
  if (qr.state === "suspended") return "suspended";   // safety block — only an admin clears it
  if (qr.state === "archived") return "archived";
  if (qr.state === "paused") return "paused";
  if (
    qr.lifetime_mode === "temporary" &&
    qr.expires_at != null &&
    now.getTime() >= new Date(qr.expires_at).getTime()
  ) {
    return "expired";
  }
  return "redirect";
}

/* ─── usage / redemption policy (pure, unit-tested) ──────────────────────── */

const pad = (n: number) => String(n).padStart(2, "0");

function localYMD(tz: string, now: Date): { y: number; m: number; d: number } {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
    const get = (t: string) => Number(parts.find(p => p.type === t)!.value);
    return { y: get("year"), m: get("month"), d: get("day") };
  } catch {
    return { y: now.getUTCFullYear(), m: now.getUTCMonth() + 1, d: now.getUTCDate() };
  }
}

function isoWeek(y: number, m: number, d: number): string {
  const dt = new Date(Date.UTC(y, m - 1, d));
  const day = (dt.getUTCDay() + 6) % 7; // Mon=0
  dt.setUTCDate(dt.getUTCDate() - day + 3); // nearest Thursday
  const firstThu = new Date(Date.UTC(dt.getUTCFullYear(), 0, 4));
  const week = 1 + Math.round(((dt.getTime() - firstThu.getTime()) / 86400000 - 3 + ((firstThu.getUTCDay() + 6) % 7)) / 7);
  return `${dt.getUTCFullYear()}-W${pad(week)}`;
}

/** The current period's key for a recurring cap, in the creator's timezone (QR-16). */
export function periodKey(reset: QrResetPeriod, tz: string, now: Date = new Date()): string {
  if (reset === "none") return "all";
  const { y, m, d } = localYMD(tz, now);
  if (reset === "day") return `${y}-${pad(m)}-${pad(d)}`;
  if (reset === "month") return `${y}-${pad(m)}`;
  return isoWeek(y, m, d);
}

/** How many grants remain, or null for unlimited. periodUsed is for the CURRENT period. */
export function usageRemaining(
  mode: QrUsageMode, limit: number | null, usedTotal: number, periodUsed: number,
): number | null {
  switch (mode) {
    case "unlimited": return null;
    case "single":    return Math.max(0, 1 - usedTotal);
    case "total":     return Math.max(0, (limit ?? 0) - usedTotal);
    case "recurring": return Math.max(0, (limit ?? 0) - periodUsed);
  }
}

export interface QrUsageSummary {
  restricted: boolean; mode: QrUsageMode; limit: number | null;
  used: number; remaining: number | null; resetPeriod: QrResetPeriod; timezone: string;
  nextResetKey: string | null;
}

export function usageSummary(qr: QrCode, now: Date = new Date()): QrUsageSummary {
  const curKey = periodKey(qr.reset_period, qr.quota_timezone, now);
  const periodUsed = qr.period_key === curKey ? qr.period_used : 0;
  const used = qr.usage_mode === "recurring" ? periodUsed : qr.used_total;
  return {
    restricted: qr.usage_mode !== "unlimited",
    mode: qr.usage_mode, limit: qr.usage_limit,
    used, remaining: usageRemaining(qr.usage_mode, qr.usage_limit, qr.used_total, periodUsed),
    resetPeriod: qr.reset_period, timezone: qr.quota_timezone,
    nextResetKey: qr.usage_mode === "recurring" ? curKey : null,
  };
}

/* ─── department access (which teams the module is switched on for) ──────── */

export async function getEnabledTeams(): Promise<string[]> {
  const raw = await getSetting(ENABLED_TEAMS_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((t): t is string => typeof t === "string") : [];
  } catch {
    return [];
  }
}

export async function setEnabledTeams(teams: string[]): Promise<string[]> {
  const unique = Array.from(new Set(teams.filter(t => typeof t === "string" && t.trim() !== "")));
  await setSetting(ENABLED_TEAMS_KEY, JSON.stringify(unique));
  return unique;
}

/**
 * Roles that count as a department's admin or manager — the people a switched-on
 * department's QR access is for. A plain member of an enabled department does
 * NOT get it; their admin or manager does.
 */
const DEPT_MANAGER_ROLES = new Set<string>([
  "admin",                 // a department admin (e.g. Branding/Media/Design Admin)
  "sub_admin",             // a team lead
  "outreach_manager",
  "brand_ops_manager",
  "design_ops_manager",
]);

export function isDeptManager(role: string): boolean {
  return DEPT_MANAGER_ROLES.has(role);
}

/**
 * Who may use the QR module. A Super Admin always can. Everyone else needs BOTH
 * their department switched on AND an admin/manager role in it — so the tab is
 * visible to a department's admin or manager, not to every member.
 */
export function teamHasAccess(role: string, team: string | null, enabled: string[]): boolean {
  if (role === "super_admin") return true;
  return !!team && enabled.includes(team) && isDeptManager(role);
}

/* ─── per-user grants within a department (delegated to its admin/manager) ── */

export interface QrTeamMember { id: string; full_name: string; email: string; role: string; granted: boolean; is_manager: boolean }

export async function isUserGranted(userId: string): Promise<boolean> {
  const res = await pool.query(`SELECT 1 FROM qr_user_grants WHERE user_id = $1`, [userId]);
  return (res.rowCount ?? 0) > 0;
}

export async function grantUser(userId: string, team: string | null, grantedBy: string): Promise<void> {
  await pool.query(
    `INSERT INTO qr_user_grants (user_id, team, granted_by) VALUES ($1,$2,$3)
     ON CONFLICT (user_id) DO UPDATE SET team = EXCLUDED.team, granted_by = EXCLUDED.granted_by`,
    [userId, team, grantedBy],
  );
}

export async function revokeUser(userId: string): Promise<void> {
  await pool.query(`DELETE FROM qr_user_grants WHERE user_id = $1`, [userId]);
}

/** A department's members, each flagged with current access (manager = implicit). */
export async function listTeamMembers(team: string): Promise<QrTeamMember[]> {
  const res = await pool.query<{ id: string; full_name: string; email: string; role: string; granted: boolean }>(
    `SELECT u.id, u.full_name, u.email, u.role, (g.user_id IS NOT NULL) AS granted
       FROM users u LEFT JOIN qr_user_grants g ON g.user_id = u.id
      WHERE u.team = $1 AND u.role <> 'super_admin'
      ORDER BY u.full_name`, [team]);
  return res.rows.map(r => ({ ...r, is_manager: isDeptManager(r.role) }));
}

/**
 * The real departments a Super Admin can switch the module on for: the built-in
 * teams plus any custom team that actually has members, so a bespoke department
 * is offered too. Sorted, de-duplicated.
 */
export async function getKnownTeams(): Promise<string[]> {
  const builtIn = ["branding", "design", "media", "content", "outreach"];
  const res = await pool.query<{ team: string }>(
    `SELECT DISTINCT team FROM users WHERE team IS NOT NULL AND team <> ''`,
  );
  const fromUsers = res.rows.map(r => r.team);
  return Array.from(new Set([...builtIn, ...fromUsers])).sort();
}

/* ─── approval workflow (step 6 — no self-approval) ──────────────────────── */

const APPROVAL_TEAMS_KEY = "qr.approval_teams";

export async function getApprovalTeams(): Promise<string[]> {
  const raw = await getSetting(APPROVAL_TEAMS_KEY);
  if (!raw) return [];
  try { const p = JSON.parse(raw); return Array.isArray(p) ? p.filter((x): x is string => typeof x === "string") : []; }
  catch { return []; }
}

export async function setApprovalTeams(teams: string[]): Promise<string[]> {
  const clean = Array.from(new Set(teams.filter(t => typeof t === "string" && t.trim())));
  await setSetting(APPROVAL_TEAMS_KEY, JSON.stringify(clean));
  return clean;
}

export interface QrPendingChange {
  id: string; qr_id: string; qr_title?: string; team?: string | null;
  destination_type: QrDestinationType; destination_url: string; destination_config: QrDestinationConfig;
  requested_by: string | null; status: string; reviewed_by: string | null; reason: string | null; created_at: string;
}

export async function createPendingChange(qrId: string, destination: QrDestinationInput, requestedBy: string | null): Promise<string> {
  const id = randomUUID();
  await pool.query(
    `INSERT INTO qr_pending_changes (id, qr_id, destination_type, destination_url, destination_config, requested_by)
     VALUES ($1,$2,$3,$4,$5,$6)`,
    [id, qrId, destination.type, storedUrl(destination), JSON.stringify(normalizeConfig(destination)), requestedBy],
  );
  await audit(pool, qrId, requestedBy, "change_requested", null, destination.type);
  return id;
}

export async function listPendingChanges(team: string | null): Promise<QrPendingChange[]> {
  const scope = team !== null ? `AND c.team = $1` : ``;
  const vals = team !== null ? [team] : [];
  const res = await pool.query<QrPendingChange>(
    `SELECT p.*, c.title AS qr_title, c.team FROM qr_pending_changes p JOIN qr_codes c ON c.qr_id = p.qr_id
      WHERE p.status = 'pending' ${scope} ORDER BY p.created_at DESC LIMIT 200`, vals);
  return res.rows;
}

export async function getPendingChange(id: string): Promise<QrPendingChange | null> {
  const res = await pool.query<QrPendingChange>(
    `SELECT p.*, c.team FROM qr_pending_changes p JOIN qr_codes c ON c.qr_id = p.qr_id WHERE p.id = $1`, [id]);
  return res.rows[0] ?? null;
}

export async function approvePendingChange(id: string, approverId: string | null): Promise<QrCode | null> {
  const ch = await getPendingChange(id);
  if (!ch || ch.status !== "pending") return null;
  const updated = await updateDestination(ch.qr_id, {
    type: ch.destination_type, url: ch.destination_url || undefined, config: ch.destination_config,
  }, approverId);
  await pool.query(`UPDATE qr_pending_changes SET status = 'approved', reviewed_by = $1 WHERE id = $2`, [approverId, id]);
  await audit(pool, ch.qr_id, approverId, "approval_granted", ch.requested_by, approverId);
  return updated;
}

export async function rejectPendingChange(id: string, approverId: string | null, reason: string | null): Promise<boolean> {
  const ch = await getPendingChange(id);
  if (!ch || ch.status !== "pending") return false;
  await pool.query(`UPDATE qr_pending_changes SET status = 'rejected', reviewed_by = $1, reason = $2 WHERE id = $3`, [approverId, reason, id]);
  await audit(pool, ch.qr_id, approverId, "approval_rejected", ch.requested_by, reason);
  return true;
}

/* ─── writes ─────────────────────────────────────────────────────────────── */

/** The audit insert, for use INSIDE a transaction as `client.query(AUDIT_SQL, auditRow(...))`
 *  — a call on the held client, so the audit row commits atomically with the change and
 *  no second pooled connection is taken (see db-pool-safety.test.ts). */
const AUDIT_SQL = `INSERT INTO qr_audit (qr_id, actor_id, action, before_val, after_val, reason) VALUES ($1,$2,$3,$4,$5,$6)`;
function auditRow(qrId: string, actorId: string | null, action: string, before: string | null, after: string | null, reason: string | null = null): unknown[] {
  return [qrId, actorId, action, before, after, reason];
}

async function audit(
  client: { query: (q: string, v: unknown[]) => Promise<unknown> },
  qrId: string,
  actorId: string | null,
  action: string,
  before: string | null,
  after: string | null,
  reason: string | null = null,
): Promise<void> {
  await client.query(
    `INSERT INTO qr_audit (qr_id, actor_id, action, before_val, after_val, reason)
     VALUES ($1,$2,$3,$4,$5,$6)`,
    [qrId, actorId, action, before, after, reason],
  );
}

export interface QrDestinationInput {
  type: QrDestinationType;
  url?: string | null;              // for the 'url' type
  config?: QrDestinationConfig;     // for profile / contact / file / form
}

/** The single URL stored for a fast resolve; '' for types that render a page. */
export function storedUrl(d: QrDestinationInput): string {
  if (d.type === "url") return (d.url ?? d.config?.url ?? "").trim();
  if (d.type === "file") return (d.config?.file?.url ?? "").trim();
  return "";
}

/** Keep only the content block that matches the type, so a version is clean. */
export function normalizeConfig(d: QrDestinationInput): QrDestinationConfig {
  const c = d.config ?? {};
  switch (d.type) {
    case "url":     return { url: (d.url ?? c.url ?? "").trim() };
    case "profile": return { displayName: c.displayName, headline: c.headline, bio: c.bio, avatarUrl: c.avatarUrl, links: c.links ?? [] };
    case "contact": return { contact: c.contact ?? {} };
    case "file":    return { file: c.file ?? {} };
    case "form":    return { form: { intro: c.form?.intro, successMessage: c.form?.successMessage, fields: c.form?.fields ?? [] } };
  }
}

export interface CreateQrInput {
  title: string;
  destination: QrDestinationInput;
  lifetimeMode: QrLifetimeMode;
  expiresAt: string | null;
  team: string | null;
  ownerId: string | null;
  createdBy: string | null;
  state?: QrState;
  externalRef?: string | null;
  startRule?: string | null;        // 'first_access' defers expiry to first open
  durationMinutes?: number | null;  // used when startRule = 'first_access'
}

const UNIT_MIN: Record<QrDurationUnit, number> = { minute: 1, hour: 60, day: 1440, week: 10080, month: 43200 };
export function durationMinutes(value: number, unit: QrDurationUnit): number {
  return value * UNIT_MIN[unit];
}

/** Find a code by its external reference within a department (bulk upsert, BL-02). */
export async function findByExternalRef(team: string | null, ref: string): Promise<QrCode | null> {
  const res = await pool.query<QrCode>(
    `SELECT * FROM qr_codes WHERE external_ref = $1 AND team IS NOT DISTINCT FROM $2 LIMIT 1`, [ref, team]);
  return res.rows[0] ?? null;
}

export async function createQr(input: CreateQrInput): Promise<QrCode> {
  const qrId = randomUUID();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    // Retry on the astronomically unlikely token collision rather than trust luck.
    let token = generateToken();
    for (let i = 0; i < 5; i++) {
      const clash = await client.query(`SELECT 1 FROM qr_codes WHERE public_token = $1`, [token]);
      if (clash.rowCount === 0) break;
      token = generateToken();
    }

    const versionId = randomUUID();
    const type = input.destination.type;
    const url = storedUrl(input.destination);
    const config = normalizeConfig(input.destination);

    await client.query(
      `INSERT INTO qr_codes
         (qr_id, public_token, title, destination_type, destination_url, destination_config,
          lifetime_mode, expires_at, state, team, owner_id, created_by, current_version_id, external_ref,
          start_rule, duration_minutes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
      [qrId, token, input.title, type, url, JSON.stringify(config),
       input.lifetimeMode, input.expiresAt, input.state ?? "active", input.team, input.ownerId, input.createdBy, versionId,
       input.externalRef ?? null, input.startRule ?? null, input.durationMinutes ?? null],
    );
    await client.query(
      `INSERT INTO qr_versions (version_id, qr_id, destination_type, destination_url, destination_config, created_by)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [versionId, qrId, type, url, JSON.stringify(config), input.createdBy],
    );
    await client.query(AUDIT_SQL, auditRow(qrId, input.createdBy, "qr_created", null, `${type}:${url || "(page)"}`));

    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
  // Read back AFTER the connection is released — never take a second one while holding the first.
  return (await getQrById(qrId))!.qr;
}

/**
 * Change what a code resolves to WITHOUT touching its token or public URL
 * (QR-04). Publishes a new version with the full typed content, updates the
 * denormalised current destination for a fast resolve, and records the change.
 * The printed QR is unaffected.
 */
export async function updateDestination(
  qrId: string,
  destination: QrDestinationInput,
  actorId: string | null,
): Promise<QrCode | null> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const cur = await client.query<QrCode>(`SELECT * FROM qr_codes WHERE qr_id = $1 FOR UPDATE`, [qrId]);
    const row = cur.rows[0];
    if (!row) { await client.query("ROLLBACK"); return null; }

    const versionId = randomUUID();
    const type = destination.type;
    const url = storedUrl(destination);
    const config = normalizeConfig(destination);

    await client.query(
      `INSERT INTO qr_versions (version_id, qr_id, destination_type, destination_url, destination_config, created_by)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [versionId, qrId, type, url, JSON.stringify(config), actorId],
    );
    await client.query(
      `UPDATE qr_codes SET destination_type = $1, destination_url = $2, destination_config = $3,
         current_version_id = $4, updated_at = now() WHERE qr_id = $5`,
      [type, url, JSON.stringify(config), versionId, qrId],
    );
    await client.query(AUDIT_SQL, auditRow(qrId, actorId, "destination_changed",
      `${row.destination_type}:${row.destination_url || "(page)"}`, `${type}:${url || "(page)"}`));
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
  return (await getQrById(qrId))!.qr;
}

/* ─── form submissions (CT-06) ───────────────────────────────────────────── */

export async function addSubmission(qrId: string, data: Record<string, string>): Promise<void> {
  await pool.query(
    `INSERT INTO qr_form_submissions (id, qr_id, data) VALUES ($1,$2,$3)`,
    [randomUUID(), qrId, JSON.stringify(data)],
  );
}

export async function listSubmissions(qrId: string): Promise<QrSubmission[]> {
  const res = await pool.query<QrSubmission>(
    `SELECT * FROM qr_form_submissions WHERE qr_id = $1 ORDER BY created_at DESC LIMIT 500`, [qrId],
  );
  return res.rows;
}

/* ─── usage policy writes + atomic redemption (QR-14…22) ─────────────────── */

export interface UsagePolicyInput {
  mode: QrUsageMode;
  limit: number | null;
  resetPeriod: QrResetPeriod;
  timezone: string;
}

export async function setUsagePolicy(qrId: string, p: UsagePolicyInput, actorId: string | null): Promise<QrCode | null> {
  const cur = await pool.query<QrCode>(`SELECT * FROM qr_codes WHERE qr_id = $1`, [qrId]);
  const row = cur.rows[0];
  if (!row) return null;
  const limit = p.mode === "single" ? 1 : p.mode === "unlimited" ? null : p.limit;
  const reset = p.mode === "recurring" ? p.resetPeriod : "none";
  // Counters are NOT reset here (QR-16: policy changes never silently reset).
  await pool.query(
    `UPDATE qr_codes SET usage_mode = $1, usage_limit = $2, reset_period = $3, quota_timezone = $4, updated_at = now()
     WHERE qr_id = $5`,
    [p.mode, limit, reset, p.timezone || "Asia/Kolkata", qrId],
  );
  await audit(pool, qrId, actorId, "usage_policy_changed",
    `${row.usage_mode}${row.usage_limit != null ? ` ${row.usage_limit}` : ""}`,
    `${p.mode}${limit != null ? ` ${limit}` : ""}${reset !== "none" ? `/${reset}` : ""}`);
  return (await getQrById(qrId))!.qr;
}

/** An explicit, audited reset of the counters (QR-16) — never a silent side effect. */
export async function resetQuota(qrId: string, actorId: string | null): Promise<QrCode | null> {
  const cur = await pool.query<QrCode>(`SELECT used_total FROM qr_codes WHERE qr_id = $1`, [qrId]);
  if (!cur.rows[0]) return null;
  await pool.query(`UPDATE qr_codes SET used_total = 0, period_used = 0, period_key = NULL, updated_at = now() WHERE qr_id = $1`, [qrId]);
  await audit(pool, qrId, actorId, "quota_reset", String(cur.rows[0].used_total), "0");
  return (await getQrById(qrId))!.qr;
}

/** A single-use gate nonce, so a redeem can be retried without double-debiting. */
export async function issueNonce(qrId: string): Promise<string> {
  const nonce = `${generateToken()}${generateToken()}`;
  await pool.query(`INSERT INTO qr_quota_nonces (nonce, qr_id) VALUES ($1,$2)`, [nonce, qrId]);
  return nonce;
}

export type RedeemResult = "granted" | "exhausted" | "invalid" | "blocked";

/**
 * Atomically grant one redemption (QR-14): check state/expiry/counters and
 * commit the debit in one transaction, so 100 parallel redeems on a single-use
 * code yield exactly one grant. A nonce already redeemed returns `granted`
 * without a second debit (idempotent retry/refresh).
 */
export async function redeem(qrId: string, nonce: string, now: Date = new Date()): Promise<RedeemResult> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const nres = await client.query<{ redeemed: boolean }>(
      `SELECT redeemed FROM qr_quota_nonces WHERE nonce = $1 AND qr_id = $2 FOR UPDATE`, [nonce, qrId]);
    const nrow = nres.rows[0];
    if (!nrow) { await client.query("ROLLBACK"); return "invalid"; }
    if (nrow.redeemed) { await client.query("COMMIT"); return "granted"; }

    const qres = await client.query<QrCode>(`SELECT * FROM qr_codes WHERE qr_id = $1 FOR UPDATE`, [qrId]);
    const qr = qres.rows[0];
    if (!qr) { await client.query("ROLLBACK"); return "invalid"; }
    // Expiry / pause / archive always override a usage grant (section 6).
    if (resolveStatus(qr, now) !== "redirect") { await client.query("ROLLBACK"); return "blocked"; }

    if (qr.usage_mode !== "unlimited") {
      const curKey = periodKey(qr.reset_period, qr.quota_timezone, now);
      const periodUsed = qr.usage_mode === "recurring" && qr.period_key !== curKey ? 0 : qr.period_used;
      const remaining = usageRemaining(qr.usage_mode, qr.usage_limit, qr.used_total, periodUsed);
      if (remaining !== null && remaining <= 0) { await client.query("ROLLBACK"); return "exhausted"; }

      const newPeriodUsed = qr.usage_mode === "recurring" ? periodUsed + 1 : qr.period_used;
      const newPeriodKey = qr.usage_mode === "recurring" ? curKey : qr.period_key;
      await client.query(
        `UPDATE qr_codes SET used_total = used_total + 1, period_used = $1, period_key = $2, updated_at = now() WHERE qr_id = $3`,
        [newPeriodUsed, newPeriodKey, qrId]);
    }
    // First-access timer (QR-19): start the clock on the first successful open,
    // atomically, whatever the usage mode.
    if (qr.start_rule === "first_access" && !qr.first_access_at && qr.duration_minutes) {
      const exp = new Date(now.getTime() + qr.duration_minutes * 60000).toISOString();
      await client.query(`UPDATE qr_codes SET first_access_at = $1, expires_at = $2, updated_at = now() WHERE qr_id = $3`,
        [now.toISOString(), exp, qrId]);
    }
    await client.query(`UPDATE qr_quota_nonces SET redeemed = true WHERE nonce = $1`, [nonce]);
    await client.query("COMMIT");
    return "granted";
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}

export async function setLifetime(
  qrId: string,
  mode: QrLifetimeMode,
  expiresAt: string | null,
  actorId: string | null,
): Promise<QrCode | null> {
  const cur = await pool.query<QrCode>(`SELECT * FROM qr_codes WHERE qr_id = $1`, [qrId]);
  const row = cur.rows[0];
  if (!row) return null;
  const before = `${row.lifetime_mode}${row.expires_at ? ` until ${row.expires_at}` : ""}`;
  const after = `${mode}${expiresAt ? ` until ${expiresAt}` : ""}`;
  // Leaving an expired state when a future expiry (or permanence) is set.
  const nextState: QrState =
    row.state === "expired" && resolveStatus({ state: "active", lifetime_mode: mode, expires_at: expiresAt }) === "redirect"
      ? "active"
      : row.state;
  await pool.query(
    `UPDATE qr_codes SET lifetime_mode = $1, expires_at = $2, state = $3, updated_at = now() WHERE qr_id = $4`,
    [mode, expiresAt, nextState, qrId],
  );
  await audit(pool, qrId, actorId, "lifetime_changed", before, after);
  return (await getQrById(qrId))!.qr;
}

export async function setState(
  qrId: string,
  state: QrState,
  actorId: string | null,
): Promise<QrCode | null> {
  const cur = await pool.query<QrCode>(`SELECT * FROM qr_codes WHERE qr_id = $1`, [qrId]);
  const row = cur.rows[0];
  if (!row) return null;
  await pool.query(`UPDATE qr_codes SET state = $1, updated_at = now() WHERE qr_id = $2`, [state, qrId]);
  const action =
    state === "paused" ? "qr_paused" :
    state === "archived" ? "qr_archived" :
    state === "suspended" ? "admin_suspended" :
    row.state === "draft" && state === "active" ? "qr_published" :
    "qr_resumed";
  await audit(pool, qrId, actorId, action, row.state, state);
  return (await getQrById(qrId))!.qr;
}

/* ─── lifecycle: duplicate, restore, transfer (page 8 — Operate) ──────────── */

/** A copy with a brand-new token, as a draft, clearly distinct from the
 *  original (QR-08). The original's analytics and history stay with it. */
export async function duplicateQr(qrId: string, actorId: string | null): Promise<QrCode | null> {
  const src = await getQrById(qrId);
  if (!src) return null;
  const q = src.qr;
  const copy = await createQr({
    title: `${q.title} (copy)`,
    destination: { type: q.destination_type, url: q.destination_url || undefined, config: q.destination_config },
    lifetimeMode: q.lifetime_mode, expiresAt: q.expires_at, team: q.team,
    ownerId: actorId, createdBy: actorId, state: "draft",
  });
  if (q.usage_mode !== "unlimited") {
    await setUsagePolicy(copy.qr_id, { mode: q.usage_mode, limit: q.usage_limit, resetPeriod: q.reset_period, timezone: q.quota_timezone }, actorId);
  }
  await audit(pool, copy.qr_id, actorId, "qr_duplicated", q.qr_id, copy.qr_id);
  return (await getQrById(copy.qr_id))!.qr;
}

/** Republish a prior version's content as a NEW version — token unchanged,
 *  usage history preserved (BL-11 / page 8 "restore previous content"). */
export async function restoreVersion(qrId: string, versionId: string, actorId: string | null): Promise<QrCode | null> {
  const v = await pool.query<QrVersion>(`SELECT * FROM qr_versions WHERE version_id = $1 AND qr_id = $2`, [versionId, qrId]);
  const ver = v.rows[0];
  if (!ver) return null;
  const restored = await updateDestination(qrId, {
    type: ver.destination_type, url: ver.destination_url || undefined, config: ver.destination_config,
  }, actorId);
  if (restored) await audit(pool, qrId, actorId, "rolled_back", versionId, restored.current_version_id);
  return restored;
}

/** Hand a code to a new owner, keeping its token, history and audit (AD-02). */
export async function transferOwner(qrId: string, newOwnerId: string, actorId: string | null): Promise<QrCode | null> {
  const cur = await pool.query<QrCode>(`SELECT owner_id FROM qr_codes WHERE qr_id = $1`, [qrId]);
  if (!cur.rows[0]) return null;
  await pool.query(`UPDATE qr_codes SET owner_id = $1, updated_at = now() WHERE qr_id = $2`, [newOwnerId, qrId]);
  await audit(pool, qrId, actorId, "owner_transferred", cur.rows[0].owner_id, newOwnerId);
  return (await getQrById(qrId))!.qr;
}

export async function setAppearance(qrId: string, appearance: QrAppearance, actorId: string | null): Promise<QrCode | null> {
  const cur = await pool.query(`SELECT 1 FROM qr_codes WHERE qr_id = $1`, [qrId]);
  if ((cur.rowCount ?? 0) === 0) return null;
  await pool.query(`UPDATE qr_codes SET appearance = $1, updated_at = now() WHERE qr_id = $2`, [JSON.stringify(appearance), qrId]);
  // Audit the design, never the embedded logo image (≈90 KB of base64 per save).
  const audited = { ...appearance, logo: appearance.logo ? "uploaded" : null };
  await audit(pool, qrId, actorId, "qr_edited", "appearance", JSON.stringify(audited));
  return (await getQrById(qrId))!.qr;
}

export async function logEvent(qrId: string, eventType: string, status: string | null): Promise<void> {
  await pool.query(
    `INSERT INTO qr_events (qr_id, event_type, status) VALUES ($1,$2,$3)`,
    [qrId, eventType, status],
  );
}

/* ─── reads ──────────────────────────────────────────────────────────────── */

export async function getQrByToken(token: string): Promise<QrCode | null> {
  const res = await pool.query<QrCode>(`SELECT * FROM qr_codes WHERE public_token = $1`, [token]);
  return res.rows[0] ?? null;
}

export async function getQrById(
  qrId: string,
): Promise<{ qr: QrCode; versions: QrVersion[]; audit: QrAuditEntry[] } | null> {
  const res = await pool.query<QrCode>(`SELECT * FROM qr_codes WHERE qr_id = $1`, [qrId]);
  const qr = res.rows[0];
  if (!qr) return null;
  const versions = await pool.query<QrVersion>(
    `SELECT * FROM qr_versions WHERE qr_id = $1 ORDER BY created_at DESC`, [qrId],
  );
  const auditRows = await pool.query<QrAuditEntry>(
    `SELECT * FROM qr_audit WHERE qr_id = $1 ORDER BY created_at DESC LIMIT 200`, [qrId],
  );
  return { qr, versions: versions.rows, audit: auditRows.rows };
}

export interface ListQrFilter {
  /** null = all teams (Super Admin); otherwise restrict to this one team. */
  team: string | null;
  search?: string;
  state?: QrState;
}

/* ─── analytics (section 7) ──────────────────────────────────────────────── */

export interface QrAnalytics {
  byType: Record<string, number>;
  byDay: { day: string; count: number }[];
  top: { qr_id: string; title: string; hits: number }[];
}

/** Aggregate event counts for a scope (null team = all), over the last N days. */
export async function analyticsOverview(team: string | null, days = 30): Promise<QrAnalytics> {
  const scope = team !== null ? `AND c.team = $1` : ``;
  const vals = team !== null ? [team] : [];
  const since = `e.occurred_at > now() - interval '${Number(days) || 30} days'`;

  const byType = await pool.query<{ event_type: string; n: string }>(
    `SELECT e.event_type, count(*) n FROM qr_events e JOIN qr_codes c ON c.qr_id = e.qr_id
     WHERE ${since} ${scope} GROUP BY e.event_type`, vals);
  const byDay = await pool.query<{ d: string; n: string }>(
    `SELECT to_char(date_trunc('day', e.occurred_at), 'YYYY-MM-DD') AS d, count(*) n
     FROM qr_events e JOIN qr_codes c ON c.qr_id = e.qr_id
     WHERE ${since} ${scope} GROUP BY 1 ORDER BY 1`, vals);
  const top = await pool.query<{ qr_id: string; title: string; n: string }>(
    `SELECT c.qr_id, c.title, count(*) n FROM qr_events e JOIN qr_codes c ON c.qr_id = e.qr_id
     WHERE ${since} ${scope} AND e.event_type IN ('qr_resolved','page_view') GROUP BY c.qr_id, c.title
     ORDER BY n DESC LIMIT 10`, vals);

  return {
    byType: Object.fromEntries(byType.rows.map(r => [r.event_type, Number(r.n)])),
    byDay: byDay.rows.map(r => ({ day: r.d, count: Number(r.n) })),
    top: top.rows.map(r => ({ qr_id: r.qr_id, title: r.title, hits: Number(r.n) })),
  };
}

/* ─── notices (§10.4, computed on read — no scheduler) ───────────────────── */

export interface QrNotice { qr_id: string; title: string; kind: "expiring_soon" | "exhausted"; detail: string }

export async function computeNotices(team: string | null): Promise<QrNotice[]> {
  const scope = team !== null ? `AND team = $1` : ``;
  const vals = team !== null ? [team] : [];
  const notices: QrNotice[] = [];

  const exp = await pool.query<{ qr_id: string; title: string; expires_at: string }>(
    `SELECT qr_id, title, expires_at FROM qr_codes
      WHERE state = 'active' AND lifetime_mode = 'temporary' AND expires_at IS NOT NULL
        AND expires_at > now() AND expires_at < now() + interval '7 days' ${scope}
      ORDER BY expires_at LIMIT 50`, vals);
  for (const r of exp.rows) {
    const days = Math.max(0, Math.ceil((new Date(r.expires_at).getTime() - Date.now()) / 86400000));
    notices.push({ qr_id: r.qr_id, title: r.title, kind: "expiring_soon", detail: days <= 1 ? "expires within a day" : `expires in ${days} days` });
  }

  const exh = await pool.query<{ qr_id: string; title: string }>(
    `SELECT qr_id, title FROM qr_codes
      WHERE state = 'active' AND usage_mode IN ('single','total') AND used_total >= COALESCE(usage_limit, 1) ${scope}
      LIMIT 50`, vals);
  for (const r of exh.rows) notices.push({ qr_id: r.qr_id, title: r.title, kind: "exhausted", detail: "usage limit reached" });

  return notices;
}

/** Per-code event counts (for the detail page). */
export async function analyticsForQr(qrId: string): Promise<Record<string, number>> {
  const res = await pool.query<{ event_type: string; n: string }>(
    `SELECT event_type, count(*) n FROM qr_events WHERE qr_id = $1 GROUP BY event_type`, [qrId]);
  return Object.fromEntries(res.rows.map(r => [r.event_type, Number(r.n)]));
}

export async function listQrs(filter: ListQrFilter): Promise<QrCode[]> {
  const where: string[] = [];
  const vals: unknown[] = [];
  if (filter.team !== null) { vals.push(filter.team); where.push(`team = $${vals.length}`); }
  if (filter.state) { vals.push(filter.state); where.push(`state = $${vals.length}`); }
  if (filter.search && filter.search.trim()) {
    vals.push(`%${filter.search.trim().toLowerCase()}%`);
    where.push(`(lower(title) LIKE $${vals.length} OR lower(destination_url) LIKE $${vals.length})`);
  }
  const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const res = await pool.query<QrCode>(
    `SELECT * FROM qr_codes ${clause} ORDER BY updated_at DESC LIMIT 500`, vals,
  );
  return res.rows;
}
