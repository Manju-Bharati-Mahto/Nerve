/* ═══════════════════════════════════════════════════════════════════════════
   NERVE MEDIA OPS — MCP: STORAGE FOR DELEGATED ACCESS

   Everything an external AI client (Claude, ChatGPT, Claude Code) needs in
   order to act for one Media Ops person lives in the seven tables below:

     mcp_oauth_clients             an application that registered itself
     mcp_oauth_redirect_approvals  the callback addresses an Admin has allowed
     mcp_oauth_grants              one person's consent to one application
     mcp_oauth_codes               single-use authorization codes (5 min)
     mcp_oauth_tokens              access (1 h) and refresh (30 d) tokens
     mcp_idempotency               replay protection for writes
     mcp_tool_calls                what was called, never what was said
     mcp_policy                    the Admin's switches

   THREE RULES THIS FILE ENFORCES, so no caller has to remember them:

     1. A token is never stored. Only its SHA-256 is, exactly as the reset
        tokens in settings-db.ts are; a database dump grants nobody anything.
     2. A token always belongs to a PERSON (mcp_oauth_grants.user_id is a real
        users.id). There is no service identity and no way to mint one.
     3. A grant dies with the password it was given under. The grant keeps a
        fingerprint of the user's password hash, so every path that changes or
        blanks a password — reset, admin reset, removal — ends the connection
        without that path knowing connections exist.
   ═══════════════════════════════════════════════════════════════════════════ */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { pool } from "./db.js";

// ── Vocabulary ──────────────────────────────────────────────────────────────

/** The three things a person can let an application do, narrowest first. */
export const MCP_SCOPES = ["nerve.media.read", "nerve.media.write", "nerve.media.decide"] as const;
export type McpScope = (typeof MCP_SCOPES)[number];
export const MCP_SCOPE_READ: McpScope = "nerve.media.read";
export const MCP_SCOPE_WRITE: McpScope = "nerve.media.write";
export const MCP_SCOPE_DECIDE: McpScope = "nerve.media.decide";

/** What each scope means, in the words the consent screen uses. */
export const MCP_SCOPE_LABEL: Record<McpScope, { title: string; detail: string }> = {
  "nerve.media.read": {
    title: "Read your Media Ops work",
    detail: "Projects, deliverables, your day, equipment, leave, requests, Creator Network and SMC — only what you can already see in Nerve.",
  },
  "nerve.media.write": {
    title: "Create and update work for you",
    detail: "Create projects and deliverables, assign work, log tasks, request leave, book equipment. Each change is shown to you first.",
  },
  "nerve.media.decide": {
    title: "Record your decisions",
    detail: "Approve or send back work, decide leave, dispatch, change a project's or a request's status, check equipment in and out. Each decision is shown to you first.",
  },
};

export const ACCESS_TOKEN_TTL_S = 60 * 60;                 // 1 hour
export const REFRESH_TOKEN_TTL_S = 30 * 24 * 60 * 60;      // 30 days
export const AUTH_CODE_TTL_S = 5 * 60;                     // 5 minutes
/* A client whose refresh response was lost on the wire retries with the token
   it still holds. Inside this window that is a retry and gets a fresh pair;
   after it, a second use of a rotated token can only be theft. */
export const REFRESH_REUSE_GRACE_S = 60;
const IDEMPOTENCY_RETENTION_H = 24;
/* A write that never finished (the process died mid-request) must not block
   its own retry forever. */
const IDEMPOTENCY_PENDING_STALE_S = 120;

