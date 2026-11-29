/* ═══════════════════════════════════════════════════════════════════════════
   NERVE MEDIA OPS — MCP: THE SIGN-IN SERVER (OAuth 2.1)

   How an AI client comes to hold a token for one Media Ops person, without
   that person ever typing their Nerve password into the client:

     1. the client registers itself                    POST /api/oauth/register
     2. it sends the person to Nerve                    GET  /api/oauth/authorize
     3. the person signs in to NERVE, sees which application is asking and
        for what, and allows or refuses                 POST /api/oauth/authorize
     4. the client swaps the one-time code for tokens   POST /api/oauth/token
     5. either side can end it                          POST /api/oauth/revoke

   WHAT MAKES THIS SAFE TO PUT ON THE INTERNET

     · PKCE (S256) is mandatory: an intercepted code is useless without the
       verifier that never left the client.
     · A redirect address must match one the client registered, exactly. An
       error is only ever sent to a redirect address AFTER that match; before
       it, the person sees a page here and nothing is sent anywhere.
     · An application nobody has approved cannot get a code. A Media Ops Admin
       approves an application once, by where it sends people back; that
       covers every later registration of the same application.
     · Only Media Ops (and Creator Network) people can connect. Everyone else
       is told so and nothing is issued.
     · The consent form carries a token bound to the signed-in person, the
       exact request and a ten-minute expiry, so a page elsewhere cannot
       submit it for them. Every page here refuses to be framed.

   These routes are registered BEFORE the /api gate: some are public by
   nature (a client has no session), and the ones that need a person resolve
   the session themselves and never accept a bearer token.
   ═══════════════════════════════════════════════════════════════════════════ */
import express, { type Express, type NextFunction, type Request, type RequestHandler, type Response } from "express";
import rateLimit from "express-rate-limit";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { pool } from "./db.js";
import { buildAuthorizationServerMetadata } from "./mcp-oauth-metadata.js";
import {
  MCP_SCOPES, MCP_SCOPE_LABEL, MCP_SCOPE_READ, MCP_SCOPE_WRITE, MCP_SCOPE_DECIDE, MCP_SWITCHABLE_TOOLS,
  approveRedirectKeys, approvedKeySet, clientIsApproved, clientSecretMatches, createAuthCode, exchangeAuthCode,
  getClient, getGrant, getMcpPolicy, listClients, listGrants, listRedirectApprovals, listToolCalls,
  parseRedirectUri, redirectKey, redirectMatches, registerClient, removeRedirectApproval, revokeByToken,
  revokeGrant, revokeGrantsOfClient, rotateRefreshToken, setClientDisabled, setMcpPolicy,
  type McpClient, type McpScope, type McpSwitchableTool,
} from "./mcp-db.js";

export interface McpOAuthUser {
  id: string; role: string; team: string | null; full_name?: string; email?: string;
  password_hash?: string | null; status?: string | null;
  [k: string]: unknown;
}

export interface McpOAuthDeps {
  /** Public origin of Nerve, no trailing slash. This is the OAuth issuer. */
  issuer: string;
  /** Public address of the MCP server — what the tokens are issued FOR. */
  resourceUrl: string;
  /** Signs the consent form. The session secret is the right key: same trust. */
  secret: string;
  /** The signed-in person behind this browser request, or null. */
  getSessionUser: (req: Request) => Promise<McpOAuthUser | null>;
  /** Check an email and password exactly as /api/auth/login does, and start the session. */
  login: (req: Request, email: string, password: string) => Promise<{ ok: true } | { ok: false; message: string }>;
  logout: (req: Request, res: Response) => Promise<void>;
  loadUser: (id: string) => Promise<McpOAuthUser | null>;
  /** May this person connect an application at all? */
  eligible: (user: McpOAuthUser) => Promise<boolean>;
  /** A Media Ops Admin: approves applications, sets policy, revokes anyone's connection. */
  isAdmin: (user: McpOAuthUser) => boolean;
  /** The role to write in the audit trail ('admin' | 'team_lead' | 'employee' | 'creator' | null). */
  auditRoleOf: (user: McpOAuthUser) => string | null;
  /** The same limiter that guards /api/auth/login. */
  loginLimiter?: RequestHandler;
}

const CONSENT_TTL_MS = 10 * 60 * 1000;
const b64u = (s: string) => Buffer.from(s, "utf8").toString("base64url");
const unb64u = (s: string) => Buffer.from(s, "base64url").toString("utf8");

const esc = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string));

const stripSlash = (u: string) => u.replace(/\/+$/, "");

/** The authorization request, as validated: exactly what consent is given to. */
interface AuthRequest {
  client_id: string; redirect_uri: string; scope: string; state: string;
  code_challenge: string; resource: string;
}
const AUTH_FIELDS: Array<keyof AuthRequest> = ["client_id", "redirect_uri", "scope", "state", "code_challenge", "resource"];

