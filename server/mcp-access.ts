/* ═══════════════════════════════════════════════════════════════════════════
   NERVE MEDIA OPS — MCP: THE BEARER GATE

   The second way into /api. A browser arrives with a session cookie and is
   handled exactly as before; a connected application arrives with
   `Authorization: Bearer …` and is handled here.

   The outcome is the SAME `res.locals.currentUser` every route already reads,
   which is the whole point: no handler knows or cares which door was used, so
   every permission rule in Nerve applies to a connected application without a
   line of it being rewritten. What this gate adds is everything a token must
   be held to that a session is not:

     1. the token is live, its connection is not revoked, its application is
        enabled and still approved
     2. the PERSON is still active and has not changed their password since
     3. the person still belongs to Media Ops (or the Creator Network)
     4. connected applications are switched on at all
     5. the route is on the allow-list                  (mcp-allowlist.ts)
     6. the token carries the scope that route needs
     7. the Admin switch for that action is on, where one applies — and the
        body carries nothing the route's rule withholds from an application
     8. the application is inside its own rate budget — not the browser's
     9. a write carries an idempotency key, and is never performed twice
    10. the answer carries no contact detail, network address or credential
        field, whatever the route behind it returns to a browser

   Order matters and is deliberate: identity questions answer 401 (the client
   should sign in again), permission questions answer 403 (signing in again
   will not help), and nothing about the route is revealed before the token
   has been proven.
   ═══════════════════════════════════════════════════════════════════════════ */
import type { NextFunction, Request, RequestHandler, Response } from "express";
import rateLimit from "express-rate-limit";
import { createHash, randomUUID } from "node:crypto";
import {
  answerForToken, bodyAllowed, matchMcpRoute, ruleMutates, scopesNeeded, switchFor, type McpRouteRule,
} from "./mcp-allowlist.js";
import {
  abandonIdempotent, approvedKeySet, beginIdempotent, clientIsApproved, completeIdempotent, findAccessToken,
  getMcpPolicy, passwordFingerprint, recordToolCall, revokeGrant, touchGrant, type McpScope,
} from "./mcp-db.js";

/** What a handler (and audit()) can learn about the application behind a request. */
export interface McpRequestInfo {
  clientId: string;
  clientName: string;
  grantId: string;
  scopes: McpScope[];
  /** Seconds since the epoch. */
  tokenExpiresAt: number;
  resource: string | null;
  /** The MCP tool this call serves, as the gateway reports it. Informational. */
  tool: string | null;
  requestId: string;
  rule: McpRouteRule;
}

/** The user record the gate needs: what getUserById() returns. */
export interface McpGateUser {
  id: string; role: string; team: string | null;
  status?: string | null; password_hash?: string | null;
  [k: string]: unknown;
}

export interface McpGateOptions {
  /** Load a user, password hash included. Null when there is no such user. */
  loadUser: (id: string) => Promise<McpGateUser | null>;
  /** May this person use a connected application at all? */
  eligible: (user: McpGateUser) => Promise<boolean>;
  /** Advertised in WWW-Authenticate so a client can find the sign-in server. */
  resourceMetadataUrl?: string;
  /** Requests per minute, per person per application. */
  perMinute?: number;
  /** Writes per minute, per person per application. */
  writesPerMinute?: number;
}

export const MCP_DEFAULT_PER_MINUTE = 120;
export const MCP_DEFAULT_WRITES_PER_MINUTE = 30;

/** The token in an Authorization header, or null when the request has none. */
export function bearerTokenOf(req: Request): string | null {
  const h = req.headers.authorization;
  if (typeof h !== "string") return null;
  const m = /^Bearer\s+(\S+)\s*$/i.exec(h);
  return m ? m[1] : null;
}