export const sha256 = (v: string) => createHash("sha256").update(v).digest("hex");
const newSecret = (prefix: string) => `${prefix}_${randomBytes(32).toString("base64url")}`;
const newId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${randomBytes(6).toString("hex")}`;

/** A fingerprint of a password hash. Never the hash itself, never reversible. */
export const passwordFingerprint = (passwordHash: string | null | undefined) =>
  sha256(`nerve-mcp-grant:${passwordHash ?? ""}`);

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

// ── Schema ──────────────────────────────────────────────────────────────────

/**
 * Create the MCP tables. Idempotent, and safe on a database that has never
 * seen them: nothing here refers to a column another module adds later.
 * Runs after bootstrapMediaOpsDatabase() because the tables refer to users.
 */
export async function bootstrapMcpDatabase(): Promise<void> {
  /* One advisory lock for the whole bootstrap: the integration suites start in
     parallel and each would otherwise race the others through CREATE TABLE. */
  const client = await pool.connect();
  try {
    await client.query(`SELECT pg_advisory_lock($1)`, [0x4d435031]);       // 'MCP1'
    await client.query(`
      CREATE TABLE IF NOT EXISTS mcp_oauth_clients (
        client_id TEXT PRIMARY KEY,
        client_name TEXT NOT NULL,
        redirect_uris JSONB NOT NULL,
        token_endpoint_auth_method TEXT NOT NULL DEFAULT 'none'
          CHECK (token_endpoint_auth_method IN ('none','client_secret_post','client_secret_basic')),
        client_secret_hash TEXT,
        client_uri TEXT,
        logo_uri TEXT,
        software_id TEXT,
        software_version TEXT,
        created_ip TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        last_used_at TIMESTAMPTZ,
        disabled_at TIMESTAMPTZ,
        disabled_by TEXT REFERENCES users(id) ON DELETE SET NULL
      )`);
    await client.query(`
      CREATE TABLE IF NOT EXISTS mcp_oauth_redirect_approvals (
        id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        redirect_key TEXT NOT NULL UNIQUE,
        label TEXT NOT NULL DEFAULT '',
        approved_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        approved_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);
    await client.query(`
      CREATE TABLE IF NOT EXISTS mcp_oauth_grants (
        id TEXT PRIMARY KEY,
        client_id TEXT NOT NULL REFERENCES mcp_oauth_clients(client_id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        scope TEXT NOT NULL,
        resource TEXT,
        pw_fingerprint TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        last_used_at TIMESTAMPTZ,
        revoked_at TIMESTAMPTZ,
        revoked_by TEXT,
        revoked_reason TEXT
      )`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_mcp_grants_user ON mcp_oauth_grants(user_id)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_mcp_grants_client ON mcp_oauth_grants(client_id)`);
    await client.query(`
      CREATE TABLE IF NOT EXISTS mcp_oauth_codes (
        code_hash TEXT PRIMARY KEY,
        client_id TEXT NOT NULL REFERENCES mcp_oauth_clients(client_id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        redirect_uri TEXT NOT NULL,
        scope TEXT NOT NULL,
        resource TEXT,
        code_challenge TEXT NOT NULL,
        expires_at TIMESTAMPTZ NOT NULL,
        used_at TIMESTAMPTZ,
        grant_id TEXT
      )`);
    await client.query(`
      CREATE TABLE IF NOT EXISTS mcp_oauth_tokens (
        token_hash TEXT PRIMARY KEY,
        kind TEXT NOT NULL CHECK (kind IN ('access','refresh')),
        grant_id TEXT NOT NULL REFERENCES mcp_oauth_grants(id) ON DELETE CASCADE,
        expires_at TIMESTAMPTZ NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        used_at TIMESTAMPTZ,
        revoked_at TIMESTAMPTZ
      )`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_mcp_tokens_grant ON mcp_oauth_tokens(grant_id)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_mcp_tokens_expiry ON mcp_oauth_tokens(expires_at)`);
    await client.query(`
      CREATE TABLE IF NOT EXISTS mcp_idempotency (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        idem_key TEXT NOT NULL,
        fingerprint TEXT NOT NULL,
        state TEXT NOT NULL CHECK (state IN ('pending','done')),
        status_code INTEGER,
        response JSONB,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        completed_at TIMESTAMPTZ,
        PRIMARY KEY (user_id, idem_key)
      )`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_mcp_idem_created ON mcp_idempotency(created_at)`);
    /* Telemetry, on the same terms as mo_ai_requests: THAT a call happened,
       who made it and how it ended. No arguments, no results, no prompt. */
    await client.query(`
      CREATE TABLE IF NOT EXISTS mcp_tool_calls (
        id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        request_id TEXT,
        client_id TEXT,
        user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        tool TEXT,
        args_hash TEXT,
        method TEXT NOT NULL,
        route TEXT NOT NULL,
        status INTEGER,
        duration_ms INTEGER,
        replayed BOOLEAN NOT NULL DEFAULT FALSE,
        occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_mcp_calls_when ON mcp_tool_calls(occurred_at DESC)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_mcp_calls_user ON mcp_tool_calls(user_id, occurred_at DESC)`);
    await client.query(`
      CREATE TABLE IF NOT EXISTS mcp_policy (
        key TEXT PRIMARY KEY,
        value JSONB NOT NULL,
        updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);
  } finally {
    await client.query(`SELECT pg_advisory_unlock($1)`, [0x4d435031]).catch(() => {});
    client.release();
  }
}

// ── Redirect addresses ──────────────────────────────────────────────────────

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** What a redirect address is, for the purposes of validation and approval. */
export type RedirectKind = "https" | "loopback" | "app";

/**
 * Parse a redirect address a client wants to register.
 *
 * Accepted: https anywhere; plain http ONLY on the user's own machine (a
 * desktop application listening on a loopback port, RFC 8252 §7.3); and an
 * application's private scheme (cursor://…). Refused: plain http to a real
 * host, anything carrying a fragment or credentials, and the schemes a
 * browser would execute or read locally.
 */
export function parseRedirectUri(raw: string): { kind: RedirectKind; url: URL } | null {
  if (typeof raw !== "string" || raw.length > 2000) return null;
  let url: URL;
  try { url = new URL(raw); } catch { return null; }
  if (url.hash || url.username || url.password) return null;
  const scheme = url.protocol.replace(/:$/, "").toLowerCase();
  if (scheme === "https") return url.hostname ? { kind: "https", url } : null;
  if (scheme === "http") return LOOPBACK_HOSTS.has(url.hostname.toLowerCase()) ? { kind: "loopback", url } : null;
  if (["javascript", "data", "file", "vbscript", "blob", "about", "ws", "wss", "ftp"].includes(scheme)) return null;
  // A private-use scheme: reverse-domain or a plain application name.
  return /^[a-z][a-z0-9+.-]{1,62}$/.test(scheme) ? { kind: "app", url } : null;
}

/**
 * The thing an Admin approves.
 *
 * One approval has to cover every registration of the same application —
 * Claude registers afresh for each person who connects it — so approval is
 * keyed on WHERE the application sends people back, not on a client id:
 *
 *   https://claude.ai/api/mcp/auth_callback   → that exact address
 *   http://localhost:53421/callback            → "loopback:/callback" (any
 *                                                port: a desktop app picks a
 *                                                free one each time)
 *   cursor://anysphere.cursor-mcp/oauth/cb     → that exact address
 */
export function redirectKey(raw: string): string | null {
  const p = parseRedirectUri(raw);
  if (!p) return null;
  if (p.kind === "loopback") return `loopback:${p.url.pathname || "/"}`;
  return `${p.url.protocol}//${p.url.host}${p.url.pathname}`.toLowerCase();
}

/** Does the address a client sent to /authorize match one it registered? */
export function redirectMatches(registered: string, presented: string): boolean {
  if (registered === presented) return true;
  const a = parseRedirectUri(registered), b = parseRedirectUri(presented);
  if (!a || !b || a.kind !== "loopback" || b.kind !== "loopback") return false;
  // RFC 8252 §7.3: for loopback redirects the port is not part of the match.
  return a.url.pathname === b.url.pathname && a.url.search === b.url.search;
}

export interface RedirectApproval { id: number; redirect_key: string; label: string; approved_by: string | null; approved_at: string }

export async function listRedirectApprovals(): Promise<RedirectApproval[]> {
  return (await pool.query(
    `SELECT id, redirect_key, label, approved_by, approved_at FROM mcp_oauth_redirect_approvals ORDER BY approved_at`))
    .rows.map((r) => ({ ...r, id: Number(r.id) })) as RedirectApproval[];
}

export async function approveRedirectKeys(keys: string[], label: string, approvedBy: string): Promise<number> {
  let added = 0;
  for (const key of new Set(keys.filter(Boolean))) {
    const r = await pool.query(
      `INSERT INTO mcp_oauth_redirect_approvals (redirect_key, label, approved_by) VALUES ($1,$2,$3)
       ON CONFLICT (redirect_key) DO NOTHING`, [key, label.slice(0, 120), approvedBy]);
    added += r.rowCount ?? 0;
  }
  return added;
}

export async function removeRedirectApproval(id: number): Promise<string | null> {
  const r = await pool.query(`DELETE FROM mcp_oauth_redirect_approvals WHERE id=$1 RETURNING redirect_key`, [id]);
  return r.rows[0] ? String(r.rows[0].redirect_key) : null;
}

// ── Clients ─────────────────────────────────────────────────────────────────

export interface McpClient {
  client_id: string;
  client_name: string;
  redirect_uris: string[];
  token_endpoint_auth_method: "none" | "client_secret_post" | "client_secret_basic";
  client_secret_hash: string | null;
  client_uri: string | null;
  logo_uri: string | null;
  created_at: string;
  last_used_at: string | null;
  disabled_at: string | null;
}

function mapClient(r: Record<string, unknown>): McpClient {
  return {
    client_id: String(r.client_id),
    client_name: String(r.client_name),
    redirect_uris: Array.isArray(r.redirect_uris) ? (r.redirect_uris as unknown[]).map(String) : [],
    token_endpoint_auth_method: String(r.token_endpoint_auth_method) as McpClient["token_endpoint_auth_method"],
    client_secret_hash: r.client_secret_hash ? String(r.client_secret_hash) : null,
    client_uri: r.client_uri ? String(r.client_uri) : null,
    logo_uri: r.logo_uri ? String(r.logo_uri) : null,
    created_at: new Date(r.created_at as string).toISOString(),
    last_used_at: r.last_used_at ? new Date(r.last_used_at as string).toISOString() : null,
    disabled_at: r.disabled_at ? new Date(r.disabled_at as string).toISOString() : null,
  };
}

export async function registerClient(input: {
  client_name: string; redirect_uris: string[];
  token_endpoint_auth_method: McpClient["token_endpoint_auth_method"];
  client_uri?: string | null; logo_uri?: string | null;
  software_id?: string | null; software_version?: string | null; ip?: string | null;
}): Promise<{ client: McpClient; client_secret: string | null }> {
  const clientId = `nrv-${randomBytes(16).toString("hex")}`;
  const secret = input.token_endpoint_auth_method === "none" ? null : newSecret("nrv_cs");
  const r = await pool.query(
    `INSERT INTO mcp_oauth_clients (client_id, client_name, redirect_uris, token_endpoint_auth_method,
       client_secret_hash, client_uri, logo_uri, software_id, software_version, created_ip)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
    [clientId, input.client_name, JSON.stringify(input.redirect_uris), input.token_endpoint_auth_method,
     secret ? sha256(secret) : null, input.client_uri ?? null, input.logo_uri ?? null,
     input.software_id ?? null, input.software_version ?? null, input.ip ?? null]);
  return { client: mapClient(r.rows[0]), client_secret: secret };
}

export async function getClient(clientId: string): Promise<McpClient | null> {
  if (!clientId || clientId.length > 200) return null;
  const r = await pool.query(`SELECT * FROM mcp_oauth_clients WHERE client_id=$1`, [clientId]);
  return r.rows[0] ? mapClient(r.rows[0]) : null;
}

export function clientSecretMatches(client: McpClient, presented: string | null | undefined): boolean {
  if (client.token_endpoint_auth_method === "none") return true;
  if (!client.client_secret_hash || !presented) return false;
  return safeEqual(client.client_secret_hash, sha256(presented));
}

/** Approved when EVERY address the client may send people back to is allowed. */
export function clientIsApproved(client: Pick<McpClient, "redirect_uris">, approvedKeys: ReadonlySet<string>): boolean {
  if (!client.redirect_uris.length) return false;
  return client.redirect_uris.every((u) => { const k = redirectKey(u); return !!k && approvedKeys.has(k); });
}

export async function approvedKeySet(): Promise<Set<string>> {
  return new Set((await pool.query(`SELECT redirect_key FROM mcp_oauth_redirect_approvals`)).rows
    .map((r) => String(r.redirect_key)));
}

export async function setClientDisabled(clientId: string, disabled: boolean, by: string): Promise<boolean> {
  const r = await pool.query(
    `UPDATE mcp_oauth_clients SET disabled_at = CASE WHEN $2 THEN NOW() ELSE NULL END,
                                  disabled_by = CASE WHEN $2 THEN $3 ELSE NULL END
      WHERE client_id=$1`, [clientId, disabled, by]);
  return (r.rowCount ?? 0) > 0;
}

/** Applications that registered, newest first, with how many people use each. */
export async function listClients(limit = 200): Promise<Array<McpClient & { connections: number; approved: boolean; pending_keys: string[] }>> {
  const approved = await approvedKeySet();
  const rows = (await pool.query(
    `SELECT c.*, (SELECT count(*) FROM mcp_oauth_grants g WHERE g.client_id=c.client_id AND g.revoked_at IS NULL)::int AS connections
       FROM mcp_oauth_clients c ORDER BY c.created_at DESC LIMIT $1`, [limit])).rows;
  return rows.map((r) => {
    const c = mapClient(r);
    const keys = c.redirect_uris.map((u) => redirectKey(u)).filter((k): k is string => !!k);
    return { ...c, connections: Number(r.connections), approved: clientIsApproved(c, approved),
             pending_keys: [...new Set(keys.filter((k) => !approved.has(k)))] };
  });
}

/* A registration nobody ever completed is noise: an application that was
   never approved, or a person who closed the tab. Kept for a week so an Admin
   can still see and approve it, then removed. Clients with a grant are never
   touched (the grant references them). */
export async function pruneUnusedClients(): Promise<number> {
  const r = await pool.query(
    `DELETE FROM mcp_oauth_clients c
      WHERE c.created_at < NOW() - INTERVAL '7 days' AND c.last_used_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM mcp_oauth_grants g WHERE g.client_id=c.client_id)`);
  return r.rowCount ?? 0;
}

// ── Authorization codes ─────────────────────────────────────────────────────

export async function createAuthCode(input: {
  clientId: string; userId: string; redirectUri: string; scope: string; resource: string | null; codeChallenge: string;
}): Promise<string> {
  const code = newSecret("nrv_ac");
  await pool.query(
    `INSERT INTO mcp_oauth_codes (code_hash, client_id, user_id, redirect_uri, scope, resource, code_challenge, expires_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7, NOW() + ($8 || ' seconds')::interval)`,
    [sha256(code), input.clientId, input.userId, input.redirectUri, input.scope, input.resource,
     input.codeChallenge, String(AUTH_CODE_TTL_S)]);
  return code;
}

export interface TokenPair { access_token: string; refresh_token: string; expires_in: number; scope: string; grant_id: string }

/* Minting a pair is two steps on purpose: making the secrets needs no
   database, and the one INSERT is then run by the CALLER on whatever it is
   already holding — the pool, or the transaction's own client. A helper that
   ran the query itself would be an awaited call under a held client, which is
   exactly what server/db-pool-safety.test.ts exists to refuse. */
const TOKEN_PAIR_INSERT = `
  INSERT INTO mcp_oauth_tokens (token_hash, kind, grant_id, expires_at) VALUES
    ($1,'access',$3, NOW() + ($4 || ' seconds')::interval),
    ($2,'refresh',$3, NOW() + ($5 || ' seconds')::interval)`;

function mintPair(grantId: string, scope: string): { pair: TokenPair; params: unknown[] } {
  const access = newSecret("nrv_at"), refresh = newSecret("nrv_rt");
  return {
    pair: { access_token: access, refresh_token: refresh, expires_in: ACCESS_TOKEN_TTL_S, scope, grant_id: grantId },
    // Only the hashes are ever written.
    params: [sha256(access), sha256(refresh), grantId, String(ACCESS_TOKEN_TTL_S), String(REFRESH_TOKEN_TTL_S)],
  };
}

export type ExchangeFailure = "invalid_grant" | "invalid_client";

/**
 * Turn an authorization code into a grant and its first token pair.
 *
 * Single use, and atomically so: the code row is claimed with one UPDATE, so
 * two requests racing with the same code cannot both win. A code presented a
 * second time is treated as stolen — the grant it produced is revoked, which
 * is what OAuth 2.1 asks for and costs an honest client nothing.
 */
export async function exchangeAuthCode(input: {
  code: string; clientId: string; redirectUri: string; codeVerifier: string; passwordHash: (userId: string) => Promise<string | null>;
}): Promise<{ ok: true; pair: TokenPair; userId: string } | { ok: false; error: ExchangeFailure; description: string }> {
  const hash = sha256(input.code);
  const claimed = await pool.query(
    `UPDATE mcp_oauth_codes SET used_at=NOW() WHERE code_hash=$1 AND used_at IS NULL RETURNING *`, [hash]);
  if (!claimed.rows[0]) {
    const seen = (await pool.query(`SELECT grant_id FROM mcp_oauth_codes WHERE code_hash=$1`, [hash])).rows[0];
    if (seen?.grant_id) await revokeGrant(String(seen.grant_id), null, "authorization code replayed");
    return { ok: false, error: "invalid_grant", description: "The authorization code is invalid or was already used." };
  }
  const c = claimed.rows[0];
  if (new Date(c.expires_at as string).getTime() < Date.now())
    return { ok: false, error: "invalid_grant", description: "The authorization code has expired." };
  if (String(c.client_id) !== input.clientId)
    return { ok: false, error: "invalid_grant", description: "The authorization code was issued to another client." };
  if (String(c.redirect_uri) !== input.redirectUri)
    return { ok: false, error: "invalid_grant", description: "redirect_uri does not match the authorization request." };
  // PKCE, S256 only: BASE64URL(SHA256(verifier)) must equal the stored challenge.
  if (!/^[A-Za-z0-9\-._~]{43,128}$/.test(input.codeVerifier)
      || !safeEqual(createHash("sha256").update(input.codeVerifier).digest("base64url"), String(c.code_challenge)))
    return { ok: false, error: "invalid_grant", description: "The PKCE code_verifier does not match." };

  const userId = String(c.user_id);
  const pwHash = await input.passwordHash(userId);
  if (pwHash === null) return { ok: false, error: "invalid_grant", description: "That account is no longer active." };
  const grantId = newId("mcpg");
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    /* One live connection per person per application: connecting again
       replaces the earlier consent rather than piling up beside it. */
    await db.query(
      `UPDATE mcp_oauth_grants SET revoked_at=NOW(), revoked_by=$2, revoked_reason='replaced by a new connection'
        WHERE client_id=$1 AND user_id=$2 AND revoked_at IS NULL`, [input.clientId, userId]);
    await db.query(
      `INSERT INTO mcp_oauth_grants (id, client_id, user_id, scope, resource, pw_fingerprint)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [grantId, input.clientId, userId, String(c.scope), c.resource ?? null, passwordFingerprint(pwHash)]);
    await db.query(`UPDATE mcp_oauth_codes SET grant_id=$2 WHERE code_hash=$1`, [hash, grantId]);
    const minted = mintPair(grantId, String(c.scope));
    await db.query(TOKEN_PAIR_INSERT, minted.params);
    await db.query(`UPDATE mcp_oauth_clients SET last_used_at=NOW() WHERE client_id=$1`, [input.clientId]);
    await db.query("COMMIT");
    return { ok: true, pair: minted.pair, userId };
  } catch (e) {
    await db.query("ROLLBACK").catch(() => {});
    throw e;
  } finally { db.release(); }
}

