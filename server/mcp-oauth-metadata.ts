/* ═══════════════════════════════════════════════════════════════════════════
   NERVE MEDIA OPS — MCP: DISCOVERY DOCUMENTS

   The two documents a client reads before it knows anything else about Nerve:
   where to sign in (RFC 8414) and what it is signing in to (RFC 9728).

   PURE — no database, no Express, no configuration module. The API serves the
   first document and the gateway serves the second, and both must describe the
   same server, so both build it from here.
   ═══════════════════════════════════════════════════════════════════════════ */

/** The scopes, repeated here as literals so this module imports nothing. */
export const MCP_SCOPE_NAMES = ["nerve.media.read", "nerve.media.write", "nerve.media.decide"] as const;

const strip = (u: string) => u.replace(/\/+$/, "");

/** RFC 8414 Authorization Server Metadata for a Nerve at `issuer`. */
export function buildAuthorizationServerMetadata(issuer: string) {
  const iss = strip(issuer);
  return {
    issuer: iss,
    authorization_endpoint: `${iss}/api/oauth/authorize`,
    token_endpoint: `${iss}/api/oauth/token`,
    registration_endpoint: `${iss}/api/oauth/register`,
    revocation_endpoint: `${iss}/api/oauth/revoke`,
    response_types_supported: ["code"],
    response_modes_supported: ["query"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none", "client_secret_post", "client_secret_basic"],
    revocation_endpoint_auth_methods_supported: ["none", "client_secret_post", "client_secret_basic"],
    scopes_supported: [...MCP_SCOPE_NAMES],
    authorization_response_iss_parameter_supported: true,
    service_documentation: `${iss}/api/oauth/apps`,
  };
}

/**
 * Where the RFC 9728 document for an MCP server lives: the well-known segment
 * goes in FRONT of the server's path.
 *   https://nerve.example/mcp → https://nerve.example/.well-known/oauth-protected-resource/mcp
 */
export function protectedResourceMetadataUrl(mcpUrl: string): string {
  const u = new URL(strip(mcpUrl));
  return `${u.origin}/.well-known/oauth-protected-resource${u.pathname === "/" ? "" : u.pathname}`;
}
