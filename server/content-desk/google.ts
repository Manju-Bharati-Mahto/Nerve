/**
 * The Content team's own Google connection: Drive for coverage photos, Sheets
 * for the PU internal tracker.
 *
 * Separate from the Outreach and Casting connections on purpose — each team
 * signs in with its own account and sets it up from its own module (see
 * docs/CONTENT_DESK_ARCHITECTURE.md §6). The OAuth dance mirrors
 * outreach-video/drive-connection.ts: a signed, short-lived `state`; the
 * account pinned to an expected email and refused (token revoked) otherwise;
 * the refresh token sealed at rest.
 *
 * Scopes: full Drive (the team may point Nerve at a photo folder it already
 * has), Sheets (to append to the existing tracker sheet), and the email for
 * the account check.
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { pool } from "../db.js";
import { config } from "../config.js";
import { openSecret, sealSecret } from "../secret-box.js";
import { DRIVE_FOLDER_MIME, GoogleDriveClient, type OAuthCredentials } from "../integrations/google-drive.js";
import { driveFolderLink, parseDriveFolderId, shouldRevokePrevious } from "../outreach-video/drive-connection.js";
import { TRACKER_HEADERS } from "./rules.js";
import { DOCX_MIME, docxText } from "./docx.js";
import { exportPlan, MAX_COPY_BYTES, MAX_COPY_TEXT, type GridCell, type GridRow } from "./archive-rules.js";

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const USERINFO_URL = "https://www.googleapis.com/oauth2/v3/userinfo";
const SHEETS_API = "https://sheets.googleapis.com/v4/spreadsheets";
const SCOPES = [
  "https://www.googleapis.com/auth/drive",
  "https://www.googleapis.com/auth/spreadsheets",
  "https://www.googleapis.com/auth/userinfo.email",
];
const STATE_TTL_MS = 10 * 60 * 1000;
const SEAL = "content-desk-google";
export const DEFAULT_ROOT_FOLDER = "Content Desk";

export const contentGoogleRedirectUri = (): string =>
  `${config.appBaseUrl.replace(/\/+$/, "")}/api/content-desk/google/callback`;

export class ContentGoogleError extends Error {
  constructor(message: string, readonly status = 400) { super(message); this.name = "ContentGoogleError"; }
}

/** A spreadsheet id out of a pasted link or a bare id. */
export function parseSheetId(input: string): string | null {
  const s = String(input ?? "").trim();
  if (/^[A-Za-z0-9_-]{25,}$/.test(s)) return s;
  const m = s.match(/docs\.google\.com\/spreadsheets\/d\/([A-Za-z0-9_-]{20,})/);
  return m ? m[1] : null;
}

// ── The row ────────────────────────────────────────────────────────────────

interface Row {
  oauth_client_id: string | null;
  oauth_client_secret_enc: string | null;
  refresh_token_enc: string | null;
  token_client_id: string | null;
  account_email: string | null;
  expected_email: string | null;
  folder_id: string | null;
  folder_name: string | null;
  sheet_id: string | null;
  sheet_title: string | null;
  sheet_tab: string | null;
  connected_by: string | null;
  connected_at: string | null;
  connected_by_name?: string | null;
}

let tableReady: Promise<void> | null = null;
export function ensureGoogleTable(): Promise<void> {
  tableReady ??= pool.query(`
    CREATE TABLE IF NOT EXISTS cd_google_connection (
      id                      INTEGER PRIMARY KEY CHECK (id = 1),
      oauth_client_id         TEXT,
      oauth_client_secret_enc TEXT,
      refresh_token_enc       TEXT,
      token_client_id         TEXT,
      account_email           TEXT,
      expected_email          TEXT,
      folder_id               TEXT,
      folder_name             TEXT,
      sheet_id                TEXT,
      sheet_title             TEXT,
      sheet_tab               TEXT,
      connected_by            TEXT,
      connected_at            TIMESTAMPTZ,
      updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`).then(() => undefined).catch(err => { tableReady = null; throw err; });
  return tableReady;
}