/**
 * Exchange a refresh token for a new pair, retiring the old one.
 *
 * Rotation is what makes a stolen refresh token detectable: the thief and the
 * owner cannot both keep using it. The second use — outside the short retry
 * window — ends the whole connection.
 */
export async function rotateRefreshToken(input: { refreshToken: string; clientId: string }):
  Promise<{ ok: true; pair: TokenPair; userId: string } | { ok: false; error: ExchangeFailure; description: string }> {
  const hash = sha256(input.refreshToken);
  const row = (await pool.query(
    `SELECT t.token_hash, t.expires_at, t.used_at, t.revoked_at,
            g.id AS grant_id, g.client_id, g.user_id, g.scope, g.revoked_at AS grant_revoked
       FROM mcp_oauth_tokens t JOIN mcp_oauth_grants g ON g.id=t.grant_id
      WHERE t.token_hash=$1 AND t.kind='refresh'`, [hash])).rows[0];
  const refuse = (description: string) => ({ ok: false as const, error: "invalid_grant" as const, description });
  if (!row) return refuse("The refresh token is invalid.");
  if (String(row.client_id) !== input.clientId) return refuse("The refresh token was issued to another client.");
  if (row.grant_revoked || row.revoked_at) return refuse("This connection has been revoked.");
  if (new Date(row.expires_at as string).getTime() < Date.now()) return refuse("The refresh token has expired.");
  if (row.used_at) {
    const age = (Date.now() - new Date(row.used_at as string).getTime()) / 1000;
    if (age > REFRESH_REUSE_GRACE_S) {
      await revokeGrant(String(row.grant_id), null, "refresh token reused");
      return refuse("The refresh token was already used; the connection has been closed.");
    }
  } else {
    const claimed = await pool.query(
      `UPDATE mcp_oauth_tokens SET used_at=NOW() WHERE token_hash=$1 AND used_at IS NULL`, [hash]);
    // Lost the race to a parallel retry: fall through and issue, as the grace window allows.
    void claimed;
  }
  const minted = mintPair(String(row.grant_id), String(row.scope));
  await pool.query(TOKEN_PAIR_INSERT, minted.params);
  await pool.query(`UPDATE mcp_oauth_grants SET last_used_at=NOW() WHERE id=$1`, [row.grant_id]);
  return { ok: true, pair: minted.pair, userId: String(row.user_id) };
}

