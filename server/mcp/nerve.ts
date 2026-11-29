/* ═══════════════════════════════════════════════════════════════════════════
   NERVE MEDIA OPS MCP GATEWAY — the only way the gateway reaches Nerve

   Every tool call becomes one or more ordinary HTTPS requests to Nerve's API,
   carrying the token of the person being served. There is no other path: no
   database handle, no internal function call, no second credential. Whatever
   Nerve would refuse that person in the browser, it refuses here, in the same
   words.

   Two rules are enforced before a request leaves:

     1. A tool may only call the endpoints it DECLARED (`uses`), and each of
        those must be on the allow-list the API itself enforces. A tool that
        reaches for anything else fails here, in its own test, rather than
        at 403 in production.
     2. A write always carries an idempotency key.

   And one after it returns: a result is "success" only if Nerve said 2xx.
   Nothing is inferred, retried into success, or reported optimistically.
   ═══════════════════════════════════════════════════════════════════════════ */
import { findRuleByKey, ruleMutates } from "../mcp-allowlist.js";

export class NerveError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly code: string | null = null,
    public readonly payload: Record<string, unknown> | null = null,
  ) { super(message); this.name = "NerveError"; }
}

/** The request to Nerve never completed, so its outcome is unknown. */
export class NerveUnreachableError extends Error {
  constructor(message: string, public readonly wasWrite: boolean) { super(message); this.name = "NerveUnreachableError"; }
}

export interface NerveCallOptions {
  /** Values for the :params in the rule's path. */
  params?: Record<string, string | number>;
  query?: Record<string, string | number | boolean | undefined | null>;
  body?: unknown;
  /** Required for every write. */
  idempotencyKey?: string;
}

export interface NerveClientOptions {
  baseUrl: string;
  token: string;
  timeoutMs: number;
  /** For the call log: which tool, which request, a hash of the arguments. */
  tool?: string;
  requestId?: string;
  argsHash?: string;
  /** The endpoints this caller declared. Undefined = unrestricted (the gateway's own calls). */
  allowed?: readonly string[];
  /**
   * The address the AI client connected from. Passed on so Nerve's audit trail
   * records where a change came from rather than the gateway's own address.
   * (The API trusts exactly one proxy hop, and for these calls the gateway is it.)
   */
  clientIp?: string;
  fetchImpl?: typeof fetch;
}

export type NerveCall = <T = Record<string, unknown>>(ruleKey: string, opts?: NerveCallOptions) => Promise<T>;

export function createNerveClient(o: NerveClientOptions): NerveCall {
  const doFetch = o.fetchImpl ?? fetch;
  return async <T>(ruleKey: string, opts: NerveCallOptions = {}): Promise<T> => {
    const rule = findRuleByKey(ruleKey);
    if (!rule) throw new Error(`Not on the MCP allow-list: ${ruleKey}`);
    if (o.allowed && !o.allowed.includes(ruleKey))
      throw new Error(`Tool "${o.tool ?? "?"}" did not declare ${ruleKey} in its uses.`);
    const mutates = ruleMutates(rule);
    if (mutates && !opts.idempotencyKey) throw new Error(`A write needs an idempotency key: ${ruleKey}`);

    const path = rule.path.replace(/:([A-Za-z_]+)/g, (_m, name: string) => {
      const v = opts.params?.[name];
      if (v === undefined || v === null || String(v) === "") throw new Error(`Missing :${name} for ${ruleKey}`);
      return encodeURIComponent(String(v));
    });
    const url = new URL(`${o.baseUrl}/api${path}`);
    for (const [k, v] of Object.entries(opts.query ?? {}))
      if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, String(v));

    const headers: Record<string, string> = { Authorization: `Bearer ${o.token}`, Accept: "application/json" };
    if (o.tool) headers["X-Nerve-Tool"] = o.tool;
    if (o.requestId) headers["X-Request-Id"] = o.requestId;
    if (o.argsHash) headers["X-Nerve-Args-Hash"] = o.argsHash;
    if (opts.idempotencyKey) headers["X-Idempotency-Key"] = opts.idempotencyKey;
    if (o.clientIp && /^[0-9a-fA-F:.]{3,45}$/.test(o.clientIp)) headers["X-Forwarded-For"] = o.clientIp;
    const hasBody = rule.method !== "GET";
    if (hasBody) headers["Content-Type"] = "application/json";

    let res: Response;
    try {
      res = await doFetch(url, {
        method: rule.method, headers,
        body: hasBody ? JSON.stringify(opts.body ?? {}) : undefined,
        signal: AbortSignal.timeout(o.timeoutMs),
        redirect: "error",
      });
    } catch (e) {
      const timedOut = (e as Error)?.name === "TimeoutError" || (e as Error)?.name === "AbortError";
      throw new NerveUnreachableError(timedOut ? "Nerve took too long to answer." : "Nerve could not be reached.", mutates);
    }

    const text = await res.text();
    let json: unknown = null;
    if (text) { try { json = JSON.parse(text); } catch { json = null; } }
    if (res.ok) return (json ?? {}) as T;

    const obj = (json && typeof json === "object" ? json : {}) as Record<string, unknown>;
    /* Nerve's own words, verbatim. They are written for the person, they are
       the same words the browser shows, and adding to them is how a refusal
       starts to leak what exists. */
    const message = typeof obj.message === "string" && obj.message
      ? obj.message
      : res.status >= 500 ? "Nerve could not complete that." : `Nerve refused the request (${res.status}).`;
    throw new NerveError(res.status, message, typeof obj.code === "string" ? obj.code : null, obj);
  };
}