async function row(): Promise<Row | null> {
  await ensureGoogleTable();
  const r = await pool.query(
    `SELECT g.*, u.full_name AS connected_by_name
       FROM cd_google_connection g LEFT JOIN users u ON u.id = g.connected_by WHERE g.id = 1`);
  return (r.rows[0] as Row | undefined) ?? null;
}

async function upsert(fields: Record<string, unknown>): Promise<void> {
  await ensureGoogleTable();
  const keys = Object.keys(fields);
  const cols = keys.join(", ");
  const vals = keys.map((_, i) => `$${i + 1}`).join(", ");
  const sets = keys.map(k => `${k} = EXCLUDED.${k}`).join(", ");
  await pool.query(
    `INSERT INTO cd_google_connection (id, ${cols}, updated_at) VALUES (1, ${vals}, NOW())
     ON CONFLICT (id) DO UPDATE SET ${sets}, updated_at = NOW()`,
    keys.map(k => fields[k]));
}

type ClientCreds = { clientId: string; clientSecret: string; source: "env" | "app" };
function clientOf(r: Row | null): ClientCreds | null {
  const d = config.drive;
  if (d.oauthClientId && d.oauthClientSecret) return { clientId: d.oauthClientId, clientSecret: d.oauthClientSecret, source: "env" };
  const secret = openSecret(r?.oauth_client_secret_enc, SEAL);
  if (r?.oauth_client_id && secret) return { clientId: r.oauth_client_id, clientSecret: secret, source: "app" };
  return null;
}

function credsOf(r: Row | null): (OAuthCredentials & { accountEmail: string | null }) | null {
  const client = clientOf(r);
  const refreshToken = openSecret(r?.refresh_token_enc, SEAL);
  if (!client || !refreshToken) return null;
  return { clientId: client.clientId, clientSecret: client.clientSecret, refreshToken, accountEmail: r?.account_email ?? null };
}

export interface ContentGoogleStatus {
  client: "env" | "app" | "none";
  client_id: string | null;
  redirect_uri: string;
  connected: boolean;
  account_email: string | null;
  expected_email: string | null;
  folder: { id: string; name: string | null; url: string } | null;
  sheet: { id: string; title: string | null; tab: string | null; url: string } | null;
  connected_at: string | null;
  connected_by_name: string | null;
}

export async function contentGoogleStatus(): Promise<ContentGoogleStatus> {
  const r = await row();
  const client = clientOf(r);
  return {
    client: client?.source ?? "none",
    client_id: client?.clientId ?? null,
    redirect_uri: contentGoogleRedirectUri(),
    connected: !!credsOf(r),
    account_email: r?.account_email ?? null,
    expected_email: r?.expected_email ?? null,
    folder: r?.folder_id ? { id: r.folder_id, name: r.folder_name, url: driveFolderLink(r.folder_id) } : null,
    sheet: r?.sheet_id
      ? { id: r.sheet_id, title: r.sheet_title, tab: r.sheet_tab, url: `https://docs.google.com/spreadsheets/d/${r.sheet_id}/edit` }
      : null,
    connected_at: r?.connected_at ?? null,
    connected_by_name: r?.connected_by_name ?? null,
  };
}

export async function saveContentGoogleClient(clientId: string, clientSecret: string): Promise<void> {
  const id = clientId.trim(), secret = clientSecret.trim();
  if (!/^[\w.-]+\.apps\.googleusercontent\.com$/.test(id)) {
    throw new ContentGoogleError("That does not look like a Google OAuth client id (it ends in .apps.googleusercontent.com).");
  }
  if (secret.length < 8) throw new ContentGoogleError("Paste the OAuth client secret as well.");
  await upsert({ oauth_client_id: id, oauth_client_secret_enc: sealSecret(secret, SEAL) });
}

export async function setContentExpectedAccount(email: string): Promise<void> {
  const clean = String(email ?? "").trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(clean)) throw new ContentGoogleError("Enter the Google account's email address.");
  await upsert({ expected_email: clean });
}

// ── OAuth ──────────────────────────────────────────────────────────────────

const stateKey = () => createHash("sha256").update(`${config.sessionSecret}\u0000content-desk-google-state`).digest();
const b64u = (b: Buffer | string) => Buffer.from(b).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const sign = (payload: string) => b64u(createHmac("sha256", stateKey()).update(payload).digest());

