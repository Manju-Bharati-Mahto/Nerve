/* ═══════════════════════════════════════════════════════════════════════════
   NERVE — DYNAMIC QR SYSTEM: HTTP surface (Phase 1)

   Two layers, deliberately separate:

     PUBLIC   GET /q/:token   — the resolver a scanned code hits. No auth. Hard
              gates (state, expiry) decide redirect vs. a branded status page.
              Mutable redirects are sent no-store so a CDN or browser never
              caches a stale target (section 6).

     PRIVATE  /api/qr/*       — management, behind the normal /api session auth.
              Access is Super Admin OR a member of a department the Super Admin
              has switched the module on for (getEnabledTeams).

   Mounted from server/index.ts via registerQrApi(app, { asyncHandler, sendError }).
   ═══════════════════════════════════════════════════════════════════════════ */

import type express from "express";
import { config } from "./config.js";
import { qrSvg } from "./qr.js";
import {
  createQr, getEnabledTeams, getKnownTeams, getQrById,
  getQrByToken, listQrs, logEvent, resolveStatus, setEnabledTeams, setLifetime,
  setState, teamHasAccess, updateDestination,
  type QrCode, type QrLifetimeMode, type QrState,
} from "./qr-db.js";

interface QrApiHelpers {
  asyncHandler: (fn: (req: express.Request, res: express.Response, next: express.NextFunction) => Promise<unknown>) =>
    (req: express.Request, res: express.Response, next: express.NextFunction) => void;
  sendError: (res: express.Response, status: number, message: string) => void;
}

interface CurrentUser { id: string; role: string; team: string | null }

function publicUrl(token: string): string {
  return `${config.appBaseUrl.replace(/\/+$/, "")}/q/${token}`;
}

/** Only ever redirect to a real web address — never javascript:, data:, file: etc. (SEC-02). */
function isSafeHttpUrl(raw: unknown): raw is string {
  if (typeof raw !== "string" || raw.trim() === "") return false;
  let u: URL;
  try { u = new URL(raw.trim()); } catch { return false; }
  return u.protocol === "http:" || u.protocol === "https:";
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, c =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
}

/** A minimal, dependency-free branded status page for non-redirect states. */
function statusPage(res: express.Response, httpStatus: number, heading: string, message: string): void {
  res.status(httpStatus).set("Content-Type", "text/html; charset=utf-8").set("Cache-Control", "no-store").send(
    `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(heading)} — Parul Nerve</title>
<style>
  :root{color-scheme:light}
  body{margin:0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#0f0d0a;color:#f4f1eb;
       display:flex;min-height:100vh;align-items:center;justify-content:center;padding:24px}
  .card{max-width:440px;text-align:center}
  .mark{font-weight:700;letter-spacing:.04em;font-size:13px;color:#e8864c;text-transform:uppercase}
  h1{font-size:26px;margin:14px 0 10px}
  p{color:#b9b2a6;line-height:1.6;font-size:15px}
</style></head><body><div class="card">
  <div class="mark">Parul Nerve</div>
  <h1>${escapeHtml(heading)}</h1>
  <p>${escapeHtml(message)}</p>
</div></body></html>`,
  );
}