// ── Grants (a person's connected applications) ──────────────────────────────

export async function revokeGrant(grantId: string, by: string | null, reason: string): Promise<boolean> {
  const r = await pool.query(
    `UPDATE mcp_oauth_grants SET revoked_at=NOW(), revoked_by=$2, revoked_reason=$3
      WHERE id=$1 AND revoked_at IS NULL`, [grantId, by, reason.slice(0, 200)]);
  if (!(r.rowCount ?? 0)) return false;
  await pool.query(`UPDATE mcp_oauth_tokens SET revoked_at=NOW() WHERE grant_id=$1 AND revoked_at IS NULL`, [grantId]);
  return true;
}

/** RFC 7009: a client handing back either of its tokens ends the connection. */
export async function revokeByToken(token: string, clientId: string): Promise<string | null> {
  const row = (await pool.query(
    `SELECT g.id FROM mcp_oauth_tokens t JOIN mcp_oauth_grants g ON g.id=t.grant_id
      WHERE t.token_hash=$1 AND g.client_id=$2`, [sha256(token), clientId])).rows[0];
  if (!row) return null;
  await revokeGrant(String(row.id), null, "revoked by the application");
  return String(row.id);
}

export async function revokeGrantsOfClient(clientId: string, by: string, reason: string): Promise<number> {
  const ids = (await pool.query(
    `SELECT id FROM mcp_oauth_grants WHERE client_id=$1 AND revoked_at IS NULL`, [clientId])).rows.map((r) => String(r.id));
  for (const id of ids) await revokeGrant(id, by, reason);
  return ids.length;
}

