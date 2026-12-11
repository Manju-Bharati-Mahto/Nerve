/* ═══════════════════════════════════════════════════════════════════════════
   NERVE MEDIA OPS — WHATSAPP: MESSAGES ON THEIR WAY OUT

   Nerve does not talk to WhatsApp. It asks the console to send, by POSTing
   each message to the address an Admin gave. Every message is a row first, so
   the Admin page can show what was asked for, what happened, and why not.

     queued → sending → sent → delivered → read        (the last two come back
                     ↘ queued again (retry) ↘ failed    from the console)
     not_sent                                           nobody to send it to

   A message that cannot go now (no number, console not connected, switched
   off) is `not_sent` and STAYS there until an Admin sends it again. It is
   never saved up: connecting the console must not release a week of stale
   "you are deputed tomorrow" messages at once.
   ═══════════════════════════════════════════════════════════════════════════ */
import { createHmac, randomUUID } from "node:crypto";
import { pool } from "./db.js";
import { consoleSecret, getWhatsAppSettings, waPhone, type WhatsAppSettings } from "./mediaops-whatsapp-db.js";

export const WHATSAPP_EVENTS = ["work_assigned", "project_to_lead", "work_moved", "dates_changed", "test"] as const;
export type WhatsAppEvent = (typeof WHATSAPP_EVENTS)[number];

/* Each message's template values, in the order a template numbers them ({{1}},
   {{2}} …). The order is a contract with the console: add at the END only. */
export const TEMPLATE_ORDER: Record<WhatsAppEvent, readonly string[]> = {
  work_assigned:   ["name", "assigned_by", "project", "when", "venue", "work"],
  project_to_lead: ["name", "assigned_by", "project", "when", "venue", "work"],
  work_moved:      ["name", "work", "project", "new_person"],
  dates_changed:   ["name", "changed_by", "project", "when", "venue"],
  test:            ["name"],
};

export interface OutgoingMessage {
  event: WhatsAppEvent;
  userId: string;
  toName: string;
  mobile: string | null;
  /** Values for the WhatsApp template, by name (TEMPLATE_ORDER says in what order). */
  variables: Record<string, string>;
  /** The message in words: what the Admin page shows, and what a plain-text send uses. */
  body: string;
  formId?: number | null;
  projectId?: number | null;
}

/* A WhatsApp template refuses a value that is empty, or holds a line break, a
   tab or a long run of spaces. Every value is made safe here, once. */
export const templateValue = (v: unknown, max = 300): string => {
  const s = String(v ?? "").replace(/\s+/g, " ").trim();
  return !s ? "-" : s.length > max ? `${s.slice(0, max - 1)}…` : s;
};

const RETRY_MINUTES = [1, 5, 15, 60];            // then it has failed
const MAX_ATTEMPTS = RETRY_MINUTES.length + 1;
const TIMEOUT_MS = 10_000;
const STALE_SENDING = "2 minutes";

const unreachable = (s: WhatsAppSettings): string | null =>
  !s.enabled ? "WhatsApp is switched off in Nerve."
  : !s.console_url ? "The WhatsApp console is not connected yet."
  : !consoleSecret(s) ? "The console's signing secret can no longer be read. Save its address again."
  : null;