export function signContentGoogleState(userId: string, now: number = Date.now()): string {
  const payload = b64u(JSON.stringify({ u: userId, e: now + STATE_TTL_MS, n: randomBytes(8).toString("hex") }));
  return `${payload}.${sign(payload)}`;
}

export function verifyContentGoogleState(state: string, userId: string, now: number = Date.now()): boolean {
  const [payload, mac] = String(state ?? "").split(".");
  if (!payload || !mac) return false;
  const want = Buffer.from(sign(payload)), got = Buffer.from(mac);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return false;
  try {
    const p = JSON.parse(Buffer.from(payload.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8")) as { u?: string; e?: number };
    return p.u === userId && typeof p.e === "number" && p.e > now;
  } catch {
    return false;
  }
}

export async function contentGoogleAuthUrl(userId: string): Promise<string> {
  const r = await row();
  const client = clientOf(r);
  if (!client) throw new ContentGoogleError("Add the Google Cloud OAuth client (id and secret) before connecting.");
  const q = new URLSearchParams({
    client_id: client.clientId,
    redirect_uri: contentGoogleRedirectUri(),
    response_type: "code",
    scope: SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state: signContentGoogleState(userId),
  });
  if (r?.expected_email) q.set("login_hint", r.expected_email);
  return `${AUTH_URL}?${q.toString()}`;
}

async function googleJson<T>(res: Response, what: string): Promise<T> {
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new ContentGoogleError(`Google refused the ${what} (HTTP ${res.status}): ${text.slice(0, 200)}`, 502);
  }
  return res.json() as Promise<T>;
}

const revoke = (token: string) =>
  fetch(`${REVOKE_URL}?token=${encodeURIComponent(token)}`, { method: "POST" }).catch(() => undefined);

export async function completeContentGoogleConnect(code: string, userId: string): Promise<{ email: string }> {
  const current = await row();
  const client = clientOf(current);
  if (!client) throw new ContentGoogleError("The OAuth client is no longer configured.");

  const tok = await googleJson<{ access_token?: string; refresh_token?: string; scope?: string }>(await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code, client_id: client.clientId, client_secret: client.clientSecret,
      redirect_uri: contentGoogleRedirectUri(), grant_type: "authorization_code",
    }).toString(),
  }), "sign-in");
  if (!tok.refresh_token || !tok.access_token) {
    throw new ContentGoogleError("Google did not return a long-lived token. Remove NERVE under myaccount.google.com → Security → Third-party access, then connect again.", 502);
  }
  /* Both Drive and Sheets have to be granted — Google lets a person untick
     one on the consent screen, which would leave a connection that fails
     halfway through the first "send to tracker". */
  const granted = String(tok.scope ?? "");
  if (!granted.includes("/auth/drive") || !granted.includes("/auth/spreadsheets")) {
    await revoke(tok.refresh_token);
    throw new ContentGoogleError("Allow both Google Drive and Google Sheets on Google's screen — Nerve needs Drive for photos and Sheets for the tracker.", 403);
  }

  const who = await googleJson<{ email?: string }>(await fetch(USERINFO_URL, {
    headers: { Authorization: `Bearer ${tok.access_token}` },
  }), "account lookup");
  const email = String(who.email ?? "").toLowerCase();

  const expected = current?.expected_email?.toLowerCase() || null;
  const stored = { email: current?.account_email ?? null, clientId: current?.token_client_id ?? null };
  if (expected && email !== expected) {
    if (!current?.refresh_token_enc || shouldRevokePrevious(stored, { email, clientId: client.clientId })) {
      await revoke(tok.refresh_token);
    }
    throw new ContentGoogleError(
      `You signed in as ${email || "an unknown account"}, but the Content Desk uses ${expected}. ` +
      `Press Connect again and choose ${expected} on Google's account screen.`, 403);
  }

  const drive = new GoogleDriveClient({ clientId: client.clientId, clientSecret: client.clientSecret, refreshToken: tok.refresh_token });
  let folder: { id: string; name: string } | null = null;
  if (current?.folder_id) {
    try {
      const meta = await drive.getMeta(current.folder_id);
      if (meta.mimeType === DRIVE_FOLDER_MIME) folder = { id: meta.id, name: meta.name || DEFAULT_ROOT_FOLDER };
    } catch { folder = null; }
  }
  if (!folder) folder = { id: await drive.ensureFolder(DEFAULT_ROOT_FOLDER, "root"), name: DEFAULT_ROOT_FOLDER };

  const previous = openSecret(current?.refresh_token_enc, SEAL);
  if (previous && previous !== tok.refresh_token && shouldRevokePrevious(stored, { email, clientId: client.clientId })) {
    await revoke(previous);
  }
  await upsert({
    refresh_token_enc: sealSecret(tok.refresh_token, SEAL),
    token_client_id: client.clientId,
    account_email: email,
    expected_email: expected ?? email,
    connected_by: userId,
    connected_at: new Date().toISOString(),
    folder_id: folder.id,
    folder_name: folder.name,
  });
  return { email };
}