export interface GrantRow {
  id: string; client_id: string; client_name: string; user_id: string; user_name: string | null;
  scope: string; created_at: string; last_used_at: string | null; revoked_at: string | null; revoked_reason: string | null;
}

export async function listGrants(filter: { userId?: string; includeRevoked?: boolean; limit?: number }): Promise<GrantRow[]> {
  const where: string[] = [], params: unknown[] = [];
  if (filter.userId) { params.push(filter.userId); where.push(`g.user_id=$${params.length}`); }
  if (!filter.includeRevoked) where.push(`g.revoked_at IS NULL`);
  params.push(Math.min(Math.max(filter.limit ?? 200, 1), 500));
  const rows = (await pool.query(
    `SELECT g.id, g.client_id, c.client_name, g.user_id, u.full_name AS user_name, g.scope,
            g.created_at, g.last_used_at, g.revoked_at, g.revoked_reason
       FROM mcp_oauth_grants g JOIN mcp_oauth_clients c ON c.client_id=g.client_id
       LEFT JOIN users u ON u.id=g.user_id
      ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
      ORDER BY g.created_at DESC LIMIT $${params.length}`, params)).rows;
  const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
  return rows.map((r) => ({
    id: String(r.id), client_id: String(r.client_id), client_name: String(r.client_name),
    user_id: String(r.user_id), user_name: r.user_name ? String(r.user_name) : null, scope: String(r.scope),
    created_at: iso(r.created_at) as string, last_used_at: iso(r.last_used_at),
    revoked_at: iso(r.revoked_at), revoked_reason: r.revoked_reason ? String(r.revoked_reason) : null,
  }));
}

