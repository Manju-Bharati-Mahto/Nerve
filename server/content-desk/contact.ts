/**
 * Content Desk — the people outside the desk who tell it about events.
 *
 *  - The lead link is emailed (or messaged) to them; they fill in a form.
 *  - They get an acknowledgement when they do.
 *  - Once the Content Lead has assigned people, they are told who is coming —
 *    and told again if the team, the time or the place changes.
 *
 * Assigning is usually several clicks (a reporter, then a photographer), so
 * the "who is coming" mail waits until the team has been left alone for a few
 * minutes and then goes out once. The wait is kept in cd_leads.contact_due_at,
 * so a restart does not lose it; the shared 5-minute tick picks up anything
 * the timer missed.
 */
import { sendMail } from "../mailer.js";
import { pool } from "../db.js";
import { DeskError, getLead, logActivity, type Lead } from "./db.js";
import { esc, fmtIst } from "./notify.js";
import { contactNotice, istDay, type AssignmentRole } from "./rules.js";

const SETTLE_MINUTES = 3;
const MAX_TRIES = 5;
/** An address nobody verified: the public form must not be a way to flood someone's inbox. */
const ACKS_PER_ADDRESS_PER_DAY = 5;

const ROLE_WORDS: Record<AssignmentRole, string> = { reporter: "Reporter", interviewer: "Interviews", photos: "Photographs" };
const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

function letter(paragraphs: string[], button?: { href: string; label: string }): string {
  return `<div style="font-family:system-ui,Segoe UI,Arial,sans-serif;max-width:560px;color:#1f2937;font-size:14px;line-height:1.55">
  <p style="font-size:12px;color:#6b7280;margin:0 0 12px">Parul University · Content Team</p>
  ${paragraphs.map(p => `<div style="margin:0 0 12px">${p}</div>`).join("\n  ")}
  ${button ? `<p style="margin:18px 0"><a href="${esc(button.href)}" style="display:inline-block;background:#2563eb;color:#ffffff;padding:11px 18px;border-radius:8px;text-decoration:none">${esc(button.label)}</a></p>
  <p style="font-size:12px;color:#6b7280">If the button does not work, open this link: <a href="${esc(button.href)}">${esc(button.href)}</a></p>` : ""}
</div>`;
}

/** The end: just the time when it is the same day. */
const endOf = (starts: string, ends: string) =>
  istDay(starts) === istDay(ends)
    ? new Date(ends).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" })
    : fmtIst(ends);

/** When and where, in the words the contact used. */
const whenWhere = (l: Pick<Lead, "starts_at" | "ends_at" | "venue">): string =>
  `<b>When:</b> ${esc(fmtIst(l.starts_at))}${l.ends_at ? ` to ${esc(endOf(l.starts_at, l.ends_at))}` : ""}${l.venue ? `<br><b>Where:</b> ${esc(l.venue)}` : ""}`;

// ── Sending the form ───────────────────────────────────────────────────────

export interface Sender { name: string; email: string }

/** Emails the form's link to each address. One bad address does not stop the rest. */
export async function emailLeadLink(emails: string[], note: string, link: string, from: Sender): Promise<{ sent: string[]; failed: string[] }> {
  const html = letter([
    "Hello,",
    note.trim()
      ? `<span style="white-space:pre-line">${esc(note.trim())}</span>`
      : "Is something coming up that the Content Team should cover — a session, a placement drive, an MoU, research, an achievement? Please tell us here. It takes about two minutes and needs no login.",
    "Once someone is assigned, we will email you back with who is attending from our team.",
    `${esc(from.name)}<br>Content Team, Parul University<br><a href="mailto:${esc(from.email)}">${esc(from.email)}</a>`,
  ], { href: link, label: "Fill in the event form" });
  const sent: string[] = []; const failed: string[] = [];
  for (const to of emails) {
    try {
      await sendMail({ to, subject: "Tell the Content Team about your event — Parul University", html, replyTo: from.email });
      sent.push(to);
    } catch (e) {
      console.error("[content-desk] lead-link email failed:", e instanceof Error ? e.message : e);
      failed.push(to);
    }
  }
  return { sent, failed };
}

/** "We have it" — after the form is sent in. */
export async function acknowledgeLead(lead: Lead): Promise<void> {
  if (!lead.contact_email) return;
  const { rows } = await pool.query(
    `SELECT COUNT(*)::int AS n FROM cd_leads WHERE contact_email = $1 AND source = 'public_link' AND created_at > NOW() - INTERVAL '1 day'`,
    [lead.contact_email]);
  if (rows[0].n > ACKS_PER_ADDRESS_PER_DAY) return;
  await sendMail({
    to: lead.contact_email,
    subject: oneLine(`We have your event: ${lead.title}`).slice(0, 180),
    html: letter([
      `Dear ${esc(lead.contact_name || "colleague")},`,
      `Thank you — the Content Team has received <b>${esc(lead.title)}</b>.`,
      whenWhere(lead),
      "As soon as someone is assigned, we will email you with who is attending.",
    ]),
  });
}

// ── Who is coming ──────────────────────────────────────────────────────────

/** The team, time or place changed: tell the contact once it has settled. */
export async function contactLater(leadId: string): Promise<void> {
  const { rowCount } = await pool.query(
    `UPDATE cd_leads SET contact_due_at = NOW() + make_interval(mins => $2), contact_tries = 0, contact_error = NULL
      WHERE id = $1 AND contact_email <> ''`, [leadId, SETTLE_MINUTES]);
  if (!rowCount) return;
  setTimeout(() => { runContactSweep().catch(e => console.error("Content Desk contact emails failed:", e)); }, (SETTLE_MINUTES * 60 + 5) * 1000).unref?.();
}

