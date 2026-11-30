// @vitest-environment node
/* The gateway must refuse to start half-configured: a missing or reused secret
   is a security fault, and a wrong address is a silent "nothing connects". */
import { describe, expect, it } from "vitest";
import { GatewayConfigError, loadGatewayConfig } from "./config.js";

const good = { APP_BASE_URL: "https://nerve.example.ac.in/", MCP_SIGNING_SECRET: "x".repeat(40) };

describe("MCP gateway configuration", () => {
  it("derives its addresses from APP_BASE_URL behind one vhost", () => {
    const c = loadGatewayConfig(good as never);
    expect(c.publicUrl).toBe("https://nerve.example.ac.in/mcp");
    expect(c.issuer).toBe("https://nerve.example.ac.in");
    expect(c.nerveApiBaseUrl).toBe("http://127.0.0.1:3001");
    expect(c.host).toBe("127.0.0.1");                 // nginx is the public face
    expect(c.port).toBe(3002);
  });

  it("lets each address be set on its own", () => {
    const c = loadGatewayConfig({ ...good, MCP_PUBLIC_URL: "https://ai.example.ac.in/mcp/", OAUTH_ISSUER: "https://nerve.example.ac.in",
      NERVE_API_BASE_URL: "http://api:3001/", MCP_PORT: "4000", MCP_HOST: "0.0.0.0" } as never);
    expect(c).toMatchObject({ publicUrl: "https://ai.example.ac.in/mcp", nerveApiBaseUrl: "http://api:3001", port: 4000, host: "0.0.0.0" });
  });

  it("will not start without a signing secret of its own", () => {
    expect(() => loadGatewayConfig({ APP_BASE_URL: good.APP_BASE_URL } as never)).toThrow(GatewayConfigError);
    expect(() => loadGatewayConfig({ ...good, MCP_SIGNING_SECRET: "short" } as never)).toThrow(/at least 32 characters/);
    expect(() => loadGatewayConfig({ ...good, SESSION_SECRET: good.MCP_SIGNING_SECRET } as never)).toThrow(/must not be the same value as SESSION_SECRET/);
  });

  it("will not start without knowing where it is", () => {
    expect(() => loadGatewayConfig({ MCP_SIGNING_SECRET: good.MCP_SIGNING_SECRET } as never)).toThrow(/MCP_PUBLIC_URL/);
    expect(() => loadGatewayConfig({ ...good, MCP_PUBLIC_URL: "not a url" } as never)).toThrow(/not a valid URL/);
  });

  it("is given no database or session credential, whatever the environment holds", () => {
    const c = loadGatewayConfig({ ...good, DATABASE_URL: "postgres://secret@db/nerve", SESSION_SECRET: "another-session-secret-value-123456", SMTP_PASS: "p" } as never);
    expect(JSON.stringify(c)).not.toMatch(/postgres:|another-session-secret|"p"/);
  });
});