export async function getGrant(grantId: string): Promise<{ id: string; user_id: string; client_id: string; revoked_at: string | null } | null> {
  const r = (await pool.query(`SELECT id, user_id, client_id, revoked_at FROM mcp_oauth_grants WHERE id=$1`, [grantId])).rows[0];
  return r ? { id: String(r.id), user_id: String(r.user_id), client_id: String(r.client_id),
               revoked_at: r.revoked_at ? new Date(r.revoked_at as string).toISOString() : null } : null;
}

// ── Access-token verification (the hot path) ────────────────────────────────

export interface AccessTokenInfo {
  grantId: string; clientId: string; clientName: string; userId: string;
  scopes: McpScope[]; resource: string | null; expiresAt: number;
  pwFingerprint: string; clientRedirectUris: string[];
}

/**
 * Look an access token up. One query; answers null for anything that is not a
 * live access token on a live grant of an enabled client. Whether the PERSON
 * may still use it (active, same password) is the caller's check, because
 * only the caller holds the user record.
 */
export async function findAccessToken(token: string): Promise<AccessTokenInfo | null> {
  if (!token || token.length > 200 || !token.startsWith("nrv_at_")) return null;
  const r = (await pool.query(
    `SELECT g.id AS grant_id, g.client_id, c.client_name, g.user_id, g.scope, g.resource, g.pw_fingerprint,
            c.redirect_uris, t.expires_at
       FROM mcp_oauth_tokens t
       JOIN mcp_oauth_grants g ON g.id=t.grant_id
       JOIN mcp_oauth_clients c ON c.client_id=g.client_id
      WHERE t.token_hash=$1 AND t.kind='access' AND t.revoked_at IS NULL AND t.expires_at > NOW()
        AND g.revoked_at IS NULL AND c.disabled_at IS NULL`, [sha256(token)])).rows[0];
  if (!r) return null;
  const scopes = String(r.scope).split(/\s+/).filter((s): s is McpScope => (MCP_SCOPES as readonly string[]).includes(s));
  return {
    grantId: String(r.grant_id), clientId: String(r.client_id), clientName: String(r.client_name),
    userId: String(r.user_id), scopes, resource: r.resource ? String(r.resource) : null,
    expiresAt: Math.floor(new Date(r.expires_at as string).getTime() / 1000),
    pwFingerprint: String(r.pw_fingerprint),
    clientRedirectUris: Array.isArray(r.redirect_uris) ? (r.redirect_uris as unknown[]).map(String) : [],
  };
}

