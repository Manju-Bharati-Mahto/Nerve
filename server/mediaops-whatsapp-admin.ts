/* ═══════════════════════════════════════════════════════════════════════════
   NERVE MEDIA OPS — WHATSAPP: THE ADMIN PAGE'S API  (/api/v1/media/whatsapp/*)

   Behind Admin → WhatsApp: connect the console, see every form that came in
   and every message that went out, and keep the crew's numbers right.

   A Media Ops Admin's only, all of it, reads included: it holds the crew's
   phone numbers. It is not on the connected-applications allow-list, so no AI
   assistant can reach it.

   Saving somebody's NUMBER decides whose account a WhatsApp form acts as, so
   a number is refused when somebody else already has it, and every change is
   in the audit log.
   ═══════════════════════════════════════════════════════════════════════════ */
import type express from "express";
import { pool } from "./db.js";
import { config } from "./config.js";
import {
  checkConsoleUrl, consoleSecret, crewWithPhones, disconnectConsole, getWhatsAppSettings, rotateWhatsAppKey, saveConsole, waPhone,
} from "./mediaops-whatsapp-db.js";
import { kickWhatsApp, queueWhatsApp, resendWhatsApp } from "./mediaops-whatsapp-outbox.js";

interface Actor { id: string; role: string; team: string | null; full_name?: string }
type Handler = (req: express.Request, res: express.Response, next: express.NextFunction) => Promise<unknown>;

export interface WhatsAppAdminKit {
  P: string;
  asyncHandler: (fn: Handler) => express.RequestHandler;
  sendError: (res: express.Response, status: number, message: string) => void;
  requireMedia: (res: express.Response) => Actor | null;
  isMoAdmin: (u: Actor) => boolean;
  isCoordinator: (u: Actor) => Promise<boolean>;
  moRoleOf: (u: Actor) => "admin" | "team_lead" | "employee" | null;
  audit: (actor: Actor, action: string, entityType: string, entityId: number | null, before: unknown, after: unknown,
          req: express.Request, entityUid?: string | null) => Promise<void>;
}

/* "98•••••210": enough to recognise a number in the audit log, not to copy it. */
const masked = (phone: string | null) => (phone ? `${phone.slice(0, 4)}•••••${phone.slice(-3)}` : null);

