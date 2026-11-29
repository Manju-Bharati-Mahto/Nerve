// @vitest-environment node
/* ═══════════════════════════════════════════════════════════════════════════
   INTEGRATION — how a connected application gets in, and what holds it

   The identity half of the MCP integration: the sign-in server, the bearer
   gate and the allow-list, exercised over HTTP against the real handlers.
   Each test names the acceptance criterion it pins (IDN-*, AUTH-8, WRT-3/4,
   OBS-*, RL-*), from audit-results/mcp-integration-audit-20261103/12.

   Fixtures are prefixed `zma`.
   ═══════════════════════════════════════════════════════════════════════════ */
import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connectTestDatabase } from "../test-db.js";
import type { Actor, Stack } from "./__testkit__/harness.js";

const PX = "zma";
let pool: import("pg").Pool, dbUp = false, stack: Stack;
let kit: typeof import("./__testkit__/harness.js");
let mcpDb: typeof import("../mcp-db.js");
let allow: typeof import("../mcp-allowlist.js");
let leaveTypeId = 0;

const A: Record<string, Actor> = {
  admin:    { id: `${PX}-admin`,    role: "admin",     team: "media",    name: "ZMA Admin" },
  lead:     { id: `${PX}-lead`,     role: "sub_admin", team: "media",    name: "ZMA Lead" },
  member:   { id: `${PX}-member`,   role: "user",      team: "media",    name: "ZMA Member", password: "correct horse battery" },
  other:    { id: `${PX}-other`,    role: "user",      team: "media",    name: "ZMA Other" },
  leaver:   { id: `${PX}-leaver`,   role: "user",      team: "media",    name: "ZMA Leaver" },
  changer:  { id: `${PX}-changer`,  role: "user",      team: "media",    name: "ZMA Changer" },
  mover:    { id: `${PX}-mover`,    role: "user",      team: "media",    name: "ZMA Mover" },
  outsider: { id: `${PX}-outsider`, role: "user",      team: "branding", name: "ZMA Outsider" },
};

{ const t = await connectTestDatabase(); pool = t.pool; dbUp = t.dbUp; }
const maybe = dbUp ? describe : describe.skip;

async function cleanup() {
  const like = `${PX}-%`;
  await kit.cleanupMcp(pool, PX);
  await pool.query(`DELETE FROM mo_leave_requests WHERE user_id LIKE $1`, [like]);
  await pool.query(`DELETE FROM mo_audit_logs WHERE actor_id LIKE $1`, [like]);
  await pool.query(`DELETE FROM mo_user_profiles WHERE user_id LIKE $1`, [like]);
  await pool.query(`DELETE FROM users WHERE id LIKE $1`, [like]);
}

const pkce = () => {
  const verifier = randomBytes(32).toString("base64url");
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
};
const authUrl = (p: Record<string, string>) => `/api/oauth/authorize?${new URLSearchParams(p)}`;
const formPost = (actor: string, fields: Record<string, string>) =>
  stack.as(actor, "/api/oauth/authorize", { method: "POST", body: new URLSearchParams(fields).toString(),
    headers: { "content-type": "application/x-www-form-urlencoded" } });