export function registerMcpOAuthApi(app: Express, deps: McpOAuthDeps): void {
  const issuer = stripSlash(deps.issuer);
  const resourceUrl = stripSlash(deps.resourceUrl);
  const form = express.urlencoded({ extended: false, limit: "64kb" });
  const wrap = (fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>): RequestHandler =>
    (req, res, next) => { void fn(req, res, next).catch(next); };

  const perIp = (max: number, windowMs: number, what: string) => rateLimit({
    windowMs, max, standardHeaders: "draft-7", legacyHeaders: false,
    message: { error: "temporarily_unavailable", error_description: `Too many ${what}. Try again shortly.` },
  });
  const registerLimiter = perIp(120, 60 * 60_000, "registrations");
  const tokenLimiter = perIp(120, 60_000, "token requests");
  const pageLimiter = perIp(120, 60_000, "requests");
  const loginLimiter: RequestHandler = deps.loginLimiter ?? ((_q, _s, n) => n());

  /* Machine endpoints are called by clients on other origins (a browser-based
     client included). No cookie is ever read on them, so any origin may call. */
  const cors: RequestHandler = (req, res, next) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, MCP-Protocol-Version");
    res.setHeader("Access-Control-Max-Age", "600");
    if (req.method === "OPTIONS") { res.status(204).end(); return; }
    next();
  };
  const noStore: RequestHandler = (_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Pragma", "no-cache");
    next();
  };

  async function audit(actor: McpOAuthUser, action: string, entityUid: string | null,
                       before: unknown, after: unknown, req: Request): Promise<void> {
    await pool.query(
      `INSERT INTO mo_audit_logs (actor_id, actor_role, action, entity_type, entity_id, before, after, ip, user_agent, entity_uid)
       VALUES ($1,$2,$3,'mcp',NULL,$4,$5,$6,$7,$8)`,
      [actor.id, deps.auditRoleOf(actor), action, before ? JSON.stringify(before) : null,
       after ? JSON.stringify(after) : null, req.ip ?? null, (req.headers["user-agent"] as string) ?? null, entityUid])
      .catch(() => { /* the trail must never break the request */ });
  }

  // ── Discovery ─────────────────────────────────────────────────────────────
  const metadata = () => buildAuthorizationServerMetadata(issuer);
  /* The same document at both addresses: the well-known one is what a client
     derives from the issuer; the /api one is reachable through the proxy rule
     every Nerve install already has, which is what the gateway reads. */
  app.options(["/.well-known/oauth-authorization-server", "/api/oauth/metadata"], cors);
  app.get(["/.well-known/oauth-authorization-server", "/api/oauth/metadata"], cors, (_req, res) => {
    res.setHeader("Cache-Control", "public, max-age=300");
    res.json(metadata());
  });

  // ── 1. Dynamic client registration (RFC 7591) ─────────────────────────────
  app.options("/api/oauth/register", cors);
  app.post("/api/oauth/register", cors, noStore, registerLimiter, wrap(async (req, res) => {
    const b = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
    const bad = (description: string, error = "invalid_client_metadata") =>
      res.status(400).json({ error, error_description: description });

    const uris = Array.isArray(b.redirect_uris) ? (b.redirect_uris as unknown[]).map((u) => String(u)) : [];
    if (!uris.length || uris.length > 10) return bad("redirect_uris must list between 1 and 10 addresses.", "invalid_redirect_uri");
    for (const u of uris)
      if (!parseRedirectUri(u))
        return bad(`"${u.slice(0, 200)}" is not an acceptable redirect address. Use https, or http on localhost.`,
          "invalid_redirect_uri");

    const method = String(b.token_endpoint_auth_method ?? "none");
    if (!["none", "client_secret_post", "client_secret_basic"].includes(method))
      return bad("token_endpoint_auth_method must be none, client_secret_post or client_secret_basic.");
    const grants = Array.isArray(b.grant_types) ? (b.grant_types as unknown[]).map(String) : ["authorization_code", "refresh_token"];
    if (!grants.includes("authorization_code")) return bad("grant_types must include authorization_code.");
    if (grants.some((g) => !["authorization_code", "refresh_token"].includes(g)))
      return bad("Only the authorization_code and refresh_token grants are supported.");
    const responses = Array.isArray(b.response_types) ? (b.response_types as unknown[]).map(String) : ["code"];
    if (responses.some((r) => r !== "code")) return bad("Only the code response type is supported.");

    const text = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
    const httpsUrl = (v: unknown) => {
      const s = text(v, 500);
      if (!s) return null;
      try { return new URL(s).protocol === "https:" ? s : null; } catch { return null; }
    };
    /* The name is shown to a person deciding whether to trust the application,
       so it is stripped to plain characters: nothing that can pose as markup
       or as a second line of the consent screen. */
    const name = (text(b.client_name, 80) ?? "Unnamed application").replace(/[^\p{L}\p{N} ._\-()&+/']/gu, "").trim()
      || "Unnamed application";

    const { client, client_secret } = await registerClient({
      client_name: name, redirect_uris: uris,
      token_endpoint_auth_method: method as McpClient["token_endpoint_auth_method"],
      client_uri: httpsUrl(b.client_uri), logo_uri: httpsUrl(b.logo_uri),
      software_id: text(b.software_id, 120), software_version: text(b.software_version, 60), ip: req.ip ?? null,
    });
    res.status(201).json({
      client_id: client.client_id,
      ...(client_secret ? { client_secret, client_secret_expires_at: 0 } : {}),
      client_id_issued_at: Math.floor(new Date(client.created_at).getTime() / 1000),
      client_name: client.client_name,
      redirect_uris: client.redirect_uris,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: client.token_endpoint_auth_method,
      scope: MCP_SCOPES.join(" "),
    });
  }));

  // ── Pages ─────────────────────────────────────────────────────────────────
  const page = (res: Response, status: number, title: string, body: string, opts: { nonce?: string } = {}) => {
    res.status(status);
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Content-Security-Policy",
      `default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'; `
      + (opts.nonce ? `script-src 'nonce-${opts.nonce}'; connect-src 'self'` : `script-src 'none'`));
    res.send(`<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>${esc(title)} · Nerve</title><style>${CSS}</style></head>
<body><main class="card"><div class="brand"><span class="mark">N</span><span>Nerve <b>Media Ops</b></span></div>
${body}</main></body></html>`);
  };
  const errorPage = (res: Response, status: number, heading: string, detail: string) =>
    page(res, status, heading, `<h1>${esc(heading)}</h1><p class="muted">${esc(detail)}</p>
<p class="muted small">You can close this window and try again from the application.</p>`);

  // ── Request validation ────────────────────────────────────────────────────
  type Validated =
    | { ok: true; ar: AuthRequest; client: McpClient }
    | { ok: false; redirect: false; heading: string; detail: string }
    | { ok: false; redirect: true; redirectUri: string; state: string; error: string; description: string };

  async function validate(q: Record<string, unknown>): Promise<Validated> {
    const s = (k: string) => (typeof q[k] === "string" ? (q[k] as string) : "");
    const stop = (heading: string, detail: string): Validated => ({ ok: false, redirect: false, heading, detail });

    const client = await getClient(s("client_id"));
    if (!client) return stop("Unknown application",
      "This sign-in link names an application Nerve does not know. Start again from the application.");
    if (client.disabled_at) return stop("Application disabled",
      "A Media Ops Admin has disabled this application for Nerve.");
    const redirectUri = s("redirect_uri") || (client.redirect_uris.length === 1 ? client.redirect_uris[0] : "");
    if (!redirectUri || !client.redirect_uris.some((u) => redirectMatches(u, redirectUri)))
      return stop("Sign-in link not valid",
        "The return address in this link is not one the application registered, so nothing was sent to it.");

    // From here the redirect address is trusted, so errors go back to the client.
    const state = s("state").slice(0, 2000);
    const back = (error: string, description: string): Validated =>
      ({ ok: false, redirect: true, redirectUri, state, error, description });
    if (s("response_type") !== "code") return back("unsupported_response_type", "Only response_type=code is supported.");
    const challenge = s("code_challenge");
    if (!/^[A-Za-z0-9_-]{43,128}$/.test(challenge)) return back("invalid_request", "A PKCE code_challenge is required.");
    if ((s("code_challenge_method") || "plain") !== "S256")
      return back("invalid_request", "code_challenge_method must be S256.");
    const resource = s("resource");
    if (resource) {
      /* RFC 8707: the token is for the MCP server and nothing else. A client
         that names the bare origin means the same server; anything else is
         asking for a token for somewhere Nerve does not issue them. */
      const want = stripSlash(resource).toLowerCase();
      const ok = want === resourceUrl.toLowerCase() || want === new URL(resourceUrl).origin.toLowerCase();
      if (!ok) return back("invalid_target", "This server does not issue tokens for that resource.");
    }
    const asked = s("scope").split(/\s+/).filter(Boolean);
    const known = asked.filter((x): x is McpScope => (MCP_SCOPES as readonly string[]).includes(x));
    if (asked.length && !known.length) return back("invalid_scope", "None of the requested scopes are supported.");
    const scopes = new Set<McpScope>(known.length ? known : MCP_SCOPES);
    scopes.add(MCP_SCOPE_READ);                       // every connection can at least read
    const scope = MCP_SCOPES.filter((x) => scopes.has(x)).join(" ");
    return { ok: true, client, ar: { client_id: client.client_id, redirect_uri: redirectUri, scope, state,
                                     code_challenge: challenge, resource: resourceUrl } };
  }

  const sendBack = (res: Response, redirectUri: string, params: Record<string, string>) => {
    const u = new URL(redirectUri);
    for (const [k, v] of Object.entries(params)) if (v) u.searchParams.set(k, v);
    u.searchParams.set("iss", issuer);                // RFC 9207: which server answered
    res.setHeader("Cache-Control", "no-store");
    res.redirect(303, u.toString());
  };

  // ── The consent token ─────────────────────────────────────────────────────
  /* Binds a form to the request it was rendered for, the person it was
     rendered for (empty before sign-in) and an expiry. A form from another
     site, an edited request, or yesterday's tab all fail to verify. */
  const seal = (ar: AuthRequest, userId: string, purpose: string, now = Date.now()) => {
    const exp = now + CONSENT_TTL_MS;
    const payload = b64u(JSON.stringify(AUTH_FIELDS.map((k) => ar[k])));
    const mac = createHmac("sha256", deps.secret).update(`mcp-consent|${purpose}|${userId}|${payload}|${exp}`).digest("base64url");
    return `${exp}.${payload}.${mac}`;
  };
  const unseal = (token: string, userId: string, purpose: string): AuthRequest | null => {
    const [expRaw, payload, mac] = String(token ?? "").split(".");
    const exp = Number(expRaw);
    if (!payload || !mac || !Number.isFinite(exp) || exp < Date.now()) return null;
    const want = createHmac("sha256", deps.secret).update(`mcp-consent|${purpose}|${userId}|${payload}|${exp}`).digest("base64url");
    const a = Buffer.from(mac), b = Buffer.from(want);
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
    try {
      const vals = JSON.parse(unb64u(payload)) as unknown[];
      if (!Array.isArray(vals) || vals.length !== AUTH_FIELDS.length) return null;
      return Object.fromEntries(AUTH_FIELDS.map((k, i) => [k, String(vals[i] ?? "")])) as unknown as AuthRequest;
    } catch { return null; }
  };

  const whereTo = (uri: string) => {
    const p = parseRedirectUri(uri);
    if (!p) return uri;
    return p.kind === "loopback" ? "an application on this computer" : p.kind === "https" ? p.url.host : `${p.url.protocol}//…`;
  };
  const appCard = (client: McpClient, ar: AuthRequest) => `
<div class="app"><div class="appname">${esc(client.client_name)}</div>
<div class="muted small">Sends you back to <b>${esc(whereTo(ar.redirect_uri))}</b></div></div>`;

  function renderLogin(res: Response, client: McpClient, ar: AuthRequest, error = "") {
    page(res, error ? 401 : 200, "Sign in", `
<h1>Sign in to connect</h1>
<p class="muted">Sign in with your Nerve account to connect this application to your Media Ops work.</p>
${appCard(client, ar)}
${error ? `<p class="err" role="alert">${esc(error)}</p>` : ""}
<form method="post" action="/api/oauth/authorize" autocomplete="on">
<input type="hidden" name="action" value="login"><input type="hidden" name="t" value="${esc(seal(ar, "", "login"))}">
<label>Email<input type="email" name="email" required autofocus autocomplete="username"></label>
<label>Password<input type="password" name="password" required autocomplete="current-password"></label>
<button class="primary" type="submit">Sign in</button></form>
<p class="muted small">Your password is entered here, on Nerve. The application never sees it.</p>`);
  }

  function renderConsent(res: Response, user: McpOAuthUser, client: McpClient, ar: AuthRequest) {
    const asked = ar.scope.split(" ") as McpScope[];
    const row = (s: McpScope, fixed: boolean) => `
<label class="scope${fixed ? " fixed" : ""}"><input type="checkbox" name="scope_${esc(s.split(".").pop())}" ${fixed ? "checked disabled" : "checked"}>
<span><b>${esc(MCP_SCOPE_LABEL[s].title)}</b><span class="muted small">${esc(MCP_SCOPE_LABEL[s].detail)}</span></span></label>`;
    page(res, 200, "Allow access", `
<h1>Connect to your Media Ops?</h1>
${appCard(client, ar)}
<p class="muted">Signed in as <b>${esc(user.full_name ?? user.email ?? user.id)}</b>. This application will act as you — it can never see or do more than you can in Nerve.</p>
<form method="post" action="/api/oauth/authorize">
<input type="hidden" name="t" value="${esc(seal(ar, user.id, "consent"))}">
<div class="scopes">${row(MCP_SCOPE_READ, true)}
${asked.includes(MCP_SCOPE_WRITE) ? row(MCP_SCOPE_WRITE, false) : ""}
${asked.includes(MCP_SCOPE_DECIDE) ? row(MCP_SCOPE_DECIDE, false) : ""}</div>
<p class="muted small">Media Ops only. It cannot reach Branding, Design, Outreach, settings or anyone's password. You can disconnect it at any time under Connected apps.</p>
<div class="row"><button class="ghost" type="submit" name="action" value="deny">Cancel</button>
<button class="primary" type="submit" name="action" value="allow">Allow</button></div></form>
<form method="post" action="/api/oauth/authorize" class="switch">
<input type="hidden" name="action" value="logout"><input type="hidden" name="t" value="${esc(seal(ar, user.id, "consent"))}">
<button class="link" type="submit">Not ${esc((user.full_name ?? "you").split(" ")[0])}? Use another account</button></form>`);
  }

  function renderApproval(res: Response, user: McpOAuthUser, client: McpClient, ar: AuthRequest, pending: string[]) {
    if (!deps.isAdmin(user))
      return page(res, 403, "Waiting for approval", `
<h1>This application is not approved yet</h1>
${appCard(client, ar)}
<p class="muted">A Media Ops Admin has to approve an application once before anyone can connect it. Ask an Admin to open <b>Connected apps</b> in Nerve and approve <b>${esc(client.client_name)}</b>, then try again from the application.</p>`);
    page(res, 200, "Approve application", `
<h1>Approve this application for Media Ops?</h1>
${appCard(client, ar)}
<p class="muted">Nobody has connected this application before. Approving it lets <b>every Media Ops person</b> connect it to their own account — each still signs in and agrees for themselves.</p>
<ul class="keys">${pending.map((k) => `<li><code>${esc(k)}</code></li>`).join("")}</ul>
<p class="muted small">Approve only an application you recognise. The name above is chosen by the application; the address is what Nerve actually checks.</p>
<form method="post" action="/api/oauth/authorize">
<input type="hidden" name="t" value="${esc(seal(ar, user.id, "approve"))}">
<div class="row"><button class="ghost" type="submit" name="action" value="deny">Cancel</button>
<button class="primary" type="submit" name="action" value="approve_app">Approve and continue</button></div></form>`);
  }

  /** Everything between "the request is valid" and "show the right page". */
  async function proceed(req: Request, res: Response, client: McpClient, ar: AuthRequest, loginError = "") {
    const user = await deps.getSessionUser(req);
    if (!user) return renderLogin(res, client, ar, loginError);
    if (!(await deps.eligible(user)))
      return page(res, 403, "Not available", `
<h1>Connected apps are for Media Ops</h1>
<p class="muted">You are signed in as <b>${esc(user.full_name ?? user.email ?? user.id)}</b>, and this connection is available to Media Ops and Creator Network members only.</p>
<form method="post" action="/api/oauth/authorize" class="switch">
<input type="hidden" name="action" value="logout"><input type="hidden" name="t" value="${esc(seal(ar, user.id, "consent"))}">
<button class="link" type="submit">Use another account</button></form>`);
    if (!(await getMcpPolicy(true)).enabled)
      return page(res, 403, "Switched off", `
<h1>Connected apps are switched off</h1>
<p class="muted">A Media Ops Admin has switched off connected applications for Nerve. Nothing was connected.</p>`);
    const approved = await approvedKeySet();
    if (!clientIsApproved(client, approved)) {
      const pending = [...new Set(client.redirect_uris.map((u) => redirectKey(u)).filter((k): k is string => !!k && !approved.has(k)))];
      return renderApproval(res, user, client, ar, pending);
    }
    return renderConsent(res, user, client, ar);
  }

  // ── 2. The authorization endpoint ─────────────────────────────────────────
  app.get("/api/oauth/authorize", pageLimiter, wrap(async (req, res) => {
    const v = await validate(req.query as Record<string, unknown>);
    if (!v.ok) {
      if (!v.redirect) return errorPage(res, 400, v.heading, v.detail);
      return sendBack(res, v.redirectUri, { error: v.error, error_description: v.description, state: v.state });
    }
    return proceed(req, res, v.client, v.ar);
  }));

  // ── 3. Sign-in, approval and the decision ─────────────────────────────────
  app.post("/api/oauth/authorize", pageLimiter, form, wrap(async (req, res, next) => {
    const b = (req.body ?? {}) as Record<string, string>;
    const action = String(b.action ?? "");
    const stale = () => errorPage(res, 400, "This page has expired",
      "For your safety a sign-in page is only good for ten minutes. Start again from the application.");

    if (action === "login") {
      const ar = unseal(b.t, "", "login");
      if (!ar) return stale();
      const client = await getClient(ar.client_id);
      if (!client || client.disabled_at) return stale();
      // Same budget as the ordinary sign-in page: this is the same password.
      return loginLimiter(req, res, (err?: unknown) => {
        if (err) return next(err);
        void (async () => {
          const r = await deps.login(req, String(b.email ?? "").trim(), String(b.password ?? ""));
          if (!r.ok) return renderLogin(res, client, ar, r.message);
          return proceed(req, res, client, ar);
        })().catch(next);
      });
    }

    const user = await deps.getSessionUser(req);
    if (!user) return stale();
    const purpose = action === "approve_app" ? "approve" : "consent";
    /* "Cancel" on the approval page carries an approval token; accept either. */
    const ar = unseal(b.t, user.id, purpose) ?? (action === "deny" ? unseal(b.t, user.id, "approve") : null);
    if (!ar) return stale();
    const client = await getClient(ar.client_id);
    if (!client || client.disabled_at) return stale();

    if (action === "logout") {
      await deps.logout(req, res);
      return renderLogin(res, client, ar);
    }
    if (action === "deny")
      return sendBack(res, ar.redirect_uri, { error: "access_denied", error_description: "The request was cancelled.", state: ar.state });

    if (action === "approve_app") {
      if (!deps.isAdmin(user)) return errorPage(res, 403, "Admins only", "Only a Media Ops Admin can approve an application.");
      const keys = client.redirect_uris.map((u) => redirectKey(u)).filter((k): k is string => !!k);
      const added = await approveRedirectKeys(keys, client.client_name, user.id);
      if (added) await audit(user, "mcp.app_approved", client.client_id, null,
        { application: client.client_name, addresses: keys }, req);
      return proceed(req, res, client, ar);
    }

    if (action !== "allow") return stale();
    // Re-checked at the moment of decision, not trusted from when the page was drawn.
    if (!(await deps.eligible(user)))
      return errorPage(res, 403, "Not available", "Connected apps are available to Media Ops only.");
    if (!(await getMcpPolicy(true)).enabled)
      return errorPage(res, 403, "Switched off", "Connected applications are switched off for Nerve Media Ops.");
    if (!clientIsApproved(client, await approvedKeySet()))
      return errorPage(res, 403, "Not approved", "This application has not been approved by a Media Ops Admin.");

    const asked = ar.scope.split(" ");
    const granted: McpScope[] = [MCP_SCOPE_READ];
    if (asked.includes(MCP_SCOPE_WRITE) && b.scope_write === "on") granted.push(MCP_SCOPE_WRITE);
    if (asked.includes(MCP_SCOPE_DECIDE) && b.scope_decide === "on") granted.push(MCP_SCOPE_DECIDE);
    const scope = granted.join(" ");
    const code = await createAuthCode({
      clientId: client.client_id, userId: user.id, redirectUri: ar.redirect_uri, scope,
      resource: ar.resource, codeChallenge: ar.code_challenge });
    await audit(user, "mcp.connection_allowed", client.client_id, null,
      { application: client.client_name, scope }, req);
    return sendBack(res, ar.redirect_uri, { code, state: ar.state });
  }));

  // ── 4. The token endpoint ─────────────────────────────────────────────────
  /** client_id and secret from the body or an HTTP Basic header (RFC 6749 §2.3.1). */
  const clientCredentials = (req: Request, b: Record<string, unknown>) => {
    const h = req.headers.authorization;
    if (typeof h === "string" && /^Basic\s+/i.test(h)) {
      try {
        const raw = Buffer.from(h.replace(/^Basic\s+/i, ""), "base64").toString("utf8");
        const i = raw.indexOf(":");
        if (i > 0) return { id: decodeURIComponent(raw.slice(0, i)), secret: decodeURIComponent(raw.slice(i + 1)) };
      } catch { /* fall through to the body */ }
    }
    return { id: typeof b.client_id === "string" ? b.client_id : "",
             secret: typeof b.client_secret === "string" ? b.client_secret : null };
  };
  const oauthError = (res: Response, status: number, error: string, description: string) => {
    if (status === 401) res.setHeader("WWW-Authenticate", `Basic realm="nerve-oauth"`);
    return res.status(status).json({ error, error_description: description });
  };

  app.options("/api/oauth/token", cors);
  app.post("/api/oauth/token", cors, noStore, tokenLimiter, form, wrap(async (req, res) => {
    const b = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
    const str = (k: string) => (typeof b[k] === "string" ? (b[k] as string) : "");
    const creds = clientCredentials(req, b);
    const client = await getClient(creds.id);
    if (!client || client.disabled_at || !clientSecretMatches(client, creds.secret))
      return oauthError(res, 401, "invalid_client", "Unknown client, or the client credentials are wrong.");

    const grantType = str("grant_type");
    const done = (pair: { access_token: string; refresh_token: string; expires_in: number; scope: string }) =>
      res.json({ access_token: pair.access_token, token_type: "Bearer", expires_in: pair.expires_in,
                 refresh_token: pair.refresh_token, scope: pair.scope });

    if (grantType === "authorization_code") {
      const r = await exchangeAuthCode({
        code: str("code"), clientId: client.client_id, redirectUri: str("redirect_uri"),
        codeVerifier: str("code_verifier"),
        passwordHash: async (userId) => {
          const u = await deps.loadUser(userId);
          if (!u || (u.status && u.status !== "active")) return null;
          return u.password_hash ?? "";
        },
      });
      if (!r.ok) return oauthError(res, 400, r.error, r.description);
      return done(r.pair);
    }
    if (grantType === "refresh_token") {
      const r = await rotateRefreshToken({ refreshToken: str("refresh_token"), clientId: client.client_id });
      if (!r.ok) return oauthError(res, 400, r.error, r.description);
      return done(r.pair);
    }
    return oauthError(res, 400, "unsupported_grant_type", "Use authorization_code or refresh_token.");
  }));

  // ── 5. Revocation (RFC 7009) ──────────────────────────────────────────────
  app.options("/api/oauth/revoke", cors);
  app.post("/api/oauth/revoke", cors, noStore, tokenLimiter, form, wrap(async (req, res) => {
    const b = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
    const creds = clientCredentials(req, b);
    const client = await getClient(creds.id);
    if (!client || !clientSecretMatches(client, creds.secret))
      return oauthError(res, 401, "invalid_client", "Unknown client, or the client credentials are wrong.");
    // An unknown token is not an error: the caller wanted it dead, and it is.
    if (typeof b.token === "string" && b.token) await revokeByToken(b.token, client.client_id);
    res.status(200).json({});
  }));

  // ── Connected apps: a person's own connections ────────────────────────────
  const sessionOnly = (fn: (req: Request, res: Response, user: McpOAuthUser) => Promise<unknown>): RequestHandler =>
    wrap(async (req, res) => {
      res.setHeader("Cache-Control", "no-store");
      /* A token must never manage tokens. These routes sit before the bearer
         gate, so the refusal is explicit rather than left to route order. */
      if (typeof req.headers.authorization === "string" && /^Bearer\s/i.test(req.headers.authorization))
        return res.status(403).json({ message: "Not available to connected applications." });
      const user = await deps.getSessionUser(req);
      if (!user) return res.status(401).json({ message: "Authentication required." });
      /* A cross-site form cannot send JSON without a preflight this server
         never answers; requiring it closes what SameSite=Lax leaves open. */
      if (req.method !== "GET" && !/^application\/json\b/i.test(String(req.headers["content-type"] ?? "")))
        return res.status(415).json({ message: "Send JSON." });
      return fn(req, res, user);
    });
  const adminOnly = (fn: (req: Request, res: Response, user: McpOAuthUser) => Promise<unknown>) =>
    sessionOnly(async (req, res, user) => {
      if (!deps.isAdmin(user)) return res.status(403).json({ message: "Media Ops Admin only." });
      return fn(req, res, user);
    });

  app.get("/api/oauth/connections", sessionOnly(async (_req, res, user) => {
    res.json({
      connections: await listGrants({ userId: user.id }),
      eligible: await deps.eligible(user), is_admin: deps.isAdmin(user),
      server_url: resourceUrl, enabled: (await getMcpPolicy(true)).enabled,
    });
  }));

  app.delete("/api/oauth/connections/:id", sessionOnly(async (req, res, user) => {
    const g = await getGrant(String(req.params.id));
    // Somebody else's connection is "not found", never "not yours".
    if (!g || (g.user_id !== user.id && !deps.isAdmin(user))) return res.status(404).json({ message: "Connection not found." });
    if (await revokeGrant(g.id, user.id, g.user_id === user.id ? "disconnected by the user" : "revoked by an Admin"))
      await audit(user, "mcp.connection_revoked", g.client_id, null, { connection: g.id, user: g.user_id }, req);
    res.json({ ok: true });
  }));

  // ── Connected apps: administration ────────────────────────────────────────
  app.get("/api/oauth/admin/overview", adminOnly(async (_req, res) => {
    const [clients, approvals, connections, policy] = await Promise.all([
      listClients(), listRedirectApprovals(), listGrants({ limit: 300 }), getMcpPolicy(true)]);
    res.json({
      policy, switchable_tools: MCP_SWITCHABLE_TOOLS, server_url: resourceUrl,
      approvals, connections,
      /* An application is shown once per distinct name and set of addresses:
         a client registers again for every person, and a list of forty
         identical rows would hide the one that needs a decision. */
      clients: clients.map((c) => ({
        client_id: c.client_id, client_name: c.client_name, redirect_uris: c.redirect_uris,
        approved: c.approved, pending_keys: c.pending_keys, connections: c.connections,
        disabled: !!c.disabled_at, created_at: c.created_at, last_used_at: c.last_used_at,
      })),
    });
  }));

  app.post("/api/oauth/admin/approvals", adminOnly(async (req, res, user) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    let keys: string[] = [], label = String(b.label ?? "").trim();
    if (typeof b.client_id === "string") {
      const c = await getClient(b.client_id);
      if (!c) return res.status(404).json({ message: "Application not found." });
      keys = c.redirect_uris.map((u) => redirectKey(u)).filter((k): k is string => !!k);
      label ||= c.client_name;
    } else if (typeof b.redirect_uri === "string") {
      const k = redirectKey(b.redirect_uri);
      if (!k) return res.status(400).json({ message: "That is not an acceptable redirect address." });
      keys = [k];
    } else return res.status(400).json({ message: "Name an application or a redirect address." });
    const added = await approveRedirectKeys(keys, label, user.id);
    if (added) await audit(user, "mcp.app_approved", typeof b.client_id === "string" ? b.client_id : null, null,
      { application: label, addresses: keys }, req);
    res.status(201).json({ ok: true, added });
  }));

  app.delete("/api/oauth/admin/approvals/:id", adminOnly(async (req, res, user) => {
    const key = await removeRedirectApproval(Number(req.params.id) || 0);
    if (!key) return res.status(404).json({ message: "Approval not found." });
    /* Withdrawing approval stops the application for everyone on their next
       request (the bearer gate re-checks approval every time). */
    await audit(user, "mcp.app_approval_removed", null, { address: key }, null, req);
    res.json({ ok: true });
  }));

  app.post("/api/oauth/admin/clients/:id/disabled", adminOnly(async (req, res, user) => {
    const disabled = (req.body as Record<string, unknown>)?.disabled === true;
    const id = String(req.params.id);
    if (!(await setClientDisabled(id, disabled, user.id))) return res.status(404).json({ message: "Application not found." });
    const closed = disabled ? await revokeGrantsOfClient(id, user.id, "the application was disabled by an Admin") : 0;
    await audit(user, disabled ? "mcp.app_disabled" : "mcp.app_enabled", id, null, { connections_closed: closed }, req);
    res.json({ ok: true, connections_closed: closed });
  }));

  app.patch("/api/oauth/admin/policy", adminOnly(async (req, res, user) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const before = await getMcpPolicy(true);
    const patch: { enabled?: boolean; allowed_tools?: McpSwitchableTool[] } = {};
    if (typeof b.enabled === "boolean") patch.enabled = b.enabled;
    if (Array.isArray(b.allowed_tools)) {
      const bad = (b.allowed_tools as unknown[]).map(String).filter((t) => !(t in MCP_SWITCHABLE_TOOLS));
      if (bad.length) return res.status(400).json({ message: `Unknown action: ${bad[0]}.` });
      patch.allowed_tools = (b.allowed_tools as unknown[]).map(String) as McpSwitchableTool[];
    }
    const after = await setMcpPolicy(patch, user.id);
    await audit(user, "mcp.policy_changed", null, before, after, req);
    res.json({ ok: true, policy: after });
  }));

  app.get("/api/oauth/admin/calls", adminOnly(async (req, res) => {
    const q = req.query as Record<string, string>;
    res.json(await listToolCalls({
      userId: q.user_id || undefined, clientId: q.client_id || undefined,
      limit: Number(q.limit) || 50, offset: Number(q.offset) || 0 }));
  }));

  // ── The Connected apps page ───────────────────────────────────────────────
  app.get("/api/oauth/apps", pageLimiter, wrap(async (req, res) => {
    const user = await deps.getSessionUser(req);
    if (!user)
      return page(res, 401, "Connected apps", `
<h1>Connected apps</h1><p class="muted">Sign in to Nerve first, then open this page again.</p>
<p><a class="primary btn" href="/">Go to Nerve</a></p>`);
    const nonce = randomBytes(16).toString("base64url");
    page(res, 200, "Connected apps", `
<h1>Connected apps</h1>
<p class="muted">AI applications you have connected to your Media Ops work. Each one acts as you, and you can disconnect it here at any time.</p>
<div id="root" data-admin="${deps.isAdmin(user) ? "1" : ""}"><p class="muted">Loading…</p></div>
<script nonce="${nonce}">${APPS_SCRIPT}</script>`, { nonce });
  }));
}

