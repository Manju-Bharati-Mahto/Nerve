// @vitest-environment node
/* The allow-list is the wall around what a token can reach. These tests pin
   how it matches, and prove — by name — that the surfaces which must stay
   outside it are outside it. Pure: no database, no server. */
import { describe, expect, it } from "vitest";
import {
  MCP_ROUTE_RULES, answerForToken, bodyAllowed, findRuleByKey, isSuspiciousPath, isWithheldField, matchMcpRoute,
  ruleKey, ruleMutates, scopesNeeded, switchFor, withoutWithheldFields,
} from "./mcp-allowlist.js";

describe("MCP allow-list — matching", () => {
  it("matches a listed route, with its params, and only for its method", () => {
    expect(matchMcpRoute("GET", "/v1/media/mcp/projects/42")?.path).toBe("/v1/media/mcp/projects/:id");
    expect(matchMcpRoute("POST", "/v1/media/projects/42/status")?.scope).toBe("nerve.media.decide");
    expect(matchMcpRoute("DELETE", "/v1/media/mcp/projects/42")).toBeNull();
    expect(matchMcpRoute("PUT", "/v1/media/projects/42/status")).toBeNull();
  });

  it("agrees with Express about case and one trailing slash", () => {
    expect(matchMcpRoute("get", "/V1/Media/MCP/Lookups")).not.toBeNull();
    expect(matchMcpRoute("GET", "/v1/media/mcp/lookups/")).not.toBeNull();
    expect(matchMcpRoute("GET", "/v1/media/mcp/lookups//")).toBeNull();
  });

  it("a :param is exactly one non-empty segment", () => {
    expect(matchMcpRoute("GET", "/v1/media/mcp/projects/")).toBe(matchMcpRoute("GET", "/v1/media/mcp/projects"));
    expect(matchMcpRoute("GET", "/v1/media/mcp/projects/1/2")).toBeNull();
    expect(matchMcpRoute("POST", "/v1/media/projects//status")).toBeNull();
  });

  it("refuses encoded separators and dot segments outright", () => {
    for (const p of ["/v1/media/mcp/projects/..%2f..%2fsettings", "/v1/media/mcp/projects/%2e%2e/crew",
                     "/v1/media/mcp/../settings", "/v1/media/mcp/projects/1/..", "/v1/media/mcp\\projects",
                     "/v1/media/mcp/projects/%5c", "/v1/media/mcp/./lookups", `/v1/media/mcp/projects/${"9".repeat(600)}`]) {
      expect(isSuspiciousPath(p), p).toBe(true);
      expect(matchMcpRoute("GET", p), p).toBeNull();
    }
  });

  it("has no duplicate rules and every rule is addressable by its key", () => {
    const keys = MCP_ROUTE_RULES.map(ruleKey);
    expect(new Set(keys).size).toBe(keys.length);
    for (const r of MCP_ROUTE_RULES) expect(findRuleByKey(ruleKey(r))).toBe(r);
  });

  it("every rule lives under /v1/media — nothing outside Media Ops is reachable", () => {
    for (const r of MCP_ROUTE_RULES) expect(r.path.startsWith("/v1/media/"), r.path).toBe(true);
  });

  it("a GET never needs more than the read scope, and a write never passes on it", () => {
    for (const r of MCP_ROUTE_RULES) {
      if (r.method === "GET") expect(r.scope, ruleKey(r)).toBe("nerve.media.read");
      if (ruleMutates(r)) expect(r.scope, ruleKey(r)).not.toBe("nerve.media.read");
    }
  });
});

