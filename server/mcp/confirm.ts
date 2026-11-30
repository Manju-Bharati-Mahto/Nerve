/* ═══════════════════════════════════════════════════════════════════════════
   NERVE MEDIA OPS MCP GATEWAY — confirmation tokens

   No tool here changes anything on its first call. The first call returns a
   PROPOSAL — in plain words, with names resolved, exactly what would happen —
   and a token. The change happens only when the same tool is called again
   with the same arguments and that token.

   The token is a signature over everything that must not drift between
   "this is what I would do" and "do it":

       who      the person the connection acts for
       through  which application
       what     the tool
       exactly  the arguments, canonicalised
       until    ten minutes from now

   so it cannot authorise a different action, different arguments, another
   person, another application, or the same thing tomorrow. It is the pattern
   server/creator-actions.ts already uses for the in-app assistant, with a key
   of its own (MCP_SIGNING_SECRET) so that nothing the gateway signs is worth
   anything to the API, and nothing the API signs is worth anything here.

   No table is needed: a pending proposal is not business state. What makes a
   confirmed write happen ONCE is the idempotency key derived from the token
   (see idempotencyKeyFor) — replaying a token replays Nerve's stored answer.

   WHAT A TOKEN DOES NOT PROVE. It proves the second call matches the first.
   It cannot prove a human read the proposal in between; that is the job of
   the client's own tool-approval prompt, which every write tool is annotated
   to trigger.
   ═══════════════════════════════════════════════════════════════════════════ */
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const CONFIRM_TTL_MS = 10 * 60 * 1000;

/** Stable JSON: key order and undefined values must not change a signature. */
export function canonical(v: unknown): string {
  if (v === undefined) return "null";
  if (v === null || typeof v !== "object") return JSON.stringify(v) ?? "null";
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort()
    .map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(",")}}`;
}

export interface ConfirmSubject { userId: string; clientId: string; tool: string; args: unknown }

/**
 * What the proposal was BASED ON — a small, tool-chosen snapshot (the owner a
 * deliverable had, the status a project was in) that travels inside the token
 * and comes back at execution. It lets a tool refuse when the thing changed
 * between "this is what I would do" and "do it", so a person never confirms
 * one situation and has the change applied to another. Signed with the rest,
 * so it cannot be edited on the way round.
 */
export type ConfirmState = Record<string, unknown> | null;

const body = (s: ConfirmSubject, exp: number, nonce: string, state: string) =>
  `nerve-mcp-confirm|${s.userId}|${s.clientId}|${s.tool}|${canonical(s.args)}|${exp}|${nonce}|${state}`;

export function signConfirmation(secret: string, s: ConfirmSubject, state: ConfirmState = null,
                                 now = Date.now()): { token: string; expiresAt: string } {
  const exp = now + CONFIRM_TTL_MS;
  const nonce = randomBytes(9).toString("base64url");
  const packed = Buffer.from(canonical(state ?? null), "utf8").toString("base64url");
  const mac = createHmac("sha256", secret).update(body(s, exp, nonce, packed)).digest("base64url");
  return { token: `${exp}.${nonce}.${packed}.${mac}`, expiresAt: new Date(exp).toISOString() };
}

export type ConfirmCheck =
  | { ok: true; state: ConfirmState }
  | { ok: false; reason: "malformed" | "expired" | "mismatch" };

export function verifyConfirmation(secret: string, token: string, s: ConfirmSubject, now = Date.now()): ConfirmCheck {
  const [expRaw, nonce, packed, mac] = String(token ?? "").split(".");
  const exp = Number(expRaw);
  if (!nonce || !packed || !mac || !Number.isFinite(exp)) return { ok: false, reason: "malformed" };
  if (exp < now) return { ok: false, reason: "expired" };
  const want = createHmac("sha256", secret).update(body(s, exp, nonce, packed)).digest("base64url");
  const a = Buffer.from(mac), b = Buffer.from(want);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return { ok: false, reason: "mismatch" };
  try {
    const state = JSON.parse(Buffer.from(packed, "base64url").toString("utf8")) as ConfirmState;
    return { ok: true, state: state && typeof state === "object" ? state : null };
  } catch { return { ok: false, reason: "malformed" }; }
}

/**
 * The idempotency key for one write performed under a confirmation.
 *
 * Derived from the token, so the SAME confirmation always produces the SAME
 * key and Nerve performs the write once however often it is sent. `part`
 * separates the writes of a tool that makes more than one.
 */
export function idempotencyKeyFor(token: string, part = "0"): string {
  return createHash("sha256").update(`${token}|${part}`).digest("hex");
}

/** A short hash of validated arguments for the call log. Never the arguments. */
export const argsHash = (args: unknown) => createHash("sha256").update(canonical(args)).digest("hex").slice(0, 32);
