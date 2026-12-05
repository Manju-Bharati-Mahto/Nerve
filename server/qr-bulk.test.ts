import { describe, it, expect } from "vitest";
import { validateBulkRow } from "./qr-bulk.js";

const ctx = { isSuperAdmin: true, userTeam: null };

describe("validateBulkRow (BL-05)", () => {
  it("accepts a well-formed url row", () => {
    const r = validateBulkRow({ name: "Poster", url: "https://paruluniversity.ac.in" }, ctx);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value.create.destination).toEqual({ type: "url", url: "https://paruluniversity.ac.in" });
  });

  it("reports a missing name and a bad url with reasons", () => {
    const r = validateBulkRow({ name: "", url: "not-a-url" }, ctx);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errors).toContain("name is required");
      expect(r.errors.some(e => e.includes("http"))).toBe(true);
    }
  });

  it("requires a future expiry for temporary rows", () => {
    const past = validateBulkRow({ name: "X", url: "https://a.test", lifetime: "temporary", expires: "2000-01-01" }, ctx);
    expect(past.ok).toBe(false);
    const ok = validateBulkRow({ name: "X", url: "https://a.test", lifetime: "temporary", expires: "2099-01-01T00:00" }, ctx);
    expect(ok.ok).toBe(true);
  });

  it("parses a usage policy and rejects a non-positive limit", () => {
    const good = validateBulkRow({ name: "X", url: "https://a.test", usage: "total", limit: "50" }, ctx);
    expect(good.ok).toBe(true);
    if (good.ok) expect(good.value.usage).toEqual({ mode: "total", limit: 50, resetPeriod: "none" });
    const bad = validateBulkRow({ name: "X", url: "https://a.test", usage: "total", limit: "0" }, ctx);
    expect(bad.ok).toBe(false);
  });

  it("forces a non-super-admin onto their own department", () => {
    const r = validateBulkRow({ name: "X", url: "https://a.test", team: "elsewhere" }, { isSuperAdmin: false, userTeam: "media" });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value.create.team).toBe("media");
  });

  it("captures an external reference for upsert (BL-02)", () => {
    // validateBulkRow sees rows AFTER parseSheet has mapped headers, so the
    // spreadsheet's "external_reference_id" column arrives as external_ref.
    const r = validateBulkRow({ external_ref: "STU-7", name: "X", url: "https://a.test" }, ctx);
    expect(r.ok).toBe(true);
    if (r.ok) { expect(r.value.externalRef).toBe("STU-7"); expect(r.value.create.externalRef).toBe("STU-7"); }
  });

  it("rejects an internal/SSRF url in bulk too", () => {
    expect(validateBulkRow({ name: "X", url: "http://127.0.0.1/x" }, ctx).ok).toBe(false);
  });
});