/** Write the messages down. Returns each one with whether it can go. */
export async function queueWhatsApp(list: OutgoingMessage[]): Promise<Array<{ name: string; queued: boolean; reason: string | null }>> {
  if (!list.length) return [];
  const blocked = unreachable(await getWhatsAppSettings());
  const out: Array<{ name: string; queued: boolean; reason: string | null }> = [];
  for (const m of list) {
    const phone = waPhone(m.mobile);
    const reason = !phone ? "No WhatsApp number in Nerve." : blocked;
    await pool.query(
      `INSERT INTO mo_whatsapp_outbox (public_id, form_id, project_id, event, user_id, to_name, to_phone, variables, body, status, error)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [randomUUID(), m.formId ?? null, m.projectId ?? null, m.event, m.userId, m.toName, phone,
       JSON.stringify(Object.fromEntries(Object.entries(m.variables).map(([k, v]) => [k, templateValue(v)]))),
       m.body, reason ? "not_sent" : "queued", reason]);
    out.push({ name: m.toName, queued: !reason, reason });
  }
  return out;
}

/** Ask for one message to go again. The person's number is read afresh: adding it is the usual reason. */
export async function resendWhatsApp(id: number): Promise<{ ok: true } | { error: string; status: number }> {
  const m = (await pool.query(
    `SELECT m.id, m.status, u.mobile, COALESCE(u.status,'active') AS user_status, u.id AS uid
       FROM mo_whatsapp_outbox m LEFT JOIN users u ON u.id=m.user_id WHERE m.id=$1`, [id])).rows[0];
  if (!m) return { status: 404, error: "That message could not be found." };
  if (!["not_sent", "failed"].includes(m.status)) return { status: 409, error: "That message has already been sent." };
  if (!m.uid || m.user_status !== "active") return { status: 409, error: "That person is no longer in Nerve." };
  const phone = waPhone(m.mobile);
  if (!phone) return { status: 409, error: "That person has no WhatsApp number in Nerve. Add it under Crew numbers first." };
  const blocked = unreachable(await getWhatsAppSettings());
  if (blocked) return { status: 409, error: blocked };
  /* The status is in the WHERE so two clicks send it once. A NEW public id,
     because the console sends each id once: under the old one it would take
     this for a repeat of the message that failed, and send nothing. */
  const r = await pool.query(
    `UPDATE mo_whatsapp_outbox SET status='queued', error=NULL, attempts=0, next_attempt_at=NOW(), to_phone=$2, public_id=$3, updated_at=NOW()
      WHERE id=$1 AND status IN ('not_sent','failed')`, [id, phone, randomUUID()]);
  return r.rowCount ? { ok: true } : { status: 409, error: "That message has already been sent." };
}

/** What the console is asked to send. Public contract: docs/WHATSAPP_API.md. */
export function consolePayload(m: Record<string, unknown>) {
  const variables = (m.variables ?? {}) as Record<string, string>;
  return {
    message_id: String(m.public_id),
    event: String(m.event),
    template: `nerve_${m.event}`,
    to: String(m.to_phone),
    to_name: String(m.to_name),
    variables,
    parameters: (TEMPLATE_ORDER[m.event as WhatsAppEvent] ?? []).map((k) => variables[k] ?? "-"),
    text: String(m.body),
    created_at: new Date(m.created_at as string).toISOString(),
  };
}

export const signConsolePayload = (secret: string, timestamp: string, raw: string) =>
  `sha256=${createHmac("sha256", secret).update(`${timestamp}.${raw}`).digest("hex")}`;

type Outcome = { ok: true; providerId: string | null } | { ok: false; error: string; final: boolean };

async function post(s: WhatsAppSettings, m: Record<string, unknown>): Promise<Outcome> {
  const raw = JSON.stringify(consolePayload(m));
  const timestamp = String(Math.floor(Date.now() / 1000));
  try {
    const r = await fetch(s.console_url as string, {
      method: "POST", redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { "content-type": "application/json", "user-agent": "Nerve-MediaOps", "x-nerve-timestamp": timestamp,
                 "x-nerve-signature": signConsolePayload(consoleSecret(s) as string, timestamp, raw) },
      body: raw,
    });
    if (r.status >= 200 && r.status < 300) {
      const b = await r.json().catch(() => null) as { whatsapp_message_id?: unknown } | null;
      return { ok: true, providerId: b?.whatsapp_message_id ? String(b.whatsapp_message_id).slice(0, 200) : null };
    }
    await r.body?.cancel().catch(() => {});
    // The console read it and will not send it; asking again gets the same answer.
    return { ok: false, final: [400, 410, 422].includes(r.status), error: `The console answered ${r.status}.` };
  } catch (e) {
    return { ok: false, final: false,
      error: (e as Error).name === "TimeoutError" ? "The console did not answer in time." : "The console could not be reached." };
  }
}

async function deliver(m: Record<string, unknown>): Promise<void> {
  const s = await getWhatsAppSettings();
  const blocked = unreachable(s);
  /* Every UPDATE below holds status='sending': the console may report
     "delivered" before its answer to us has arrived, and that stands. */
  if (blocked) {
    await pool.query(`UPDATE mo_whatsapp_outbox SET status='not_sent', error=$2, updated_at=NOW()
                       WHERE id=$1 AND status='sending'`, [m.id, blocked]);
    return;
  }
  const r = await post(s, m);
  if (r.ok) {
    await pool.query(
      `UPDATE mo_whatsapp_outbox SET status=CASE WHEN status='sending' THEN 'sent' ELSE status END, error=NULL,
              sent_at=COALESCE(sent_at,NOW()), provider_id=COALESCE($2,provider_id), updated_at=NOW()
        WHERE id=$1 AND status IN ('sending','delivered','read')`, [m.id, r.providerId]);
    await pool.query(`UPDATE mo_whatsapp_settings SET last_sent_at=NOW(), last_error=NULL, last_error_at=NULL WHERE id=1`);
    return;
  }
  const attempts = Number(m.attempts);
  const over = r.final || attempts >= MAX_ATTEMPTS;
  await pool.query(
    `UPDATE mo_whatsapp_outbox SET status=$2, error=$3, updated_at=NOW(),
            next_attempt_at=NOW() + ($4::int * INTERVAL '1 minute') WHERE id=$1 AND status='sending'`,
    [m.id, over ? "failed" : "queued", r.error, over ? 0 : RETRY_MINUTES[attempts - 1]]);
  await pool.query(`UPDATE mo_whatsapp_settings SET last_error=$1, last_error_at=NOW() WHERE id=1`, [r.error]);
}

/** Send everything that is due. Safe to run from several places at once: each row is claimed. */
export async function deliverWhatsApp(limit = 25): Promise<number> {
  const { rows } = await pool.query(
    `UPDATE mo_whatsapp_outbox SET status='sending', attempts=attempts+1, updated_at=NOW()
      WHERE id IN (SELECT id FROM mo_whatsapp_outbox
                    WHERE (status='queued' AND next_attempt_at <= NOW())
                       OR (status='sending' AND updated_at < NOW() - INTERVAL '${STALE_SENDING}')
                    ORDER BY id LIMIT $1 FOR UPDATE SKIP LOCKED)
      RETURNING *`, [limit]);
  rows.sort((a, b) => Number(a.id) - Number(b.id));
  for (const m of rows) await deliver(m);
  return rows.length;
}

/** Send now, without making anyone wait for it. */
export function kickWhatsApp(): void {
  void deliverWhatsApp().catch((e) => console.error("WhatsApp delivery failed:", e));
}

/** A message goes the moment it is written; this is for the ones the console could not take then. */
export function startWhatsAppDelivery(): void {
  setInterval(kickWhatsApp, 30_000).unref();
}

/** The console says what became of a message. Only ever forwards: a late "sent" never undoes "read". */
export async function recordWhatsAppStatus(publicId: string, status: string, error: string | null): Promise<"ok" | "unknown"> {
  const found = (await pool.query(`SELECT 1 FROM mo_whatsapp_outbox WHERE public_id=$1`, [publicId])).rows[0];
  if (!found) return "unknown";
  if (status === "failed")
    await pool.query(
      `UPDATE mo_whatsapp_outbox SET status='failed', error=$2, updated_at=NOW()
        WHERE public_id=$1 AND status IN ('sending','sent')`, [publicId, error || "WhatsApp could not deliver it."]);
  else if (status === "delivered")
    await pool.query(
      `UPDATE mo_whatsapp_outbox SET status='delivered', error=NULL, delivered_at=NOW(), updated_at=NOW()
        WHERE public_id=$1 AND status IN ('sending','sent')`, [publicId]);
  else if (status === "read")
    await pool.query(
      `UPDATE mo_whatsapp_outbox SET status='read', error=NULL, read_at=NOW(), delivered_at=COALESCE(delivered_at,NOW()), updated_at=NOW()
        WHERE public_id=$1 AND status IN ('sending','sent','delivered')`, [publicId]);
  return "ok";
}