const CSS = `
:root{color-scheme:light dark;--bg:#f4f5f7;--card:#fff;--ink:#16181d;--muted:#5d6472;--line:#dfe2e8;--accent:#3b5bdb;--accent-ink:#fff;--err:#c92a2a;--ok:#2b8a3e}
@media (prefers-color-scheme:dark){:root{--bg:#0f1115;--card:#181b22;--ink:#eceef2;--muted:#9aa2b1;--line:#2a2f3a;--accent:#748ffc;--accent-ink:#0f1115;--err:#ff8787;--ok:#69db7c}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;display:flex;justify-content:center;padding:32px 16px}
.card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:28px;width:100%;max-width:560px}
.brand{display:flex;align-items:center;gap:10px;color:var(--muted);margin-bottom:18px}.brand b{color:var(--ink)}
.mark{display:inline-grid;place-items:center;width:28px;height:28px;border-radius:8px;background:var(--accent);color:var(--accent-ink);font-weight:700}
h1{font-size:21px;line-height:1.3;margin:0 0 8px}h2{font-size:15px;margin:26px 0 8px}
p{margin:0 0 14px}.muted{color:var(--muted)}.small{font-size:13px}.err{color:var(--err);font-weight:600}
.app{border:1px solid var(--line);border-radius:10px;padding:12px 14px;margin:14px 0}.appname{font-weight:650;font-size:16px;overflow-wrap:anywhere}
label{display:block;font-weight:600;margin:0 0 12px}
input[type=email],input[type=password],input[type=text]{display:block;width:100%;margin-top:6px;padding:10px 12px;border:1px solid var(--line);border-radius:9px;background:transparent;color:inherit;font:inherit}
.scopes{margin:6px 0 14px}.scope{display:flex;gap:10px;align-items:flex-start;font-weight:400;border:1px solid var(--line);border-radius:10px;padding:10px 12px;margin:0 0 8px}
.scope input{margin-top:4px}.scope span{display:block}.scope .small{margin-top:2px}
button,.btn{font:inherit;font-weight:600;border-radius:9px;padding:10px 16px;border:1px solid var(--line);background:transparent;color:inherit;cursor:pointer;text-decoration:none;display:inline-block}
.primary{background:var(--accent);border-color:var(--accent);color:var(--accent-ink)}.ghost{background:transparent}
.link{border:0;padding:0;color:var(--accent);font-weight:500;background:none}
.row{display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap}.switch{margin-top:16px}
.keys{padding-left:18px;margin:0 0 14px}code{font:13px ui-monospace,SFMono-Regular,Menlo,monospace;overflow-wrap:anywhere}
.item{border:1px solid var(--line);border-radius:10px;padding:10px 12px;margin:0 0 8px;display:flex;gap:10px;justify-content:space-between;align-items:center;flex-wrap:wrap}
.item>div{min-width:0;flex:1 1 220px;overflow-wrap:anywhere}.pill{font-size:12px;border:1px solid var(--line);border-radius:99px;padding:1px 8px;margin-left:6px;white-space:nowrap}
.pill.ok{color:var(--ok)}.pill.warn{color:var(--err)}.tablewrap{overflow-x:auto}table{border-collapse:collapse;width:100%;font-size:13px}
th,td{text-align:left;padding:6px 8px;border-bottom:1px solid var(--line);white-space:nowrap}
.copy{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.copy code{border:1px solid var(--line);border-radius:8px;padding:8px 10px;flex:1 1 220px}
`;

