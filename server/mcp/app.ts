/* ═══════════════════════════════════════════════════════════════════════════
   NERVE MEDIA OPS MCP GATEWAY — the HTTP surface

     POST /mcp                                         the MCP endpoint
     GET  /.well-known/oauth-protected-resource[/mcp]  "sign in at Nerve" (RFC 9728)
     GET  /.well-known/oauth-authorization-server      the same pointer, for
                                                       clients that look here first
     GET  /healthz                                     liveness

   Nothing is served without a token except the two discovery documents and
   the health check. The token is checked by asking Nerve — the gateway cannot
   read the token table, and does not need to: the question "is this token
   good, and whose is it" has exactly one authority.
   ═══════════════════════════════════════════════════════════════════════════ */
import express, { type Express, type NextFunction, type Request, type Response } from "express";
import rateLimit from "express-rate-limit";
import { createMcpHandler, type AuthInfo } from "@modelcontextprotocol/server";
import { toNodeHandler } from "@modelcontextprotocol/node";
import { MCP_SCOPE_NAMES, buildAuthorizationServerMetadata, protectedResourceMetadataUrl } from "../mcp-oauth-metadata.js";
import type { GatewayConfig } from "./config.js";
import { NerveError, NerveUnreachableError, createNerveClient } from "./nerve.js";
import { buildMcpServer } from "./server.js";
import type { AnyTool, McpContext } from "./tooling.js";
import { ALL_TOOLS } from "./tools/index.js";

export interface GatewayAppOptions {
  tools?: readonly AnyTool[];
  /** Test seam: how the gateway reaches Nerve. */
  fetchImpl?: typeof fetch;
}

const sameResource = (a: string, b: string) => a.replace(/\/+$/, "").toLowerCase() === b.replace(/\/+$/, "").toLowerCase();

