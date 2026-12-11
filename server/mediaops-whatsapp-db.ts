/* ═══════════════════════════════════════════════════════════════════════════
   NERVE MEDIA OPS — WHATSAPP: TABLES AND SETTINGS

   The Digital Communication department runs a WhatsApp console (a bot and
   forms on the WhatsApp Business API). This is what Nerve keeps about its
   connection to it:

     mo_whatsapp_settings   one row: on/off, the console's key, where to send
     mo_whatsapp_forms      every form the console has sent, and the outcome
     mo_whatsapp_outbox   every message Nerve asked the console to send

   Two secrets, kept two different ways on purpose. The console's KEY is only
   ever compared, so its hash is stored. The SIGNING secret has to be read back
   to sign each message, so it is sealed (secret-box.ts), never in clear.
   ═══════════════════════════════════════════════════════════════════════════ */
import { createHash, randomBytes } from "node:crypto";
import { pool } from "./db.js";
import { config } from "./config.js";
import { openSecret, sealSecret } from "./secret-box.js";

export async function bootstrapWhatsAppDatabase(): Promise<void> {
  const client = await pool.connect();
  try {
    // One lock for the whole bootstrap: parallel test suites would race CREATE TABLE.
    await client.query(`SELECT pg_advisory_lock($1)`, [0x57415031]);       // 'WAP1'
    await client.query(`
      CREATE TABLE IF NOT EXISTS mo_whatsapp_settings (
        id INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
        enabled BOOLEAN NOT NULL DEFAULT false,
        key_hash TEXT,
        key_hint TEXT,
        key_created_at TIMESTAMPTZ,
        key_created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        key_last_used_at TIMESTAMPTZ,
        console_url TEXT,
        console_secret_sealed TEXT,
        last_sent_at TIMESTAMPTZ,
        last_error TEXT,
        last_error_at TIMESTAMPTZ,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);
    await client.query(`INSERT INTO mo_whatsapp_settings (id) VALUES (1) ON CONFLICT DO NOTHING`);
    await client.query(`
      CREATE TABLE IF NOT EXISTS mo_whatsapp_forms (
        id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        submission_id TEXT NOT NULL UNIQUE,
        fingerprint TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('new_project','add_work','reassign','change_dates')),
        sender_phone TEXT,
        user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        status TEXT NOT NULL DEFAULT 'received' CHECK (status IN ('received','done','refused','failed')),
        summary TEXT NOT NULL DEFAULT '',
        reply TEXT,
        code TEXT,
        http_status INT,
        project_id BIGINT REFERENCES mo_projects(id) ON DELETE SET NULL,
        request JSONB NOT NULL DEFAULT '{}'::jsonb,
        response JSONB,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        finished_at TIMESTAMPTZ
      )`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_mo_wa_forms_created ON mo_whatsapp_forms(created_at DESC)`);
    await client.query(`
      CREATE TABLE IF NOT EXISTS mo_whatsapp_outbox (
        id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        public_id TEXT NOT NULL UNIQUE,
        form_id BIGINT REFERENCES mo_whatsapp_forms(id) ON DELETE SET NULL,
        project_id BIGINT REFERENCES mo_projects(id) ON DELETE SET NULL,
        event TEXT NOT NULL,
        user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        to_name TEXT NOT NULL DEFAULT '',
        to_phone TEXT,
        variables JSONB NOT NULL DEFAULT '{}'::jsonb,
        body TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('queued','sending','sent','delivered','read','failed','not_sent')),
        error TEXT,
        attempts INT NOT NULL DEFAULT 0,
        next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        provider_id TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        sent_at TIMESTAMPTZ,
        delivered_at TIMESTAMPTZ,
        read_at TIMESTAMPTZ
      )`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_mo_wa_outbox_created ON mo_whatsapp_outbox(created_at DESC)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_mo_wa_outbox_due ON mo_whatsapp_outbox(next_attempt_at)
                         WHERE status IN ('queued','sending')`);
  } finally {
    await client.query(`SELECT pg_advisory_unlock($1)`, [0x57415031]).catch(() => {});
    client.release();
  }
}

// ── Phone numbers ───────────────────────────────────────────────────────────

/**
 * A phone number as WhatsApp writes it: country code and digits, no plus.
 * "98765 43210", "+91-98765-43210" and "09876543210" are all 919876543210.
 * Null when it is not a number anyone could be messaged on.
 */
export function waPhone(raw: unknown): string | null {
  const s = String(raw ?? "").replace(/[\s()\-.]/g, "");
  if (!s) return null;
  const india = /^(?:\+?91|0091|0)?([6-9]\d{9})$/.exec(s);
  if (india) return `91${india[1]}`;
  const abroad = /^(?:\+|00)?([1-9]\d{10,14})$/.exec(s);
  return abroad ? abroad[1] : null;
}

// ── Settings ────────────────────────────────────────────────────────────────

export interface WhatsAppSettings {
  enabled: boolean;
  key_hash: string | null; key_hint: string | null;
  key_created_at: Date | null; key_created_by: string | null; key_last_used_at: Date | null;
  console_url: string | null; console_secret_sealed: string | null;
  last_sent_at: Date | null; last_error: string | null; last_error_at: Date | null;
}

export async function getWhatsAppSettings(): Promise<WhatsAppSettings> {
  const r = (await pool.query(`SELECT * FROM mo_whatsapp_settings WHERE id=1`)).rows[0];
  return r as WhatsAppSettings;
}

const sha256 = (v: string) => createHash("sha256").update(v).digest("hex");

/** A new key for the console. The old one stops working at once. Shown once, never stored. */
export async function rotateWhatsAppKey(byUserId: string): Promise<string> {
  const key = `nwa_${randomBytes(32).toString("base64url")}`;
  await pool.query(
    `UPDATE mo_whatsapp_settings SET key_hash=$1, key_hint=$2, key_created_at=NOW(), key_created_by=$3,
            key_last_used_at=NULL, updated_at=NOW() WHERE id=1`, [sha256(key), key.slice(-4), byUserId]);
  return key;
}

/** Is this the console's current key? A hash of 256 random bits needs no slow comparison. */
export function isWhatsAppKey(s: WhatsAppSettings, presented: string): boolean {
  return !!s.key_hash && /^nwa_[A-Za-z0-9_-]{43}$/.test(presented) && sha256(presented) === s.key_hash;
}

const PURPOSE = "whatsapp-console";
export const consoleSecret = (s: WhatsAppSettings) => openSecret(s.console_secret_sealed, PURPOSE);

const LOOPBACK = /^(localhost|127(?:\.\d{1,3}){3}|\[?::1\]?)$/i;
const isLocalInstall = () => {
  try { return LOOPBACK.test(new URL(config.appBaseUrl).hostname); } catch { return false; }
};

/** The address, cleaned, or why it cannot be used. */
export function checkConsoleUrl(raw: unknown): { url: string } | { error: string } {
  let u: URL;
  try { u = new URL(String(raw ?? "").trim()); } catch { return { error: "Enter the full address, starting with https://." }; }
  const local = LOOPBACK.test(u.hostname);
  // A console on the same machine is a developer's, and only theirs.
  if (local && !isLocalInstall()) return { error: "That address points back at the Nerve server itself." };
  if (u.protocol !== "https:" && !(local && u.protocol === "http:")) return { error: "The address must start with https://." };
  if (u.username || u.password) return { error: "The address must not contain a username or password." };
  u.hash = "";
  return { url: u.toString() };
}

/**
 * Where messages go. A new signing secret is made the first time, when asked
 * for, or when the stored one can no longer be read; it is returned ONCE.
 */
export async function saveConsole(url: string, opts: { newSecret?: boolean } = {}): Promise<{ secret: string | null }> {
  const s = await getWhatsAppSettings();
  const make = opts.newSecret || !consoleSecret(s);
  const secret = make ? `nws_${randomBytes(32).toString("base64url")}` : null;
  await pool.query(
    `UPDATE mo_whatsapp_settings SET console_url=$1, console_secret_sealed=COALESCE($2, console_secret_sealed),
            last_error=NULL, last_error_at=NULL, updated_at=NOW() WHERE id=1`,
    [url, secret ? sealSecret(secret, PURPOSE) : null]);
  return { secret };
}

export async function disconnectConsole(): Promise<void> {
  await pool.query(
    `UPDATE mo_whatsapp_settings SET console_url=NULL, console_secret_sealed=NULL, last_error=NULL, last_error_at=NULL,
            updated_at=NOW() WHERE id=1`);
}

// ── The crew, by phone number ───────────────────────────────────────────────

export interface CrewMember {
  id: string; full_name: string; role: string; team: string | null; mobile: string | null; phone: string | null;
}

/** Every active Media Crew member, with their number as WhatsApp writes it. */
export async function crewWithPhones(): Promise<CrewMember[]> {
  const { rows } = await pool.query(
    `SELECT id, full_name, role, team, mobile FROM users
      WHERE team='media' AND COALESCE(status,'active')='active' ORDER BY full_name`);
  return rows.map((r) => ({ ...r, phone: waPhone(r.mobile) })) as CrewMember[];
}
