import { describe, it, expect } from "vitest";
import { generateToken, resolveStatus, teamHasAccess, storedUrl, normalizeConfig, periodKey, usageRemaining, isSafeDestinationUrl, computeExpiry } from "./qr-db.js";
import { contrastRatio } from "./qr.js";

describe("QR token (QR-01 / PR-01)", () => {
  it("is opaque, URL-safe and unpredictable", () => {
    const t = generateToken();
    // 16 random bytes as base64url → 22 chars, no padding, URL-safe alphabet.
    expect(t).toMatch(/^[A-Za-z0-9_-]{22}$/);
  });

  it("does not repeat across many draws", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 1000; i++) seen.add(generateToken());
    expect(seen.size).toBe(1000);
  });
});

describe("resolveStatus — expiry and state are hard gates (section 6)", () => {
  const future = new Date(Date.now() + 60_000).toISOString();
  const past = new Date(Date.now() - 60_000).toISOString();

  it("redirects a permanent active code", () => {
    expect(resolveStatus({ state: "active", lifetime_mode: "permanent", expires_at: null })).toBe("redirect");
  });

  it("redirects a temporary code before its expiry", () => {
    expect(resolveStatus({ state: "active", lifetime_mode: "temporary", expires_at: future })).toBe("redirect");
  });

  it("treats a temporary code at/after expiry as expired, whatever the stored state", () => {
    expect(resolveStatus({ state: "active", lifetime_mode: "temporary", expires_at: past })).toBe("expired");
  });

  it("never redirects a paused, suspended or archived code, even if unexpired", () => {
    expect(resolveStatus({ state: "paused", lifetime_mode: "permanent", expires_at: null })).toBe("paused");
    expect(resolveStatus({ state: "suspended", lifetime_mode: "permanent", expires_at: null })).toBe("suspended");
    expect(resolveStatus({ state: "archived", lifetime_mode: "temporary", expires_at: future })).toBe("archived");
  });

  it("does not redirect a draft", () => {
    expect(resolveStatus({ state: "draft", lifetime_mode: "permanent", expires_at: null })).toBe("draft");
  });
});

describe("teamHasAccess — department admin/manager gate", () => {
  it("always admits a super admin", () => {
    expect(teamHasAccess("super_admin", null, [])).toBe(true);
  });
  it("admits a department's admin/manager only when their department is switched on", () => {
    expect(teamHasAccess("admin", "media", ["media"])).toBe(true);
    expect(teamHasAccess("outreach_manager", "outreach", ["outreach"])).toBe(true);
    expect(teamHasAccess("admin", "media", ["design"])).toBe(false); // wrong dept
  });
  it("does NOT admit a plain member of an enabled department", () => {
    expect(teamHasAccess("user", "media", ["media"])).toBe(false);
    expect(teamHasAccess("outreach_editor", "outreach", ["outreach"])).toBe(false);
  });
});

describe("storedUrl / normalizeConfig — typed destinations (CT-01…06)", () => {
  it("stores a resolve URL only for url and file types", () => {
    expect(storedUrl({ type: "url", url: "https://a.test" })).toBe("https://a.test");
    expect(storedUrl({ type: "file", config: { file: { url: "https://f.test/x.pdf" } } })).toBe("https://f.test/x.pdf");
    expect(storedUrl({ type: "profile", config: { displayName: "X" } })).toBe("");
    expect(storedUrl({ type: "contact", config: { contact: { name: "Y" } } })).toBe("");
    expect(storedUrl({ type: "form", config: { form: { fields: [] } } })).toBe("");
  });

  it("keeps only the content block matching the type", () => {
    const cfg = normalizeConfig({ type: "profile", config: {
      displayName: "Dr X", links: [{ label: "W", url: "https://w.test" }],
      contact: { name: "leak" }, // belongs to another type — must be dropped
    } });
    expect(cfg.displayName).toBe("Dr X");
    expect(cfg.links).toHaveLength(1);
    expect(cfg.contact).toBeUndefined();
  });

  it("maps a bare url onto the url block", () => {
    expect(normalizeConfig({ type: "url", url: "https://z.test" }).url).toBe("https://z.test");
  });
});