export async function disconnectContentGoogle(): Promise<void> {
  const c = credsOf(await row());
  if (c) await revoke(c.refreshToken);
  await ensureGoogleTable();
  await pool.query(
    `UPDATE cd_google_connection SET refresh_token_enc = NULL, account_email = NULL, connected_by = NULL,
       connected_at = NULL, updated_at = NOW() WHERE id = 1`);
}

// ── Using the connection ───────────────────────────────────────────────────

async function connected(): Promise<{ creds: OAuthCredentials & { accountEmail: string | null }; r: Row }> {
  const r = await row();
  const creds = credsOf(r);
  if (!creds || !r) throw new ContentGoogleError("The Content Desk's Google account isn't connected yet. A desk manager can connect it under Content Desk → Settings.", 409);
  return { creds, r };
}

/** The Drive client for photos, with the photos root folder. */
export async function contentDrive(): Promise<{ drive: GoogleDriveClient; rootId: string }> {
  const { creds, r } = await connected();
  const drive = new GoogleDriveClient(creds);
  if (r.folder_id) return { drive, rootId: r.folder_id };
  const id = await drive.ensureFolder(DEFAULT_ROOT_FOLDER, "root");
  await upsert({ folder_id: id, folder_name: DEFAULT_ROOT_FOLDER });
  return { drive, rootId: id };
}

/** Point the photos at a folder the account already has. */
export async function useContentPhotoFolder(input: string): Promise<{ id: string; name: string; url: string }> {
  const id = parseDriveFolderId(input);
  if (!id) throw new ContentGoogleError("Paste a Google Drive folder link, or the folder's id.");
  const { creds } = await connected();
  const drive = new GoogleDriveClient(creds);
  let meta;
  try { meta = await drive.getMeta(id); }
  catch { throw new ContentGoogleError(`Google Drive could not open that folder. Check the link, and that ${creds.accountEmail ?? "the connected account"} can open it.`); }
  if (meta.mimeType !== DRIVE_FOLDER_MIME) throw new ContentGoogleError("That link is a file, not a folder.");
  await upsert({ folder_id: meta.id, folder_name: meta.name || null });
  return { id: meta.id, name: meta.name, url: driveFolderLink(meta.id) };
}

/* Sheets has no client in the codebase; a bearer token from the same refresh
   grant is all it needs. Cached until shortly before it expires. */
let tokenCache: { key: string; value: string; expiresAt: number } | null = null;
async function accessToken(creds: OAuthCredentials): Promise<string> {
  const key = `${creds.clientId}:${creds.refreshToken.slice(-12)}`;
  if (tokenCache && tokenCache.key === key && Date.now() < tokenCache.expiresAt) return tokenCache.value;
  const tok = await googleJson<{ access_token: string; expires_in?: number }>(await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: creds.clientId, client_secret: creds.clientSecret,
      refresh_token: creds.refreshToken, grant_type: "refresh_token",
    }).toString(),
  }), "token refresh");
  tokenCache = { key, value: tok.access_token, expiresAt: Date.now() + Math.max(60, (tok.expires_in ?? 3600) - 120) * 1000 };
  return tok.access_token;
}

const quoteTab = (tab: string) => `'${tab.replace(/'/g, "''")}'`;