/** Throttled "last used" stamp: at most one write a minute per grant. */
export async function touchGrant(grantId: string): Promise<void> {
  await pool.query(
    `UPDATE mcp_oauth_grants SET last_used_at=NOW()
      WHERE id=$1 AND (last_used_at IS NULL OR last_used_at < NOW() - INTERVAL '1 minute')`, [grantId]).catch(() => {});
}

// ── Idempotency ─────────────────────────────────────────────────────────────

export type IdempotencyBegin =
  | { kind: "fresh" }
  | { kind: "replay"; status: number; body: unknown }
  | { kind: "in_progress" }
  | { kind: "mismatch" };

/**
 * Claim an idempotency key for one write.
 *
 *   fresh        nobody has used this key: go ahead, then complete() or abandon()
 *   replay       this exact write already succeeded: here is what it answered
 *   in_progress  the same write is running right now
 *   mismatch     the key was used for a DIFFERENT write — a client bug, refused
 */
export async function beginIdempotent(userId: string, key: string, fingerprint: string): Promise<IdempotencyBegin> {
  const ins = await pool.query(
    `INSERT INTO mcp_idempotency (user_id, idem_key, fingerprint, state) VALUES ($1,$2,$3,'pending')
     ON CONFLICT (user_id, idem_key) DO NOTHING`, [userId, key, fingerprint]);
  if (ins.rowCount) return { kind: "fresh" };
  const row = (await pool.query(
    `SELECT fingerprint, state, status_code, response, created_at FROM mcp_idempotency WHERE user_id=$1 AND idem_key=$2`,
    [userId, key])).rows[0];
  if (!row) return beginIdempotent(userId, key, fingerprint);       // abandoned between the two statements
  if (String(row.fingerprint) !== fingerprint) return { kind: "mismatch" };
  if (row.state === "done") return { kind: "replay", status: Number(row.status_code), body: row.response };
  const ageS = (Date.now() - new Date(row.created_at as string).getTime()) / 1000;
  if (ageS < IDEMPOTENCY_PENDING_STALE_S) return { kind: "in_progress" };
  // The earlier attempt never finished. Take it over rather than block forever.
  const took = await pool.query(
    `UPDATE mcp_idempotency SET created_at=NOW() WHERE user_id=$1 AND idem_key=$2 AND state='pending'
        AND created_at < NOW() - ($3 || ' seconds')::interval`, [userId, key, String(IDEMPOTENCY_PENDING_STALE_S)]);
  return took.rowCount ? { kind: "fresh" } : { kind: "in_progress" };
}

export async function completeIdempotent(userId: string, key: string, status: number, body: unknown): Promise<void> {
  await pool.query(
    `UPDATE mcp_idempotency SET state='done', status_code=$3, response=$4, completed_at=NOW()
      WHERE user_id=$1 AND idem_key=$2`, [userId, key, status, JSON.stringify(body ?? null)]);
}

/** The write did not happen (refused, or failed): free the key so a corrected attempt can run. */
export async function abandonIdempotent(userId: string, key: string): Promise<void> {
  await pool.query(`DELETE FROM mcp_idempotency WHERE user_id=$1 AND idem_key=$2 AND state='pending'`, [userId, key]);
}

// ── Call log ────────────────────────────────────────────────────────────────

