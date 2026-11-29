/* ═══════════════════════════════════════════════════════════════════════════
   MCP INTEGRATION HARNESS — the real stack, on loopback, against the test DB

   Nothing here is mocked. A suite that uses this gets:

     · the real Nerve Media Ops API (registerMediaOpsApi), the real sign-in
       server (registerMcpOAuthApi) and the real bearer gate, wired in the
       same order server/index.ts wires them;
     · the real MCP gateway, reaching that API over HTTP exactly as it does in
       production — it is handed no database handle here either;
     · the official MCP client, so "does a real client work" is what is tested.

   The one stand-in is the browser session: a request names its person with an
   `x-actor` header instead of a session cookie. Everything a token is held to
   is real.

   Import order matters (see the integration-suite notes): call
   connectTestDatabase() BEFORE importing this module's boot functions' deps —
   which is why every server import below is a dynamic import inside a function.
   ═══════════════════════════════════════════════════════════════════════════ */
import { createHash, randomBytes } from "node:crypto";
import http, { type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { Pool } from "pg";

export interface Actor {
  id: string; role: string; team: string | null; name: string;
  /** Explicit module list. null = fall back to the group default. */
  modules?: string[] | null;
  coordinator?: boolean;
  duties?: string[];
  password?: string;
}

export const ALL_MODULES = ["home", "my-day", "projects", "pipeline", "reports", "equipment", "calendar", "team",
                            "leave", "requests", "dispatch", "smc", "library"];

/** Create (or reset) the people a suite acts as. Ids must carry the suite's prefix. */
export async function seedActors(pool: Pool, actors: Actor[]): Promise<void> {
  const { hashPassword } = await import("../../password.js");
  for (const a of actors) {
    const hash = a.password ? await hashPassword(a.password) : `seed:${a.id}`;
    await pool.query(
      `INSERT INTO users (id, full_name, email, role, team, status, password_hash, department, email_verified)
       VALUES ($1,$2,$3,$4,$5,'active',$6,'',true) ON CONFLICT (id) DO UPDATE
         SET full_name=EXCLUDED.full_name, role=EXCLUDED.role, team=EXCLUDED.team, status='active',
             password_hash=EXCLUDED.password_hash`,
      [a.id, a.name, `${a.id}@x.invalid`, a.role, a.team, hash]);
    if (a.team === "media" || a.team === "smc")
      await pool.query(
        `INSERT INTO mo_user_profiles (user_id, designation, mo_role, allowed_modules)
         VALUES ($1,$2,$3,$4::jsonb) ON CONFLICT (user_id) DO UPDATE
           SET mo_role=EXCLUDED.mo_role, allowed_modules=EXCLUDED.allowed_modules, designation=EXCLUDED.designation`,
        [a.id, "Test crew", a.coordinator ? "coordinator" : "employee",
         a.modules === null ? null : JSON.stringify(a.modules ?? ALL_MODULES)]);
    for (const code of a.duties ?? [])
      await pool.query(
        `INSERT INTO mo_user_duties (user_id, duty_flag_id) SELECT $1, id FROM mo_duty_flags WHERE code=$2
         ON CONFLICT DO NOTHING`, [a.id, code]);
  }
}

/**
 * Remove everything the MCP tables hold for a suite's people and applications.
 *
 * A suite's own cleanup then removes its people LAST, and does not delete their
 * notifications first: mo_notifications goes with the user (ON DELETE CASCADE),
 * in the same statement. Deleting the notices separately leaves a moment in
 * which a fixture Admin is still there with nothing to show for it — and the
 * suites that check "every Admin was told" run alongside these and see it.
 */
export async function cleanupMcp(pool: Pool, px: string): Promise<void> {
  const like = `${px}-%`;
  await pool.query(`DELETE FROM mcp_tool_calls WHERE user_id LIKE $1`, [like]);
  await pool.query(`DELETE FROM mcp_idempotency WHERE user_id LIKE $1`, [like]);
  await pool.query(`DELETE FROM mcp_oauth_codes WHERE user_id LIKE $1`, [like]);
  await pool.query(`DELETE FROM mcp_oauth_grants WHERE user_id LIKE $1`, [like]);
  await pool.query(`DELETE FROM mcp_oauth_clients WHERE client_name LIKE $1`, [`${px} %`]);
  await pool.query(`DELETE FROM mcp_oauth_redirect_approvals WHERE label LIKE $1`, [`${px} %`]);
}

const listen = (server: Server) => new Promise<number>((resolve) => {
  server.listen(0, "127.0.0.1", () => resolve((server.address() as AddressInfo).port));
});

export interface Stack {
  /** http://127.0.0.1:<port> — the Nerve API (also the OAuth issuer). */
  api: string;
  /** http://127.0.0.1:<port>/mcp — the gateway's MCP endpoint. */
  mcp: string;
  gatewayOrigin: string;
  signingSecret: string;
  close(): Promise<void>;
  /** A browser request as this actor (the session stand-in). */
  as(actor: string, path: string, init?: RequestInit): Promise<Response>;
  /** A request carrying a bearer token, straight at the API. */
  bearer(token: string, path: string, init?: RequestInit & { idem?: string }): Promise<Response>;
  /** Register an application. Not approved unless `approve` is set. */
  register(name: string, opts?: { redirect?: string; approve?: boolean }): Promise<{ clientId: string; redirect: string }>;
  /** The whole sign-in for one actor: consent, code, tokens. */
  connect(actor: string, opts?: { scopes?: string[]; clientId?: string; redirect?: string; name?: string }):
    Promise<{ access: string; refresh: string; clientId: string; scope: string; redirect: string }>;
  /** An MCP client connected to the gateway with this token. */
  client(token: string): Promise<McpTestClient>;
  /** Every route registered on the API, as Express knows it: method and path beneath /api. */
  routes(): Array<{ method: string; path: string }>;
}

export interface McpTestClient {
  tools(): Promise<string[]>;
  toolDefs(): Promise<Array<{ name: string; description?: string; inputSchema: Record<string, unknown>; annotations?: Record<string, unknown> }>>;
  /** Call a tool; the JSON it returned and whether it was an error. */
  call(name: string, args?: Record<string, unknown>): Promise<{ data: Record<string, unknown>; isError: boolean }>;
  /** Propose, then confirm with the returned token. Returns both steps. */
  confirm(name: string, args?: Record<string, unknown>): Promise<{
    proposal: Record<string, unknown>; done: Record<string, unknown>; isError: boolean; token: string }>;
  close(): Promise<void>;
}

export interface BootOptions {
  pool: Pool;
  /** name → person. `x-actor: <name>` selects one. */
  actors: Record<string, Actor>;
  perMinute?: number;
  writesPerMinute?: number;
  /** Wrap how the gateway reaches Nerve — to make Nerve fail on purpose. */
  gatewayFetch?: (real: typeof fetch) => typeof fetch;
}

export async function bootStack(o: BootOptions): Promise<Stack> {
  const express = (await import("express")).default;
  const { registerMediaOpsApi, moRoleOf, isMcpEligible } = await import("../../mediaops-api.js");
  const { registerMcpOAuthApi } = await import("../../mcp-oauth-routes.js");
  const { createMcpBearerGate, bearerTokenOf } = await import("../../mcp-access.js");
  const { protectedResourceMetadataUrl } = await import("../../mcp-oauth-metadata.js");
  const { bootstrapMcpDatabase, approveRedirectKeys, redirectKey, resetMcpPolicyCache } = await import("../../mcp-db.js");
  const { getUserById } = await import("../../db.js");
  const { verifyPassword } = await import("../../password.js");
  const { jsonErrorHandler } = await import("../../upload-guard.js");
  const { createGatewayApp } = await import("../app.js");
  await bootstrapMcpDatabase();
  resetMcpPolicyCache();

  // Ports first: each side has to be told the other's public address.
  const apiServer = http.createServer(), gwServer = http.createServer();
  const [apiPort, gwPort] = await Promise.all([listen(apiServer), listen(gwServer)]);
  const api = `http://127.0.0.1:${apiPort}`, gatewayOrigin = `http://127.0.0.1:${gwPort}`, mcp = `${gatewayOrigin}/mcp`;
  const signingSecret = `test-mcp-signing-secret-${randomBytes(16).toString("hex")}`;

  // ── Nerve, wired as server/index.ts wires it ──────────────────────────────
  const app = express();
  app.set("trust proxy", 1);
  app.use(express.json());
  type Req = import("express").Request & { _actor?: string };
  const actorOf = (req: Req) => o.actors[String(req._actor ?? req.headers["x-actor"] ?? "")];
  const sessionUser = async (req: Req) => {
    const a = actorOf(req);
    if (!a) return null;
    const u = await getUserById(a.id);
    return u && (!(u as { status?: string }).status || (u as { status?: string }).status === "active") ? u : null;
  };
  const eligible = (u: { id: string; role: string; team: string | null }) => isMcpEligible({ id: u.id, role: u.role, team: u.team });
  registerMcpOAuthApi(app, {
    issuer: api, resourceUrl: mcp, secret: "integration-test-consent-secret",
    getSessionUser: (req) => sessionUser(req as Req) as never,
    loadUser: (id) => getUserById(id) as never,
    login: async (req, email, password) => {
      const hit = Object.entries(o.actors).find(([, a]) => `${a.id}@x.invalid` === email.toLowerCase());
      const u = hit ? await getUserById(hit[1].id) : null;
      if (!hit || !u || !(await verifyPassword(password, u.password_hash)))
        return { ok: false as const, message: "Invalid email or password." };
      (req as Req)._actor = hit[0];
      return { ok: true as const };
    },
    logout: async (req) => { (req as Req)._actor = "__nobody__"; delete req.headers["x-actor"]; },
    eligible: eligible as never,
    isAdmin: (u) => moRoleOf({ id: u.id, role: u.role, team: u.team }) === "admin",
    auditRoleOf: (u) => moRoleOf({ id: u.id, role: u.role, team: u.team }) ?? (u.team === "creator" ? "creator" : null),
  });
  const gate = createMcpBearerGate({
    loadUser: (id) => getUserById(id) as never, eligible: eligible as never,
    resourceMetadataUrl: protectedResourceMetadataUrl(mcp),
    perMinute: o.perMinute ?? 5000, writesPerMinute: o.writesPerMinute ?? 5000,
  });
  app.use("/api", (req, res, next) => {
    if (req.path === "/health" || req.path.startsWith("/auth/") || req.path.startsWith("/v1/public/")) return next();
    if (bearerTokenOf(req) !== null) return gate(req, res, next);
    void sessionUser(req as Req).then((u) => {
      if (!u) return res.status(401).json({ message: "Authentication required." });
      res.locals.currentUser = u;
      next();
    }).catch(next);
  });
  const noLimit = (_q: unknown, _s: unknown, n: () => void) => n();
  registerMediaOpsApi(app as never, {
    asyncHandler: (fn) => (req, res, next) => { void fn(req, res, next).catch(next); },
    sendError: (res, status, message) => { res.status(status).json({ message }); },
    getSingleParam: (v) => (Array.isArray(v) ? v[0] : v),
    otpSendLimiter: noLimit as never, otpVerifyLimiter: noLimit as never, kioskPinLimiter: noLimit as never,
  });
  app.use(jsonErrorHandler);
  apiServer.on("request", app);

  // ── The gateway: no database, one secret of its own ───────────────────────
  const gw = createGatewayApp({
    port: gwPort, host: "127.0.0.1", nerveApiBaseUrl: api, publicUrl: mcp, issuer: api,
    signingSecret, requestTimeoutMs: 20_000, allowedOrigins: [],
  }, o.gatewayFetch ? { fetchImpl: o.gatewayFetch(fetch) } : {});
  gwServer.on("request", gw.app);

  const as: Stack["as"] = (actor, path, init = {}) =>
    fetch(`${api}${path}`, { ...init, redirect: "manual",
      headers: { "x-actor": actor, ...(init.body && typeof init.body === "string" && !("content-type" in ((init.headers ?? {}) as Record<string, string>))
        ? { "content-type": "application/json" } : {}), ...(init.headers as Record<string, string> | undefined) } });
  const bearer: Stack["bearer"] = (token, path, init = {}) => {
    const { idem, ...rest } = init;
    return fetch(`${api}${path}`, { ...rest, headers: {
      Authorization: `Bearer ${token}`, ...(rest.body ? { "content-type": "application/json" } : {}),
      ...(idem ? { "x-idempotency-key": idem } : {}), ...(rest.headers as Record<string, string> | undefined) } });
  };

  const register: Stack["register"] = async (name, opts = {}) => {
    /* Approval is by return address, and approvals are one table for every
       suite. The path carries the suite's own prefix so that one suite cleaning
       up its approval cannot un-approve an application another suite is using. */
    const slug = name.split(" ")[0].toLowerCase().replace(/[^a-z0-9]/g, "") || "app";
    const redirect = opts.redirect ?? `http://localhost:${40000 + Math.floor(Math.random() * 9000)}/callback-${slug}`;
    const r = await fetch(`${api}/api/oauth/register`, { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ client_name: name, redirect_uris: [redirect], token_endpoint_auth_method: "none" }) });
    if (r.status !== 201) throw new Error(`register failed: ${r.status} ${await r.text()}`);
    const clientId = String((await r.json() as { client_id: string }).client_id);
    if (opts.approve) await approveRedirectKeys([redirectKey(redirect) as string], name, o.actors[Object.keys(o.actors)[0]].id);
    return { clientId, redirect };
  };

  const connect: Stack["connect"] = async (actor, opts = {}) => {
    const reg = opts.clientId && opts.redirect
      ? { clientId: opts.clientId, redirect: opts.redirect }
      : await register(opts.name ?? `${o.actors[actor].id.split("-")[0]} Test App`, { approve: true });
    const verifier = randomBytes(32).toString("base64url");
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const q = new URLSearchParams({ response_type: "code", client_id: reg.clientId, redirect_uri: reg.redirect,
      code_challenge: challenge, code_challenge_method: "S256", state: "st-123", resource: mcp,
      ...(opts.scopes ? { scope: opts.scopes.join(" ") } : {}) });
    const page = await as(actor, `/api/oauth/authorize?${q}`);
    const html = await page.text();
    const t = /name="t" value="([^"]+)"/.exec(html)?.[1];
    if (page.status !== 200 || !t) throw new Error(`consent page not shown (${page.status}): ${html.replace(/<style>[\s\S]*?<\/style>/, "").slice(0, 400)}`);
    const want = opts.scopes ?? ["nerve.media.read", "nerve.media.write", "nerve.media.decide"];
    const form = new URLSearchParams({ action: "allow", t,
      ...(want.includes("nerve.media.write") ? { scope_write: "on" } : {}),
      ...(want.includes("nerve.media.decide") ? { scope_decide: "on" } : {}) });
    const decided = await as(actor, "/api/oauth/authorize", { method: "POST", body: form.toString(),
      headers: { "content-type": "application/x-www-form-urlencoded" } });
    const loc = decided.headers.get("location");
    if (decided.status !== 303 || !loc) throw new Error(`consent not accepted (${decided.status}): ${(await decided.text()).slice(0, 300)}`);
    const code = new URL(loc).searchParams.get("code");
    if (!code) throw new Error(`no code in redirect: ${loc}`);
    const tok = await fetch(`${api}/api/oauth/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "authorization_code", code, client_id: reg.clientId,
        redirect_uri: reg.redirect, code_verifier: verifier }).toString() });
    const body = await tok.json() as Record<string, string>;
    if (!tok.ok) throw new Error(`token exchange failed: ${JSON.stringify(body)}`);
    return { access: body.access_token, refresh: body.refresh_token, clientId: reg.clientId, scope: body.scope, redirect: reg.redirect };
  };

  const client: Stack["client"] = async (token) => {
    const { Client, StreamableHTTPClientTransport } = await import("@modelcontextprotocol/client");
    const c = new Client({ name: "nerve-mcp-tests", version: "1.0.0" });
    await c.connect(new StreamableHTTPClientTransport(new URL(mcp), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
    const call: McpTestClient["call"] = async (name, args = {}) => {
      const r = await c.callTool({ name, arguments: args });
      const text = (r.content as Array<{ type: string; text?: string }>).find((x) => x.type === "text")?.text ?? "{}";
      let data: Record<string, unknown>;
      try { data = JSON.parse(text) as Record<string, unknown>; } catch { data = { raw: text }; }
      return { data, isError: !!r.isError };
    };
    return {
      tools: async () => (await c.listTools()).tools.map((t) => t.name).sort(),
      toolDefs: async () => (await c.listTools()).tools as never,
      call,
      confirm: async (name, args = {}) => {
        const first = await call(name, args);
        const token2 = String(first.data.confirm_token ?? "");
        if (first.isError || !token2) return { proposal: first.data, done: first.data, isError: true, token: "" };
        const second = await call(name, { ...args, confirm_token: token2 });
        return { proposal: first.data, done: second.data, isError: second.isError, token: token2 };
      },
      close: () => c.close(),
    };
  };

  const routes: Stack["routes"] = () => {
    type Layer = { route?: { path: string | string[]; methods: Record<string, boolean> } };
    const stack = ((app as unknown as { _router: { stack: Layer[] } })._router?.stack ?? []);
    const out: Array<{ method: string; path: string }> = [];
    for (const layer of stack) {
      if (!layer.route) continue;
      for (const path of [layer.route.path].flat())
        for (const m of Object.keys(layer.route.methods))
          if (typeof path === "string" && path.startsWith("/api/") && m !== "_all")
            out.push({ method: m.toUpperCase(), path: path.slice(4) });
    }
    return out;
  };

  return {
    api, mcp, gatewayOrigin, signingSecret, as, bearer, register, connect, client, routes,
    close: async () => {
      await gw.close().catch(() => {});
      await Promise.all([apiServer, gwServer].map((s) => new Promise<void>((r) => {
        s.closeAllConnections?.(); s.close(() => r());
      })));
    },
  };
}