/** Who to write back to: the person who last assigned someone. */
async function planner(leadId: string): Promise<Sender | null> {
  const { rows } = await pool.query(
    `SELECT u.full_name AS name, u.email FROM cd_activity a JOIN users u ON u.id = a.actor_id
      WHERE a.lead_id = $1 AND a.action IN ('assigned', 'unassigned', 'lead_updated') ORDER BY a.at DESC LIMIT 1`, [leadId]);
  return rows[0] ?? null;
}

async function sendTeam(lead: Lead, kind: "team" | "update" | "withdrawn"): Promise<void> {
  const who = await planner(lead.id);
  const reach = who
    ? `For anything about the visit, write to ${esc(who.name)} at <a href="mailto:${esc(who.email)}">${esc(who.email)}</a>.`
    : "";
  const dear = `Dear ${esc(lead.contact_name || "colleague")},`;
  const title = `<b>${esc(lead.title)}</b>`;
  const team = lead.assignments.map(a =>
    `<li><b>${esc(a.user_name)}</b> — ${ROLE_WORDS[a.role] ?? esc(a.role)}${a.slot_start ? `, from ${esc(fmtIst(a.slot_start))}` : ""}</li>`).join("");
  const body = kind === "withdrawn"
    ? [dear, `There is a change of plan for ${title}: the people we named earlier will not be attending. If we assign someone else, we will write to you again.`, reach]
    : [dear,
        kind === "update" ? `There is a change to our visit for ${title}. This is who is coming now:` : `Our team will be at ${title}. This is who is coming:`,
        `<ul style="margin:0;padding-left:20px">${team}</ul>`, whenWhere(lead), reach];
  const subject = kind === "withdrawn" ? `Change of plan: ${lead.title}` : kind === "update" ? `Updated — who is coming: ${lead.title}` : `Who is coming: ${lead.title}`;
  await sendMail({ to: lead.contact_email, subject: oneLine(subject).slice(0, 180), html: letter(body.filter(Boolean)), ...(who ? { replyTo: who.email } : {}) });
}

async function markTold(lead: Lead, kind: "team" | "update" | "withdrawn", key: string, actorId: string | null, claim: string | null): Promise<void> {
  await pool.query(
    `UPDATE cd_leads SET contact_told_key = $2, contact_told_at = NOW(), contact_tries = 0, contact_error = NULL,
            -- Someone was assigned while the mail was going out: their turn still comes.
            contact_due_at = CASE WHEN $3::text IS NULL OR contact_due_at::text = $3 THEN NULL ELSE contact_due_at END
      WHERE id = $1`, [lead.id, key, claim]);
  await logActivity({
    lead_id: lead.id, actor_id: actorId, action: "contact_told",
    detail: { kind, contact: lead.contact_name || lead.contact_email, people: lead.assignments.map(a => a.user_name) },
  });
}

/** Sends the "who is coming" mails whose wait is over. */
export async function runContactSweep(now = new Date()): Promise<number> {
  // Claim first (pushing the due time out), so two sweeps can't both send it.
  const { rows } = await pool.query(
    `UPDATE cd_leads SET contact_due_at = NOW() + INTERVAL '10 minutes'
      WHERE contact_email <> '' AND contact_due_at <= NOW() RETURNING id, contact_due_at::text AS claim`);
  let sent = 0;
  for (const { id, claim } of rows as { id: string; claim: string }[]) {
    const lead = await getLead(id);
    if (!lead) continue;
    const n = contactNotice(lead, now);
    if (n.kind === "none") {
      await pool.query(`UPDATE cd_leads SET contact_due_at = NULL WHERE id = $1 AND contact_due_at::text = $2`, [id, claim]);
      continue;
    }
    try {
      await sendTeam(lead, n.kind);
      await markTold(lead, n.kind, n.key, null, claim);
      sent++;
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      console.error("[content-desk] contact email failed:", why);
      await pool.query(
        `UPDATE cd_leads SET contact_tries = contact_tries + 1, contact_error = $2,
                contact_due_at = CASE WHEN contact_tries + 1 >= $3 THEN NULL ELSE contact_due_at END WHERE id = $1`,
        [id, why.slice(0, 300), MAX_TRIES]);
    }
  }
  return sent;
}

/** "Send it now" from the lead: no waiting, and again if they ask for it again. */
export async function tellContactNow(leadId: string, actorId: string, now = new Date()): Promise<Lead> {
  const lead = await getLead(leadId);
  if (!lead) throw new DeskError("Lead not found.", 404);
  if (!lead.contact_email) throw new DeskError("Add the contact's email to the lead first.");
  if (new Date(lead.starts_at).getTime() <= now.getTime()) throw new DeskError("This has already started, so there is nobody to tell.", 409);
  const n = contactNotice(lead, now);
  const kind = n.kind !== "none" ? n.kind : lead.assignments.length && lead.status !== "dropped" ? "team" : null;
  if (!kind) throw new DeskError("Assign someone first.", 409);
  try { await sendTeam(lead, kind); }
  catch (e) { throw new DeskError(`The email could not be sent: ${e instanceof Error ? e.message.slice(0, 160) : "mail server error"}`, 502); }
  await markTold(lead, kind, n.key, actorId, null);
  return (await getLead(leadId))!;
}