describe("MCP allow-list — what must stay outside it", () => {
  /* Each of these is a real route in Nerve. None may be matched by any rule,
     for any method. If one of these assertions fails, a line was added to the
     allow-list that opens an administrative, bulk, credential or
     other-department surface to a connected application. */
  const FORBIDDEN: Array<[string, string]> = [
    // bulk / unscoped reads the browser filters itself
    ["GET", "/v1/media/state"], ["GET", "/v1/media/projects"], ["GET", "/v1/media/lookups"],
    ["GET", "/v1/media/projects/1"], ["GET", "/v1/media/creator/state"], ["GET", "/v1/media/activity/recent"],
    // platform directory and core
    ["GET", "/users"], ["GET", "/bootstrap"], ["GET", "/entries"], ["POST", "/entries"], ["DELETE", "/entries/1"],
    ["GET", "/settings"], ["PATCH", "/settings"], ["PUT", "/users/x/capabilities"], ["POST", "/users"], ["DELETE", "/users/x"],
    // media ops administration
    ["GET", "/v1/media/settings"], ["PATCH", "/v1/media/settings"], ["GET", "/v1/media/audit"],
    ["GET", "/v1/media/module-defaults"], ["PUT", "/v1/media/module-defaults/employee"],
    ["PATCH", "/v1/media/automation-rules/1"], ["POST", "/v1/media/crew"], ["PATCH", "/v1/media/crew/x"],
    ["DELETE", "/v1/media/crew/x"], ["POST", "/v1/media/crew/x/role"], ["POST", "/v1/media/crew/x/modules"],
    ["POST", "/v1/media/crew/x/duties"], ["POST", "/v1/media/teams"], ["PATCH", "/v1/media/teams/1"],
    ["DELETE", "/v1/media/teams/1"], ["POST", "/v1/media/me/password"], ["POST", "/v1/media/me/profile"],
    ["GET", "/v1/media/crud/projects"], ["POST", "/v1/media/crud/projects/bulk"],
    // deletion and the unguarded comment route
    ["DELETE", "/v1/media/projects/1"], ["DELETE", "/v1/media/shoots/1"], ["POST", "/v1/media/comments"],
    ["GET", "/v1/media/deliverables/1/assignees"], ["GET", "/v1/media/deliverables/1/assignable"],
    // equipment administration, kiosk, files
    ["GET", "/v1/media/equipment/permissions"], ["PATCH", "/v1/media/equipment/permissions"],
    ["POST", "/v1/media/equipment/kiosk/pin"], ["POST", "/v1/media/equipment/kiosk/session"],
    ["GET", "/v1/media/equipment/export"], ["POST", "/v1/media/equipment/imports"],
    ["POST", "/v1/media/equipment/inventories"], ["PATCH", "/v1/media/equipment/1"],
    ["POST", "/v1/media/equipment/scopes/x"], ["POST", "/v1/media/equipment/inspection-policies"],
    // AI provider, calendar feed, public links
    ["POST", "/v1/media/ai/ask"], ["POST", "/v1/media/ai/test-connection"], ["GET", "/v1/media/ai/usage"],
    ["GET", "/v1/media/calendar/feed.ics"], ["POST", "/v1/media/request-links"], ["POST", "/v1/media/creator/ai/ask"],
    // SMC and Creator Network administration; money and points
    ["POST", "/v1/media/smc/members"], ["PATCH", "/v1/media/smc/members/x"], ["GET", "/v1/media/smc/members"],
    ["GET", "/v1/media/creator/payouts"], ["POST", "/v1/media/creator/payouts/1/approve"],
    ["POST", "/v1/media/creator/points/adjust"], ["GET", "/v1/media/creator/finance/ledger"],
    ["POST", "/v1/media/creator/creators"], ["POST", "/v1/media/creator/cycles"], ["POST", "/v1/media/creator/rules"],
    ["POST", "/v1/media/creator/payout-rules"], ["PATCH", "/v1/media/creator/automations/1"],
    // other departments
    ["GET", "/brandops/dashboard"], ["POST", "/brandops/quotations/1/decision"], ["GET", "/branding/portal/leave"],
    ["POST", "/branding-rows"], ["GET", "/design/portal/reports"], ["GET", "/outreach/pages"],
    ["GET", "/outreach/video/videos"], ["POST", "/outreach/video/videos/1/approve"],
    // the connection's own administration: a token never manages tokens
    ["GET", "/oauth/connections"], ["DELETE", "/oauth/connections/x"], ["GET", "/oauth/admin/overview"],
    ["PATCH", "/oauth/admin/policy"], ["POST", "/oauth/admin/approvals"],
  ];

  it.each(FORBIDDEN)("%s %s is not reachable", (method, path) => {
    expect(matchMcpRoute(method, path)).toBeNull();
  });
});