export async function recordToolCall(c: {
  requestId: string | null; clientId: string; userId: string; tool: string | null; argsHash: string | null;
  method: string; route: string; status: number; durationMs: number; replayed: boolean;
}): Promise<void> {
  await pool.query(
    `INSERT INTO mcp_tool_calls (request_id, client_id, user_id, tool, args_hash, method, route, status, duration_ms, replayed)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [c.requestId, c.clientId, c.userId, c.tool, c.argsHash, c.method, c.route, c.status, c.durationMs, c.replayed])
    .catch(() => { /* telemetry must never fail a request */ });
}

export async function listToolCalls(filter: { userId?: string; clientId?: string; limit?: number; offset?: number }) {
  const where: string[] = [], params: unknown[] = [];
  if (filter.userId) { params.push(filter.userId); where.push(`k.user_id=$${params.length}`); }
  if (filter.clientId) { params.push(filter.clientId); where.push(`k.client_id=$${params.length}`); }
  const w = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const total = Number((await pool.query(`SELECT count(*)::int AS c FROM mcp_tool_calls k ${w}`, params)).rows[0].c);
  const limit = Math.min(Math.max(filter.limit ?? 50, 1), 200), offset = Math.max(filter.offset ?? 0, 0);
  const items = (await pool.query(
    `SELECT k.id, k.request_id, k.client_id, c.client_name, k.user_id, u.full_name AS user_name, k.tool,
            k.method, k.route, k.status, k.duration_ms, k.replayed, k.occurred_at
       FROM mcp_tool_calls k LEFT JOIN mcp_oauth_clients c ON c.client_id=k.client_id
       LEFT JOIN users u ON u.id=k.user_id ${w}
      ORDER BY k.occurred_at DESC, k.id DESC LIMIT ${limit} OFFSET ${offset}`, params)).rows;
  return { items, total, limit, offset };
}

// ── Policy (the Admin's switches) ───────────────────────────────────────────

/**
 * Tools an Admin must switch on before anyone can use them through a
 * connected application. Both remove something that is awkward to put back.
 */
export const MCP_SWITCHABLE_TOOLS = {
  archive_project: "Archive a project",
  remove_project_crew: "Remove someone from a project's crew",
} as const;
export type McpSwitchableTool = keyof typeof MCP_SWITCHABLE_TOOLS;

export interface McpPolicy {
  /** The master switch. Off refuses every connected application at once. */
  enabled: boolean;
  /** Which of MCP_SWITCHABLE_TOOLS an Admin has turned on. */
  allowed_tools: McpSwitchableTool[];
}

export const MCP_POLICY_DEFAULTS: McpPolicy = { enabled: true, allowed_tools: [] };

let policyCache: { at: number; value: McpPolicy } | null = null;
/* Read on every connected-application request, so held for a few seconds.
   Short enough that switching access off is effectively immediate. */
const POLICY_CACHE_MS = 5_000;

let policyPinned: McpPolicy | null = null;
/**
 * Test seam: pin the policy for THIS process, ignoring the table. The policy
 * row is global, and the integration suites share one database and run in
 * parallel — a suite that needs a particular policy pins it rather than
 * writing a row that would change every other suite's answers mid-run.
 */
export function pinMcpPolicyForTests(policy: McpPolicy | null): void { policyPinned = policy; policyCache = null; }

export async function getMcpPolicy(fresh = false): Promise<McpPolicy> {
  if (policyPinned) return policyPinned;
  if (!fresh && policyCache && Date.now() - policyCache.at < POLICY_CACHE_MS) return policyCache.value;
  const rows = (await pool.query(`SELECT key, value FROM mcp_policy`)).rows;
  const map = new Map(rows.map((r) => [String(r.key), r.value as unknown]));
  const allowed = Array.isArray(map.get("allowed_tools"))
    ? (map.get("allowed_tools") as unknown[]).map(String).filter((t): t is McpSwitchableTool => t in MCP_SWITCHABLE_TOOLS)
    : MCP_POLICY_DEFAULTS.allowed_tools;
  const value: McpPolicy = {
    enabled: map.has("enabled") ? map.get("enabled") === true : MCP_POLICY_DEFAULTS.enabled,
    allowed_tools: allowed,
  };
  policyCache = { at: Date.now(), value };
  return value;
}

export async function setMcpPolicy(patch: Partial<McpPolicy>, by: string): Promise<McpPolicy> {
  const put = (key: string, value: unknown) => pool.query(
    `INSERT INTO mcp_policy (key, value, updated_by) VALUES ($1,$2,$3)
     ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_by=EXCLUDED.updated_by, updated_at=NOW()`,
    [key, JSON.stringify(value), by]);
  if (typeof patch.enabled === "boolean") await put("enabled", patch.enabled);
  if (Array.isArray(patch.allowed_tools))
    await put("allowed_tools", [...new Set(patch.allowed_tools.filter((t) => t in MCP_SWITCHABLE_TOOLS))]);
  policyCache = null;
  return getMcpPolicy(true);
}

/** Test seam: forget the cached policy. */
export function resetMcpPolicyCache(): void { policyCache = null; }

// ── Housekeeping ────────────────────────────────────────────────────────────

/** Remove what has expired. Safe to run at any time, from any process. */
export async function pruneMcpStorage(): Promise<{ tokens: number; codes: number; idempotency: number; clients: number }> {
  const tokens = (await pool.query(
    `DELETE FROM mcp_oauth_tokens WHERE expires_at < NOW() - INTERVAL '1 day'`)).rowCount ?? 0;
  const codes = (await pool.query(
    `DELETE FROM mcp_oauth_codes WHERE expires_at < NOW() - INTERVAL '1 day'`)).rowCount ?? 0;
  const idempotency = (await pool.query(
    `DELETE FROM mcp_idempotency WHERE created_at < NOW() - ($1 || ' hours')::interval`,
    [String(IDEMPOTENCY_RETENTION_H)])).rowCount ?? 0;
  const clients = await pruneUnusedClients();
  return { tokens, codes, idempotency, clients };
}

let lastPruneAt = 0;
const PRUNE_EVERY_MS = 60 * 60 * 1000;
/**
 * pruneMcpStorage(), at most once an hour per process. Made to be called from
 * Nerve's one five-minute tick (server/index.ts) rather than given a timer of
 * its own: the application has a single clock, and this rides it.
 */
export async function pruneMcpStorageIfDue(now = Date.now()): Promise<boolean> {
  if (now - lastPruneAt < PRUNE_EVERY_MS) return false;
  lastPruneAt = now;
  await pruneMcpStorage();
  return true;
}
