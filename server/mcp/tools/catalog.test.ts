// @vitest-environment node
/* The catalog is the complete list of what a connected application can do.
   These checks hold every tool — including ones added later — to the rules
   that make the list safe to grow: nothing generic, nothing administrative,
   nothing that calls an endpoint outside the allow-list, and every write
   behind a confirmation. Pure: no database, no server. */
import { describe, expect, it } from "vitest";
import { MCP_ROUTE_RULES, findRuleByKey, ruleKey, ruleMutates } from "../../mcp-allowlist.js";
import { inputJsonSchema } from "../server.js";
import { SCOPE_FOR_KIND } from "../tooling.js";
import { ALL_TOOLS } from "./index.js";

const RANK: Record<string, number> = { "nerve.media.read": 0, "nerve.media.write": 1, "nerve.media.decide": 2 };

describe("MCP tool catalog", () => {
  it("has unique, plainly named tools", () => {
    const names = ALL_TOOLS.map((t) => t.name);
    expect(new Set(names).size).toBe(names.length);
    for (const n of names) expect(n).toMatch(/^[a-z][a-z0-9_]{2,63}$/);
    expect(names.length).toBeGreaterThan(40);
  });

  it("contains no generic, administrative, destructive-by-design or other-department tool", () => {
    const forbidden = /sql|query_|_query|crud|endpoint|http|fetch_url|admin_|setting|module_access|capabilit|grant_|role|create_user|delete_user|password|token|secret|upload|download|export|import|email|send_mail|drive_connect|bulk|force|delete_project|purge|brandops|branding|design_|outreach|knowledge|kiosk|payout|points|finance/;
    for (const t of ALL_TOOLS) expect(t.name, t.name).not.toMatch(forbidden);
  });

  it("every tool tells a person and a model what it is for", () => {
    for (const t of ALL_TOOLS) {
      expect(t.title.length, t.name).toBeGreaterThan(3);
      expect(t.description.length, t.name).toBeGreaterThan(60);
      expect(Array.isArray(t.requires), t.name).toBe(true);
    }
  });

  it("every tool only calls endpoints on the allow-list, within the scope its kind is given", () => {
    for (const t of ALL_TOOLS) {
      for (const key of t.uses) {
        const rule = findRuleByKey(key);
        expect(rule, `${t.name} uses ${key}, which is not on the allow-list`).not.toBeNull();
        /* A read tool holds only the read scope; calling a write-scoped route
           would be refused by Nerve — or worse, signal that a "read" changes something. */
        expect(RANK[rule!.scope], `${t.name} (${t.kind}) uses ${key}, which needs ${rule!.scope}`)
          .toBeLessThanOrEqual(RANK[SCOPE_FOR_KIND[t.kind]]);
        if (t.kind === "read") expect(ruleMutates(rule!), `${t.name} is a read but uses the write ${key}`).toBe(false);
      }
      if (t.kind !== "read")
        expect(t.uses.some((k) => ruleMutates(findRuleByKey(k)!)), `${t.name} is a ${t.kind} tool but declares no write`).toBe(true);
    }
  });

  it("every allow-list rule is needed by a tool — there is no allowance nothing uses", () => {
    const used = new Set(ALL_TOOLS.flatMap((t) => t.uses));
    // The gateway itself calls these two: who is connected, and the existing assistant tools.
    used.add("GET /v1/media/mcp/context");
    used.add("POST /v1/media/mcp/registry-tools/:name");
    for (const r of MCP_ROUTE_RULES) expect(used.has(ruleKey(r)), `${ruleKey(r)} is allowed but no tool uses it`).toBe(true);
  });

  it("a decide-scoped route is only ever reached by a decide tool", () => {
    for (const t of ALL_TOOLS)
      for (const key of t.uses)
        if (findRuleByKey(key)?.scope === "nerve.media.decide") expect(t.kind, `${t.name} → ${key}`).toBe("decide");
  });

  it("describes its arguments strictly, and every change carries a confirmation field", () => {
    for (const t of ALL_TOOLS) {
      const schema = inputJsonSchema(t) as { type?: string; properties?: Record<string, unknown>; additionalProperties?: unknown };
      expect(schema.type, t.name).toBe("object");
      // Unknown arguments are refused, so a model cannot smuggle a field a tool did not ask for.
      expect(schema.additionalProperties, `${t.name} must be .strict()`).toBe(false);
      const hasConfirm = !!schema.properties && "confirm_token" in schema.properties;
      if (t.kind === "read") expect(hasConfirm, t.name).toBe(false);
      else expect(hasConfirm, `${t.name} acts without confirmation`).toBe(!t.skipConfirmation);
      // No tool takes "who to act as": identity comes from the token and nowhere else.
      for (const k of Object.keys(schema.properties ?? {})) expect(k, t.name).not.toMatch(/^(as_user|act_as|actor|impersonate|on_behalf)/);
    }
  });

  it("only one tool acts without a proposal, and it touches nothing but the caller's own notifications", () => {
    expect(ALL_TOOLS.filter((t) => t.kind !== "read" && t.skipConfirmation).map((t) => t.name)).toEqual(["mark_notifications_read"]);
  });
});