export function registerQrApi(app: express.Express, { asyncHandler, sendError }: QrApiHelpers): void {
  /* ─── PUBLIC resolver ─────────────────────────────────────────────────── */
  app.get("/q/:token", asyncHandler(async (req, res) => {
    const token = String(req.params.token || "");
    const qr = await getQrByToken(token);
    if (!qr) {
      return statusPage(res, 404, "Code not recognised", "This QR code is not active on Parul Nerve.");
    }
    const status = resolveStatus(qr);
    if (status === "redirect" && isSafeHttpUrl(qr.destination_url)) {
      await logEvent(qr.qr_id, "qr_resolved", "ok");
      // 302 + no-store: the target is mutable, so it must never be cached. 302
      // (not a permanent 301) keeps a browser coming back to the resolver.
      return res.status(302).set("Cache-Control", "no-store").set("Location", qr.destination_url).end();
    }
    if (status === "expired") {
      await logEvent(qr.qr_id, "qr_expired_hit", "expired");
      return statusPage(res, 410, "This code has expired", "The link behind this QR code is no longer active.");
    }
    if (status === "paused") {
      await logEvent(qr.qr_id, "qr_paused_hit", "paused");
      return statusPage(res, 403, "Temporarily unavailable", "This QR code has been paused by its owner.");
    }
    if (status === "archived") {
      await logEvent(qr.qr_id, "qr_paused_hit", "archived");
      return statusPage(res, 410, "No longer available", "This QR code has been retired.");
    }
    // draft, or an unsafe stored destination
    await logEvent(qr.qr_id, "qr_invalid", status);
    return statusPage(res, 404, "Not published", "This QR code is not published yet.");
  }));

  /* ─── helpers for the private API ─────────────────────────────────────── */
  const userOf = (res: express.Response): CurrentUser | null => {
    const u = res.locals.currentUser;
    return u ? { id: u.id, role: u.role, team: u.team ?? null } : null;
  };

  // Resolve a QR for a caller, enforcing department scope. Returns the row, or
  // null after already sending the right error.
  async function loadScoped(res: express.Response, id: string): Promise<QrCode | null> {
    const user = userOf(res)!;
    const found = await getQrById(id);
    if (!found) { sendError(res, 404, "QR code not found."); return null; }
    if (user.role !== "super_admin" && found.qr.team !== user.team) {
      sendError(res, 403, "This QR code belongs to another department.");
      return null;
    }
    return found.qr;
  }

  /* ─── access model ────────────────────────────────────────────────────── */

  // What the signed-in user may do — drives the nav item and the page guard.
  app.get("/api/qr/access/me", asyncHandler(async (_req, res) => {
    const user = userOf(res);
    if (!user) return sendError(res, 401, "Not signed in.");
    const enabled = await getEnabledTeams();
    res.json({
      canAccess: teamHasAccess(user.role, user.team, enabled),
      canManageAccess: user.role === "super_admin",
      team: user.team,
      enabledTeams: enabled,
    });
  }));

  // The department on/off list a Super Admin manages.
  app.get("/api/qr/access", asyncHandler(async (_req, res) => {
    const user = userOf(res);
    if (!user || user.role !== "super_admin") return sendError(res, 403, "Super admin only.");
    const [allTeams, enabledTeams] = await Promise.all([getKnownTeams(), getEnabledTeams()]);
    res.json({ allTeams, enabledTeams });
  }));

  app.put("/api/qr/access", asyncHandler(async (req, res) => {
    const user = userOf(res);
    if (!user || user.role !== "super_admin") return sendError(res, 403, "Super admin only.");
    const teams = Array.isArray(req.body?.teams) ? req.body.teams : null;
    if (!teams) return sendError(res, 400, "Expected { teams: string[] }.");
    const saved = await setEnabledTeams(teams);
    res.json({ enabledTeams: saved });
  }));

  /* ─── codes ───────────────────────────────────────────────────────────── */

  app.get("/api/qr", asyncHandler(async (req, res) => {
    const user = userOf(res);
    if (!user) return sendError(res, 401, "Not signed in.");
    const enabled = await getEnabledTeams();
    if (!teamHasAccess(user.role, user.team, enabled)) return sendError(res, 403, "No access to QR codes.");

    const scopeTeam = user.role === "super_admin"
      ? (typeof req.query.team === "string" && req.query.team ? req.query.team : null)
      : user.team;
    const rows = await listQrs({
      team: scopeTeam,
      search: typeof req.query.search === "string" ? req.query.search : undefined,
      state: typeof req.query.state === "string" ? req.query.state as QrState : undefined,
    });
    res.json({ qrs: rows.map(r => ({ ...r, public_url: publicUrl(r.public_token) })) });
  }));

  app.post("/api/qr", asyncHandler(async (req, res) => {
    const user = userOf(res);
    if (!user) return sendError(res, 401, "Not signed in.");
    const enabled = await getEnabledTeams();
    if (!teamHasAccess(user.role, user.team, enabled)) return sendError(res, 403, "No access to QR codes.");

    const title = typeof req.body?.title === "string" ? req.body.title.trim() : "";
    const destinationUrl = req.body?.destinationUrl;
    const lifetimeMode: QrLifetimeMode = req.body?.lifetimeMode === "temporary" ? "temporary" : "permanent";
    const expiresAtRaw = req.body?.expiresAt;

    if (!title) return sendError(res, 400, "A name is required.");
    if (!isSafeHttpUrl(destinationUrl)) return sendError(res, 400, "Enter a valid http(s) destination URL.");

    let expiresAt: string | null = null;
    if (lifetimeMode === "temporary") {
      const when = typeof expiresAtRaw === "string" ? new Date(expiresAtRaw) : null;
      if (!when || Number.isNaN(when.getTime())) return sendError(res, 400, "A temporary code needs an expiry date/time.");
      if (when.getTime() <= Date.now()) return sendError(res, 400, "The expiry must be in the future.");
      expiresAt = when.toISOString();
    }

    // Super Admin may place a code in any department; everyone else only in theirs.
    let team = user.team;
    if (user.role === "super_admin" && typeof req.body?.team === "string" && req.body.team) {
      team = req.body.team;
    } else if (user.role !== "super_admin" && !team) {
      return sendError(res, 400, "Your account has no department.");
    }

    const created = await createQr({
      title, destinationUrl: destinationUrl.trim(), lifetimeMode, expiresAt,
      team, ownerId: user.id, createdBy: user.id,
    });
    res.status(201).json({ qr: { ...created, public_url: publicUrl(created.public_token) } });
  }));

  app.get("/api/qr/:id", asyncHandler(async (req, res) => {
    const user = userOf(res);
    if (!user) return sendError(res, 401, "Not signed in.");
    const qr = await loadScoped(res, String(req.params.id));
    if (!qr) return;
    const full = (await getQrById(qr.qr_id))!;
    res.json({
      qr: { ...full.qr, public_url: publicUrl(full.qr.public_token) },
      versions: full.versions,
      audit: full.audit,
    });
  }));

  app.patch("/api/qr/:id/destination", asyncHandler(async (req, res) => {
    const user = userOf(res);
    if (!user) return sendError(res, 401, "Not signed in.");
    const qr = await loadScoped(res, String(req.params.id));
    if (!qr) return;
    if (!isSafeHttpUrl(req.body?.destinationUrl)) return sendError(res, 400, "Enter a valid http(s) destination URL.");
    const updated = await updateDestination(qr.qr_id, req.body.destinationUrl.trim(), user.id);
    res.json({ qr: { ...updated!, public_url: publicUrl(updated!.public_token) } });
  }));

  app.post("/api/qr/:id/lifetime", asyncHandler(async (req, res) => {
    const user = userOf(res);
    if (!user) return sendError(res, 401, "Not signed in.");
    const qr = await loadScoped(res, String(req.params.id));
    if (!qr) return;
    const mode: QrLifetimeMode = req.body?.lifetimeMode === "temporary" ? "temporary" : "permanent";
    let expiresAt: string | null = null;
    if (mode === "temporary") {
      const when = typeof req.body?.expiresAt === "string" ? new Date(req.body.expiresAt) : null;
      if (!when || Number.isNaN(when.getTime())) return sendError(res, 400, "A temporary code needs an expiry date/time.");
      if (when.getTime() <= Date.now()) return sendError(res, 400, "The expiry must be in the future.");
      expiresAt = when.toISOString();
    }
    const updated = await setLifetime(qr.qr_id, mode, expiresAt, user.id);
    res.json({ qr: { ...updated!, public_url: publicUrl(updated!.public_token) } });
  }));

  app.post("/api/qr/:id/state", asyncHandler(async (req, res) => {
    const user = userOf(res);
    if (!user) return sendError(res, 401, "Not signed in.");
    const qr = await loadScoped(res, String(req.params.id));
    if (!qr) return;
    const want = req.body?.state;
    const allowed: QrState[] = ["active", "paused", "archived"];
    if (!allowed.includes(want)) return sendError(res, 400, "State must be active, paused or archived.");
    const updated = await setState(qr.qr_id, want, user.id);
    res.json({ qr: { ...updated!, public_url: publicUrl(updated!.public_token) } });
  }));

  // SVG artwork — the token/URL is identical whatever the visual style (UX-02).
  // PNG is rasterised from this on the client, so both formats resolve the same.
  app.get("/api/qr/:id/export.svg", asyncHandler(async (req, res) => {
    const user = userOf(res);
    if (!user) return sendError(res, 401, "Not signed in.");
    const qr = await loadScoped(res, String(req.params.id));
    if (!qr) return;
    const svg = qrSvg(publicUrl(qr.public_token), { scale: 10, quiet: 4, title: qr.title });
    res.set("Content-Type", "image/svg+xml; charset=utf-8").set("Cache-Control", "no-store").send(svg);
  }));
}
