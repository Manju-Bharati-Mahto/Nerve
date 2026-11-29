/* ═══════════════════════════════════════════════════════════════════════════
   MCP SMOKE TEST — against RUNNING servers, the way a real client connects

   The integration suites prove the logic against the test database. This
   proves a DEPLOYMENT: that nginx (or Vite) routes the three addresses, that
   the API and the gateway agree about who they are, and that a person can go
   from "add this server" to a tool call. It does what Claude does:

     discover → register → sign in on Nerve's page → consent → token →
     connect over MCP → list tools → call two read tools → disconnect

   It changes nothing in Media Ops. It does leave one registered application
   ("Nerve MCP smoke test") and, if the account is a Media Ops Admin and the
   address was not yet approved, an approval for http://localhost:…/smoke —
   which it removes again at the end.

       NERVE_URL=https://nerve.example.ac.in \
       SMOKE_EMAIL=you@parul.ac.in SMOKE_PASSWORD='…' \
       npx tsx scripts/mcp-smoke.ts

   NERVE_URL defaults to APP_BASE_URL, then http://127.0.0.1:8080.
   Use a Media Ops account. Never put a real password in a file.
   ═══════════════════════════════════════════════════════════════════════════ */
import { createHash, randomBytes } from "node:crypto";

const NERVE = (process.env.NERVE_URL || process.env.APP_BASE_URL || "http://127.0.0.1:8080").replace(/\/+$/, "");
const EMAIL = process.env.SMOKE_EMAIL || "";
const PASSWORD = process.env.SMOKE_PASSWORD || "";
const REDIRECT = "http://localhost:53999/smoke";

let step = "";
const ok = (msg: string) => console.log(`  ✓ ${msg}`);
const die = (msg: string): never => { console.error(`  ✗ ${step}: ${msg}`); process.exit(1); };
const expect = (cond: unknown, msg: string) => { if (!cond) die(msg); };

/* One browser's worth of cookies. */
const jar = new Map<string, string>();
async function browser(url: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (jar.size) headers.set("cookie", [...jar].map(([k, v]) => `${k}=${v}`).join("; "));
  const res = await fetch(url, { ...init, headers, redirect: "manual" });
  for (const c of res.headers.getSetCookie?.() ?? []) {
    const [pair] = c.split(";");
    const i = pair.indexOf("=");
    if (i > 0) jar.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim());
  }
  return res;
}
const form = (fields: Record<string, string>) => ({ method: "POST",
  headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields).toString() });
const seal = (html: string) => /name="t" value="([^"]+)"/.exec(html)?.[1] ?? "";
const title = (html: string) => (/<h1>([^<]*)<\/h1>/.exec(html)?.[1] ?? "(no heading)").trim();