export function registerWhatsAppAdminApi(app: express.Express, k: WhatsAppAdminKit): void {
  const { P, asyncHandler, sendError } = k;
  const A = `${P}/whatsapp`;

  const admin = (fn: (req: express.Request, res: express.Response, u: Actor) => Promise<unknown>) => asyncHandler(async (req, res) => {
    const u = k.requireMedia(res); if (!u) return;
    if (!k.isMoAdmin(u)) return sendError(res, 403, "Only a Media Ops Admin can open this.");
    res.setHeader("Cache-Control", "no-store");
    return fn(req, res, u);
  });
  const page = (req: express.Request) => ({
    limit: Math.min(100, Math.max(1, Number(req.query.limit) || 25)), offset: Math.max(0, Number(req.query.offset) || 0) });

  async function overview() {
    const s = await getWhatsAppSettings();
    const n = (await pool.query(
      `SELECT count(*) FILTER (WHERE status IN ('sent','delivered','read'))::int AS sent,
              count(*) FILTER (WHERE status IN ('queued','sending'))::int AS waiting,
              count(*) FILTER (WHERE status IN ('failed','not_sent'))::int AS problems
         FROM mo_whatsapp_outbox WHERE created_at > NOW() - INTERVAL '30 days'`)).rows[0];
    const f = (await pool.query(
      `SELECT count(*) FILTER (WHERE status='done')::int AS done,
              count(*) FILTER (WHERE status IN ('refused','failed'))::int AS refused
         FROM mo_whatsapp_forms WHERE created_at > NOW() - INTERVAL '30 days'`)).rows[0];
    const crew = await crewWithPhones();
    const maker = s.key_created_by
      ? (await pool.query(`SELECT full_name FROM users WHERE id=$1`, [s.key_created_by])).rows[0]?.full_name ?? null : null;
    return {
      enabled: s.enabled,
      api_url: `${config.appBaseUrl.replace(/\/+$/, "")}/api/v1/whatsapp`,
      key: { set: !!s.key_hash, hint: s.key_hint, created_at: s.key_created_at, created_by: maker, last_used_at: s.key_last_used_at },
      console: { url: s.console_url, secret_ok: !!consoleSecret(s), last_sent_at: s.last_sent_at, last_error: s.last_error, last_error_at: s.last_error_at },
      last_30_days: { messages_sent: n.sent, messages_waiting: n.waiting, messages_problem: n.problems, forms_done: f.done, forms_refused: f.refused },
      crew: { total: crew.length, with_number: crew.filter((c) => c.phone).length },
    };
  }

  app.get(A, admin(async (_req, res) => res.json(await overview())));

  app.patch(A, admin(async (req, res, u) => {
    const want = (req.body as { enabled?: unknown } | null)?.enabled;
    if (typeof want !== "boolean") return sendError(res, 400, "Say whether WhatsApp is on or off.");
    const was = (await getWhatsAppSettings()).enabled;
    await pool.query(`UPDATE mo_whatsapp_settings SET enabled=$1, updated_at=NOW() WHERE id=1`, [want]);
    if (was !== want) await k.audit(u, want ? "whatsapp.switched_on" : "whatsapp.switched_off", "whatsapp", null, { enabled: was }, { enabled: want }, req);
    res.json(await overview());
  }));

  app.post(`${A}/key`, admin(async (req, res, u) => {
    const key = await rotateWhatsAppKey(u.id);
    await k.audit(u, "whatsapp.key_created", "whatsapp", null, null, { ends_with: key.slice(-4) }, req);
    res.status(201).json({ ...(await overview()), new_key: key });
  }));

  app.put(`${A}/console`, admin(async (req, res, u) => {
    const b = (req.body ?? {}) as { url?: unknown; new_secret?: unknown };
    const checked = checkConsoleUrl(b.url);
    if ("error" in checked) return sendError(res, 400, checked.error);
    const { secret } = await saveConsole(checked.url, { newSecret: b.new_secret === true });
    await k.audit(u, "whatsapp.console_saved", "whatsapp", null, null, { url: checked.url, new_secret: !!secret }, req);
    res.json({ ...(await overview()), new_secret: secret });
  }));

  app.delete(`${A}/console`, admin(async (req, res, u) => {
    await disconnectConsole();
    await k.audit(u, "whatsapp.console_removed", "whatsapp", null, null, null, req);
    res.json(await overview());
  }));

  // ── What came in, what went out ───────────────────────────────────────────
  const GROUPS: Record<string, string[]> = {
    sent: ["sent", "delivered", "read"], waiting: ["queued", "sending"], problem: ["failed", "not_sent"] };

  app.get(`${A}/messages`, admin(async (req, res) => {
    const { limit, offset } = page(req);
    const want = GROUPS[String(req.query.show ?? "")] ?? null;
    const { rows } = await pool.query(
      `SELECT m.id, m.event, m.to_name, m.to_phone, m.body, m.status, m.error, m.created_at, m.sent_at, m.delivered_at, m.read_at,
              m.project_id, p.code AS project_code, p.name AS project_name, count(*) OVER ()::int AS total
         FROM mo_whatsapp_outbox m LEFT JOIN mo_projects p ON p.id=m.project_id AND p.deleted_at IS NULL
        WHERE ($1::text[] IS NULL OR m.status = ANY($1)) ORDER BY m.id DESC LIMIT $2 OFFSET $3`, [want, limit, offset]);
    res.json({ total: rows[0]?.total ?? 0, limit, offset, items: rows.map(({ total: _t, ...r }) => ({
      ...r, id: Number(r.id), project_id: r.project_code ? Number(r.project_id) : null })) });
  }));

  app.post(`${A}/messages/:id/resend`, admin(async (req, res, u) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) return sendError(res, 404, "That message could not be found.");
    const r = await resendWhatsApp(id);
    if ("error" in r) return sendError(res, r.status, r.error);
    await k.audit(u, "whatsapp.message_resent", "whatsapp_message", id, null, null, req);
    kickWhatsApp();
    res.json({ ok: true });
  }));

  app.get(`${A}/forms`, admin(async (req, res) => {
    const { limit, offset } = page(req);
    const { rows } = await pool.query(
      `SELECT f.id, f.kind, f.status, f.summary, f.reply, f.code, f.sender_phone, f.created_at, u.full_name AS sender,
              f.project_id, p.code AS project_code, p.name AS project_name, count(*) OVER ()::int AS total
         FROM mo_whatsapp_forms f LEFT JOIN users u ON u.id=f.user_id
         LEFT JOIN mo_projects p ON p.id=f.project_id AND p.deleted_at IS NULL
        ORDER BY f.id DESC LIMIT $1 OFFSET $2`, [limit, offset]);
    res.json({ total: rows[0]?.total ?? 0, limit, offset, items: rows.map(({ total: _t, ...r }) => ({
      ...r, id: Number(r.id), project_id: r.project_code ? Number(r.project_id) : null })) });
  }));

  // ── The crew's numbers ────────────────────────────────────────────────────
  app.get(`${A}/crew`, admin(async (_req, res) => {
    const crew = await crewWithPhones();
    const seen = new Map<string, number>();
    for (const c of crew) if (c.phone) seen.set(c.phone, (seen.get(c.phone) ?? 0) + 1);
    res.json({ items: await Promise.all(crew.map(async (c) => {
      const role = await k.isCoordinator(c) ? "coordinator" : k.moRoleOf(c);
      return { id: c.id, name: c.full_name, role, mobile: c.mobile, usable: !!c.phone, shared: !!c.phone && (seen.get(c.phone) ?? 0) > 1,
               can_send_forms: role === "admin" || role === "team_lead" || role === "coordinator" };
    })) });
  }));

  app.patch(`${A}/crew/:uid`, admin(async (req, res, u) => {
    const uid = String(req.params.uid);
    const crew = await crewWithPhones();
    const who = crew.find((c) => c.id === uid);
    if (!who) return sendError(res, 404, "That person is not an active member of the Media Crew.");
    const raw = String((req.body as { mobile?: unknown } | null)?.mobile ?? "").trim();
    const phone = raw ? waPhone(raw) : null;
    if (raw && !phone) return sendError(res, 400, "Enter a valid mobile number: 10 digits for India, or + and the country code.");
    const other = phone ? crew.find((c) => c.id !== uid && c.phone === phone) : null;
    if (other) return sendError(res, 409, `${other.full_name} already has that number.`);
    const stored = phone ? `+${phone}` : null;
    await pool.query(`UPDATE users SET mobile=$1, updated_at=NOW() WHERE id=$2 AND team='media'`, [stored, uid]);
    await k.audit(u, "crew.mobile_changed", "user", null, { mobile: masked(who.phone) }, { mobile: masked(phone) }, req, uid);
    res.json({ ok: true, mobile: stored });
  }));

  /** One message to one person, to see that the connection works. */
  app.post(`${A}/test`, admin(async (req, res, u) => {
    const uid = String((req.body as { user_id?: unknown } | null)?.user_id ?? u.id);
    const to = (await crewWithPhones()).find((c) => c.id === uid);
    if (!to) return sendError(res, 404, "That person is not an active member of the Media Crew.");
    const first = to.full_name.trim().split(/\s+/)[0];
    const [r] = await queueWhatsApp([{ event: "test", userId: to.id, toName: to.full_name, mobile: to.mobile,
      variables: { name: first }, body: `Hi ${first}, this is a test message from Nerve. WhatsApp is connected.` }]);
    await k.audit(u, "whatsapp.test_sent", "whatsapp", null, null, { to: to.full_name }, req, to.id);
    if (!r.queued) return sendError(res, 409, r.reason ?? "The test message could not be sent.");
    kickWhatsApp();
    res.status(201).json({ ok: true });
  }));
}