describe("MCP allow-list — Admin switches", () => {
  it("archiving is a switched action; every other status change is not", () => {
    const r = matchMcpRoute("POST", "/v1/media/projects/9/status");
    expect(r).not.toBeNull();
    expect(switchFor(r!, { status: "archived" })).toBe("archive_project");
    expect(switchFor(r!, { status: "completed" })).toBeNull();
    expect(switchFor(r!, null)).toBeNull();
  });
  it("taking someone off a crew is switched whatever is sent", () => {
    const r = matchMcpRoute("DELETE", "/v1/media/projects/9/assignments/u-1");
    expect(switchFor(r!, {})).toBe("remove_project_crew");
  });
});

describe("MCP allow-list — what a request may carry", () => {
  /* Three routes take more than an application may ever say. Each is held to
     the fields its tool sends; nothing an Admin can switch on widens that. */
  it("a custody change cannot carry a kiosk session or say which channel recorded it", () => {
    const out = matchMcpRoute("POST", "/v1/media/equipment/5/checkout")!;
    expect(bodyAllowed(out, { expected_return_at: "2027-01-05", holder_id: "u-2", booking_id: 9 })).toBe(true);
    for (const extra of [{ kiosk_token: "x" }, { recorded_via: "kiosk" }, { user_id: "u-3" }])
      expect(bodyAllowed(out, { expected_return_at: "2027-01-05", ...extra }), JSON.stringify(extra)).toBe(false);
    const back = matchMcpRoute("POST", "/v1/media/equipment/5/checkin")!;
    expect(bodyAllowed(back, {})).toBe(true);
    expect(bodyAllowed(back, { condition_noted: "good" })).toBe(true);
    expect(bodyAllowed(back, { condition_noted: "good", kiosk_token: "x" })).toBe(false);
  });

  it("a conversion routes to a team and cannot name an individual as lead", () => {
    const r = matchMcpRoute("POST", "/v1/media/requests/3/convert")!;
    expect(bodyAllowed(r, { project_type_id: 1, team_id: 2, start_date: "2027-01-05", end_date: "2027-01-06" })).toBe(true);
    expect(bodyAllowed(r, { project_type_id: 1, lead_user_id: "u-9" })).toBe(false);
  });

  it("a creator review carries a verdict and its comment — never points", () => {
    const r = matchMcpRoute("POST", "/v1/media/creator/submissions/7/review")!;
    expect(bodyAllowed(r, { outcome: "approved", comment: "" })).toBe(true);
    for (const body of [{ outcome: "approved", points: 0 }, { outcome: "approved", points_note: "bonus" }, [{ points: 5 }], "approved"])
      expect(bodyAllowed(r, body), JSON.stringify(body)).toBe(false);
  });

  it("a rule that names no fields leaves the body to its handler", () => {
    for (const r of MCP_ROUTE_RULES.filter((x) => !x.bodyFields)) expect(bodyAllowed(r, { anything: 1 }), ruleKey(r)).toBe(true);
    // Only writes are ever held to a field list: a GET has no body to hold.
    for (const r of MCP_ROUTE_RULES.filter((x) => x.bodyFields)) expect(ruleMutates(r), ruleKey(r)).toBe(true);
  });
});

