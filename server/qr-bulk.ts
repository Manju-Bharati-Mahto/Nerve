/* ═══════════════════════════════════════════════════════════════════════════
   NERVE — DYNAMIC QR: bulk create from XLSX / CSV (BL-01…13, Phase 4)

   Validation-first: a file is parsed, every row checked and reported with its
   row number and reason, then the caller either fixes all or commits the valid
   rows. Phase 4 covers URL codes (the dominant bulk case — posters, pages,
   signage); richer destination types in bulk come later.
   ═══════════════════════════════════════════════════════════════════════════ */

import * as XLSX from "xlsx";
import { isSafeDestinationUrl, type CreateQrInput, type QrLifetimeMode, type QrResetPeriod, type QrUsageMode } from "./qr-db.js";

export interface BulkRowInput {
  create: Omit<CreateQrInput, "ownerId" | "createdBy">;
  usage: { mode: QrUsageMode; limit: number | null; resetPeriod: QrResetPeriod } | null;
  externalRef: string | null;
}

export interface BulkRowResult {
  row: number;
  name: string;
  status: "valid" | "error" | "created";
  errors?: string[];
  qr_id?: string;
  public_url?: string;
}

/** Header aliases → canonical key, so a hand-made sheet still maps (BL-01). */
const HEADERS: Record<string, string> = {
  name: "name", title: "name", qr_name: "name",
  url: "url", destination: "url", destination_url: "url", target: "url",
  lifetime: "lifetime", validity: "lifetime", lifetime_mode: "lifetime",
  expires: "expires", expires_at: "expires", expiry: "expires",
  usage: "usage", usage_mode: "usage",
  limit: "limit", usage_limit: "limit", total_limit: "limit",
  reset: "reset", reset_period: "reset",
  team: "team", department: "team",
  external_reference_id: "external_ref", external_ref: "external_ref", reference: "external_ref", ref: "external_ref", external_id: "external_ref",
};

function canonical(raw: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    const key = HEADERS[k.trim().toLowerCase().replace(/\s+/g, "_")];
    if (key) out[key] = String(v ?? "").trim();
  }
  return out;
}

export function parseSheet(buffer: Buffer): Record<string, string>[] {
  const wb = XLSX.read(buffer, { type: "buffer" });
  const ws = wb.Sheets[wb.SheetNames[0]];
  if (!ws) return [];
  const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: "", raw: false });
  return rows.map(canonical).filter(r => Object.values(r).some(v => v !== ""));
}

const isSafeHttpUrl = (raw: string): boolean => isSafeDestinationUrl(raw);

/**
 * Validate one mapped row for a URL code. Pure, so it is unit-tested; the HTTP
 * layer adds department scoping and the actual create.
 */
export function validateBulkRow(
  r: Record<string, string>,
  ctx: { isSuperAdmin: boolean; userTeam: string | null },
): { ok: true; value: BulkRowInput } | { ok: false; errors: string[] } {
  const errors: string[] = [];

  const name = r.name?.trim();
  if (!name) errors.push("name is required");

  const url = r.url?.trim();
  if (!url) errors.push("url is required");
  else if (!isSafeHttpUrl(url)) errors.push("url must be a valid http(s) address");

  const lifetime = (r.lifetime || "permanent").toLowerCase();
  const lifetimeMode: QrLifetimeMode = lifetime.startsWith("temp") ? "temporary" : "permanent";
  let expiresAt: string | null = null;
  if (lifetimeMode === "temporary") {
    const when = r.expires ? new Date(r.expires) : null;
    if (!when || Number.isNaN(when.getTime())) errors.push("temporary rows need a valid expires date");
    else if (when.getTime() <= Date.now()) errors.push("expires must be in the future");
    else expiresAt = when.toISOString();
  }

  // Usage (optional)
  let usage: BulkRowInput["usage"] = null;
  const usageMode = (r.usage || "").toLowerCase();
  if (usageMode && usageMode !== "unlimited") {
    if (!["single", "total", "recurring"].includes(usageMode)) errors.push("usage must be unlimited, single, total or recurring");
    else {
      let limit: number | null = usageMode === "single" ? 1 : null;
      if (usageMode === "total" || usageMode === "recurring") {
        const n = Number(r.limit);
        if (!Number.isInteger(n) || n <= 0) errors.push("limit must be a whole number greater than zero");
        else limit = n;
      }
      const reset = (r.reset || "day").toLowerCase() as QrResetPeriod;
      if (usageMode === "recurring" && !["day", "week", "month"].includes(reset)) errors.push("reset must be day, week or month");
      usage = { mode: usageMode as QrUsageMode, limit, resetPeriod: usageMode === "recurring" ? reset : "none" };
    }
  }

  // Team: super admin may set any; others are forced to their own.
  let team = ctx.userTeam;
  if (ctx.isSuperAdmin && r.team) team = r.team;
  else if (!ctx.isSuperAdmin && !team) errors.push("your account has no department");

  const externalRef = r.external_ref?.trim() || null;

  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      create: { title: name!, destination: { type: "url", url: url! }, lifetimeMode, expiresAt, team, externalRef },
      usage, externalRef,
    },
  };
}

/** Download template: canonical headers + one illustrative (synthetic) row. */
export function templateCsv(): string {
  return [
    "external_reference_id,name,url,lifetime,expires,usage,limit,reset,team",
    "STU-0001,Admissions poster,https://paruluniversity.ac.in/admissions,permanent,,unlimited,,,",
    "STU-0002,Event pass,https://paruluniversity.ac.in/event,temporary,2026-12-31T18:00,total,100,,",
  ].join("\r\n");
}

export function manifestCsv(rows: BulkRowResult[]): string {
  const head = "row,name,status,qr_id,public_url,errors";
  const body = rows.map(r =>
    [r.row, JSON.stringify(r.name), r.status, r.qr_id ?? "", r.public_url ?? "", JSON.stringify((r.errors ?? []).join("; "))].join(","),
  );
  return [head, ...body].join("\r\n");
}
