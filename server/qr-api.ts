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

import express from "express";
import multer from "multer";
import { config } from "./config.js";
import { qrSvg, contrastRatio } from "./qr.js";
import {
  manifestCsv, parseSheet, templateCsv, validateBulkRow, type BulkRowResult,
} from "./qr-bulk.js";
import {
  addSubmission, analyticsForQr, analyticsOverview, approvePendingChange, computeNotices, createPendingChange, createQr, duplicateQr,
  findByExternalRef, getApprovalTeams, getBlockedHosts, getEnabledTeams, getKnownTeams, getPendingChange, getQrById,
  getQrByToken, grantUser, isDeptManager, isSafeDestinationUrl, isUserGranted, issueNonce, listPendingChanges, listQrs,
  listSubmissions, listTeamMembers, logEvent, redeem, rejectPendingChange, resetQuota, resolveStatus, restoreVersion,
  revokeUser, setApprovalTeams, setAppearance, setBlockedHosts, setEnabledTeams, setLifetime, setState, setUsagePolicy,
  transferOwner, updateDestination, usageSummary, computeExpiry, durationMinutes,
  type QrCode, type QrDestinationInput, type QrDestinationType, type QrDurationUnit, type QrLifetimeMode, type QrResetPeriod,
  type QrState, type QrUsageMode,
} from "./qr-db.js";
import { langOf, renderContact, renderFile, renderForm, renderGate, renderLimit, renderProfile, vcard, type Lang } from "./qr-render.js";

interface QrApiHelpers {
  asyncHandler: (fn: (req: express.Request, res: express.Response, next: express.NextFunction) => Promise<unknown>) =>
    (req: express.Request, res: express.Response, next: express.NextFunction) => void;
  sendError: (res: express.Response, status: number, message: string) => void;
}

interface CurrentUser { id: string; role: string; team: string | null }

function publicUrl(token: string): string {
  return `${config.appBaseUrl.replace(/\/+$/, "")}/q/${token}`;
}

/** Safe to redirect to: http(s), not internal/loopback, not a blocked host (SEC-02/03). */
const isSafeHttpUrl = (raw: unknown): raw is string => isSafeDestinationUrl(raw);

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, c =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
}

const slug = (s: string, i: number) =>
  (s || `field_${i}`).toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40) || `field_${i}`;

/**
 * Validate the destination payload for a type, returning a clean
 * QrDestinationInput or a human error. Unknown fields are dropped.
 */