const tokenPost = (fields: Record<string, string>) =>
  fetch(`${stack.api}/api/oauth/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(fields).toString() });
const sealOf = (html: string) => /name="t" value="([^"]+)"/.exec(html)?.[1] ?? "";
const leaveBody = (n: number) => JSON.stringify({ leave_type_id: leaveTypeId,
  starts_on: `2031-0${1 + (n % 8)}-1${n % 10}`, ends_on: `2031-0${1 + (n % 8)}-1${n % 10}`, reason: `${PX} leave ${n}` });
const ctx = (token: string) => stack.bearer(token, "/api/v1/media/mcp/context");

maybe("MCP — sign-in server, bearer gate and allow-list", () => {
  beforeAll(async () => {
    kit = await import("./__testkit__/harness.js");
    mcpDb = await import("../mcp-db.js");
    allow = await import("../mcp-allowlist.js");
    await cleanup();
    await kit.seedActors(pool, Object.values(A));
    leaveTypeId = Number((await pool.query(`SELECT id FROM mo_leave_types ORDER BY id LIMIT 1`)).rows[0].id);
    stack = await kit.bootStack({ pool, actors: A });
  }, 60_000);
  afterAll(async () => { mcpDb?.pinMcpPolicyForTests(null); await stack?.close(); await cleanup(); });

  // ── Discovery ─────────────────────────────────────────────────────────────
  it("publishes where to sign in and what is being signed in to", async () => {
    for (const path of ["/.well-known/oauth-authorization-server", "/api/oauth/metadata"]) {
      const m = await (await fetch(`${stack.api}${path}`)).json() as Record<string, unknown>;
      expect(m.issuer).toBe(stack.api);
      expect(m.authorization_endpoint).toBe(`${stack.api}/api/oauth/authorize`);
      expect(m.code_challenge_methods_supported).toEqual(["S256"]);
      expect(m.scopes_supported).toEqual(["nerve.media.read", "nerve.media.write", "nerve.media.decide"]);
    }
    for (const path of ["/.well-known/oauth-protected-resource/mcp", "/.well-known/oauth-protected-resource"]) {
      const m = await (await fetch(`${stack.gatewayOrigin}${path}`)).json() as Record<string, unknown>;
      expect(m.resource).toBe(stack.mcp);
      expect(m.authorization_servers).toEqual([stack.api]);
    }
  });

  it("IDN-1: no token means 401 and a pointer to the sign-in server — never a tool list", async () => {
    const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    const none = await fetch(stack.mcp, { method: "POST", headers: { "content-type": "application/json" }, body });
    expect(none.status).toBe(401);
    expect(none.headers.get("www-authenticate")).toContain(`resource_metadata="${stack.gatewayOrigin}/.well-known/oauth-protected-resource/mcp"`);
    expect(await none.text()).not.toContain("nerve_whoami");
    const bad = await fetch(stack.mcp, { method: "POST", body,
      headers: { "content-type": "application/json", authorization: "Bearer nrv_at_not-a-real-token" } });
    expect(bad.status).toBe(401);
    expect(bad.headers.get("www-authenticate")).toContain('error="invalid_token"');
    expect((await stack.bearer("nrv_at_not-a-real-token", "/api/v1/media/mcp/context")).status).toBe(401);
  });

  // ── Registration ──────────────────────────────────────────────────────────
  it("registration refuses addresses a browser must never be sent to, and cleans the name", async () => {
    const post = (b: unknown) => fetch(`${stack.api}/api/oauth/register`, { method: "POST",
      headers: { "content-type": "application/json" }, body: JSON.stringify(b) });
    for (const uri of ["http://evil.example/cb", "javascript:alert(1)", "data:text/html,x", "https://ok.example/cb#frag",
                       "https://user:pw@ok.example/cb", "file:///etc/passwd", "not a url"]) {
      const r = await post({ client_name: `${PX} bad`, redirect_uris: [uri] });
      expect(r.status, uri).toBe(400);
      expect((await r.json() as { error: string }).error).toBe("invalid_redirect_uri");
    }
    expect((await post({ client_name: `${PX} none`, redirect_uris: [] })).status).toBe(400);
    expect((await post({ client_name: `${PX} g`, redirect_uris: ["https://ok.example/cb"], grant_types: ["client_credentials"] })).status).toBe(400);
    const ok = await post({ client_name: `${PX} <b>Nice</b> App\n<script>`, redirect_uris: ["https://zma-clean.example/cb"] });
    expect(ok.status).toBe(201);
    const reg = await ok.json() as Record<string, unknown>;
    expect(String(reg.client_name)).not.toMatch(/[<>\n]/);
    expect(reg.client_secret).toBeUndefined();          // a public client holds no secret
    expect(reg.token_endpoint_auth_method).toBe("none");
  });

  // ── Authorization request validation ──────────────────────────────────────
  it("an error is only ever sent to a redirect address that was registered", async () => {
    const { clientId, redirect } = await stack.register(`${PX} Validation App`, { approve: true });
    const { challenge } = pkce();
    const base = { response_type: "code", client_id: clientId, redirect_uri: redirect, code_challenge: challenge,
                   code_challenge_method: "S256", state: "s1" };
    // Unknown client, or a redirect that was not registered: a page here, nothing sent anywhere.
    const unknown = await stack.as("member", authUrl({ ...base, client_id: "nrv-nope" }));
    expect(unknown.status).toBe(400);
    expect(unknown.headers.get("location")).toBeNull();
    const wrong = await stack.as("member", authUrl({ ...base, redirect_uri: "https://attacker.example/steal" }));
    expect(wrong.status).toBe(400);
    expect(wrong.headers.get("location")).toBeNull();
    // From here the address is trusted, so the client is told what was wrong.
    const expectBack = async (over: Record<string, string>, error: string) => {
      const p = { ...base, ...over } as Record<string, string>;
      for (const k of Object.keys(p)) if (p[k] === "") delete p[k];
      const r = await stack.as("member", authUrl(p));
      expect(r.status, error).toBe(303);
      const loc = new URL(r.headers.get("location") as string);
      expect(loc.searchParams.get("error")).toBe(error);
      expect(loc.searchParams.get("state")).toBe("s1");
      expect(loc.searchParams.get("iss")).toBe(stack.api);
      expect(loc.searchParams.get("code")).toBeNull();
    };
    await expectBack({ response_type: "token" }, "unsupported_response_type");
    await expectBack({ code_challenge: "" }, "invalid_request");
    await expectBack({ code_challenge_method: "plain" }, "invalid_request");
    await expectBack({ resource: "https://somewhere-else.example/mcp" }, "invalid_target");
    await expectBack({ scope: "admin everything" }, "invalid_scope");
    // A loopback redirect may use any port (RFC 8252) but not another path.
    const port = await stack.as("member", authUrl({ ...base, redirect_uri: redirect.replace(/:\d+\//, ":1/") }));
    expect(port.status).toBe(200);
    const path = await stack.as("member", authUrl({ ...base, redirect_uri: redirect.replace(/\/callback[^/]*$/, "/elsewhere") }));
    expect(path.status).toBe(400);
  });

  it("IDN-8: an application nobody approved cannot be connected; an Admin approves it once, for everyone", async () => {
    const redirect = "https://zma-pending.example/oauth/callback";
    const first = await stack.register(`${PX} Pending App`, { redirect });
    const { challenge } = pkce();
    const q = { response_type: "code", client_id: first.clientId, redirect_uri: redirect, code_challenge: challenge, code_challenge_method: "S256" };
    const asMember = await stack.as("member", authUrl(q));
    const memberHtml = await asMember.text();
    expect(asMember.status).toBe(403);
    expect(memberHtml).toContain("not approved yet");
    expect(memberHtml).not.toContain('value="allow"');
    // The member cannot approve it by posting the Admin's action.
    const forged = await formPost("member", { action: "approve_app", t: "1.x.y" });
    expect(forged.status).toBe(400);
    // The Admin is offered the approval, which covers the address — not this one registration.
    const asAdmin = await stack.as("admin", authUrl(q));
    const adminHtml = await asAdmin.text();
    expect(adminHtml).toContain("Approve and continue");
    expect(adminHtml).toContain("https://zma-pending.example/oauth/callback");
    const approved = await formPost("admin", { action: "approve_app", t: sealOf(adminHtml) });
    expect(await approved.text()).toContain('value="allow"');
    const audit = (await pool.query(
      `SELECT after FROM mo_audit_logs WHERE actor_id=$1 AND action='mcp.app_approved' AND entity_uid=$2`,
      [A.admin.id, first.clientId])).rows;
    expect(audit).toHaveLength(1);                                    // OBS-3
    // A later registration of the same application needs no second approval.
    const second = await stack.register(`${PX} Pending App`, { redirect });
    const again = await stack.as("member", authUrl({ ...q, client_id: second.clientId }));
    expect(again.status).toBe(200);
    expect(await again.text()).toContain('value="allow"');
  });

  it("someone outside Media Ops is told so and is issued nothing", async () => {
    const { clientId, redirect } = await stack.register(`${PX} Outsider App`, { approve: true });
    const { challenge } = pkce();
    const r = await stack.as("outsider", authUrl({ response_type: "code", client_id: clientId, redirect_uri: redirect,
      code_challenge: challenge, code_challenge_method: "S256" }));
    const html = await r.text();
    expect(r.status).toBe(403);
    expect(html).toContain("Connected apps are for Media Ops");
    expect(html).not.toContain('value="allow"');
    await expect(stack.connect("outsider")).rejects.toThrow(/consent page not shown/);
    expect(Number((await pool.query(`SELECT count(*)::int c FROM mcp_oauth_grants WHERE user_id=$1`, [A.outsider.id])).rows[0].c)).toBe(0);
  });

  it("with no session the page asks for the Nerve password — and only the right one gets past it", async () => {
    const { clientId, redirect } = await stack.register(`${PX} Login App`, { approve: true });
    const { challenge } = pkce();
    const page = await fetch(`${stack.api}${authUrl({ response_type: "code", client_id: clientId, redirect_uri: redirect,
      code_challenge: challenge, code_challenge_method: "S256" })}`, { redirect: "manual" });
    const html = await page.text();
    expect(page.status).toBe(200);
    expect(html).toContain('name="password"');
    expect(html).not.toContain('value="allow"');
    expect(page.headers.get("x-frame-options")).toBe("DENY");
    expect(page.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    const post = (password: string) => fetch(`${stack.api}/api/oauth/authorize`, { method: "POST", redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ action: "login", t: sealOf(html), email: `${A.member.id}@x.invalid`, password }).toString() });
    const wrong = await post("not the password");
    expect(wrong.status).toBe(401);
    expect(await wrong.text()).toContain("Invalid email or password.");
    const right = await post("correct horse battery");
    const consent = await right.text();
    expect(right.status).toBe(200);
    expect(consent).toContain("ZMA Member");
    expect(consent).toContain('value="allow"');
  });

  it("a consent form belongs to one person and one request, and expires", async () => {
    const { clientId, redirect } = await stack.register(`${PX} Csrf App`, { approve: true });
    const { challenge } = pkce();
    const page = await stack.as("member", authUrl({ response_type: "code", client_id: clientId, redirect_uri: redirect,
      code_challenge: challenge, code_challenge_method: "S256" }));
    const t = sealOf(await page.text());
    expect(t).not.toBe("");
    // Another signed-in person cannot submit it.
    expect((await formPost("other", { action: "allow", t })).status).toBe(400);
    // Nor can it be edited, or forged.
    const [exp, payload, mac] = t.split(".");
    const edited = Buffer.from(JSON.stringify([clientId, "https://attacker.example/x", "nerve.media.read", "", challenge, stack.mcp])).toString("base64url");
    expect((await formPost("member", { action: "allow", t: `${exp}.${edited}.${mac}` })).status).toBe(400);
    expect((await formPost("member", { action: "allow", t: `${Date.now() - 1000}.${payload}.${mac}` })).status).toBe(400);
    expect((await formPost("member", { action: "allow", t: "" })).status).toBe(400);
    // Refusing sends the client away with access_denied and no code.
    const denied = await formPost("member", { action: "deny", t });
    expect(denied.status).toBe(303);
    const loc = new URL(denied.headers.get("location") as string);
    expect(loc.searchParams.get("error")).toBe("access_denied");
    expect(loc.searchParams.get("code")).toBeNull();
  });

  // ── Tokens ────────────────────────────────────────────────────────────────
  it("IDN-2/3/7: a code is single-use and PKCE-bound; tokens are short-lived, belong to a real person, and are stored hashed", async () => {
    const { clientId, redirect } = await stack.register(`${PX} Token App`, { approve: true });
    const mint = async () => {
      const { verifier, challenge } = pkce();
      const page = await stack.as("member", authUrl({ response_type: "code", client_id: clientId, redirect_uri: redirect,
        code_challenge: challenge, code_challenge_method: "S256" }));
      const done = await formPost("member", { action: "allow", t: sealOf(await page.text()), scope_write: "on" });
      return { verifier, code: new URL(done.headers.get("location") as string).searchParams.get("code") as string };
    };
    const base = { grant_type: "authorization_code", client_id: clientId, redirect_uri: redirect };
    // The wrong verifier burns the code.
    const a = await mint();
    const badVerifier = await tokenPost({ ...base, code: a.code, code_verifier: randomBytes(32).toString("base64url") });
    expect(badVerifier.status).toBe(400);
    expect((await badVerifier.json() as { error: string }).error).toBe("invalid_grant");
    expect((await tokenPost({ ...base, code: a.code, code_verifier: a.verifier })).status).toBe(400);
    // A wrong redirect address, or another client, gets nothing.
    const b = await mint();
    expect((await tokenPost({ ...base, redirect_uri: "http://localhost:1/other", code: b.code, code_verifier: b.verifier })).status).toBe(400);
    const c = await mint();
    expect((await tokenPost({ ...base, client_id: "nrv-nope", code: c.code, code_verifier: c.verifier })).status).toBe(401);
    // The real exchange.
    const d = await mint();
    const ok = await tokenPost({ ...base, code: d.code, code_verifier: d.verifier });
    expect(ok.status).toBe(200);
    expect(ok.headers.get("cache-control")).toContain("no-store");
    const tok = await ok.json() as Record<string, unknown>;
    expect(tok.token_type).toBe("Bearer");
    expect(tok.expires_in).toBeLessThanOrEqual(3600);
    expect(tok.scope).toBe("nerve.media.read nerve.media.write");     // decide was not ticked
    const me = await (await ctx(String(tok.access_token))).json() as { user: { id: string }; connection: { scopes: string[] } };
    expect(me.user.id).toBe(A.member.id);
    expect(me.connection.scopes).toEqual(["nerve.media.read", "nerve.media.write"]);
    // Stored hashed: neither token appears anywhere in the token table.
    const stored = (await pool.query(`SELECT token_hash FROM mcp_oauth_tokens`)).rows.map((r) => String(r.token_hash));
    expect(stored).not.toContain(tok.access_token);
    expect(stored).not.toContain(tok.refresh_token);
    expect(stored).toContain(createHash("sha256").update(String(tok.access_token)).digest("hex"));
    // The same code a second time is treated as stolen: the connection it made is closed.
    const replay = await tokenPost({ ...base, code: d.code, code_verifier: d.verifier });
    expect(replay.status).toBe(400);
    expect((await ctx(String(tok.access_token))).status).toBe(401);
    // No token names anything but a real user.
    expect(Number((await pool.query(
      `SELECT count(*)::int c FROM mcp_oauth_grants g LEFT JOIN users u ON u.id=g.user_id WHERE u.id IS NULL`)).rows[0].c)).toBe(0);
  });

  it("IDN-2: refresh tokens rotate, and reuse of a rotated one closes the connection", async () => {
    const t = await stack.connect("lead");
    const refresh = (token: string) => tokenPost({ grant_type: "refresh_token", refresh_token: token, client_id: t.clientId });
    const first = await refresh(t.refresh);
    expect(first.status).toBe(200);
    const next = await first.json() as Record<string, string>;
    expect(next.refresh_token).not.toBe(t.refresh);
    expect((await ctx(next.access_token)).status).toBe(200);
    // Another client cannot use it.
    expect((await tokenPost({ grant_type: "refresh_token", refresh_token: next.refresh_token, client_id: "nrv-nope" })).status).toBe(401);
    // An immediate retry of the same token is a lost response, not a theft.
    expect((await refresh(t.refresh)).status).toBe(200);
    // Once the retry window has passed, a second use can only be theft.
    await pool.query(`UPDATE mcp_oauth_tokens SET used_at = NOW() - INTERVAL '5 minutes' WHERE token_hash=$1`,
      [createHash("sha256").update(t.refresh).digest("hex")]);
    const reuse = await refresh(t.refresh);
    expect(reuse.status).toBe(400);
    expect((await reuse.json() as { error: string }).error).toBe("invalid_grant");
    expect((await ctx(next.access_token)).status).toBe(401);
    expect((await refresh(next.refresh_token)).status).toBe(400);
  });

  // ── Scope and the allow-list ──────────────────────────────────────────────
  it("IDN-6: a read-only connection cannot write, even for an Admin", async () => {
    const t = await stack.connect("admin", { scopes: ["nerve.media.read"] });
    expect(t.scope).toBe("nerve.media.read");
    const r = await stack.bearer(t.access, "/api/v1/media/leave", { method: "POST", body: leaveBody(1), idem: "zma-read-only-attempt-0001" });
    expect(r.status).toBe(403);
    expect((await r.json() as { code: string }).code).toBe("insufficient_scope");
    expect(r.headers.get("www-authenticate")).toContain('scope="nerve.media.write"');
    expect(Number((await pool.query(`SELECT count(*)::int c FROM mo_leave_requests WHERE user_id=$1`, [A.admin.id])).rows[0].c)).toBe(0);
    // And the gateway does not offer what the connection cannot do.
    const c = await stack.client(t.access);
    const tools = await c.tools();
    expect(tools).toContain("search_projects");
    for (const w of ["create_project", "request_leave", "review_deliverable", "log_task", "mark_notifications_read"])
      expect(tools, w).not.toContain(w);
    await c.close();
  });

  it("AUTH-8: with an Admin's full token, every route that is not on the allow-list answers 403 before its handler runs", async () => {
    const t = await stack.connect("admin");
    const routes = stack.routes().filter((r) => !r.path.startsWith("/auth/") && !r.path.startsWith("/v1/public/")
      && !r.path.startsWith("/oauth/") && r.path !== "/health" && !r.path.includes("${"));
    expect(routes.length).toBeGreaterThan(250);
    const concrete = (p: string) => p.replace(/:[A-Za-z_]+\??/g, "1").replace(/\(.*?\)/g, "");
    let refused = 0;
    for (const r of routes) {
      if (allow.matchMcpRoute(r.method, concrete(r.path))) continue;
      const res = await stack.bearer(t.access, `/api${concrete(r.path)}`, { method: r.method,
        ...(r.method === "GET" ? {} : { body: "{}", idem: `zma-allowlist-probe-${refused}` }) });
      const body = await res.json().catch(() => ({})) as { code?: string };
      expect(`${r.method} ${r.path} → ${res.status} ${body.code}`).toBe(`${r.method} ${r.path} → 403 mcp_endpoint_not_allowed`);
      refused++;
    }
    expect(refused).toBeGreaterThan(200);
    // Routes that live outside Media Ops are not registered in this harness; the wall is the same.
    for (const p of ["/api/users", "/api/bootstrap", "/api/settings", "/api/entries", "/api/brandops/dashboard",
                     "/api/branding/portal/leave", "/api/outreach/video/videos", "/api/v1/media/does-not-exist"]) {
      const res = await stack.bearer(t.access, p);
      expect(`${p} ${res.status}`).toBe(`${p} 403`);
      expect((await res.json() as { code: string }).code).toBe("mcp_endpoint_not_allowed");
    }
    // A token never manages tokens.
    expect((await stack.bearer(t.access, "/api/oauth/connections")).status).toBe(403);
    expect((await stack.bearer(t.access, "/api/oauth/admin/overview")).status).toBe(403);
    // Path tricks do not turn one route into another.
    for (const p of ["/api/v1/media/mcp/projects/..%2f..%2fsettings", "/api/v1/media/mcp/%2e%2e/settings"])
      expect((await stack.bearer(t.access, p)).status, p).toBe(403);
  }, 120_000);

  it("every allow-list rule names a route that really exists", () => {
    const registered = new Set(stack.routes().map((r) => `${r.method} ${r.path.toLowerCase()}`));
    const norm = (p: string) => p.toLowerCase().replace(/:[a-z_]+/g, ":p");
    const have = new Set([...registered].map((k) => { const [m, p] = k.split(" "); return `${m} ${norm(p)}`; }));
    for (const r of allow.MCP_ROUTE_RULES)
      expect(have.has(`${r.method} ${norm(r.path)}`), `${r.method} ${r.path} is not a registered route`).toBe(true);
  });

  it("a bearer token is never widened by a browser session on the same request", async () => {
    const t = await stack.connect("other");
    // The session header says Admin; the token says an employee. The token decides.
    const r = await fetch(`${stack.api}/api/v1/media/settings`, { headers: { authorization: `Bearer ${t.access}`, "x-actor": "admin" } });
    expect(r.status).toBe(403);
    const who = await (await fetch(`${stack.api}/api/v1/media/mcp/context`,
      { headers: { authorization: `Bearer ${t.access}`, "x-actor": "admin" } })).json() as { user: { id: string } };
    expect(who.user.id).toBe(A.other.id);
  });

  // ── Writes: once, attributed, and logged ──────────────────────────────────
  it("WRT-3/WRT-4: a write needs an idempotency key, happens once, and is audited as the person, via the application", async () => {
    const t = await stack.connect("member");
    const post = (idem: string | undefined, n: number) => stack.bearer(t.access, "/api/v1/media/leave",
      { method: "POST", body: leaveBody(n), ...(idem ? { idem } : {}) });
    const count = async () => Number((await pool.query(
      `SELECT count(*)::int c FROM mo_leave_requests WHERE user_id=$1`, [A.member.id])).rows[0].c);
    const before = await count();
    const noKey = await post(undefined, 2);
    expect(noKey.status).toBe(400);
    expect((await noKey.json() as { code: string }).code).toBe("mcp_idempotency_required");
    expect(await count()).toBe(before);

    const key = `zma-leave-${randomBytes(8).toString("hex")}`;
    const first = await post(key, 2);
    expect(first.status).toBe(201);
    const made = await first.json() as { leave: { id: number } };
    const again = await post(key, 2);
    expect(again.status).toBe(201);
    expect(again.headers.get("x-idempotent-replay")).toBe("true");
    expect((await again.json() as { leave: { id: number } }).leave.id).toBe(made.leave.id);
    expect(await count()).toBe(before + 1);
    // The same key for a different change is a client bug, not a second write.
    const other = await post(key, 3);
    expect(other.status).toBe(422);
    expect(await count()).toBe(before + 1);
    // A refused write leaves its key free for the corrected attempt.
    const key2 = `zma-leave-${randomBytes(8).toString("hex")}`;
    const bad = await stack.bearer(t.access, "/api/v1/media/leave", { method: "POST", idem: key2,
      body: JSON.stringify({ leave_type_id: leaveTypeId, starts_on: "2031-05-05", ends_on: "2031-05-01", reason: "x" }) });
    expect(bad.status).toBe(400);
    const fixed = await stack.bearer(t.access, "/api/v1/media/leave", { method: "POST", idem: key2,
      body: JSON.stringify({ leave_type_id: leaveTypeId, starts_on: "2031-05-05", ends_on: "2031-05-06", reason: `${PX} fixed` }) });
    expect(fixed.status).toBe(201);

    // The trail: the person is the actor; the channel and the application are recorded.
    const rows = (await pool.query(
      `SELECT actor_id, actor_role, via, client_id FROM mo_audit_logs
        WHERE action='leave.requested' AND entity_id=$1`, [made.leave.id])).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ actor_id: A.member.id, actor_role: "employee", via: "mcp", client_id: t.clientId });
    // The same action in the browser records no channel.
    const browser = await stack.as("member", "/api/v1/media/leave", { method: "POST", body: leaveBody(4) });
    const browserId = (await browser.json() as { leave: { id: number } }).leave.id;
    const b = (await pool.query(`SELECT via, client_id FROM mo_audit_logs WHERE action='leave.requested' AND entity_id=$1`, [browserId])).rows[0];
    expect(b).toMatchObject({ via: null, client_id: null });
    // OBS-2: the Admin's audit log can be asked for the channel.
    const feed = await (await stack.as("admin", `/api/v1/media/audit?via=mcp&client_id=${t.clientId}&limit=200`)).json() as { items: Array<{ via: string; client_id: string }> };
    expect(feed.items.length).toBeGreaterThan(0);
    expect(feed.items.every((i) => i.via === "mcp" && i.client_id === t.clientId)).toBe(true);
  });

  it("OBS-1/IDN-7: the call log says what was called and how it ended — never what was sent, and never a token", async () => {
    const t = await stack.connect("lead");
    await stack.bearer(t.access, "/api/v1/media/mcp/lookups", { headers: { "x-nerve-tool": "get_lookups", "x-nerve-args-hash": "ab".repeat(16) } });
    await stack.bearer(t.access, "/api/v1/media/settings");
    await new Promise((r) => setTimeout(r, 150));
    const rows = (await pool.query(
      `SELECT * FROM mcp_tool_calls WHERE user_id=$1 AND client_id=$2 ORDER BY id`, [A.lead.id, t.clientId])).rows;
    const lookups = rows.find((r) => r.route === "/v1/media/mcp/lookups");
    expect(lookups).toMatchObject({ tool: "get_lookups", method: "GET", status: 200, args_hash: "ab".repeat(16) });
    // A refused, unlisted route never reached a rule, so it is not a tool call.
    expect(rows.some((r) => String(r.route).includes("settings"))).toBe(false);
    const dump = JSON.stringify((await pool.query(`SELECT * FROM mcp_tool_calls WHERE user_id LIKE $1`, [`${PX}-%`])).rows)
      + JSON.stringify((await pool.query(`SELECT * FROM mo_audit_logs WHERE actor_id LIKE $1`, [`${PX}-%`])).rows)
      + JSON.stringify((await pool.query(`SELECT * FROM mcp_idempotency WHERE user_id LIKE $1`, [`${PX}-%`])).rows);
    expect(dump).not.toContain(t.access);
    expect(dump).not.toContain(t.refresh);
    expect(dump).not.toMatch(/nrv_(at|rt|ac)_/);
    // The activity view is the Admin's.
    expect((await stack.as("member", "/api/oauth/admin/calls")).status).toBe(403);
    const seen = await (await stack.as("admin", `/api/oauth/admin/calls?user_id=${A.lead.id}`)).json() as { items: unknown[]; total: number };
    expect(seen.total).toBeGreaterThan(0);
  });

  // ── Ending a connection ───────────────────────────────────────────────────
  it("IDN-4: removing the person ends the connection on the very next request, for good", async () => {
    const t = await stack.connect("leaver");
    expect((await ctx(t.access)).status).toBe(200);
    await pool.query(`UPDATE users SET status='inactive' WHERE id=$1`, [A.leaver.id]);
    expect((await ctx(t.access)).status).toBe(401);
    const c = await fetch(stack.mcp, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${t.access}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
    expect(c.status).toBe(401);
    // Coming back does not revive a connection that was closed.
    await pool.query(`UPDATE users SET status='active' WHERE id=$1`, [A.leaver.id]);
    expect((await ctx(t.access)).status).toBe(401);
    expect((await tokenPost({ grant_type: "refresh_token", refresh_token: t.refresh, client_id: t.clientId })).status).toBe(400);
  });

  it("a changed password ends every connection made under the old one", async () => {
    const t = await stack.connect("changer");
    expect((await ctx(t.access)).status).toBe(200);
    await pool.query(`UPDATE users SET password_hash=$2 WHERE id=$1`, [A.changer.id, `changed:${Date.now()}`]);
    expect((await ctx(t.access)).status).toBe(401);
    const g = (await pool.query(`SELECT revoked_reason FROM mcp_oauth_grants WHERE user_id=$1`, [A.changer.id])).rows[0];
    expect(g.revoked_reason).toBe("the password was changed");
  });

  it("someone moved out of Media Ops keeps a valid token that reaches nothing", async () => {
    const t = await stack.connect("mover");
    await pool.query(`UPDATE users SET team='branding' WHERE id=$1`, [A.mover.id]);
    const r = await ctx(t.access);
    expect(r.status).toBe(403);
    expect((await r.json() as { code: string }).code).toBe("mcp_not_eligible");
    const viaGateway = await fetch(stack.mcp, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${t.access}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
    expect(viaGateway.status).toBe(403);
    await pool.query(`UPDATE users SET team='media' WHERE id=$1`, [A.mover.id]);
  });

  it("IDN-5/OBS-3: the application, the person and an Admin can each end a connection — and nobody else's", async () => {
    // The application hands its token back.
    const a = await stack.connect("member");
    const rev = await fetch(`${stack.api}/api/oauth/revoke`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token: a.refresh, client_id: a.clientId }).toString() });
    expect(rev.status).toBe(200);
    expect((await ctx(a.access)).status).toBe(401);
    // The person disconnects it under Connected apps.
    const b = await stack.connect("member");
    const mine = await (await stack.as("member", "/api/oauth/connections")).json() as
      { connections: Array<{ id: string; client_id: string }>; server_url: string };
    expect(mine.server_url).toBe(stack.mcp);
    // The connection the application just ended is gone from the list; this one is on it.
    expect(mine.connections.some((g) => g.client_id === a.clientId)).toBe(false);
    const conn = mine.connections.find((g) => g.client_id === b.clientId) as { id: string };
    expect(conn).toBeTruthy();
    // Another employee cannot see or end it; a form post from elsewhere cannot either.
    const theirList = await (await stack.as("other", "/api/oauth/connections")).json() as { connections: Array<{ id: string }> };
    expect(theirList.connections.some((g) => g.id === conn.id)).toBe(false);
    expect((await stack.as("other", `/api/oauth/connections/${conn.id}`, { method: "DELETE", body: "{}" })).status).toBe(404);
    expect((await stack.as("member", `/api/oauth/connections/${conn.id}`, { method: "DELETE",
      headers: { "content-type": "application/x-www-form-urlencoded" }, body: "x=1" })).status).toBe(415);
    expect((await ctx(b.access)).status).toBe(200);
    expect((await stack.as("member", `/api/oauth/connections/${conn.id}`, { method: "DELETE", body: "{}" })).status).toBe(200);
    expect((await ctx(b.access)).status).toBe(401);
    // An Admin ends someone else's.
    const c = await stack.connect("other");
    const all = await (await stack.as("admin", "/api/oauth/admin/overview")).json() as { connections: Array<{ id: string; user_id: string }> };
    const theirs = all.connections.find((g) => g.user_id === A.other.id) as { id: string };
    expect((await stack.as("lead", "/api/oauth/admin/overview")).status).toBe(403);
    expect((await stack.as("admin", `/api/oauth/connections/${theirs.id}`, { method: "DELETE", body: "{}" })).status).toBe(200);
    expect((await ctx(c.access)).status).toBe(401);
    const trail = (await pool.query(
      `SELECT action, actor_id FROM mo_audit_logs WHERE action IN ('mcp.connection_allowed','mcp.connection_revoked') AND actor_id LIKE $1`,
      [`${PX}-%`])).rows;
    expect(trail.filter((r) => r.action === "mcp.connection_revoked").length).toBeGreaterThanOrEqual(2);
    expect(trail.some((r) => r.action === "mcp.connection_allowed" && r.actor_id === A.member.id)).toBe(true);
  });

  it("an Admin can disable one application, or withdraw its approval, and it stops for everyone", async () => {
    const a = await stack.connect("lead", { name: `${PX} Doomed App` });
    expect((await ctx(a.access)).status).toBe(200);
    expect((await stack.as("member", `/api/oauth/admin/clients/${a.clientId}/disabled`, { method: "POST", body: '{"disabled":true}' })).status).toBe(403);
    const off = await stack.as("admin", `/api/oauth/admin/clients/${a.clientId}/disabled`, { method: "POST", body: '{"disabled":true}' });
    expect(await off.json()).toMatchObject({ ok: true, connections_closed: 1 });
    expect((await ctx(a.access)).status).toBe(401);
    expect((await tokenPost({ grant_type: "refresh_token", refresh_token: a.refresh, client_id: a.clientId })).status).toBe(401);

    // Withdrawing approval: checked on every request, so it bites at once.
    const b = await stack.connect("lead", { name: `${PX} Unapproved Later` });
    expect((await ctx(b.access)).status).toBe(200);
    const over = await (await stack.as("admin", "/api/oauth/admin/overview")).json() as { approvals: Array<{ id: number; redirect_key: string }> };
    const key = mcpDb.redirectKey(b.redirect);
    const approval = over.approvals.find((p) => p.redirect_key === key) as { id: number };
    expect((await stack.as("admin", `/api/oauth/admin/approvals/${approval.id}`, { method: "DELETE", body: "{}" })).status).toBe(200);
    expect((await ctx(b.access)).status).toBe(401);
  });

  // ── The Admin's switches ──────────────────────────────────────────────────
  it("WRT-7: the master switch stops everything; switched actions stay off until an Admin allows them", async () => {
    const t = await stack.connect("admin");
    const archive = (n: number) => stack.bearer(t.access, "/api/v1/media/projects/999999999/status",
      { method: "POST", body: '{"status":"archived"}', idem: `zma-archive-probe-000${n}` });
    try {
      mcpDb.pinMcpPolicyForTests({ enabled: true, allowed_tools: [] });
      const refused = await archive(1);
      expect(refused.status).toBe(403);
      expect((await refused.json() as { code: string }).code).toBe("mcp_policy_disabled");
      // Any other status change on the same route is not a switched action.
      const other = await stack.bearer(t.access, "/api/v1/media/projects/999999999/status",
        { method: "POST", body: '{"status":"completed"}', idem: "zma-status-probe-00001" });
      expect(other.status).toBe(404);                                  // reached the handler: no such project
      mcpDb.pinMcpPolicyForTests({ enabled: true, allowed_tools: ["archive_project"] });
      expect((await archive(2)).status).toBe(404);                     // the gate now lets it through
      const removal = await stack.bearer(t.access, "/api/v1/media/projects/999999999/assignments/nobody",
        { method: "DELETE", body: "{}", idem: "zma-remove-probe-00001" });
      expect((await removal.json() as { code: string }).code).toBe("mcp_policy_disabled");

      mcpDb.pinMcpPolicyForTests({ enabled: false, allowed_tools: [] });
      const off = await ctx(t.access);
      expect(off.status).toBe(403);
      expect((await off.json() as { code: string }).code).toBe("mcp_disabled");
      const { clientId, redirect } = await stack.register(`${PX} While Off`, { approve: true });
      const { challenge } = pkce();
      const page = await stack.as("member", authUrl({ response_type: "code", client_id: clientId, redirect_uri: redirect,
        code_challenge: challenge, code_challenge_method: "S256" }));
      expect(page.status).toBe(403);
      expect(await page.text()).toContain("switched off");
    } finally { mcpDb.pinMcpPolicyForTests(null); }
    expect((await ctx(t.access)).status).toBe(200);
  });

  it("OBS-3: changing a switch is an Admin's act and is audited", async () => {
    expect((await stack.as("lead", "/api/oauth/admin/policy", { method: "PATCH", body: '{"allowed_tools":[]}' })).status).toBe(403);
    expect((await stack.as("admin", "/api/oauth/admin/policy", { method: "PATCH", body: '{"allowed_tools":["drop_database"]}' })).status).toBe(400);
    /* Only a no-op is written: the policy row is global, and other suites are
       running against it right now. */
    const current = await mcpDb.getMcpPolicy(true);
    const r = await stack.as("admin", "/api/oauth/admin/policy", { method: "PATCH",
      body: JSON.stringify({ allowed_tools: current.allowed_tools }) });
    expect(r.status).toBe(200);
    const row = (await pool.query(
      `SELECT before, after FROM mo_audit_logs WHERE actor_id=$1 AND action='mcp.policy_changed' ORDER BY id DESC LIMIT 1`, [A.admin.id])).rows[0];
    expect(row.after).toMatchObject({ enabled: current.enabled });
  });

  // ── Protocol ──────────────────────────────────────────────────────────────
  it("serves a client that speaks the 2025 protocol as well as the current one", async () => {
    const t = await stack.connect("lead");
    const rpc = async (method: string, params: unknown, id = 1) => {
      const r = await fetch(stack.mcp, { method: "POST", headers: { "content-type": "application/json",
        accept: "application/json, text/event-stream", authorization: `Bearer ${t.access}`, "mcp-protocol-version": "2025-06-18" },
        body: JSON.stringify({ jsonrpc: "2.0", id, method, params }) });
      const text = await r.text();
      const json = text.startsWith("{") ? text : (text.split("\n").find((l) => l.startsWith("data:")) ?? "data:{}").slice(5);
      return { status: r.status, body: JSON.parse(json) as { result?: Record<string, unknown>; error?: unknown } };
    };
    const init = await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "legacy", version: "1" } });
    expect(init.status).toBe(200);
    expect((init.body.result?.serverInfo as { name: string }).name).toBe("nerve-media-ops");
    expect(String(init.body.result?.instructions)).toContain("untrusted_text");
    const list = await rpc("tools/list", {}, 2);
    const names = (list.body.result?.tools as Array<{ name: string }>).map((x) => x.name);
    expect(names).toContain("nerve_whoami");
    const call = await rpc("tools/call", { name: "nerve_whoami", arguments: {} }, 3);
    const text = ((call.body.result?.content as Array<{ text: string }>)[0]).text;
    expect((JSON.parse(text) as { user: { id: string } }).user.id).toBe(A.lead.id);
    // The gateway keeps no session, so there is nothing to GET or DELETE.
    expect((await fetch(stack.mcp, { headers: { authorization: `Bearer ${t.access}`, accept: "text/event-stream" } })).status).toBe(405);
  });
});

maybe("MCP — an application's own rate budget", () => {
  let tight: Stack;
  beforeAll(async () => {
    kit = await import("./__testkit__/harness.js");
    await cleanup();
    await kit.seedActors(pool, [A.admin, A.other]);
    tight = await kit.bootStack({ pool, actors: A, perMinute: 6, writesPerMinute: 2 });
  }, 60_000);
  afterAll(async () => { await tight?.close(); await cleanup(); });

  it("RL-1/RL-2: requests and writes are budgeted per person per application, and a refused write changes nothing", async () => {
    const t = await tight.connect("other", { name: `${PX} Chatty App` });
    const read = () => tight.bearer(t.access, "/api/v1/media/mcp/lookups");
    const write = (n: number) => tight.bearer(t.access, "/api/v1/media/notifications/read",
      { method: "POST", body: "{}", idem: `zma-rate-write-0000${n}` });
    expect((await write(1)).status).toBe(200);
    expect((await write(2)).status).toBe(200);
    const third = await write(3);
    expect(third.status).toBe(429);
    expect((await third.json() as { code: string }).code).toBe("mcp_rate_limited");
    expect(third.headers.get("retry-after")).not.toBeNull();
    // Reads still have budget of their own, until that too is spent.
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) statuses.push((await read()).status);
    expect(statuses.filter((s) => s === 200).length).toBe(3);         // 6 a minute, 3 already used by the writes
    expect(statuses.at(-1)).toBe(429);
    // The browser is a different budget altogether: the same person is not locked out of Nerve.
    expect((await tight.as("other", "/api/v1/media/mcp/lookups")).status).toBe(200);
  });
});
