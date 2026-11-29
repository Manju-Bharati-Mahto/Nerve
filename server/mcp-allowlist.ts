/* ═══════════════════════════════════════════════════════════════════════════
   NERVE MEDIA OPS — MCP: THE ENDPOINT ALLOW-LIST

   A connected application's token is NOT a session. A session can reach every
   route its person can; a token can reach only the routes listed in this file,
   and only with the scope each one names. Everything else answers 403 before
   any handler runs — whoever the person is, Admin included.

   That is what keeps this integration Media Ops only. Branding, Design,
   BrandOps, Outreach, the Knowledge Hub, user administration and settings are
   not "hidden from the tools": they are unreachable with the credential.

   WHAT IS DELIBERATELY ABSENT, and must stay absent:

     /state, GET /projects, /lookups   bulk reads the browser filters itself
     /api/users, /api/bootstrap        the platform-wide people directory
     /settings, /crud/*, /module-defaults, /automation-rules, /audit
     /crew/*, /teams (writes), /equipment/permissions, /equipment/scopes
     /me/password, kiosk, uploads, imports, exports, Drive connections
     every hard delete

   Adding a line here is a security decision. It needs the handler read, its
   own guards understood, and a test.

   This module is PURE — no database, no Express, no configuration — so the
   API gate, the gateway and the tests all read the same list.
   ═══════════════════════════════════════════════════════════════════════════ */
import type { McpScope, McpSwitchableTool } from "./mcp-db.js";

export type McpMethod = "GET" | "POST" | "PATCH" | "PUT" | "DELETE";

export interface McpRouteRule {
  method: McpMethod;
  /** Path beneath /api, with :params — the same shape Express registers. */
  path: string;
  scope: McpScope;
  /**
   * A non-GET that changes nothing (it runs a read). Exempt from the
   * idempotency requirement that every real write carries.
   */
  readOnly?: boolean;
  /**
   * An Admin switch that must be ON for this call. A function when it depends
   * on what is being asked (archiving is one value of a status change).
   */
  switch?: McpSwitchableTool | ((body: Record<string, unknown>) => McpSwitchableTool | null);
  /**
   * The ONLY body fields a token may send on this route. For a handler that
   * accepts more than a connected application may ever say — the Creator
   * review route also takes the points an approval awards. A body carrying
   * anything else is refused at the gate, before the handler runs, and no
   * Admin switch opens it.
   */
  bodyFields?: readonly string[];
  /**
   * For a route where what is ASKED depends on the body, so one scope cannot
   * describe it: every scope this particular request needs. (A request's
   * status travels on its edit route — editing is a write, closing or
   * rejecting is a decision.) `scope` remains the route's ordinary answer,
   * which is what the catalog checks a tool against.
   */
  scopesFor?: (body: Record<string, unknown>) => McpScope[];
  /**
   * What a token gets back INSTEAD of the route's own answer, for a route
   * that answers a browser with a whole row holding more than an application
   * should carry away (a media request: its requester's contact details, in
   * their own columns and in whatever they typed). Applied to a successful
   * JSON answer only; a refusal is passed on as it is.
   */
  answer?: (body: Record<string, unknown>) => unknown;
}

/** The named fields of a row, and nothing else. */
const only = (row: unknown, fields: readonly string[]): Record<string, unknown> => {
  const o = (row && typeof row === "object" && !Array.isArray(row) ? row : {}) as Record<string, unknown>;
  return Object.fromEntries(fields.filter((f) => f in o).map((f) => [f, o[f]]));
};
/* What the request tools read from a write's answer — enough to say what was
   written, and none of what the row holds beside it. */
const requestAck = (b: Record<string, unknown>) => ({ request: only(b.request, ["id", "code", "event_name", "status", "priority"]) });

const R: McpScope = "nerve.media.read";
const W: McpScope = "nerve.media.write";
const D: McpScope = "nerve.media.decide";
const M = "/v1/media";

const rule = (method: McpMethod, path: string, scope: McpScope, extra: Partial<McpRouteRule> = {}): McpRouteRule =>
  ({ method, path, scope, ...extra });