export function createGatewayApp(cfg: GatewayConfig, opts: GatewayAppOptions = {}): { app: Express; close: () => Promise<void> } {
  const tools = opts.tools ?? ALL_TOOLS;
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);
  const prmUrl = protectedResourceMetadataUrl(cfg.publicUrl);
  const mcpPath = new URL(cfg.publicUrl).pathname.replace(/\/+$/, "") || "/";

  app.use((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Cache-Control", "no-store");
    /* No cookie is ever read here — access is by bearer token alone — so a
       browser-based client on any origin may call. The requested headers are
       echoed because `*` does not cover Authorization. */
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers",
      String(req.headers["access-control-request-headers"] ?? "Authorization, Content-Type, Accept, MCP-Protocol-Version, Mcp-Session-Id"));
    res.setHeader("Access-Control-Expose-Headers", "WWW-Authenticate, Mcp-Session-Id, MCP-Protocol-Version");
    res.setHeader("Access-Control-Max-Age", "600");
    if (req.method === "OPTIONS") { res.status(204).end(); return; }
    next();
  });

  app.get("/healthz", (_req, res) => { res.json({ ok: true, service: "nerve-mcp-gateway" }); });

  // ── Discovery ─────────────────────────────────────────────────────────────
  const prm = {
    resource: cfg.publicUrl,
    authorization_servers: [cfg.issuer],
    scopes_supported: [...MCP_SCOPE_NAMES],
    bearer_methods_supported: ["header"],
    resource_name: "Nerve Media Ops",
    resource_documentation: `${cfg.issuer}/api/oauth/apps`,
  };
  const cacheable = (res: Response) => res.setHeader("Cache-Control", "public, max-age=300");
  app.get(["/.well-known/oauth-protected-resource", `/.well-known/oauth-protected-resource${mcpPath === "/" ? "" : mcpPath}`],
    (_req, res) => { cacheable(res); res.json(prm); });
  app.get("/.well-known/oauth-authorization-server",
    (_req, res) => { cacheable(res); res.json(buildAuthorizationServerMetadata(cfg.issuer)); });

  // ── Authentication ────────────────────────────────────────────────────────
  /* Per IP, ahead of the token check: every request costs Nerve one lookup,
     so a flood of guesses must stop here rather than there. Generous, because
     one office behind one address is many people. */
  const ipLimiter = rateLimit({
    windowMs: 60_000, max: 1200, standardHeaders: "draft-7", legacyHeaders: false,
    message: { error: "temporarily_unavailable", error_description: "Too many requests. Try again shortly." },
  });

  const challenge = (res: Response, status: number, error: string | null, description: string) => {
    const parts = [`resource_metadata="${prmUrl}"`, `scope="${MCP_SCOPE_NAMES.join(" ")}"`];
    if (error) parts.unshift(`error="${error}"`, `error_description="${description.replace(/"/g, "'")}"`);
    res.status(status).set("WWW-Authenticate", `Bearer ${parts.join(", ")}`)
      .json({ error: error ?? "invalid_token", error_description: description });
  };

  const authenticate = async (req: Request, res: Response, next: NextFunction) => {
    const h = req.headers.authorization;
    const m = typeof h === "string" ? /^Bearer\s+(\S+)\s*$/i.exec(h) : null;
    // No token at all: say where to get one, without calling it an error.
    if (!m) return challenge(res, 401, null, "Sign in to Nerve to use this server.");
    const token = m[1];
    let me: McpContext;
    try {
      me = await createNerveClient({ baseUrl: cfg.nerveApiBaseUrl, token, timeoutMs: cfg.requestTimeoutMs, fetchImpl: opts.fetchImpl })<McpContext>(
        "GET /v1/media/mcp/context", { query: { registry: 1 } });
    } catch (e) {
      if (e instanceof NerveError) {
        if (e.status === 401) return challenge(res, 401, "invalid_token", "The access token is invalid, expired or revoked.");
        if (e.status === 429) return res.status(429).json({ error: "temporarily_unavailable", error_description: e.message });
        // The token is good; the person may not use this. Signing in again would not help.
        return res.status(403).json({ error: "access_denied", error_description: e.message, code: e.code });
      }
      if (e instanceof NerveUnreachableError)
        return res.status(503).json({ error: "temporarily_unavailable", error_description: "Nerve is not reachable right now." });
      throw e;
    }
    /* RFC 8707: a token is for ONE resource. Nerve issues tokens for the
       address in its own MCP_PUBLIC_URL; if that differs from the gateway's,
       the deployment is misconfigured and every token would be for somewhere
       else — refuse, and say so where an operator will see it. */
    const audience = me.connection.resource ?? "";
    if (!audience || !sameResource(audience, cfg.publicUrl)) {
      console.error(`MCP gateway: token audience "${audience}" is not this server (${cfg.publicUrl}). `
        + "MCP_PUBLIC_URL must be the same for the Nerve API and the gateway.");
      return challenge(res, 401, "invalid_token", "This token was not issued for this server.");
    }
    const auth: AuthInfo = {
      token, clientId: me.connection.client_id ?? "", scopes: me.connection.scopes ?? [],
      expiresAt: me.connection.expires_at, resource: new URL(cfg.publicUrl), resourceMetadataUrl: prmUrl,
      extra: { me, clientIp: req.ip ?? "" },
    };
    (req as Request & { auth?: AuthInfo }).auth = auth;
    next();
  };

  // ── The MCP endpoint ──────────────────────────────────────────────────────
  const handler = createMcpHandler((ctx) => {
    const auth = ctx.authInfo;
    const me = auth?.extra?.me as McpContext | undefined;
    // Unreachable in practice — authenticate() runs first — but never serve a server without a person.
    if (!auth || !me) throw new Error("MCP request reached the server without an authenticated person.");
    return buildMcpServer({ cfg, tools, me, token: auth.token, clientIp: String(auth.extra?.clientIp ?? ""), fetchImpl: opts.fetchImpl });
  }, {
    onerror: (e) => console.error("MCP gateway:", e.message),
  });
  const node = toNodeHandler(handler, { onerror: (e) => console.error("MCP gateway transport:", e.message) });

  app.all(mcpPath, ipLimiter, express.json({ limit: "1mb" }),
    (req, res, next) => { void authenticate(req, res, next).catch(next); },
    (req, res, next) => {
      void node(req as never, res as never, req.method === "POST" ? req.body : undefined).catch(next);
    });

  app.use((_req, res) => { res.status(404).json({ error: "not_found" }); });
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const status = (err as { status?: number })?.status;
    if (status === 400 || status === 413)
      return res.status(status).json({ error: "invalid_request", error_description: "The request body is not valid JSON, or is too large." });
    console.error("MCP gateway error:", err);
    if (!res.headersSent) res.status(500).json({ error: "server_error" });
  });

  return { app, close: () => handler.close() };
}
