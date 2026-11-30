// @vitest-environment node
/* The confirmation token is what stands between "this is what I would do" and
   "do it". These pin what it is bound to. Pure: no database, no server. */
import { describe, expect, it } from "vitest";
import { CONFIRM_TTL_MS, argsHash, canonical, idempotencyKeyFor, signConfirmation, verifyConfirmation } from "./confirm.js";

const SECRET = "unit-test-signing-secret-of-enough-length";
const subject = { userId: "u-1", clientId: "nrv-app", tool: "create_project", args: { name: "Convocation", project_type_id: 3 } };

describe("MCP confirmation tokens", () => {
  it("verify for exactly what was signed, and hand the snapshot back", () => {
    const { token, expiresAt } = signConfirmation(SECRET, subject, { owner: "u-9" });
    expect(verifyConfirmation(SECRET, token, subject)).toEqual({ ok: true, state: { owner: "u-9" } });
    expect(Date.parse(expiresAt) - Date.now()).toBeGreaterThan(CONFIRM_TTL_MS - 5_000);
    expect(verifyConfirmation(SECRET, signConfirmation(SECRET, subject).token, subject)).toEqual({ ok: true, state: null });
  });

  it("do not care about argument order, and do care about every value", () => {
    const { token } = signConfirmation(SECRET, subject);
    expect(verifyConfirmation(SECRET, token, { ...subject, args: { project_type_id: 3, name: "Convocation" } }).ok).toBe(true);
    expect(verifyConfirmation(SECRET, token, { ...subject, args: { ...subject.args, undefinedIsNothing: undefined } }).ok).toBe(true);
    for (const changed of [
      { ...subject, args: { name: "Convocation", project_type_id: 4 } },
      { ...subject, args: { name: "Convocation " , project_type_id: 3 } },
      { ...subject, args: { ...subject.args, force_duplicate: true } },
      { ...subject, userId: "u-2" }, { ...subject, clientId: "nrv-other" }, { ...subject, tool: "update_project" },
    ]) expect(verifyConfirmation(SECRET, token, changed)).toEqual({ ok: false, reason: "mismatch" });
  });

  it("expire after ten minutes, and cannot be re-dated", () => {
    const now = Date.now();
    const { token } = signConfirmation(SECRET, subject, null, now);
    expect(verifyConfirmation(SECRET, token, subject, now + CONFIRM_TTL_MS - 1).ok).toBe(true);
    expect(verifyConfirmation(SECRET, token, subject, now + CONFIRM_TTL_MS + 1)).toEqual({ ok: false, reason: "expired" });
    const [, nonce, packed, mac] = token.split(".");
    expect(verifyConfirmation(SECRET, `${now + 10 * CONFIRM_TTL_MS}.${nonce}.${packed}.${mac}`, subject)).toEqual({ ok: false, reason: "mismatch" });
  });

  it("cannot have their snapshot swapped, be forged with another key, or be nonsense", () => {
    const { token } = signConfirmation(SECRET, subject, { status: "planning" });
    const [exp, nonce, , mac] = token.split(".");
    const other = Buffer.from(canonical({ status: "completed" })).toString("base64url");
    expect(verifyConfirmation(SECRET, `${exp}.${nonce}.${other}.${mac}`, subject)).toEqual({ ok: false, reason: "mismatch" });
    expect(verifyConfirmation("a-different-secret-entirely-000000", token, subject)).toEqual({ ok: false, reason: "mismatch" });
    for (const junk of ["", "abc", "1.2.3", "x.y.z.w", `${exp}..${other}.${mac}`])
      expect(verifyConfirmation(SECRET, junk, subject).ok, junk).toBe(false);
  });

  it("two proposals of the same thing are two different tokens", () => {
    expect(signConfirmation(SECRET, subject).token).not.toBe(signConfirmation(SECRET, subject).token);
  });

  it("give each write under one confirmation a stable key of its own", () => {
    const { token } = signConfirmation(SECRET, subject);
    expect(idempotencyKeyFor(token)).toBe(idempotencyKeyFor(token));
    expect(idempotencyKeyFor(token, "plan")).not.toBe(idempotencyKeyFor(token, "due"));
    expect(idempotencyKeyFor(token)).toMatch(/^[a-f0-9]{64}$/);
    expect(idempotencyKeyFor(signConfirmation(SECRET, subject).token)).not.toBe(idempotencyKeyFor(token));
  });

  it("the call-log hash says nothing about the arguments but is stable for them", () => {
    expect(argsHash({ a: 1, b: 2 })).toBe(argsHash({ b: 2, a: 1 }));
    expect(argsHash({ a: 1 })).not.toBe(argsHash({ a: 2 }));
    expect(argsHash({ secret: "hunter2" })).not.toContain("hunter2");
    expect(argsHash({})).toMatch(/^[a-f0-9]{32}$/);
  });
});