/* The page's own script. Plain DOM, no framework, text set with textContent —
   nothing an application chose (its name, its addresses) is ever parsed as
   markup. Served with a per-response nonce. */
const APPS_SCRIPT = `
(function(){
var root=document.getElementById('root'),isAdmin=!!root.getAttribute('data-admin');
function el(tag,cls,text){var e=document.createElement(tag);if(cls)e.className=cls;if(text!=null)e.textContent=text;return e}
function api(method,url,body){return fetch(url,{method:method,credentials:'same-origin',headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined}).then(function(r){return r.json().then(function(j){if(!r.ok)throw new Error(j.message||'Request failed');return j})})}
function when(v){if(!v)return 'never';var d=new Date(v);return d.toLocaleDateString(undefined,{day:'numeric',month:'short',year:'numeric'})+' '+d.toLocaleTimeString(undefined,{hour:'2-digit',minute:'2-digit'})}
function scopes(s){var o=[];if(/read/.test(s))o.push('read');if(/write/.test(s))o.push('create and update');if(/decide/.test(s))o.push('decisions');return o.join(', ')}
function btn(label,cls,fn){var b=el('button',cls,label);b.type='button';b.addEventListener('click',function(){b.disabled=true;Promise.resolve(fn()).then(load,function(e){alert(e.message);b.disabled=false})});return b}
function item(title,sub,actions){var i=el('div','item'),d=el('div');d.appendChild(title);if(sub)d.appendChild(el('div','muted small',sub));i.appendChild(d);(actions||[]).forEach(function(a){i.appendChild(a)});return i}
function titled(text,pills){var t=el('b',null,text),w=el('span');w.appendChild(t);(pills||[]).forEach(function(p){w.appendChild(el('span','pill '+(p[1]||''),p[0]))});return w}
function load(){
 api('GET','/api/oauth/connections').then(function(me){
  root.textContent='';
  if(!me.eligible){root.appendChild(el('p','muted','Connected apps are available to Media Ops and Creator Network members.'));return}
  if(!me.enabled)root.appendChild(el('p','err','Connected apps are currently switched off by a Media Ops Admin.'));
  root.appendChild(el('h2',null,'Server address'));
  var c=el('div','copy');c.appendChild(el('code',null,me.server_url));
  c.appendChild(btn('Copy','ghost',function(){return navigator.clipboard.writeText(me.server_url)}));root.appendChild(c);
  root.appendChild(el('p','muted small','Add this address as a custom connector (remote MCP server) in Claude or ChatGPT, then sign in with your Nerve account when asked.'));
  root.appendChild(el('h2',null,'Your connections'));
  if(!me.connections.length)root.appendChild(el('p','muted','No application is connected to your account.'));
  me.connections.forEach(function(g){root.appendChild(item(titled(g.client_name),'Can: '+scopes(g.scope)+' · connected '+when(g.created_at)+' · last used '+when(g.last_used_at),[btn('Disconnect','ghost',function(){return api('DELETE','/api/oauth/connections/'+encodeURIComponent(g.id),{})})]))});
  if(isAdmin)return api('GET','/api/oauth/admin/overview').then(admin);
 }).catch(function(e){root.textContent='';root.appendChild(el('p','err',e.message))});
}
function admin(o){
 root.appendChild(el('h2',null,'Admin · access'));
 root.appendChild(item(titled('Connected apps for Media Ops',[[o.policy.enabled?'on':'off',o.policy.enabled?'ok':'warn']]),'Switching this off stops every connected application at once.',[btn(o.policy.enabled?'Switch off':'Switch on','ghost',function(){if(o.policy.enabled&&!confirm('Stop every connected application for everyone?'))return;return api('PATCH','/api/oauth/admin/policy',{enabled:!o.policy.enabled})})]));
 Object.keys(o.switchable_tools).forEach(function(k){var on=o.policy.allowed_tools.indexOf(k)>=0;
  root.appendChild(item(titled(o.switchable_tools[k],[[on?'allowed':'not allowed',on?'ok':'']]),'Off by default. People still need their own permission in Nerve.',[btn(on?'Disallow':'Allow','ghost',function(){var next=o.policy.allowed_tools.filter(function(t){return t!==k});if(!on)next.push(k);return api('PATCH','/api/oauth/admin/policy',{allowed_tools:next})})]))});
 root.appendChild(el('h2',null,'Admin · applications'));
 var seen={},apps=[];o.clients.forEach(function(c){var key=c.client_name+'|'+c.redirect_uris.slice().sort().join(' ');if(seen[key]){seen[key].connections+=c.connections;seen[key].ids.push(c.client_id);return}seen[key]={c:c,connections:c.connections,ids:[c.client_id]};apps.push(seen[key])});
 if(!apps.length)root.appendChild(el('p','muted','No application has tried to connect yet.'));
 apps.forEach(function(a){var c=a.c,acts=[];
  if(!c.approved)acts.push(btn('Approve','primary',function(){if(!confirm('Let every Media Ops person connect "'+c.client_name+'"?'))return;return api('POST','/api/oauth/admin/approvals',{client_id:c.client_id})}));
  root.appendChild(item(titled(c.client_name,[[c.approved?'approved':'waiting for approval',c.approved?'ok':'warn'],[a.connections+' connected','']]),c.redirect_uris.join('  ·  '),acts))});
 root.appendChild(el('h2',null,'Admin · approved return addresses'));
 if(!o.approvals.length)root.appendChild(el('p','muted','Nothing is approved. No application can connect until you approve one.'));
 o.approvals.forEach(function(p){root.appendChild(item(titled(p.label||'Application'),p.redirect_key+' · approved '+when(p.approved_at),[btn('Remove','ghost',function(){if(!confirm('Remove this approval? Applications using this address stop working for everyone.'))return;return api('DELETE','/api/oauth/admin/approvals/'+p.id,{})})]))});
 root.appendChild(el('h2',null,'Admin · everyone\\'s connections'));
 if(!o.connections.length)root.appendChild(el('p','muted','Nobody has connected an application.'));
 o.connections.forEach(function(g){root.appendChild(item(titled((g.user_name||g.user_id)+' — '+g.client_name),'Can: '+scopes(g.scope)+' · connected '+when(g.created_at)+' · last used '+when(g.last_used_at),[btn('Revoke','ghost',function(){if(!confirm('Disconnect this application for '+(g.user_name||g.user_id)+'?'))return;return api('DELETE','/api/oauth/connections/'+encodeURIComponent(g.id),{})})]))});
 return api('GET','/api/oauth/admin/calls?limit=40').then(function(k){
  root.appendChild(el('h2',null,'Admin · recent activity'));
  if(!k.items.length){root.appendChild(el('p','muted','No calls yet.'));return}
  var w=el('div','tablewrap'),t=el('table'),h=el('tr');['When','Person','Application','Tool','Result'].forEach(function(x){h.appendChild(el('th',null,x))});t.appendChild(h);
  k.items.forEach(function(r){var tr=el('tr');[when(r.occurred_at),r.user_name||r.user_id||'',r.client_name||'',r.tool||(r.method+' '+r.route),String(r.status)+(r.replayed?' (repeat)':'')].forEach(function(x){tr.appendChild(el('td',null,x))});t.appendChild(tr)});
  w.appendChild(t);root.appendChild(w);root.appendChild(el('p','muted small','What was called and how it ended. Questions, answers and the data itself are never stored.'))});
}
load();
})();
`;