/** Point the tracker at a spreadsheet (and tab). Checks the account can open it. */
export async function useTrackerSheet(input: string, tab?: string | null): Promise<{ id: string; title: string; tab: string }> {
  const id = parseSheetId(input);
  if (!id) throw new ContentGoogleError("Paste the tracker's Google Sheets link.");
  const { creds } = await connected();
  const token = await accessToken(creds);
  const meta = await googleJson<{ properties?: { title?: string }; sheets?: { properties?: { title?: string } }[] }>(
    await fetch(`${SHEETS_API}/${encodeURIComponent(id)}?fields=properties.title,sheets.properties.title`, {
      headers: { Authorization: `Bearer ${token}` },
    }), "spreadsheet lookup").catch(() => {
    throw new ContentGoogleError(`Google Sheets could not open that sheet. Share it with ${creds.accountEmail ?? "the connected account"} as an editor, then try again.`);
  });
  const tabs = (meta.sheets ?? []).map(s => s.properties?.title ?? "").filter(Boolean);
  const chosen = tab?.trim() || tabs[0];
  if (!chosen || (tabs.length && !tabs.includes(chosen))) {
    throw new ContentGoogleError(`That spreadsheet has no tab called "${tab}". Its tabs: ${tabs.join(", ")}.`);
  }
  const title = meta.properties?.title ?? "Tracker";
  await upsert({ sheet_id: id, sheet_title: title, sheet_tab: chosen });
  return { id, title, tab: chosen };
}

/**
 * Appends one row to the tracker, writing the header row first when the tab
 * is empty. Returns the range Google wrote (e.g. "'Tracker'!A42:L42").
 */