describe("isSafeDestinationUrl (SEC-02/03)", () => {
  it("allows ordinary http(s) destinations", () => {
    expect(isSafeDestinationUrl("https://paruluniversity.ac.in/x")).toBe(true);
    expect(isSafeDestinationUrl("http://example.com")).toBe(true);
  });
  it("rejects non-http(s) schemes", () => {
    expect(isSafeDestinationUrl("javascript:alert(1)")).toBe(false);
    expect(isSafeDestinationUrl("data:text/html,x")).toBe(false);
    expect(isSafeDestinationUrl("file:///etc/passwd")).toBe(false);
    expect(isSafeDestinationUrl("")).toBe(false);
  });
  it("rejects internal / loopback / link-local hosts (SSRF)", () => {
    expect(isSafeDestinationUrl("http://localhost/x")).toBe(false);
    expect(isSafeDestinationUrl("http://127.0.0.1")).toBe(false);
    expect(isSafeDestinationUrl("http://10.0.0.5")).toBe(false);
    expect(isSafeDestinationUrl("http://192.168.1.1")).toBe(false);
    expect(isSafeDestinationUrl("http://169.254.169.254/latest/meta-data")).toBe(false);
    expect(isSafeDestinationUrl("http://api.internal")).toBe(false);
  });
  it("rejects a blocked host and its subdomains", () => {
    expect(isSafeDestinationUrl("https://bad.example/x", ["bad.example"])).toBe(false);
    expect(isSafeDestinationUrl("https://sub.bad.example/x", ["bad.example"])).toBe(false);
    expect(isSafeDestinationUrl("https://good.example/x", ["bad.example"])).toBe(true);
  });
});

describe("appearance + duration (UX-01 / QR-18)", () => {
  it("computes a future expiry from a duration", () => {
    const from = new Date("2026-01-01T00:00:00Z");
    expect(computeExpiry(2, "day", from)).toBe("2026-01-03T00:00:00.000Z");
    expect(computeExpiry(3, "hour", from)).toBe("2026-01-01T03:00:00.000Z");
    expect(computeExpiry(1, "week", from)).toBe("2026-01-08T00:00:00.000Z");
  });
  it("contrast ratio separates scannable from unscannable colours", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeGreaterThan(3);   // black on white — fine
    expect(contrastRatio("#0a1f5c", "#ffffff")).toBeGreaterThan(3);   // navy on white — fine
    expect(contrastRatio("#ffff00", "#ffffff")).toBeLessThan(3);      // yellow on white — too low
  });
});

describe("usage limits (QR-11…22)", () => {
  it("periodKey is stable within a window and shaped per reset", () => {
    const now = new Date("2026-12-03T10:00:00Z");
    expect(periodKey("none", "Asia/Kolkata", now)).toBe("all");
    expect(periodKey("day", "Asia/Kolkata", now)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(periodKey("month", "Asia/Kolkata", now)).toMatch(/^\d{4}-\d{2}$/);
    expect(periodKey("week", "Asia/Kolkata", now)).toMatch(/^\d{4}-W\d{2}$/);
    // Two instants on the same local day share a day key.
    expect(periodKey("day", "Asia/Kolkata", new Date("2026-12-03T01:00:00Z")))
      .toBe(periodKey("day", "Asia/Kolkata", new Date("2026-12-03T15:00:00Z")));
  });

  it("usageRemaining reflects each mode", () => {
    expect(usageRemaining("unlimited", null, 999, 999)).toBeNull();
    expect(usageRemaining("single", 1, 0, 0)).toBe(1);
    expect(usageRemaining("single", 1, 1, 0)).toBe(0);
    expect(usageRemaining("total", 5, 2, 0)).toBe(3);
    expect(usageRemaining("total", 5, 5, 0)).toBe(0);
    expect(usageRemaining("recurring", 3, 100, 1)).toBe(2); // period counter, not lifetime
    expect(usageRemaining("recurring", 3, 0, 3)).toBe(0);
  });
});
