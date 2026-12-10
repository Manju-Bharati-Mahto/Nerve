/**
 * Content Desk — telling the next person to act. In-app (cd_notifications)
 * always; email for what needs action (an assignment, a send-back, a deadline,
 * the managers' digest). Email failures are logged, never thrown: a dead SMTP
 * server must not stop a report from being submitted.
 */
import { config } from "../config.js";
import { sendMail } from "../mailer.js";
import { pool } from "../db.js";
import { addNotification, listDeskManagers, reportsNearDeadline } from "./db.js";
import { istDay, reminderDue, type DeskPermission } from "./rules.js";

const base = () => config.appBaseUrl.replace(/\/+$/, "");
export const deskLink = (path: string) => `${base()}${path}`;

export const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

export function fmtIst(d: string | Date): string {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true,
  }).format(new Date(d));
}

function emailHtml(title: string, body: string, link: string): string {
  return `<div style="font-family:system-ui,Segoe UI,Arial,sans-serif;max-width:560px;color:#1f2937">
  <p style="font-size:12px;color:#6b7280;margin:0 0 8px">Nerve · Content Desk</p>
  <h2 style="font-size:18px;margin:0 0 12px">${esc(title)}</h2>
  <p style="font-size:14px;line-height:1.5;white-space:pre-line">${esc(body)}</p>
  <p><a href="${esc(link)}" style="display:inline-block;background:#2563eb;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none;font-size:14px">Open in Nerve</a></p>
</div>`;
}

export interface Notice {
  user_id: string; email?: string | null; kind: string; title: string; body: string; path: string;
  dedupe_key?: string | null; mail?: boolean;
}

/** Records the notice and, when asked, emails it — once per dedupe key. */
export async function notify(n: Notice): Promise<void> {
  const fresh = await addNotification({
    user_id: n.user_id, kind: n.kind, title: n.title, body: n.body, link: n.path, dedupe_key: n.dedupe_key ?? null,
  });
  if (!fresh || !n.mail || !n.email) return;
  sendMail({ to: n.email, subject: `${n.title} — Content Desk`, html: emailHtml(n.title, n.body, deskLink(n.path)) })
    .catch(err => console.error("[content-desk] email failed:", err instanceof Error ? err.message : err));
}

/** Tells the Content Admins, and the Team Leads who hold `permission`. */
export async function notifyManagers(n: Omit<Notice, "user_id" | "email">, exceptUserId?: string, permission?: DeskPermission): Promise<void> {
  for (const m of await listDeskManagers(permission)) {
    if (m.id === exceptUserId) continue;
    await notify({ ...n, user_id: m.id, email: m.email, dedupe_key: n.dedupe_key ? `${n.dedupe_key}:${m.id}` : null });
  }
}

export async function emailOf(userId: string): Promise<string | null> {
  return (await pool.query(`SELECT email FROM users WHERE id = $1`, [userId])).rows[0]?.email ?? null;
}

const REMINDER_TEXT = {
  due_24h: (t: string, due: string) => [`Report due within a day: ${t}`, `Your report for “${t}” is due ${due}.`],
  due_6h: (t: string, due: string) => [`Report due in 6 hours: ${t}`, `Your report for “${t}” is due ${due}. Submit what you have — the reviewer can help finish it.`],
  overdue: (t: string, due: string) => [`Report overdue: ${t}`, `Your report for “${t}” was due ${due}. Please submit it now.`],
} as const;

/**
 * The reminder sweep (every 15 min). Each reminder kind goes once per report;
 * a send-back resets nothing here because the dedupe key carries the due time.
 */
export async function runDeadlineSweep(now = new Date()): Promise<number> {
  let sent = 0;
  const due = await reportsNearDeadline(24);
  const escalate: typeof due = [];
  for (const r of due) {
    const kind = reminderDue(r.due_at, now);
    if (!kind) continue;
    const stamp = new Date(r.due_at).toISOString();
    if (kind === "overdue_escalate") { escalate.push(r); continue; }
    const [title, body] = REMINDER_TEXT[kind](r.lead_title, fmtIst(r.due_at));
    await notify({
      user_id: r.author_id, email: r.author_email, kind, title, body, path: `/content/desk/my-work?report=${r.id}`,
      dedupe_key: `${kind}:${r.id}:${stamp}`, mail: true,
    });
    sent++;
  }
  for (const r of escalate) {
    // The reporter keeps hearing it once; the managers hear it once.
    await notify({
      user_id: r.author_id, email: r.author_email, kind: "overdue",
      ...(([title, body]) => ({ title, body }))(REMINDER_TEXT.overdue(r.lead_title, fmtIst(r.due_at))),
      path: `/content/desk/my-work?report=${r.id}`,
      dedupe_key: `overdue:${r.id}:${new Date(r.due_at).toISOString()}`, mail: true,
    });
    await notifyManagers({
      kind: "overdue_escalate",
      title: `A day overdue: ${r.author_name} — ${r.lead_title}`,
      body: `${r.author_name}'s report for “${r.lead_title}” was due ${fmtIst(r.due_at)} and still isn't in.`,
      path: `/content/desk`, dedupe_key: `escalate:${r.id}:${new Date(r.due_at).toISOString()}`, mail: true,
    }, undefined, "board");
    sent++;
  }
  return sent;
}

/** 9:00 IST, once a day: what the managers need to chase. */
export async function runDailyDigest(now = new Date()): Promise<boolean> {
  const hourIst = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", hour12: false }).format(now));
  if (hourIst < 9) return false;
  const day = istDay(now);
  const counts = (await pool.query(`
    SELECT
      COUNT(*) FILTER (WHERE r.status IN ('draft','changes_requested') AND r.due_at < NOW())::int AS overdue,
      COUNT(*) FILTER (WHERE r.status IN ('draft','changes_requested') AND r.due_at >= NOW() AND r.due_at < NOW() + interval '24 hours')::int AS due_today,
      COUNT(*) FILTER (WHERE r.status IN ('submitted','in_review'))::int AS to_review,
      COUNT(*) FILTER (WHERE r.status = 'approved')::int AS to_send
    FROM cd_reports r JOIN cd_leads l ON l.id = r.lead_id WHERE l.status <> 'dropped'`)).rows[0];
  const sessions = Number((await pool.query(`
    SELECT COUNT(*)::int AS n FROM cd_leads
     WHERE status <> 'dropped' AND to_char(starts_at AT TIME ZONE 'Asia/Kolkata','YYYY-MM-DD') = $1`, [day])).rows[0].n);
  const unassigned = Number((await pool.query(`
    SELECT COUNT(*)::int AS n FROM cd_leads l
     WHERE l.status = 'new' AND l.starts_at > NOW() - interval '1 day'`)).rows[0].n);
  if (!counts.overdue && !counts.due_today && !counts.to_review && !counts.to_send && !sessions && !unassigned) return false;
  const lines = [
    `${sessions} session(s) today`,
    `${unassigned} lead(s) nobody is assigned to`,
    `${counts.due_today} report(s) due in the next 24 hours`,
    `${counts.overdue} report(s) overdue`,
    `${counts.to_review} report(s) waiting for review`,
    `${counts.to_send} approved report(s) not yet in the tracker`,
  ];
  await notifyManagers({
    kind: "digest", title: `Content Desk — ${day}`, body: lines.join("\n"), path: "/content/desk",
    dedupe_key: `digest:${day}`, mail: true,
  }, undefined, "board");
  return true;
}
