import { describe, it, expect } from "vitest";
import { generateToken, resolveStatus, teamHasAccess, storedUrl, normalizeConfig } from "./qr-db.js";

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

  it("never redirects a paused or archived code, even if unexpired", () => {
    expect(resolveStatus({ state: "paused", lifetime_mode: "permanent", expires_at: null })).toBe("paused");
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