export async function appendTrackerRow(values: string[]): Promise<string> {
  const { creds, r } = await connected();
  if (!r.sheet_id || !r.sheet_tab) throw new ContentGoogleError("Choose the tracker sheet under Content Desk → Settings first.", 409);
  const token = await accessToken(creds);
  const base = `${SHEETS_API}/${encodeURIComponent(r.sheet_id)}/values`;
  const tab = quoteTab(r.sheet_tab);

  const head = await googleJson<{ values?: string[][] }>(await fetch(`${base}/${encodeURIComponent(`${tab}!A1:L1`)}`, {
    headers: { Authorization: `Bearer ${token}` },
  }), "tracker read");
  const rows: string[][] = head.values?.length ? [values] : [[...TRACKER_HEADERS], values];

  const res = await googleJson<{ updates?: { updatedRange?: string } }>(await fetch(
    `${base}/${encodeURIComponent(`${tab}!A1`)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ values: rows }),
    }), "tracker append");
  return res.updates?.updatedRange ?? "";
}

// ── Copies of documents, and reading a sheet for Past work ────────────────

const DRIVE_API = "https://www.googleapis.com/drive/v3/files";

/** Raised when Google answers that the file can't be opened — retrying will not help. */
export class DriveCopyRefused extends Error {
  constructor(message: string) { super(message); this.name = "DriveCopyRefused"; }
}

export interface DriveCopy {
  name: string;
  mimeType: string;
  modifiedTime: string | null;
  /** The file itself, or its PDF export for Google Docs/Sheets/Slides. */
  data: Buffer | null;
  dataMime: string | null;
  text: string | null;
  /** Set when only part could be kept (too large, or a type Google won't export). */
  note: string | null;
}

async function driveGet(token: string, url: string, what: string): Promise<Response> {
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(90_000) });
  if (res.ok) return res;
  const body = (await res.text().catch(() => "")).slice(0, 300);
  if (res.status === 404 || res.status === 403) {
    throw new DriveCopyRefused(res.status === 404
      ? "Google Drive can't find this file, or the content team's account has no access to it."
      : /exportSizeLimitExceeded/.test(body) ? "The file is too large for Google to export."
      : "The content team's Google account has no access to this file.");
  }
  throw new Error(`Google Drive ${what} failed (${res.status}). ${body}`);
}

/**
 * A copy of one Drive file to keep in Nerve: the PDF export (Google files) or
 * the file itself, plus its text where Google can give it.
 */
export async function driveCopy(fileId: string): Promise<DriveCopy> {
  const { creds } = await connected();
  const token = await accessToken(creds);
  const id = encodeURIComponent(fileId);
  const meta = await (await driveGet(token, `${DRIVE_API}/${id}?fields=id,name,mimeType,size,modifiedTime&supportsAllDrives=true`, "file lookup"))
    .json() as { name?: string; mimeType?: string; size?: string; modifiedTime?: string };
  const mimeType = meta.mimeType ?? "application/octet-stream";
  if (mimeType === DRIVE_FOLDER_MIME) throw new DriveCopyRefused("This is a folder, not a document — it is kept as a link.");
  const plan = exportPlan(mimeType);
  const out: DriveCopy = { name: meta.name ?? "Document", mimeType, modifiedTime: meta.modifiedTime ?? null, data: null, dataMime: null, text: null, note: null };

  if (plan.download) {
    if (Number(meta.size ?? 0) > MAX_COPY_BYTES) out.note = "Larger than 25 MB, so only the link is kept.";
    else {
      out.data = Buffer.from(await (await driveGet(token, `${DRIVE_API}/${id}?alt=media&supportsAllDrives=true`, "download")).arrayBuffer());
      out.dataMime = mimeType;
      if (plan.text) out.text = out.data.toString("utf8").slice(0, MAX_COPY_TEXT);
      else if (mimeType === DOCX_MIME) out.text = docxText(out.data)?.slice(0, MAX_COPY_TEXT) ?? null;
    }
  } else if (plan.pdf) {
    try {
      const pdf = Buffer.from(await (await driveGet(token, `${DRIVE_API}/${id}/export?mimeType=${encodeURIComponent(plan.pdf)}`, "export")).arrayBuffer());
      if (pdf.length <= MAX_COPY_BYTES) { out.data = pdf; out.dataMime = plan.pdf; }
      else out.note = "The PDF is larger than 25 MB, so only the text is kept.";
    } catch (e) {
      if (!(e instanceof DriveCopyRefused) || !plan.text) throw e;
      out.note = e.message;
    }
  } else {
    out.note = "Google can't export this kind of file, so only the link is kept.";
  }
  if (plan.text && !plan.download) {
    try {
      out.text = (await (await driveGet(token, `${DRIVE_API}/${id}/export?mimeType=${encodeURIComponent(plan.text)}`, "text export")).text()).slice(0, MAX_COPY_TEXT);
    } catch (e) { if (!out.data) throw e; }
  }
  return out;
}

/** Only Google's own hosts: a link-shared file is fetched from its id, never from a pasted address. */
const isGoogleFileHost = (h: string): boolean =>
  h === "docs.google.com" || h === "drive.google.com" || h === "drive.usercontent.google.com" || h.endsWith(".googleusercontent.com");

/** GETs a public Google address without signing in. Null when Google asks for a sign-in, or there is nothing there. */
async function publicGet(start: string): Promise<{ data: Buffer; mime: string; name: string | null } | null> {
  let url = new URL(start);
  const signal = AbortSignal.timeout(90_000);
  for (let hop = 0; hop < 6; hop++) {
    if (url.protocol !== "https:" || !isGoogleFileHost(url.hostname)) return null; // e.g. sent to the sign-in page
    const res = await fetch(url, { redirect: "manual", signal });
    const next = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && next) { url = new URL(next, url); continue; }
    const mime = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    if (res.status === 429 || res.status >= 500) throw new Error(`Google answered ${res.status}. Trying again later.`);
    if (!res.ok || mime === "text/html" || !res.body) return null;
    const parts: Uint8Array[] = []; let size = 0;
    for await (const part of res.body as unknown as AsyncIterable<Uint8Array>) {
      size += part.length;
      if (size > MAX_COPY_BYTES) return null;
      parts.push(part);
    }
    const header = res.headers.get("content-disposition") ?? "";
    const name = header.match(/filename\*=UTF-8''([^;]+)/i)?.[1] ?? header.match(/filename="([^"]+)"/i)?.[1] ?? null;
    let plain = name;
    try { plain = name && decodeURIComponent(name); } catch { /* keep it as it came */ }
    return { data: Buffer.concat(parts), mime, name: plain?.replace(/\.(txt|pdf|docx)$/i, "") ?? null };
  }
  return null;
}

/** A copy of a file shared as "Anyone with the link" — no Google account needed. Null if it isn't shared that way. */
export async function publicCopy(fileId: string): Promise<DriveCopy | null> {
  const id = encodeURIComponent(fileId);
  const doc = `https://docs.google.com/document/d/${id}/export?format=`;
  const text = await publicGet(`${doc}txt`);
  if (text?.mime === "text/plain") {
    // The text is what matters; a PDF Google won't give does not cost us it.
    const pdf = await publicGet(`${doc}pdf`).catch(() => null);
    const isPdf = pdf?.mime === "application/pdf";
    return {
      name: text.name ?? "Document", mimeType: "application/vnd.google-apps.document", modifiedTime: null,
      data: isPdf ? pdf.data : null, dataMime: isPdf ? pdf.mime : null, text: text.data.toString("utf8").slice(0, MAX_COPY_TEXT), note: null,
    };
  }
  const file = await publicGet(`https://drive.google.com/uc?export=download&id=${id}`);
  if (!file) return null;
  const mime = file.mime === "application/octet-stream" && file.data.subarray(0, 5).toString("latin1") === "%PDF-" ? "application/pdf" : file.mime;
  return {
    name: file.name ?? "Document", mimeType: mime, modifiedTime: null, data: file.data, dataMime: mime,
    text: (mime === "text/plain" ? file.data.toString("utf8") : docxText(file.data))?.slice(0, MAX_COPY_TEXT) ?? null, note: null,
  };
}

/** Opens a doc from its link: through the content team's account, or as anyone can when it is shared by link. */
export async function fetchDoc(fileId: string): Promise<DriveCopy> {
  try { return await driveCopy(fileId); }
  catch (e) {
    if (!(e instanceof ContentGoogleError) && !(e instanceof DriveCopyRefused)) throw e;
    const open = await publicCopy(fileId);
    if (open) return open;
    throw e;
  }
}

/**
 * Every tab of a Google Sheet as a grid of cells with their links —
 * hyperlinks, links inside the text and smart chips, which a downloaded
 * .xlsx can lose.
 */
export async function readSheetGrid(input: string): Promise<{ title: string; tabs: { title: string; rows: GridRow[] }[] }> {
  const id = parseSheetId(input);
  if (!id) throw new ContentGoogleError("Paste the tracker's Google Sheets link.");
  const { creds } = await connected();
  const token = await accessToken(creds);
  const fields = "properties.title,sheets(properties.title,data.rowData.values(formattedValue,hyperlink,textFormatRuns.format.link.uri,chipRuns.chip.richLinkProperties.uri))";
  const res = await fetch(`${SHEETS_API}/${encodeURIComponent(id)}?includeGridData=true&fields=${encodeURIComponent(fields)}`, {
    headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(120_000),
  });
  if (!res.ok) {
    throw new ContentGoogleError(res.status === 404 || res.status === 403
      ? `Google Sheets could not open that sheet. Share it with ${creds.accountEmail ?? "the connected account"}, then try again.`
      : `Google Sheets answered ${res.status}. Try again in a minute.`);
  }
  type V = { formattedValue?: string; hyperlink?: string; textFormatRuns?: { format?: { link?: { uri?: string } } }[]; chipRuns?: { chip?: { richLinkProperties?: { uri?: string } } }[] };
  const body = await res.json() as { properties?: { title?: string }; sheets?: { properties?: { title?: string }; data?: { rowData?: { values?: V[] }[] }[] }[] };
  return {
    title: body.properties?.title ?? "Sheet",
    tabs: (body.sheets ?? []).map(s => ({
      title: s.properties?.title ?? "",
      rows: (s.data?.[0]?.rowData ?? []).map(r => (r.values ?? []).map((v): GridCell => ({
        text: v.formattedValue ?? "",
        links: [...new Set([
          v.hyperlink,
          ...(v.textFormatRuns ?? []).map(t => t.format?.link?.uri),
          ...(v.chipRuns ?? []).map(c => c.chip?.richLinkProperties?.uri),
        ].filter((u): u is string => !!u))],
      }))),
    })),
  };
}