function buildDestination(body: unknown): { ok: true; destination: QrDestinationInput } | { ok: false; error: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  const type = b.destinationType as QrDestinationType;
  const cfg = (b.config ?? {}) as Record<string, unknown>;

  switch (type) {
    case "url": {
      const url = (b.destinationUrl ?? cfg.url) as unknown;
      if (!isSafeHttpUrl(url)) return { ok: false, error: "Enter a valid http(s) destination URL." };
      return { ok: true, destination: { type, url: url.trim() } };
    }
    case "profile": {
      const links = Array.isArray(cfg.links) ? (cfg.links as Record<string, unknown>[]) : [];
      const clean = links
        .filter(l => isSafeHttpUrl(l.url))
        .map(l => ({ label: String(l.label ?? "").slice(0, 80), url: String(l.url).trim(), platform: l.platform ? String(l.platform).slice(0, 40) : undefined }));
      if (!cfg.displayName && clean.length === 0) return { ok: false, error: "Add a display name or at least one link." };
      return { ok: true, destination: { type, config: {
        displayName: cfg.displayName ? String(cfg.displayName).slice(0, 120) : undefined,
        headline: cfg.headline ? String(cfg.headline).slice(0, 160) : undefined,
        bio: cfg.bio ? String(cfg.bio).slice(0, 600) : undefined,
        avatarUrl: isSafeHttpUrl(cfg.avatarUrl) ? String(cfg.avatarUrl).trim() : undefined,
        links: clean,
      } } };
    }
    case "contact": {
      const c = (cfg.contact ?? {}) as Record<string, unknown>;
      const str = (v: unknown, n = 160) => v ? String(v).slice(0, n) : undefined;
      if (!c.name && !c.email && !c.phone) return { ok: false, error: "A contact needs at least a name, email or phone." };
      return { ok: true, destination: { type, config: { contact: {
        name: str(c.name), title: str(c.title), org: str(c.org), email: str(c.email),
        phone: str(c.phone), website: isSafeHttpUrl(c.website) ? String(c.website).trim() : undefined, address: str(c.address, 300),
      } } } };
    }
    case "file": {
      const f = (cfg.file ?? {}) as Record<string, unknown>;
      if (!isSafeHttpUrl(f.url)) return { ok: false, error: "Enter a valid http(s) file link." };
      return { ok: true, destination: { type, config: { file: {
        title: f.title ? String(f.title).slice(0, 160) : undefined, url: String(f.url).trim(),
        format: f.format ? String(f.format).slice(0, 20) : undefined, sizeLabel: f.sizeLabel ? String(f.sizeLabel).slice(0, 20) : undefined,
      } } } };
    }
    case "form": {
      const f = (cfg.form ?? {}) as Record<string, unknown>;
      const rawFields = Array.isArray(f.fields) ? (f.fields as Record<string, unknown>[]) : [];
      const fields = rawFields.map((x, i) => {
        const t = ["text", "email", "tel", "textarea"].includes(String(x.type)) ? String(x.type) : "text";
        return { key: slug(String(x.key ?? x.label ?? ""), i), label: String(x.label ?? `Field ${i + 1}`).slice(0, 120), type: t as "text" | "email" | "tel" | "textarea", required: !!x.required };
      });
      if (fields.length === 0) return { ok: false, error: "A form needs at least one field." };
      return { ok: true, destination: { type, config: { form: {
        intro: f.intro ? String(f.intro).slice(0, 400) : undefined,
        successMessage: f.successMessage ? String(f.successMessage).slice(0, 300) : undefined, fields,
      } } } };
    }
    default:
      return { ok: false, error: "Choose a destination type (url, profile, contact, file or form)." };
  }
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
  const page = (res: express.Response, html: string) =>
    res.status(200).set("Content-Type", "text/html; charset=utf-8").set("Cache-Control", "no-store").send(html);

  // A non-redirect status (expired/paused/archived/draft) always wins over
  // whatever the code points at (section 6). Returns true if it handled the
  // response, so the caller stops.
  async function gateBlocked(res: express.Response, qr: QrCode): Promise<boolean> {
    const status = resolveStatus(qr);
    if (status === "redirect") return false;
    if (status === "expired") { await logEvent(qr.qr_id, "qr_expired_hit", "expired"); statusPage(res, 410, "This code has expired", "The link behind this QR code is no longer active."); return true; }
    if (status === "paused") { await logEvent(qr.qr_id, "qr_paused_hit", "paused"); statusPage(res, 403, "Temporarily unavailable", "This QR code has been paused by its owner."); return true; }
    if (status === "suspended") { await logEvent(qr.qr_id, "qr_paused_hit", "suspended"); statusPage(res, 403, "Unavailable", "This QR code has been suspended pending review."); return true; }
    if (status === "archived") { await logEvent(qr.qr_id, "qr_paused_hit", "archived"); statusPage(res, 410, "No longer available", "This QR code has been retired."); return true; }
    await logEvent(qr.qr_id, "qr_invalid", status); statusPage(res, 404, "Not published", "This QR code is not published yet."); return true;
  }

  // The actual delivery once a code is cleared to open: redirect or hosted page.
  async function deliver(res: express.Response, qr: QrCode, token: string, lang: Lang = "en") {
    await logEvent(qr.qr_id, "qr_resolved", qr.destination_type);
    switch (qr.destination_type) {
      case "url":
        if (!isSafeHttpUrl(qr.destination_url)) return statusPage(res, 404, "Not published", "This QR code has no valid destination yet.");
        return res.status(302).set("Cache-Control", "no-store").set("Location", qr.destination_url).end();
      case "profile": await logEvent(qr.qr_id, "page_view", "profile"); return page(res, renderProfile(qr, token, lang));
      case "contact": await logEvent(qr.qr_id, "page_view", "contact"); return page(res, renderContact(qr, token, lang));
      case "file":    await logEvent(qr.qr_id, "page_view", "file");    return page(res, renderFile(qr, token, lang));
      case "form":    await logEvent(qr.qr_id, "form_started", "form"); return page(res, renderForm(qr, token, undefined, lang));
    }
  }

  function remainingLabel(qr: QrCode): string {
    const s = usageSummary(qr);
    if (s.remaining == null) return "";
    const per = s.resetPeriod !== "none" ? ` per ${s.resetPeriod}` : "";
    return `${s.remaining} of ${s.limit}${per} remaining`;
  }

  /* ─── PUBLIC resolver ─────────────────────────────────────────────────── */
  app.get("/q/:token", asyncHandler(async (req, res) => {
    const token = String(req.params.token || "");
    const lang = langOf(req.query.lang);
    const qr = await getQrByToken(token);
    if (!qr) return statusPage(res, 404, "Code not recognised", "This QR code is not active on Parul Nerve.");
    if (await gateBlocked(res, qr)) return;

    // A first-access code must gate even when unlimited, so the explicit POST
    // starts its timer rather than a bot/preview (QR-19).
    const needsFirstAccess = qr.start_rule === "first_access" && !qr.first_access_at;

    // Unlimited codes open directly. A restricted or first-access code shows a
    // confirmation gate that leaks nothing (QR-12); the explicit POST /redeem
    // consumes an allowance and/or starts the timer.
    if (qr.usage_mode === "unlimited" && !needsFirstAccess) return deliver(res, qr, token, lang);

    if (qr.usage_mode !== "unlimited" && usageSummary(qr).remaining === 0) {
      await logEvent(qr.qr_id, "quota_denied", "exhausted");
      return page(res, renderLimit(qr, token, remainingLabel(qr), lang));
    }
    const nonce = await issueNonce(qr.qr_id);
    return page(res, renderGate(qr, token, nonce, remainingLabel(qr), lang));
  }));

  // Explicit redemption — the only thing that consumes an allowance (QR-12/14).
  app.post("/q/:token/redeem", express.urlencoded({ extended: false, limit: "16kb" }), asyncHandler(async (req, res) => {
    const token = String(req.params.token || "");
    const qr = await getQrByToken(token);
    if (!qr) return statusPage(res, 404, "Code not recognised", "This QR code is not active on Parul Nerve.");
    const lang = langOf(req.query.lang);
    const nonce = typeof req.body?.nonce === "string" ? req.body.nonce : "";
    const result = await redeem(qr.qr_id, nonce);
    if (result === "granted") { await logEvent(qr.qr_id, "redemption_granted", qr.usage_mode); return deliver(res, qr, token, lang); }
    if (result === "exhausted") { await logEvent(qr.qr_id, "quota_denied", "exhausted"); return res.status(409).set("Cache-Control", "no-store").type("html").send(renderLimit(qr, token, remainingLabel(qr), lang)); }
    if (result === "blocked") return gateBlocked(res, qr);
    return statusPage(res, 400, "Try again", "This confirmation has expired. Please scan the code again.");
  }));

  // Tracked outbound link from a profile (section 7.2): count the click, then go.
  app.get("/q/:token/go", asyncHandler(async (req, res) => {
    const qr = await getQrByToken(String(req.params.token || ""));
    if (!qr || qr.destination_type !== "profile") return statusPage(res, 404, "Not found", "That link is not available.");
    if (await gateBlocked(res, qr)) return;
    const i = Number(req.query.i);
    const link = qr.destination_config.links?.[i];
    if (!isSafeHttpUrl(link?.url)) return statusPage(res, 404, "Not found", "That link is not available.");
    await logEvent(qr.qr_id, "social_link_click", link!.platform || "link");
    return res.status(302).set("Cache-Control", "no-store").set("Location", link!.url!).end();
  }));

  // Save contact (vCard) for a contact card.
  app.get("/q/:token/vcard", asyncHandler(async (req, res) => {
    const qr = await getQrByToken(String(req.params.token || ""));
    if (!qr || qr.destination_type !== "contact") return statusPage(res, 404, "Not found", "No contact available.");
    if (await gateBlocked(res, qr)) return;
    await logEvent(qr.qr_id, "vcard_download", "contact");
    res.set("Content-Type", "text/vcard; charset=utf-8")
      .set("Content-Disposition", `attachment; filename="contact.vcf"`)
      .set("Cache-Control", "no-store").send(vcard(qr));
  }));

  // Download the file a file-QR points at.
  app.get("/q/:token/download", asyncHandler(async (req, res) => {
    const qr = await getQrByToken(String(req.params.token || ""));
    if (!qr || qr.destination_type !== "file") return statusPage(res, 404, "Not found", "No file available.");
    if (await gateBlocked(res, qr)) return;
    const url = qr.destination_config.file?.url;
    if (!isSafeHttpUrl(url)) return statusPage(res, 404, "Not found", "No file available.");
    await logEvent(qr.qr_id, "file_download", "file");
    return res.status(302).set("Cache-Control", "no-store").set("Location", url).end();
  }));

  // Form submission — stores only the declared fields (CT-06).
  app.post("/q/:token/submit", express.urlencoded({ extended: false, limit: "64kb" }), asyncHandler(async (req, res) => {
    const token = String(req.params.token || "");
    const qr = await getQrByToken(token);
    if (!qr || qr.destination_type !== "form") return statusPage(res, 404, "Not found", "This form is not available.");
    if (await gateBlocked(res, qr)) return;
    const lang = langOf(req.query.lang);
    const fields = qr.destination_config.form?.fields ?? [];
    const data: Record<string, string> = {};
    for (const f of fields) {
      const v = typeof req.body?.[f.key] === "string" ? req.body[f.key].trim() : "";
      if (f.required && !v) return page(res, renderForm(qr, token, { error: `“${f.label}” is required.` }, lang));
      if (v) data[f.key] = v.slice(0, 2000);
    }
    await addSubmission(qr.qr_id, data);
    await logEvent(qr.qr_id, "form_submitted", "form");
    return page(res, renderForm(qr, token, { done: true }, lang));
  }));

  /* ─── helpers for the private API ─────────────────────────────────────── */
  const userOf = (res: express.Response): CurrentUser | null => {
    const u = res.locals.currentUser;
    return u ? { id: u.id, role: u.role, team: u.team ?? null } : null;
  };

  // Two-level access: a Super Admin switches a department on and has everything;
  // a department's admin/manager then has access AND may grant it to users in
  // their team; a plain member has access only once granted.
  async function accessFor(user: CurrentUser): Promise<{ canAccess: boolean; canManageAccess: boolean; canManageTeam: boolean; deptOn: boolean }> {
    if (user.role === "super_admin") return { canAccess: true, canManageAccess: true, canManageTeam: false, deptOn: true };
    const enabled = await getEnabledTeams();
    const deptOn = !!user.team && enabled.includes(user.team);
    const manager = isDeptManager(user.role);
    const granted = deptOn && !manager ? await isUserGranted(user.id) : false;
    return { canAccess: deptOn && (manager || granted), canManageAccess: false, canManageTeam: deptOn && manager, deptOn };
  }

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
    const a = await accessFor(user);
    const enabled = await getEnabledTeams();
    res.json({
      canAccess: a.canAccess,
      canManageAccess: a.canManageAccess,
      canManageTeam: a.canManageTeam,
      team: user.team,
      enabledTeams: enabled,
    });
  }));

  // The department on/off list a Super Admin manages.
  app.get("/api/qr/access", asyncHandler(async (_req, res) => {
    const user = userOf(res);
    if (!user || user.role !== "super_admin") return sendError(res, 403, "Super admin only.");
    const [allTeams, enabledTeams, blockedHosts, approvalTeams] = await Promise.all([
      getKnownTeams(), getEnabledTeams(), getBlockedHosts(), getApprovalTeams()]);
    res.json({ allTeams, enabledTeams, blockedHosts, approvalTeams });
  }));

  app.put("/api/qr/access", asyncHandler(async (req, res) => {
    const user = userOf(res);
    if (!user || user.role !== "super_admin") return sendError(res, 403, "Super admin only.");
    const out: Record<string, unknown> = {};
    if (Array.isArray(req.body?.teams)) out.enabledTeams = await setEnabledTeams(req.body.teams);
    if (Array.isArray(req.body?.blockedHosts)) out.blockedHosts = await setBlockedHosts(req.body.blockedHosts);
    if (Array.isArray(req.body?.approvalTeams)) out.approvalTeams = await setApprovalTeams(req.body.approvalTeams);
    if (Object.keys(out).length === 0) return sendError(res, 400, "Nothing to update.");
    res.json(out);
  }));

  /* ─── approvals (step 6 — no self-approval) ───────────────────────────── */

  app.get("/api/qr/approvals", asyncHandler(async (_req, res) => {
    const user = userOf(res);
    if (!user) return sendError(res, 401, "Not signed in.");
    const a = await accessFor(user);
    if (user.role !== "super_admin" && !a.canManageTeam) return sendError(res, 403, "Only an approver can view these.");
    const scopeTeam = user.role === "super_admin" ? null : user.team;
    res.json({ pending: await listPendingChanges(scopeTeam) });
  }));

  app.post("/api/qr/approvals/:id/approve", asyncHandler(async (req, res) => {
    const user = userOf(res);
    if (!user) return sendError(res, 401, "Not signed in.");
    const a = await accessFor(user);
    if (user.role !== "super_admin" && !a.canManageTeam) return sendError(res, 403, "Only an approver can approve.");
    const ch = await getPendingChange(String(req.params.id));
    if (!ch || ch.status !== "pending") return sendError(res, 404, "No pending change here.");
    if (user.role !== "super_admin" && ch.team !== user.team) return sendError(res, 403, "Out of your department.");
    if (ch.requested_by === user.id) return sendError(res, 403, "You cannot approve your own change.");
    const updated = await approvePendingChange(ch.id, user.id);
    res.json({ qr: updated ? { ...updated, public_url: publicUrl(updated.public_token) } : null });
  }));

  app.post("/api/qr/approvals/:id/reject", asyncHandler(async (req, res) => {
    const user = userOf(res);
    if (!user) return sendError(res, 401, "Not signed in.");
    const a = await accessFor(user);
    if (user.role !== "super_admin" && !a.canManageTeam) return sendError(res, 403, "Only an approver can reject.");
    const ch = await getPendingChange(String(req.params.id));
    if (!ch || ch.status !== "pending") return sendError(res, 404, "No pending change here.");
    if (user.role !== "super_admin" && ch.team !== user.team) return sendError(res, 403, "Out of your department.");
    await rejectPendingChange(ch.id, user.id, typeof req.body?.reason === "string" ? req.body.reason : null);
    res.json({ ok: true });
  }));

  /* ─── per-user access within a department (delegated to its lead) ──────── */

  // Resolve which team the caller manages: their own, or (Super Admin) ?team.
  function managedTeam(user: CurrentUser, requested: unknown): string | null {
    if (user.role === "super_admin") return typeof requested === "string" && requested ? requested : null;
    return user.team;
  }

  app.get("/api/qr/team-access", asyncHandler(async (req, res) => {
    const user = userOf(res);
    if (!user) return sendError(res, 401, "Not signed in.");
    const a = await accessFor(user);
    if (!a.canManageTeam && user.role !== "super_admin") return sendError(res, 403, "Only a department admin or manager can grant access.");
    const team = managedTeam(user, req.query.team);
    if (!team) return sendError(res, 400, "No department to manage.");
    res.json({ team, members: await listTeamMembers(team) });
  }));

  app.put("/api/qr/team-access", asyncHandler(async (req, res) => {
    const user = userOf(res);
    if (!user) return sendError(res, 401, "Not signed in.");
    const a = await accessFor(user);
    if (!a.canManageTeam && user.role !== "super_admin") return sendError(res, 403, "Only a department admin or manager can grant access.");
    const team = managedTeam(user, req.body?.team);
    if (!team) return sendError(res, 400, "No department to manage.");
    const userId = typeof req.body?.userId === "string" ? req.body.userId : "";
    const grant = !!req.body?.grant;
    if (!userId) return sendError(res, 400, "Expected { userId, grant }.");

    // The target must be a member of the team being managed.
    const member = (await listTeamMembers(team)).find(m => m.id === userId);
    if (!member) return sendError(res, 403, "That user is not in this department.");
    if (member.is_manager) return sendError(res, 400, "Admins and managers already have access.");

    if (grant) await grantUser(userId, team, user.id); else await revokeUser(userId);
    res.json({ ok: true });
  }));

  /* ─── codes ───────────────────────────────────────────────────────────── */

  app.get("/api/qr", asyncHandler(async (req, res) => {
    const user = userOf(res);
    if (!user) return sendError(res, 401, "Not signed in.");
    if (!(await accessFor(user)).canAccess) return sendError(res, 403, "No access to QR codes.");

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

  // Scoped analytics overview. Registered before /api/qr/:id so "analytics" is
  // not read as a code id.
  app.get("/api/qr/analytics", asyncHandler(async (req, res) => {
    const user = userOf(res);
    if (!user) return sendError(res, 401, "Not signed in.");
    if (!(await accessFor(user)).canAccess) return sendError(res, 403, "No access to QR codes.");
    const scopeTeam = user.role === "super_admin"
      ? (typeof req.query.team === "string" && req.query.team ? req.query.team : null)
      : user.team;
    const days = Math.min(365, Math.max(1, Number(req.query.days) || 30));
    res.json({ analytics: await analyticsOverview(scopeTeam, days) });
  }));

  // Computed notices (expiring soon / exhausted) — no scheduler needed.
  app.get("/api/qr/notices", asyncHandler(async (req, res) => {
    const user = userOf(res);
    if (!user) return sendError(res, 401, "Not signed in.");
    if (!(await accessFor(user)).canAccess) return sendError(res, 403, "No access to QR codes.");
    const scopeTeam = user.role === "super_admin"
      ? (typeof req.query.team === "string" && req.query.team ? req.query.team : null)
      : user.team;
    res.json({ notices: await computeNotices(scopeTeam) });
  }));

  app.post("/api/qr", asyncHandler(async (req, res) => {
    const user = userOf(res);
    if (!user) return sendError(res, 401, "Not signed in.");
    if (!(await accessFor(user)).canAccess) return sendError(res, 403, "No access to QR codes.");

    const title = typeof req.body?.title === "string" ? req.body.title.trim() : "";
    const lifetimeMode: QrLifetimeMode = req.body?.lifetimeMode === "temporary" ? "temporary" : "permanent";
    const expiresAtRaw = req.body?.expiresAt;

    if (!title) return sendError(res, 400, "A name is required.");
    const dest = buildDestination(req.body);
    if (!dest.ok) return sendError(res, 400, dest.error);

    const denylist = await getBlockedHosts();
    const primaryUrl = dest.destination.type === "url" ? dest.destination.url
      : dest.destination.type === "file" ? dest.destination.config?.file?.url : null;
    if (primaryUrl && !isSafeDestinationUrl(primaryUrl, denylist)) return sendError(res, 400, "That destination host is blocked by the Super Admin.");

    let expiresAt: string | null = null;
    let startRule: string | null = null;
    let durationMins: number | null = null;
    if (lifetimeMode === "temporary") {
      const dv = Number(req.body?.durationValue);
      const du = req.body?.durationUnit as QrDurationUnit;
      const hasDuration = Number.isInteger(dv) && dv > 0 && ["minute", "hour", "day", "week", "month"].includes(du);
      if (req.body?.startRule === "first_access" && hasDuration) {
        startRule = "first_access"; durationMins = durationMinutes(dv, du);   // expiry begins on first open (QR-19)
      } else if (hasDuration) {
        expiresAt = computeExpiry(dv, du);                                    // custom duration from now (QR-18)
      } else {
        const when = typeof expiresAtRaw === "string" ? new Date(expiresAtRaw) : null;
        if (!when || Number.isNaN(when.getTime())) return sendError(res, 400, "A temporary code needs an expiry date/time or a duration.");
        if (when.getTime() <= Date.now()) return sendError(res, 400, "The expiry must be in the future.");
        expiresAt = when.toISOString();
      }
    }

    // Super Admin may place a code in any department; everyone else only in theirs.
    let team = user.team;
    if (user.role === "super_admin" && typeof req.body?.team === "string" && req.body.team) {
      team = req.body.team;
    } else if (user.role !== "super_admin" && !team) {
      return sendError(res, 400, "Your account has no department.");
    }

    const created = await createQr({
      title, destination: dest.destination, lifetimeMode, expiresAt, startRule, durationMinutes: durationMins,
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
    const dest = buildDestination(req.body);
    if (!dest.ok) return sendError(res, 400, dest.error);

    const denylist = await getBlockedHosts();
    const primaryUrl = dest.destination.type === "url" ? dest.destination.url
      : dest.destination.type === "file" ? dest.destination.config?.file?.url : null;
    if (primaryUrl && !isSafeDestinationUrl(primaryUrl, denylist)) return sendError(res, 400, "That destination host is blocked by the Super Admin.");

    // Where a department requires approval, a non-manager's change is held for an
    // approver rather than published (step 6 — no self-approval).
    const approvalTeams = await getApprovalTeams();
    const a = await accessFor(user);
    const needsApproval = !!qr.team && approvalTeams.includes(qr.team) && user.role !== "super_admin" && !a.canManageTeam;
    if (needsApproval) {
      await createPendingChange(qr.qr_id, dest.destination, user.id);
      return res.status(202).json({ pending: true });
    }

    const updated = await updateDestination(qr.qr_id, dest.destination, user.id);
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
    // A safety suspension is not an owner-clearable pause (page 8 / AD-05).
    if (qr.state === "suspended" && user.role !== "super_admin" && !(await accessFor(user)).canManageTeam) {
      return sendError(res, 403, "Only a department admin or Super Admin can lift a suspension.");
    }
    const updated = await setState(qr.qr_id, want, user.id);
    res.json({ qr: { ...updated!, public_url: publicUrl(updated!.public_token) } });
  }));

  // Publish a draft (draft → active).
  app.post("/api/qr/:id/publish", asyncHandler(async (req, res) => {
    const user = userOf(res);
    if (!user) return sendError(res, 401, "Not signed in.");
    const qr = await loadScoped(res, String(req.params.id));
    if (!qr) return;
    if (qr.state !== "draft") return sendError(res, 400, "Only a draft can be published.");
    const updated = await setState(qr.qr_id, "active", user.id);
    res.json({ qr: { ...updated!, public_url: publicUrl(updated!.public_token) } });
  }));

  // Duplicate → a new token, as a draft (QR-08).
  app.post("/api/qr/:id/duplicate", asyncHandler(async (req, res) => {
    const user = userOf(res);
    if (!user) return sendError(res, 401, "Not signed in.");
    const qr = await loadScoped(res, String(req.params.id));
    if (!qr) return;
    const copy = await duplicateQr(qr.qr_id, user.id);
    res.status(201).json({ qr: { ...copy!, public_url: publicUrl(copy!.public_token) } });
  }));

  // Restore a prior version's content as a new version (token unchanged).
  app.post("/api/qr/:id/restore", asyncHandler(async (req, res) => {
    const user = userOf(res);
    if (!user) return sendError(res, 401, "Not signed in.");
    const qr = await loadScoped(res, String(req.params.id));
    if (!qr) return;
    const versionId = typeof req.body?.versionId === "string" ? req.body.versionId : "";
    if (!versionId) return sendError(res, 400, "Expected { versionId }.");
    const updated = await restoreVersion(qr.qr_id, versionId, user.id);
    if (!updated) return sendError(res, 404, "That version does not belong to this code.");
    res.json({ qr: { ...updated, public_url: publicUrl(updated.public_token) } });
  }));

  // Transfer ownership to another member of the code's department (AD-02).
  app.post("/api/qr/:id/transfer", asyncHandler(async (req, res) => {
    const user = userOf(res);
    if (!user) return sendError(res, 401, "Not signed in.");
    const qr = await loadScoped(res, String(req.params.id));
    if (!qr) return;
    const newOwnerId = typeof req.body?.ownerId === "string" ? req.body.ownerId : "";
    if (!newOwnerId) return sendError(res, 400, "Expected { ownerId }.");
    if (user.role !== "super_admin" && qr.team) {
      const inTeam = (await listTeamMembers(qr.team)).some(m => m.id === newOwnerId);
      if (!inTeam) return sendError(res, 403, "The new owner must be in this department.");
    }
    const updated = await transferOwner(qr.qr_id, newOwnerId, user.id);
    res.json({ qr: { ...updated!, public_url: publicUrl(updated!.public_token) } });
  }));

  // Emergency suspend / lift — department admin, manager or Super Admin (AD-05).
  const suspendGuarded = (next: QrState) => asyncHandler(async (req: express.Request, res: express.Response) => {
    const user = userOf(res);
    if (!user) return sendError(res, 401, "Not signed in.");
    if (user.role !== "super_admin" && !(await accessFor(user)).canManageTeam) {
      return sendError(res, 403, "Only a department admin or Super Admin can do this.");
    }
    const qr = await loadScoped(res, String(req.params.id));
    if (!qr) return;
    const updated = await setState(qr.qr_id, next, user.id);
    res.json({ qr: { ...updated!, public_url: publicUrl(updated!.public_token) } });
  });
  app.post("/api/qr/:id/suspend", suspendGuarded("suspended"));
  app.post("/api/qr/:id/unsuspend", suspendGuarded("active"));

  // SVG artwork — the token/URL is identical whatever the visual style (UX-02).
  // PNG is rasterised from this on the client, so both formats resolve the same.
  app.get("/api/qr/:id/export.svg", asyncHandler(async (req, res) => {
    const user = userOf(res);
    if (!user) return sendError(res, 401, "Not signed in.");
    const qr = await loadScoped(res, String(req.params.id));
    if (!qr) return;
    const a = qr.appearance ?? {};
    const svg = qrSvg(publicUrl(qr.public_token), {
      scale: typeof a.scale === "number" ? a.scale : 10, quiet: 4, title: qr.title,
      dark: a.dark || "#000000", light: a.light || "#ffffff", logo: a.logo,
    });
    res.set("Content-Type", "image/svg+xml; charset=utf-8").set("Cache-Control", "no-store").send(svg);
  }));

  // Branding: foreground/background colour + module size, with a contrast guard
  // so an unscannable combination is refused (UX-01).
  app.put("/api/qr/:id/appearance", asyncHandler(async (req, res) => {
    const user = userOf(res);
    if (!user) return sendError(res, 401, "Not signed in.");
    const qr = await loadScoped(res, String(req.params.id));
    if (!qr) return;
    const hex = (v: unknown, d: string) => (typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v)) ? v : d;
    const dark = hex(req.body?.dark, "#000000");
    const light = hex(req.body?.light, "#ffffff");
    const scale = Math.min(20, Math.max(4, Number(req.body?.scale) || 10));
    if (contrastRatio(dark, light) < 3) return sendError(res, 400, "Those colours are too low-contrast to scan reliably — pick a darker foreground or lighter background.");
    const logoRaw = req.body?.logo;
    const logo = typeof logoRaw === "string" && /^(https:\/\/|data:image\/)/i.test(logoRaw.trim()) ? logoRaw.trim() : undefined;
    const updated = await setAppearance(qr.qr_id, { dark, light, scale, logo }, user.id);
    res.json({ qr: { ...updated!, public_url: publicUrl(updated!.public_token) } });
  }));

  // Print-ready page: the QR at a chosen physical size with its printed URL and
  // a four-module quiet zone, styled for the browser's "Save as PDF" (PR-02/03).
  app.get("/api/qr/:id/print", asyncHandler(async (req, res) => {
    const user = userOf(res);
    if (!user) return sendError(res, 401, "Not signed in.");
    const qr = await loadScoped(res, String(req.params.id));
    if (!qr) return;
    const a = qr.appearance ?? {};
    const mm = Math.min(120, Math.max(15, Number(req.query.mm) || 40));
    const svg = qrSvg(publicUrl(qr.public_token), { scale: 12, quiet: 4, title: qr.title, dark: a.dark || "#000000", light: a.light || "#ffffff", logo: a.logo });
    const url = publicUrl(qr.public_token);
    res.set("Content-Type", "text/html; charset=utf-8").send(
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${qr.title.replace(/[<&]/g, "")} — print</title>
<style>@page{margin:14mm} body{font-family:system-ui,sans-serif;text-align:center;color:#17130f}
.qr{width:${mm}mm;height:${mm}mm;margin:0 auto}.qr svg{width:100%;height:100%}
h1{font-size:16px;margin:10px 0 4px}.u{font-size:11px;color:#555;word-break:break-all}
.hint{margin-top:14px;font-size:10px;color:#888}@media print{.hint{display:none}}</style></head>
<body><div class="qr">${svg}</div><h1>${qr.title.replace(/[<&]/g, "")}</h1>
<p class="u">${url}</p><p class="u">paruluniversity.ac.in</p>
<p class="hint">Use your browser's Print → Save as PDF. Keep the quiet-zone border; do not crop.</p>
<script>try{matchMedia('print')}catch(e){}</script></body></html>`);
  }));

  // Form submissions, for the code's department (CT-06 / AT-09).
  app.get("/api/qr/:id/submissions", asyncHandler(async (req, res) => {
    const user = userOf(res);
    if (!user) return sendError(res, 401, "Not signed in.");
    const qr = await loadScoped(res, String(req.params.id));
    if (!qr) return;
    const rows = await listSubmissions(qr.qr_id);
    res.json({ submissions: rows });
  }));

  app.get("/api/qr/:id/analytics", asyncHandler(async (req, res) => {
    const user = userOf(res);
    if (!user) return sendError(res, 401, "Not signed in.");
    const qr = await loadScoped(res, String(req.params.id));
    if (!qr) return;
    res.json({ byType: await analyticsForQr(qr.qr_id) });
  }));

  /* ─── usage policy (QR-11…22) ─────────────────────────────────────────── */

  app.get("/api/qr/:id/usage", asyncHandler(async (req, res) => {
    const user = userOf(res);
    if (!user) return sendError(res, 401, "Not signed in.");
    const qr = await loadScoped(res, String(req.params.id));
    if (!qr) return;
    res.json({ usage: usageSummary(qr) });
  }));

  app.put("/api/qr/:id/usage", asyncHandler(async (req, res) => {
    const user = userOf(res);
    if (!user) return sendError(res, 401, "Not signed in.");
    const qr = await loadScoped(res, String(req.params.id));
    if (!qr) return;

    const mode = req.body?.mode as QrUsageMode;
    if (!["unlimited", "single", "total", "recurring"].includes(mode)) return sendError(res, 400, "Invalid usage mode.");
    let limit: number | null = null;
    if (mode === "total" || mode === "recurring") {
      const n = Number(req.body?.limit);
      if (!Number.isInteger(n) || n <= 0) return sendError(res, 400, "Enter a whole number greater than zero for the limit.");
      limit = n;
    }
    const resetPeriod = (mode === "recurring" ? req.body?.resetPeriod : "none") as QrResetPeriod;
    if (mode === "recurring" && !["day", "week", "month"].includes(resetPeriod)) return sendError(res, 400, "Choose a reset period (day, week or month).");
    const timezone = typeof req.body?.timezone === "string" && req.body.timezone ? req.body.timezone : "Asia/Kolkata";

    const updated = await setUsagePolicy(qr.qr_id, { mode, limit, resetPeriod, timezone }, user.id);
    res.json({ qr: { ...updated!, public_url: publicUrl(updated!.public_token) }, usage: usageSummary(updated!) });
  }));

  app.post("/api/qr/:id/quota-reset", asyncHandler(async (req, res) => {
    const user = userOf(res);
    if (!user) return sendError(res, 401, "Not signed in.");
    const qr = await loadScoped(res, String(req.params.id));
    if (!qr) return;
    const updated = await resetQuota(qr.qr_id, user.id);
    res.json({ qr: { ...updated!, public_url: publicUrl(updated!.public_token) }, usage: usageSummary(updated!) });
  }));

  /* ─── bulk create (BL-01…13) ──────────────────────────────────────────── */

  const bulkUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

  app.get("/api/qr/bulk/template", asyncHandler(async (_req, res) => {
    const user = userOf(res);
    if (!user) return sendError(res, 401, "Not signed in.");
    res.set("Content-Type", "text/csv; charset=utf-8").set("Content-Disposition", `attachment; filename="qr-bulk-template.csv"`).send(templateCsv());
  }));

  // Validation-first: mode=validate previews, mode=commit creates valid rows.
  app.post("/api/qr/bulk", bulkUpload.single("file"), asyncHandler(async (req, res) => {
    const user = userOf(res);
    if (!user) return sendError(res, 401, "Not signed in.");
    if (!(await accessFor(user)).canAccess) return sendError(res, 403, "No access to QR codes.");
    if (!req.file?.buffer) return sendError(res, 400, "Upload an .xlsx or .csv file.");

    let rows: Record<string, string>[];
    try { rows = parseSheet(req.file.buffer); } catch { return sendError(res, 400, "Could not read that file."); }
    if (rows.length === 0) return sendError(res, 400, "The file has no data rows.");
    if (rows.length > 2000) return sendError(res, 400, "Phase 4 accepts up to 2000 rows per file.");

    const commit = (req.query.mode ?? req.body?.mode) === "commit";
    const opRaw = String(req.query.op ?? req.body?.op ?? "create");
    const op: "create" | "update" | "upsert" = ["create", "update", "upsert"].includes(opRaw) ? opRaw as "create" | "update" | "upsert" : "create";
    const isSuperAdmin = user.role === "super_admin";
    const results: BulkRowResult[] = [];

    for (let i = 0; i < rows.length; i++) {
      const line = i + 2; // header is row 1
      const v = validateBulkRow(rows[i], { isSuperAdmin, userTeam: user.team });
      if (!v.ok) { results.push({ row: line, name: rows[i].name ?? "", status: "error", errors: v.errors }); continue; }
      // update / upsert need a stable key to match on (BL-02).
      if ((op === "update" || op === "upsert") && !v.value.externalRef) {
        results.push({ row: line, name: v.value.create.title, status: "error", errors: ["external_reference_id is required for update/upsert"] }); continue;
      }
      if (!commit) { results.push({ row: line, name: v.value.create.title, status: "valid" }); continue; }

      const existing = v.value.externalRef ? await findByExternalRef(v.value.create.team ?? null, v.value.externalRef) : null;
      if (op === "update" && !existing) {
        results.push({ row: line, name: v.value.create.title, status: "error", errors: ["no existing code with that reference to update"] }); continue;
      }
      if (existing && op !== "create") {
        // Update in place — token and URL preserved, new content version published.
        await updateDestination(existing.qr_id, v.value.create.destination, user.id);
        if (v.value.usage) await setUsagePolicy(existing.qr_id, { ...v.value.usage, timezone: "Asia/Kolkata" }, user.id);
        results.push({ row: line, name: existing.title, status: "created", qr_id: existing.qr_id, public_url: publicUrl(existing.public_token) });
      } else {
        const created = await createQr({ ...v.value.create, ownerId: user.id, createdBy: user.id });
        if (v.value.usage) await setUsagePolicy(created.qr_id, { ...v.value.usage, timezone: "Asia/Kolkata" }, user.id);
        results.push({ row: line, name: created.title, status: "created", qr_id: created.qr_id, public_url: publicUrl(created.public_token) });
      }
    }

    const summary = {
      total: results.length,
      valid: results.filter(r => r.status === "valid").length,
      created: results.filter(r => r.status === "created").length,
      errors: results.filter(r => r.status === "error").length,
    };
    res.json({ mode: commit ? "commit" : "validate", op, summary, rows: results, manifest: commit ? manifestCsv(results) : null });
  }));
}