/* Grouped as the product is. Within a group: reads, then writes, then decisions.
   Every rule here is called by at least one tool (server/mcp/tools), and a test
   fails if one is not — an allowance nothing needs is an allowance to remove. */
export const MCP_ROUTE_RULES: readonly McpRouteRule[] = [
  // ── Identity, reference data, the existing read-tool registry ─────────────
  rule("GET", `${M}/mcp/context`, R),
  rule("GET", `${M}/mcp/lookups`, R),
  rule("POST", `${M}/mcp/registry-tools/:name`, R, { readOnly: true }),
  rule("GET", `${M}/notifications`, R),
  rule("POST", `${M}/notifications/read`, W),
  rule("GET", `${M}/mcp/dashboard`, R),

  // ── Projects ──────────────────────────────────────────────────────────────
  rule("GET", `${M}/mcp/projects`, R),
  rule("GET", `${M}/mcp/projects/:id`, R),
  rule("GET", `${M}/projects/:id/activity`, R),
  rule("GET", `${M}/projects/:id/assignments/:uid/impact`, R),
  rule("POST", `${M}/projects`, W),
  rule("PATCH", `${M}/projects/:id`, W),
  rule("POST", `${M}/projects/:id/assignments`, W),
  rule("POST", `${M}/projects/:id/deliverables`, W),
  rule("POST", `${M}/projects/:id/work`, W),
  rule("POST", `${M}/projects/:id/status`, D, {
    switch: (b) => (String(b.status ?? "") === "archived" ? "archive_project" : null),
  }),
  rule("DELETE", `${M}/projects/:id/assignments/:uid`, D, { switch: "remove_project_crew" }),

  // ── Deliverables, versions, review ────────────────────────────────────────
  rule("GET", `${M}/mcp/deliverables`, R),
  rule("GET", `${M}/mcp/deliverables/:id`, R),
  rule("GET", `${M}/members/assignable`, R),
  rule("GET", `${M}/mcp/reviews/pending`, R),
  rule("PATCH", `${M}/deliverables/:id`, W),
  rule("PATCH", `${M}/deliverables/:id/due-date`, W),
  rule("POST", `${M}/deliverables/:id/schedule`, W),
  rule("POST", `${M}/deliverables/:id/assignee`, W),
  rule("POST", `${M}/deliverables/:id/versions`, W),
  rule("POST", `${M}/deliverables/:id/deliver`, W),
  rule("POST", `${M}/deliverables/:id/review`, D),
  rule("POST", `${M}/deliverables/:id/approval`, D),

  // ── People and teams (a redacted directory; never /api/users) ─────────────
  rule("GET", `${M}/mcp/people`, R),
  rule("GET", `${M}/mcp/people/:id`, R),
  rule("GET", `${M}/mcp/teams`, R),
  rule("GET", `${M}/mcp/teams/:id`, R),
  rule("GET", `${M}/mcp/workload`, R),

  // ── Daily reports and the task log ────────────────────────────────────────
  rule("GET", `${M}/mcp/reports/mine`, R),
  rule("GET", `${M}/mcp/reports/queue`, R),
  rule("POST", `${M}/reports/:date/tasks`, W),
  rule("DELETE", `${M}/tasks/:id`, W),
  rule("POST", `${M}/reports/:date/submit`, W),
  rule("POST", `${M}/reports/:id/review`, D),

  // ── Leave ─────────────────────────────────────────────────────────────────
  rule("GET", `${M}/mcp/leave`, R),
  rule("POST", `${M}/leave`, W),
  rule("POST", `${M}/leave/:id/cancel`, W),
  rule("POST", `${M}/leave/:id/decision`, D),

  // ── Equipment ─────────────────────────────────────────────────────────────
  // [equipment:begin]
  /* Reads are the scoped ones in mediaops-mcp-equipment.ts — never GET
     /equipment, /equipment/:id, /equipment/bookings or /equipment/dashboard,
     which carry QR tokens, serials, costs and everybody's schedule. The one
     browser read admitted as it stands is availability: scoped, paged, no
     contact details, and its verdict is the booking constraint's own.
     Absent on purpose: kiosk and PINs, imports, exports, permissions, scopes,
     inventories, inspection policies, verification, maintenance create/edit/
     resolve, editing or retiring an asset, QR and photos, the audit trail. */
  rule("GET", `${M}/mcp/equipment/assets`, R),
  rule("GET", `${M}/mcp/equipment/assets/:ref`, R),
  rule("GET", `${M}/mcp/equipment/bookings`, R),
  rule("GET", `${M}/mcp/equipment/bookings/:id`, R),
  rule("GET", `${M}/mcp/equipment/borrowers/:id`, R),
  rule("GET", `${M}/mcp/equipment/dashboard`, R),
  rule("GET", `${M}/equipment/availability`, R),
  rule("POST", `${M}/equipment/bookings`, W),
  rule("POST", `${M}/equipment/bookings/:id/cancel`, W),
  /* Both custody routes also take a kiosk session token (which names somebody
     else as the borrower) and a `recorded_via` that would let the ledger say
     "kiosk". Neither is an application's to send, so the body is held to what
     the tools send. */
  rule("POST", `${M}/equipment/:id/checkout`, D, { bodyFields: ["expected_return_at", "holder_id", "booking_id"] }),
  rule("POST", `${M}/equipment/:id/checkin`, D, { bodyFields: ["condition_noted"] }),
  rule("POST", `${M}/equipment/:id/damage`, D),
  // [equipment:end]

  // ── Request intake and dispatch (Operations Coordinator) ──────────────────
  // [requests:begin]
  /* Reads are the three scoped ones in mediaops-mcp-requests.ts — the browser
     takes requests and the queue from /state, which a token never reaches.
     A request's status travels on its edit route, so that one line carries
     both and its scope follows what is asked (scopesFor): an edit needs
     "write", a status needs "decide", a body with both needs both.
     Conversion routes to a TEAM; the route's fallback of naming a lead
     directly (lead_user_id) is not an application's to use (bodyFields).
     The request and follow-up rows these writes answer a browser with hold
     the requester's contact details — in their own columns, in attachments
     and in whatever the requester typed. A token gets the acknowledgement the
     tools read instead (answer), on top of the gate withholding contact
     fields from every answer (WITHHELD_FIELD_RE, below).
     Absent on purpose: /request-links (the public portal's doors),
     /requests/:id/lead (names an individual), /deliverables/:id/link-copied,
     the meetings, vendor-activity and follow-up logs, every /v1/public route. */
  rule("GET", `${M}/mcp/requests`, R),
  rule("GET", `${M}/mcp/requests/:id`, R),
  rule("GET", `${M}/mcp/dispatch/queue`, R),
  rule("POST", `${M}/requests`, W, { answer: requestAck }),
  rule("PATCH", `${M}/requests/:id`, W, {
    answer: requestAck,
    scopesFor: (b) => {
      const status = b.status !== undefined;                    // the handler's own test
      const edits = Object.keys(b).some((key) => key !== "status");
      return [...(edits || !status ? [W] : []), ...(status ? [D] : [])];
    },
  }),
  rule("POST", `${M}/requests/:id/clarify`, W, {
    answer: (b) => ({ request_status: b.request_status, followup: only(b.followup, ["id", "subject", "status", "reminder_date"]) }),
  }),
  rule("POST", `${M}/requests/:id/convert`, D, { bodyFields: ["project_type_id", "team_id", "start_date", "end_date"] }),
  rule("POST", `${M}/deliverables/:id/dispatch`, D),
  rule("POST", `${M}/deliverables/:id/archive`, D),
  // [requests:end]

  // ── SMC ───────────────────────────────────────────────────────────────────
  // [smc:begin]
  /* Reads are the scoped ones in mediaops-mcp-smc.ts — never GET /smc/members
     or /smc/my-day, which carry email addresses and phone numbers, nor
     /smc/assignments and /smc/assignable-events, which are a page's payload.
     The two browser reads admitted as they stand, overview and performance,
     return counts and names only.
     Absent on purpose: member create/edit/deactivate, /smc/members/:id/history,
     /smc/events/:id/level, /smc/assignments/:id/escalate (it raises the
     event's level as it goes), /smc/activity and /smc/institutes. */
  rule("GET", `${M}/mcp/smc/my-day`, R),
  rule("GET", `${M}/mcp/smc/assignments`, R),
  rule("GET", `${M}/mcp/smc/assignments/:id`, R),
  rule("GET", `${M}/mcp/smc/members`, R),
  rule("GET", `${M}/mcp/smc/events`, R),
  rule("GET", `${M}/smc/overview`, R),
  rule("GET", `${M}/smc/performance`, R),
  rule("POST", `${M}/smc/assignments`, W),
  rule("POST", `${M}/smc/assignments/:id/accept`, W),
  rule("POST", `${M}/smc/assignments/:id/start`, W),
  rule("POST", `${M}/smc/assignments/:id/submit`, W),
  rule("POST", `${M}/smc/assignments/:id/review`, D),
  rule("POST", `${M}/smc/assignments/:id/reassign`, D),
  rule("POST", `${M}/smc/assignments/:id/cancel`, D),
  // [smc:end]

  // ── Creator Network (beyond the registry read tools) ──────────────────────
  // [creator:begin]
  /* Only what a reviewer needs to act: the queue of submissions awaiting a
     verdict (scoped, in mediaops-mcp-creator.ts — never GET
     /creator/submissions) and the verdict itself.
     The review route also lets a reviewer SET the points an approval awards
     (body.points). Points are never a connected application's to set, so a
     review may carry an outcome and its comment and NOTHING else (bodyFields):
     any other field is refused at the gate before the handler runs, and there
     is no switch that admits it. Approval still awards what the opportunity's
     own rule says — Nerve's doing, as in the browser, not the caller's.
     Absent on purpose, permanently: points, the ledger, payouts, finance,
     cycles, rules, payout rules, achievements, competitions, automations,
     integrations, creators, teams, events, opportunities, assignments, and
     the creator AI endpoints. Money and points are read-only to an assistant. */
  rule("GET", `${M}/mcp/creator/submissions`, R),
  rule("GET", `${M}/mcp/creator/submissions/:id`, R),
  rule("POST", `${M}/creator/submissions/:id/review`, D, { bodyFields: ["outcome", "comment"] }),
  // [creator:end]
];