describe("MCP allow-list — a scope that follows what is asked", () => {
  const W = "nerve.media.write", D = "nerve.media.decide";
  it("editing a request is a write; moving its status is a decision; both at once needs both", () => {
    const r = matchMcpRoute("PATCH", "/v1/media/requests/4")!;
    expect(scopesNeeded(r, { notes: "x" })).toEqual([W]);
    expect(scopesNeeded(r, {})).toEqual([W]);
    expect(scopesNeeded(r, null)).toEqual([W]);
    expect(scopesNeeded(r, { status: "closed" })).toEqual([D]);
    expect(scopesNeeded(r, { status: null })).toEqual([D]);          // the handler reads this as a status too
    expect(scopesNeeded(r, { status: "closed", notes: "x" })).toEqual([W, D]);
  });
  it("every other route needs exactly its own scope, whatever is sent", () => {
    for (const r of MCP_ROUTE_RULES.filter((x) => !x.scopesFor))
      expect(scopesNeeded(r, { status: "closed" }), ruleKey(r)).toEqual([r.scope]);
  });
  it("a body can only ever ask for more than the read scope on a write route", () => {
    for (const r of MCP_ROUTE_RULES.filter((x) => x.scopesFor)) {
      expect(ruleMutates(r), ruleKey(r)).toBe(true);
      for (const body of [{}, { status: "x" }, { a: 1 }, { a: 1, status: "x" }]) {
        const needs = scopesNeeded(r, body);
        expect(needs.length, ruleKey(r)).toBeGreaterThan(0);
        expect(needs, ruleKey(r)).not.toContain("nerve.media.read");
      }
    }
  });
});

describe("MCP allow-list — what a token never gets back", () => {
  it("withholds fields named for a contact detail, a network address or a credential", () => {
    for (const name of ["contact", "email", "contact_email", "requester_email", "Email", "phone", "contact_phone", "mobile",
                        "submitted_ip", "ip", "password_hash", "kiosk_pin_hash", "pin", "token_hash"])
      expect(isWithheldField(name), name).toBe(true);
    // Words that merely contain one, and the fields the tools do read, stay.
    for (const name of ["last_contact_at", "description", "recipient", "equipment_item_id", "shipping", "pinned", "id",
                        "name", "status", "holder_id", "expected_return_at", "confirm_token", "event_name", "client_id"])
      expect(isWithheldField(name), name).toBe(false);
  });

  it("drops them at any depth, and leaves everything else exactly as it was", () => {
    const when = new Date("2027-01-05T10:00:00Z");
    const row = { id: 7, event_name: "Fest", contact_email: "a@b.example", created_at: when, tags: ["x", 1, null],
                  followups: [{ id: 1, contact: "a@b.example", last_contact_at: when, owner: { id: "u", phone: "1", name: "N" } }] };
    expect(withoutWithheldFields(row)).toEqual({ id: 7, event_name: "Fest", created_at: when, tags: ["x", 1, null],
      followups: [{ id: 1, last_contact_at: when, owner: { id: "u", name: "N" } }] });
    expect(row.contact_email).toBe("a@b.example");                    // a copy: the handler's own object is untouched
    for (const v of [null, undefined, 0, "", "a@b.example", true]) expect(withoutWithheldFields(v)).toBe(v);
  });

  it("answers a request write with the acknowledgement its tool reads, and a refusal as it stands", () => {
    const row = { id: 9, code: "REQ-1009", event_name: "Fest", status: "new", priority: "normal", contact_email: "a@b.example",
                  description: "ring 9876543210", attachments: [{ url: "https://files.invalid/x" }], requester_name: "Outsider" };
    for (const [method, path] of [["POST", "/v1/media/requests"], ["PATCH", "/v1/media/requests/9"]] as const) {
      const r = matchMcpRoute(method, path)!;
      expect(answerForToken(r, 200, { request: row }))
        .toEqual({ request: { id: 9, code: "REQ-1009", event_name: "Fest", status: "new", priority: "normal" } });
      expect(answerForToken(r, 409, { message: "No." })).toEqual({ message: "No." });
    }
    const clarify = matchMcpRoute("POST", "/v1/media/requests/9/clarify")!;
    expect(answerForToken(clarify, 201, { request_status: "needs_clarification",
      followup: { id: 3, subject: "Which hall?", status: "awaiting_reply", reminder_date: null, contact: "a@b.example", stakeholder: "Dr. X" } }))
      .toEqual({ request_status: "needs_clarification", followup: { id: 3, subject: "Which hall?", status: "awaiting_reply", reminder_date: null } });
    // A route with no projection of its own still loses the withheld fields.
    const plain = matchMcpRoute("POST", "/v1/media/leave")!;
    expect(answerForToken(plain, 201, { leave: { id: 1, email: "a@b.example" } })).toEqual({ leave: { id: 1 } });
  });
});
