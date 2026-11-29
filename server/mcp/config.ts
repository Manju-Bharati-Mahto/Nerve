/* ═══════════════════════════════════════════════════════════════════════════
   NERVE MEDIA OPS MCP GATEWAY — configuration

   The gateway is a separate process on purpose, and what it is NOT given is
   the point of that:

     no DATABASE_URL      it cannot read or write a table
     no SESSION_SECRET    it cannot forge a session or a consent form
     no SMTP, AI, Drive   it holds no provider credential of any kind

   It knows where Nerve's API is, what its own public address is, and one
   secret of its own for signing confirmations. Everything it does, it does by
   calling Nerve's API with the token of the person it is serving.

   This module deliberately does not import server/config.ts, which demands
   the database url at import time.
   ═══════════════════════════════════════════════════════════════════════════ */

export interface GatewayConfig {
  /** Port to listen on. */
  port: number;
  /** Interface to bind. Loopback by default: nginx is the public face. */
  host: string;
  /** Nerve's API, as this process reaches it (no trailing slash, no /api). */
  nerveApiBaseUrl: string;
  /** The public address of THIS server — what clients are told to connect to. */
  publicUrl: string;
  /** Nerve's public origin: where people sign in. */
  issuer: string;
  /** Signs confirmation tokens. Unique to the gateway; never the session secret. */
  signingSecret: string;
  /** How long one call to Nerve may take. */
  requestTimeoutMs: number;
  /** Extra browser origins allowed to call the gateway (comma separated). */
  allowedOrigins: string[];
}

const strip = (u: string) => u.replace(/\/+$/, "");

export class GatewayConfigError extends Error {
  constructor(message: string) { super(message); this.name = "GatewayConfigError"; }
}

export function loadGatewayConfig(env: NodeJS.ProcessEnv = process.env): GatewayConfig {
  const appBase = strip(env.APP_BASE_URL?.trim() || "");
  const publicUrl = strip(env.MCP_PUBLIC_URL?.trim() || (appBase ? `${appBase}/mcp` : ""));
  const issuer = strip(env.OAUTH_ISSUER?.trim() || appBase);
  const signingSecret = env.MCP_SIGNING_SECRET?.trim() || "";

  const problems: string[] = [];
  if (!publicUrl) problems.push("MCP_PUBLIC_URL (or APP_BASE_URL) is required: the public address of the MCP server.");
  if (!issuer) problems.push("OAUTH_ISSUER (or APP_BASE_URL) is required: the public origin people sign in to Nerve at.");
  if (signingSecret.length < 32)
    problems.push("MCP_SIGNING_SECRET is required and must be at least 32 characters. Generate one with: openssl rand -base64 48");
  if (signingSecret && signingSecret === env.SESSION_SECRET?.trim())
    problems.push("MCP_SIGNING_SECRET must not be the same value as SESSION_SECRET.");
  for (const [name, value] of [["MCP_PUBLIC_URL", publicUrl], ["OAUTH_ISSUER", issuer]] as const) {
    if (!value) continue;
    try { new URL(value); } catch { problems.push(`${name} is not a valid URL: ${value}`); }
  }
  if (problems.length) throw new GatewayConfigError(`MCP gateway is not configured:\n  - ${problems.join("\n  - ")}`);

  return {
    port: Number(env.MCP_PORT || 3002),
    host: env.MCP_HOST?.trim() || "127.0.0.1",
    nerveApiBaseUrl: strip(env.NERVE_API_BASE_URL?.trim() || `http://127.0.0.1:${env.API_PORT || 3001}`),
    publicUrl, issuer, signingSecret,
    requestTimeoutMs: Number(env.MCP_REQUEST_TIMEOUT_MS || 20_000),
    allowedOrigins: (env.MCP_ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean),
  };
}