async function main() {
  if (!EMAIL || !PASSWORD) {
    console.error("Set SMOKE_EMAIL and SMOKE_PASSWORD to a Media Ops account (see the header of this file).");
    process.exit(2);
  }
  console.log(`MCP smoke test against ${NERVE}`);

  step = "discover the sign-in server";
  const as = await (await fetch(`${NERVE}/.well-known/oauth-authorization-server`)).json().catch(() => null) as Record<string, string> | null;
  expect(as?.authorization_endpoint, "no JSON at /.well-known/oauth-authorization-server — is the nginx (or Vite) route to the API in place?");
  ok(`sign-in server: ${as!.issuer}`);

  step = "discover the MCP server";
  const mcpUrl = (process.env.MCP_URL || `${NERVE}/mcp`).replace(/\/+$/, "");
  const u = new URL(mcpUrl);
  const prm = await (await fetch(`${u.origin}/.well-known/oauth-protected-resource${u.pathname}`)).json().catch(() => null) as
    { resource?: string; authorization_servers?: string[] } | null;
  expect(prm?.resource, "no JSON at /.well-known/oauth-protected-resource/mcp — is the gateway running and routed?");
  expect(prm!.authorization_servers?.includes(as!.issuer), `the gateway points at ${prm!.authorization_servers}, the API calls itself ${as!.issuer} — OAUTH_ISSUER/APP_BASE_URL disagree`);
  ok(`MCP server: ${prm!.resource}`);

  step = "an unauthenticated request is refused";
  const anon = await fetch(mcpUrl, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
  expect(anon.status === 401, `expected 401, got ${anon.status}`);
  expect(anon.headers.get("www-authenticate")?.includes("resource_metadata="), "the 401 does not say where to sign in");
  ok("no token → 401 with a pointer to the sign-in server");

  step = "register";
  const reg = await (await fetch(as!.registration_endpoint, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ client_name: "Nerve MCP smoke test", redirect_uris: [REDIRECT], token_endpoint_auth_method: "none" }) })).json() as { client_id?: string };
  expect(reg.client_id, "registration was refused");
  ok("registered as an application");

  step = "sign in";
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const q = new URLSearchParams({ response_type: "code", client_id: reg.client_id!, redirect_uri: REDIRECT,
    code_challenge: challenge, code_challenge_method: "S256", state: "smoke", resource: prm!.resource! });
  let page = await browser(`${as!.authorization_endpoint}?${q}`);
  let html = await page.text();
  expect(page.status === 200 && html.includes('name="password"'), `expected the sign-in page, got ${page.status} "${title(html)}"`);
  page = await browser(as!.authorization_endpoint, form({ action: "login", t: seal(html), email: EMAIL, password: PASSWORD }));
  html = await page.text();
  expect(page.status !== 401, "Nerve refused that email and password");
  expect(page.status !== 429, "too many sign-in attempts from this address; wait 15 minutes");
  ok(`signed in — Nerve shows: "${title(html)}"`);

  let approvedHere = false;
  if (html.includes('value="approve_app"')) {
    step = "approve the application (Admin)";
    page = await browser(as!.authorization_endpoint, form({ action: "approve_app", t: seal(html) }));
    html = await page.text();
    approvedHere = true;
    ok("approved the smoke-test address (removed again below)");
  }
  step = "consent";
  expect(html.includes('value="allow"'), `no consent form — Nerve shows: "${title(html)}". `
    + "(An account outside Media Ops cannot connect; an unapproved application needs an Admin.)");
  // Read-only: this script must not be able to change anything.
  page = await browser(as!.authorization_endpoint, form({ action: "allow", t: seal(html) }));
  const back = page.headers.get("location") ?? "";
  expect(page.status === 303 && back.startsWith(REDIRECT), `expected a redirect back to the application, got ${page.status}`);
  const code = new URL(back).searchParams.get("code");
  expect(code, `no code: ${new URL(back).searchParams.get("error_description") ?? back}`);
  expect(new URL(back).searchParams.get("iss") === as!.issuer, "the redirect does not name the issuer");
  ok("consent given (read only)");

  step = "exchange the code";
  const tok = await (await fetch(as!.token_endpoint, form({ grant_type: "authorization_code", code: code!, client_id: reg.client_id!,
    redirect_uri: REDIRECT, code_verifier: verifier }))).json() as { access_token?: string; refresh_token?: string; scope?: string; error_description?: string };
  expect(tok.access_token, `token exchange failed: ${tok.error_description}`);
  expect(tok.scope === "nerve.media.read", `expected a read-only token, got "${tok.scope}"`);
  ok("token issued (read only, one hour)");

  step = "connect over MCP";
  const { Client, StreamableHTTPClientTransport } = await import("@modelcontextprotocol/client");
  const client = new Client({ name: "nerve-mcp-smoke", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(mcpUrl), { requestInit: { headers: { Authorization: `Bearer ${tok.access_token}` } } }))
    .catch((e: Error) => die(`${e.message} — if this says the token is not for this server, MCP_PUBLIC_URL differs between the API and the gateway`));
  const tools = (await client.listTools()).tools;
  expect(tools.some((t) => t.name === "nerve_whoami"), "the tool list has no nerve_whoami");
  const writes = tools.filter((t) => t.annotations?.readOnlyHint === false).map((t) => t.name);
  expect(writes.length === 0, `a read-only connection was offered tools that change things: ${writes.join(", ")}`);
  ok(`${tools.length} tools offered, none of which change anything`);

  step = "call a tool";
  const text = (r: { content: unknown }) => JSON.parse((r.content as Array<{ text: string }>)[0].text) as Record<string, unknown>;
  const who = text(await client.callTool({ name: "nerve_whoami", arguments: {} }));
  const me = who.user as { name: string; media_role: string | null };
  ok(`nerve_whoami → ${me.name} (${me.media_role ?? "creator"})`);
  if (tools.some((t) => t.name === "search_projects")) {
    const sp = text(await client.callTool({ name: "search_projects", arguments: { limit: 3 } }));
    expect(Array.isArray(sp.projects), `search_projects answered ${JSON.stringify(sp).slice(0, 200)}`);
    ok(`search_projects → ${sp.total} project(s), scope "${sp.scope}"`);
  }
  await client.close();

  step = "disconnect";
  await fetch(as!.revocation_endpoint, form({ token: tok.refresh_token!, client_id: reg.client_id! }));
  const dead = await fetch(mcpUrl, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${tok.access_token}` },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
  expect(dead.status === 401, `the token still works after being revoked (${dead.status})`);
  ok("revoked — the token no longer works");

  if (approvedHere) {
    step = "remove the smoke-test approval";
    const over = await (await browser(`${as!.issuer}/api/oauth/admin/overview`)).json() as { approvals?: Array<{ id: number; redirect_key: string }> };
    const mine = over.approvals?.find((a) => a.redirect_key === "loopback:/smoke");
    if (mine) await browser(`${as!.issuer}/api/oauth/admin/approvals/${mine.id}`, { method: "DELETE", headers: { "content-type": "application/json" }, body: "{}" });
    ok("approval removed");
  }
  console.log("\nAll good: an AI client can discover, sign in to, and use this Nerve.");
}

main().catch((e) => die(e instanceof Error ? e.message : String(e)));
