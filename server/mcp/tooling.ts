/* ═══════════════════════════════════════════════════════════════════════════
   NERVE MEDIA OPS MCP GATEWAY — what a tool is

   A tool is a NAMED, NARROW thing a person can already do in Nerve Media Ops.
   There is no generic one: no SQL, no "call any endpoint", no admin action,
   no bulk anything. A capability that is not a tool in server/mcp/tools does
   not exist for a connected application.

   Three kinds, and the kind decides everything else about a tool:

     read     answers a question. Runs at once. Needs the read scope.
     write    creates or changes work. Proposes first, acts on confirmation.
              Needs the write scope.
     decide   records a decision somebody is accountable for — an approval, a
              send-back, a dispatch, a status change. Proposes first, acts on
              confirmation. Needs the decide scope.

   A tool author writes `run` for a read, or `propose` + `execute` for the
   other two, and never touches tokens, idempotency keys, scopes or error
   mapping — the runner in server.ts does all of that the same way for every
   tool, which is the only way it stays true for every tool.
   ═══════════════════════════════════════════════════════════════════════════ */
import { z } from "zod/v4";
import type { NerveCall } from "./nerve.js";

export type ToolKind = "read" | "write" | "decide";

export const SCOPE_FOR_KIND: Record<ToolKind, string> = {
  read: "nerve.media.read",
  write: "nerve.media.write",
  decide: "nerve.media.decide",
};

/** What GET /api/v1/media/mcp/context returns: who is connected and what they hold. */
export interface McpContext {
  user: { id: string; name: string | null; designation: string | null; media_role: string | null; platform_team: string | null };
  duties: string[];
  modules: string[];
  teams: Array<{ id: number; name: string; is_lead: boolean }>;
  creator: { role: string } | null;
  smc: { member: boolean; manager: boolean };
  capabilities: string[];
  connection: { via: string; client_id?: string; client_name?: string; scopes?: string[]; expires_at?: number; resource?: string | null };
  policy: { allowed_tools: string[] };
  today: string;
  timezone: string;
  registry_tools?: Array<{ name: string; description: string; parameters: Record<string, unknown>; mutates: boolean }>;
}

export interface ToolCtx {
  /** The person this connection acts for, as Nerve resolved them. */
  me: McpContext;
  /** Today in Nerve's timezone, YYYY-MM-DD. */
  today: string;
  /** Call one of the endpoints this tool declared. */
  call: NerveCall;
}

/** What a write or decision would do, in words a person can agree to. */
export interface Proposal {
  /** One or two plain sentences: the action, with names — never bare ids. */
  summary: string;
  /** The resolved particulars (ids alongside the names they stand for). */
  details?: Record<string, unknown>;
  /** Anything the person should know before agreeing. */
  warnings?: string[];
  /**
   * A small snapshot of what the proposal was based on (who owns it now, what
   * status it is in). It is signed into the confirmation and handed back to
   * `execute`, which should refuse if the thing has changed since. Never
   * shown to the model.
   */
  state?: Record<string, unknown>;
}

interface ToolBase<S extends z.ZodObject> {
  name: string;
  /** Shown to the person in the client's approval prompt. */
  title: string;
  /** Written for the model: when to use it, and what it will not do. */
  description: string;
  input: S;
  /** Capabilities the caller must hold for the tool to be offered at all. */
  requires: string[];
  /** If set, holding ANY one of these is enough (in addition to `requires`). */
  requiresAny?: string[];
  /** Allow-list rule keys this tool may call, e.g. "GET /v1/media/mcp/projects". */
  uses: string[];
}

export interface ReadTool<S extends z.ZodObject = z.ZodObject> extends ToolBase<S> {
  kind: "read";
  run(ctx: ToolCtx, args: z.infer<S>): Promise<unknown>;
}