/* Stable JSON: key order must not change a fingerprint. */
function canonical(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v) ?? "null";
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(",")}}`;
}

const TOOL_NAME_RE = /^[a-z][a-z0-9_.]{0,63}$/;
const HEX_RE = /^[a-f0-9]{16,64}$/;
const REQUEST_ID_RE = /^[A-Za-z0-9_.:-]{8,80}$/;
const IDEM_KEY_RE = /^[A-Za-z0-9_.:-]{16,128}$/;

const header = (req: Request, name: string): string => {
  const v = req.headers[name];
  return typeof v === "string" ? v.trim() : "";
};

export function createMcpBearerGate(opts: McpGateOptions): RequestHandler {
  const challenge = (error: string, description: string, scope?: string) => {
    const parts = [`error="${error}"`, `error_description="${description.replace(/"/g, "'")}"`];
    if (scope) parts.push(`scope="${scope}"`);
    if (opts.resourceMetadataUrl) parts.push(`resource_metadata="${opts.resourceMetadataUrl}"`);
    return `Bearer ${parts.join(", ")}`;
  };
  const unauthorized = (res: Response, description: string) =>
    res.status(401).set("WWW-Authenticate", challenge("invalid_token", description))
      .json({ message: description, code: "invalid_token" });
  const forbidden = (res: Response, code: string, message: string) =>
    res.status(403).json({ message, code });

  const keyOf = (_req: Request, res: Response) => {
    const m = res.locals.mcp as McpRequestInfo | undefined;
    return `mcp:${m?.clientId ?? "?"}:${(res.locals.currentUser as { id?: string } | undefined)?.id ?? "?"}`;
  };
  const limited = (what: string) => ({
    message: `This application is sending ${what} too quickly. Wait a moment and try again.`,
    code: "mcp_rate_limited",
  });
  /* Budgets of their own. The browser's 300/min bucket is keyed on the user
     id alone; sharing it would let a busy assistant lock its own person out
     of the Nerve they are looking at. */
  const allLimiter = rateLimit({
    windowMs: 60_000, max: opts.perMinute ?? MCP_DEFAULT_PER_MINUTE,
    standardHeaders: "draft-7", legacyHeaders: false, keyGenerator: keyOf, message: limited("requests"),
  });
  const writeLimiter = rateLimit({
    windowMs: 60_000, max: opts.writesPerMinute ?? MCP_DEFAULT_WRITES_PER_MINUTE,
    standardHeaders: "draft-7", legacyHeaders: false, keyGenerator: keyOf, message: limited("changes"),
  });
  const runLimiter = (mw: RequestHandler, req: Request, res: Response) =>
    new Promise<boolean>((resolve, reject) => {
      /* The limiter either calls next() or answers 429 itself. */
      res.once("finish", () => resolve(false));
      mw(req, res, (err?: unknown) => (err ? reject(err) : resolve(true)));
    });

  const handle = async (req: Request, res: Response, next: NextFunction) => {
    const started = Date.now();
    const token = bearerTokenOf(req);
    if (!token) return unauthorized(res, "A bearer token is required.");

    // 1. The token, its connection and its application.
    const info = await findAccessToken(token);
    if (!info) return unauthorized(res, "The access token is invalid, expired or revoked.");

    // 2. The person. Removal and a changed password both end the connection for good.
    const user = await opts.loadUser(info.userId);
    if (!user || (user.status && user.status !== "active")) {
      await revokeGrant(info.grantId, null, "the account is no longer active");
      return unauthorized(res, "The access token is invalid, expired or revoked.");
    }
    if (passwordFingerprint(user.password_hash) !== info.pwFingerprint) {
      await revokeGrant(info.grantId, null, "the password was changed");
      return unauthorized(res, "The access token is invalid, expired or revoked.");
    }
    // An application whose approval an Admin has withdrawn stops at once.
    if (!clientIsApproved({ redirect_uris: info.clientRedirectUris }, await approvedKeySet()))
      return unauthorized(res, "This application is no longer approved for Nerve.");

    // 3 & 4. Permission questions from here on: signing in again will not help.
    if (!(await opts.eligible(user)))
      return forbidden(res, "mcp_not_eligible", "Connected applications are available to Media Ops only.");
    const policy = await getMcpPolicy();
    if (!policy.enabled)
      return forbidden(res, "mcp_disabled", "Connected applications are switched off for Nerve Media Ops.");

    // 5. The allow-list. Not a hint about what exists: every unlisted path answers alike.
    const rule = matchMcpRoute(req.method, req.path);
    if (!rule)
      return forbidden(res, "mcp_endpoint_not_allowed", "This part of Nerve is not available to connected applications.");

    /* 6. Scope: what the PERSON agreed to let this application do. Usually the
       route's one scope; where a route carries two kinds of request, whatever
       this one asks for (scopesNeeded). */
    const lacking = scopesNeeded(rule, req.body).find((s) => !info.scopes.includes(s));
    if (lacking)
      return res.status(403)
        .set("WWW-Authenticate", challenge("insufficient_scope", "This connection was not given that permission.", lacking))
        .json({ message: "This connection was not given permission to do that. Reconnect the application and allow it.",
                code: "insufficient_scope", scope: lacking });

    // 7. The Admin switch, for the few actions that have one.
    const needs = switchFor(rule, req.body);
    if (needs && !policy.allowed_tools.includes(needs))
      return forbidden(res, "mcp_policy_disabled",
        "A Media Ops Admin has not enabled this action for connected applications.");
    /* 7b. A route that takes more than an application may say (bodyFields).
       Not a switch: nobody can turn this on. */
    if (!bodyAllowed(rule, req.body))
      return forbidden(res, "mcp_field_not_allowed",
        "That request sets something connected applications cannot set.");

    const rid = header(req, "x-request-id");
    const toolName = header(req, "x-nerve-tool");
    const mcp: McpRequestInfo = {
      clientId: info.clientId, clientName: info.clientName, grantId: info.grantId, scopes: info.scopes,
      tokenExpiresAt: info.expiresAt, resource: info.resource,
      tool: TOOL_NAME_RE.test(toolName) ? toolName : null,
      requestId: REQUEST_ID_RE.test(rid) ? rid : randomUUID(),
      rule,
    };
    res.locals.currentUser = user;
    res.locals.mcp = mcp;
    res.setHeader("X-Request-Id", mcp.requestId);

    // 8. Rate budgets.
    if (!(await runLimiter(allLimiter, req, res))) return;
    const mutates = ruleMutates(rule);
    if (mutates && !(await runLimiter(writeLimiter, req, res))) return;

    const argsHash = header(req, "x-nerve-args-hash");
    let replayed = false;
    res.once("finish", () => {
      void recordToolCall({
        requestId: mcp.requestId, clientId: mcp.clientId, userId: user.id, tool: mcp.tool,
        argsHash: HEX_RE.test(argsHash) ? argsHash : null, method: req.method, route: rule.path,
        status: res.statusCode, durationMs: Date.now() - started, replayed,
      });
    });
    void touchGrant(info.grantId);

    // 9. A write is performed once, however many times it is sent.
    if (mutates) {
      const key = header(req, "x-idempotency-key");
      if (!IDEM_KEY_RE.test(key))
        return res.status(400).json({
          message: "A change made by a connected application must carry an X-Idempotency-Key header.",
          code: "mcp_idempotency_required" });
      const fingerprint = createHash("sha256")
        .update(`${req.method} ${req.path}\n${canonical(req.body ?? null)}`).digest("hex");
      const begin = await beginIdempotent(user.id, key, fingerprint);
      if (begin.kind === "replay") {
        replayed = true;
        return res.status(begin.status).set("X-Idempotent-Replay", "true").json(begin.body);
      }
      if (begin.kind === "in_progress")
        return res.status(409).json({ message: "This change is already being made. Wait for it to finish.",
                                      code: "mcp_idempotency_in_progress" });
      if (begin.kind === "mismatch")
        return res.status(422).json({ message: "This idempotency key was already used for a different change.",
                                      code: "mcp_idempotency_mismatch" });
      /* Record what the handler ANSWERS, at the moment it answers — not when
         the socket finishes. A client that hangs up mid-request does not stop
         the handler, and a write that completed after the caller left must
         still be remembered, or the caller's retry would perform it twice.
         Only a success is remembered: a refusal changed nothing, so the key
         is freed and a corrected attempt may reuse it. A request that never
         answers at all (the process died) is left pending and goes stale. */
      let settled = false;
      const settle = (body: unknown) => {
        if (settled) return;
        settled = true;
        const ok = res.statusCode >= 200 && res.statusCode < 300;
        void (ok ? completeIdempotent(user.id, key, res.statusCode, body)
                 : abandonIdempotent(user.id, key)).catch(() => {});
      };
      const json = res.json.bind(res);
      res.json = ((body?: unknown) => { settle(body); return json(body); }) as Response["json"];
      // A handler that answered some other way (res.end, res.sendStatus).
      res.once("finish", () => settle(null));
    }

    /* 10. What a token never gets back. Installed last so that it is the first
       thing a handler's answer meets: the rule's own projection where a route
       answers with a whole row, and contact details, network addresses and
       credential fields dropped from every answer — before it is sent, and
       before it is remembered for a replay, so they are not kept there either. */
    const send = res.json.bind(res);
    res.json = ((body?: unknown) => send(answerForToken(rule, res.statusCode, body))) as Response["json"];
    return next();
  };

  return (req, res, next) => { void handle(req, res, next).catch(next); };
}