// ── Matching ────────────────────────────────────────────────────────────────

interface Compiled { rule: McpRouteRule; re: RegExp }

/* Express's default router is case-insensitive and tolerant of one trailing
   slash; the matcher has to agree with it exactly, or a path the gate refuses
   could still be one Express would have routed (harmless) — and, worse, the
   other way round. A :param is one path segment, never empty. */
function compile(r: McpRouteRule): Compiled {
  const body = r.path.split("/").map((seg) =>
    seg.startsWith(":") ? "[^/]+" : seg.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("/");
  return { rule: r, re: new RegExp(`^${body}/?$`, "i") };
}
const COMPILED: readonly Compiled[] = MCP_ROUTE_RULES.map(compile);

/**
 * Is this path one a token must never be matched against at all?
 *
 * Encoded separators and dot segments are how one route is made to look like
 * another to a prefix check. Nothing a tool sends ever contains them, so they
 * are refused outright rather than reasoned about.
 */
export function isSuspiciousPath(path: string): boolean {
  return /%2f|%5c|%2e|\\|\/\/|\/\.\.?(\/|$)|\0/i.test(path) || path.length > 512;
}

/**
 * The rule that admits this request, or null.
 * `path` is the path beneath /api — what Express puts in req.path for a
 * middleware mounted at /api — without a query string.
 */
export function matchMcpRoute(method: string, path: string): McpRouteRule | null {
  if (isSuspiciousPath(path)) return null;
  const m = method.toUpperCase();
  for (const c of COMPILED) if (c.rule.method === m && c.re.test(path)) return c.rule;
  return null;
}

/** The Admin switch this request needs, if any. */
export function switchFor(r: McpRouteRule, body: unknown): McpSwitchableTool | null {
  if (!r.switch) return null;
  if (typeof r.switch === "string") return r.switch;
  return r.switch((body && typeof body === "object" ? body : {}) as Record<string, unknown>);
}

/**
 * Does this body stay within what the rule lets a token send?
 * A rule without `bodyFields` leaves the body to its handler. One with it
 * admits a plain object holding those fields and no others — an array, or
 * anything that is not an object, is not "a verdict and its comment".
 */
export function bodyAllowed(r: McpRouteRule, body: unknown): boolean {
  if (!r.bodyFields) return true;
  if (body == null) return true;                         // nothing sent: the handler's to refuse
  if (typeof body !== "object" || Array.isArray(body)) return false;
  return Object.keys(body).every((key) => r.bodyFields!.includes(key));
}

/** Every scope this particular request needs: the rule's own, unless its body decides. */
export function scopesNeeded(r: McpRouteRule, body: unknown): McpScope[] {
  if (!r.scopesFor) return [r.scope];
  return r.scopesFor((body && typeof body === "object" && !Array.isArray(body) ? body : {}) as Record<string, unknown>);
}

// ── What a token never gets back ────────────────────────────────────────────
/* The routes on this list were written for the browser, and some answer with
   a whole row — a media request carries its requester's email address, phone
   number and IP address. The tools shape what a MODEL reads, but a token can
   be used without the gateway, so "no contact details through a connected
   application" is kept at the gate, for every route here and every route
   added later: a field NAMED for a contact detail, a network address or a
   credential is dropped from a JSON answer before it is sent or remembered.

   By name, never by guessing at values: `contact` itself, and any name one of
   whose words is listed — contact_email, requester_email, submitted_ip,
   password_hash, kiosk_pin_hash. (`last_contact_at` is a time, and stays.) */
const WITHHELD_FIELD_RE = /^contact$|(^|_)(email|phone|mobile|ip|password|pin|hash)(_|$)/i;

export const isWithheldField = (name: string): boolean => WITHHELD_FIELD_RE.test(name);

/** A copy of a JSON answer without the withheld fields, at any depth. */
export function withoutWithheldFields(value: unknown, depth = 0): unknown {
  if (value === null || typeof value !== "object") return value;
  // A Date, or anything else that serialises itself, is a value and not a record to walk.
  if (typeof (value as { toJSON?: unknown }).toJSON === "function") return value;
  // Deeper than any answer Nerve gives: dropped rather than passed through unread.
  if (depth > 32) return undefined;
  if (Array.isArray(value)) return value.map((v) => withoutWithheldFields(v, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [key, v] of Object.entries(value as Record<string, unknown>))
    if (!isWithheldField(key)) out[key] = withoutWithheldFields(v, depth + 1);
  return out;
}

/**
 * What a token is sent for this answer: the rule's own projection of a
 * success, where it has one, and never a withheld field either way.
 */
export function answerForToken(r: McpRouteRule, status: number, body: unknown): unknown {
  const ok = status >= 200 && status < 300;
  const shaped = ok && r.answer && body && typeof body === "object" && !Array.isArray(body)
    ? r.answer(body as Record<string, unknown>) : body;
  return withoutWithheldFields(shaped);
}

/** Does a write under this rule have to carry an idempotency key? */
export const ruleMutates = (r: McpRouteRule) => r.method !== "GET" && !r.readOnly;

/** `"POST /v1/media/projects/:id/status"` — the form tools declare their calls in. */
export const ruleKey = (r: Pick<McpRouteRule, "method" | "path">) => `${r.method} ${r.path}`;

export function findRuleByKey(key: string): McpRouteRule | null {
  return MCP_ROUTE_RULES.find((r) => ruleKey(r) === key) ?? null;
}