export interface ActionTool<S extends z.ZodObject = z.ZodObject> extends ToolBase<S> {
  kind: "write" | "decide";
  /** An Admin switch that must be on for the tool to be offered. */
  switch?: string;
  /** True when doing it twice is harmless and undoing it is trivial. */
  idempotent?: boolean;
  /** True when the action removes or closes something. */
  destructive?: boolean;
  /**
   * Act on the first call, with no proposal. Only for something trivially
   * undone that touches nothing but the caller's own view — marking their
   * own notifications read. Never for work, people or decisions.
   */
  skipConfirmation?: boolean;
  /**
   * Describe what would happen. READS ONLY — a proposal must never change
   * anything. Throw ToolRefusal when it plainly cannot be done.
   */
  propose(ctx: ToolCtx, args: z.infer<S>): Promise<Proposal>;
  /**
   * Do it. `idem(part)` gives the idempotency key for each write; `state` is
   * whatever `propose` returned as its state, exactly as it was.
   */
  execute(ctx: ToolCtx, args: z.infer<S>, idem: (part?: string) => string, state: Record<string, unknown>): Promise<unknown>;
}

export type ToolDef<S extends z.ZodObject = z.ZodObject> = ReadTool<S> | ActionTool<S>;
/** A tool with its argument type erased, for lists. */
export type AnyTool = ToolDef<z.ZodObject>;

export const readTool = <S extends z.ZodObject>(t: Omit<ReadTool<S>, "kind">): AnyTool =>
  ({ ...t, kind: "read" }) as unknown as AnyTool;
export const writeTool = <S extends z.ZodObject>(t: Omit<ActionTool<S>, "kind">): AnyTool =>
  ({ ...t, kind: "write" }) as unknown as AnyTool;
export const decideTool = <S extends z.ZodObject>(t: Omit<ActionTool<S>, "kind">): AnyTool =>
  ({ ...t, kind: "decide" }) as unknown as AnyTool;

/** A tool saying, in the person's terms, why it will not go ahead. */
export class ToolRefusal extends Error {
  constructor(message: string) { super(message); this.name = "ToolRefusal"; }
}

/** May this tool be offered to this connection? The endpoint still decides. */
export function toolOffered(t: AnyTool, me: McpContext): boolean {
  if (!(me.connection.scopes ?? []).includes(SCOPE_FOR_KIND[t.kind])) return false;
  if (!t.requires.every((c) => me.capabilities.includes(c))) return false;
  if (t.requiresAny && !t.requiresAny.some((c) => me.capabilities.includes(c))) return false;
  if (t.kind !== "read" && t.switch && !me.policy.allowed_tools.includes(t.switch)) return false;
  return true;
}

// ── Argument building blocks ────────────────────────────────────────────────
/* Shared so that "a date" and "an id" mean one thing across seventy tools,
   and so every description the model reads says the same thing. */
export const zId = (what: string) => z.number().int().positive().describe(`The numeric id of the ${what}. Get it from a search or lookup tool first; never guess one.`);
export const zUserId = (what: string) => z.string().min(1).max(80).regex(/^[A-Za-z0-9_.:@-]+$/).describe(`The id of ${what}, from search_people or another tool. Never a name.`);
export const zDate = (what: string) => z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD.").refine((s) => !Number.isNaN(Date.parse(s)), "Not a real date.").describe(`${what}, as YYYY-MM-DD.`);
export const zTime = (what: string) => z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM, 24-hour.").describe(`${what}, as HH:MM (24-hour).`);
export const zPriority = z.enum(["urgent", "high", "normal", "low"]);
export const zLimit = z.number().int().min(1).max(50).optional().describe("How many to return (1–50). Default 25.");
export const zText = (max: number, what: string) => z.string().trim().min(1).max(max).describe(what);

/** A people-readable name for a result that may be missing one. */
export const nameOf = (p: { name?: string | null; id?: string | number } | null | undefined, fallback = "someone") =>
  p?.name || fallback;
