/**
 * Client for the dynamic QR system (Phase 1). Thin wrapper over /api/qr/*,
 * carrying the session cookie like the rest of the app.
 */

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || "/api").replace(/\/$/, "");

export type QrLifetimeMode = "permanent" | "temporary";
export type QrState = "draft" | "active" | "paused" | "expired" | "archived" | "suspended";
export type QrDestinationType = "url" | "profile" | "contact" | "file" | "form";
export type QrUsageMode = "unlimited" | "single" | "total" | "recurring";
export type QrResetPeriod = "none" | "day" | "week" | "month";

export interface QrUsageSummary {
  restricted: boolean; mode: QrUsageMode; limit: number | null;
  used: number; remaining: number | null; resetPeriod: QrResetPeriod; timezone: string; nextResetKey: string | null;
}

export interface QrLink { label: string; url: string; platform?: string }
export interface QrFormField { key: string; label: string; type: "text" | "email" | "tel" | "textarea"; required: boolean }
export interface QrDestinationConfig {
  url?: string;
  displayName?: string; headline?: string; bio?: string; avatarUrl?: string; links?: QrLink[];
  contact?: { name?: string; title?: string; org?: string; email?: string; phone?: string; website?: string; address?: string };
  file?: { title?: string; url?: string; format?: string; sizeLabel?: string };
  form?: { intro?: string; successMessage?: string; fields?: QrFormField[] };
}

/** The payload the create/update endpoints accept for a destination. */
export interface DestinationPayload {
  destinationType: QrDestinationType;
  destinationUrl?: string;
  config?: QrDestinationConfig;
}

/** QR artwork style — mirrors server/qr-style.ts (the server validates every field). */
export type QrModuleStyle = "square" | "rounded" | "dots";
export type QrEyeStyle = "square" | "rounded" | "circle";
export interface QrStyle {
  dark: string; light: string;
  gradient: { type: "linear" | "radial"; from: string; to: string; angle: number } | null;
  moduleStyle: QrModuleStyle; eyeStyle: QrEyeStyle; eyeColor: string | null;
  logo: string | null; logoSize: number;
  frame: { text: string; color: string } | null;
  scale: number;
}
export const DEFAULT_QR_STYLE: QrStyle = {
  dark: "#000000", light: "#ffffff", gradient: null, moduleStyle: "square", eyeStyle: "square",
  eyeColor: null, logo: null, logoSize: 0.2, frame: null, scale: 10,
};

export interface QrSubmission { id: string; qr_id: string; data: Record<string, string>; created_at: string }

export interface QrAnalytics {
  byType: Record<string, number>;
  byDay: { day: string; count: number }[];
  top: { qr_id: string; title: string; hits: number }[];
}

export interface QrCode {
  qr_id: string;
  public_token: string;
  public_url: string;
  title: string;
  destination_type: QrDestinationType;
  destination_url: string;
  destination_config: QrDestinationConfig;
  appearance: Partial<QrStyle>;
  start_rule: string | null;
  first_access_at: string | null;
  lifetime_mode: QrLifetimeMode;
  expires_at: string | null;
  state: QrState;
  usage_mode: QrUsageMode;
  usage_limit: number | null;
  reset_period: QrResetPeriod;
  quota_timezone: string;
  used_total: number;
  period_used: number;
  team: string | null;
  owner_id: string | null;
  created_by: string | null;
  current_version_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface QrVersion {
  version_id: string;
  qr_id: string;
  destination_type: QrDestinationType;
  destination_url: string;
  destination_config: QrDestinationConfig;
  created_by: string | null;
  created_at: string;
}

export interface QrAuditEntry {
  id: string;
  qr_id: string;
  actor_id: string | null;
  action: string;
  before_val: string | null;
  after_val: string | null;
  reason: string | null;
  created_at: string;
}

export interface QrAccessMe {
  canAccess: boolean;
  canManageAccess: boolean;   // Super Admin — manages which departments are on
  canManageTeam: boolean;     // a department admin/manager — grants users in their team
  team: string | null;
  enabledTeams: string[];
}

export interface QrTeamMember { id: string; full_name: string; email: string; role: string; granted: boolean; is_manager: boolean }

export interface QrPendingChange {
  id: string; qr_id: string; qr_title?: string; team?: string | null;
  destination_type: QrDestinationType; destination_url: string; destination_config: QrDestinationConfig;
  requested_by: string | null; status: string; created_at: string;
}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE_URL}${path}`, {
    credentials: "same-origin",
    headers: init?.body ? { "Content-Type": "application/json" } : undefined,
    ...init,
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : {};
  if (!res.ok) throw new Error(data?.error || data?.message || `Request failed (${res.status})`);
  return data as T;
}

export const qrApi = {
  myAccess: () => req<QrAccessMe>("/qr/access/me"),
  accessConfig: () => req<{ allTeams: string[]; enabledTeams: string[]; blockedHosts: string[]; approvalTeams: string[] }>("/qr/access"),
  saveAccess: (teams: string[]) =>
    req<{ enabledTeams: string[] }>("/qr/access", { method: "PUT", body: JSON.stringify({ teams }) }),
  saveBlockedHosts: (blockedHosts: string[]) =>
    req<{ blockedHosts: string[] }>("/qr/access", { method: "PUT", body: JSON.stringify({ blockedHosts }) }),
  saveApprovalTeams: (approvalTeams: string[]) =>
    req<{ approvalTeams: string[] }>("/qr/access", { method: "PUT", body: JSON.stringify({ approvalTeams }) }),

  approvals: () => req<{ pending: QrPendingChange[] }>("/qr/approvals"),
  approveChange: (id: string) => req<{ qr: QrCode | null }>(`/qr/approvals/${id}/approve`, { method: "POST", body: "{}" }),
  rejectChange: (id: string, reason?: string) => req<{ ok: boolean }>(`/qr/approvals/${id}/reject`, { method: "POST", body: JSON.stringify({ reason }) }),

  teamAccess: (team?: string) =>
    req<{ team: string; members: QrTeamMember[] }>(`/qr/team-access${team ? `?team=${encodeURIComponent(team)}` : ""}`),
  setTeamAccess: (userId: string, grant: boolean, team?: string) =>
    req<{ ok: boolean }>("/qr/team-access", { method: "PUT", body: JSON.stringify({ userId, grant, team }) }),

  list: (params: { team?: string; search?: string; state?: QrState } = {}) => {
    const q = new URLSearchParams();
    if (params.team) q.set("team", params.team);
    if (params.search) q.set("search", params.search);
    if (params.state) q.set("state", params.state);
    const qs = q.toString();
    return req<{ qrs: QrCode[] }>(`/qr${qs ? `?${qs}` : ""}`);
  },

  create: (input: {
    title: string; lifetimeMode: QrLifetimeMode; expiresAt?: string | null; team?: string;
    durationValue?: number; durationUnit?: "minute" | "hour" | "day" | "week" | "month";
    startRule?: "first_access";
  } & DestinationPayload) => req<{ qr: QrCode }>("/qr", { method: "POST", body: JSON.stringify(input) }),

  get: (id: string) => req<{ qr: QrCode; versions: QrVersion[]; audit: QrAuditEntry[] }>(`/qr/${id}`),

  updateDestination: (id: string, dest: DestinationPayload) =>
    req<{ qr?: QrCode; pending?: boolean }>(`/qr/${id}/destination`, { method: "PATCH", body: JSON.stringify(dest) }),

  submissions: (id: string) => req<{ submissions: QrSubmission[] }>(`/qr/${id}/submissions`),

  usage: (id: string) => req<{ usage: QrUsageSummary }>(`/qr/${id}/usage`),
  setUsage: (id: string, p: { mode: QrUsageMode; limit?: number | null; resetPeriod?: QrResetPeriod; timezone?: string }) =>
    req<{ qr: QrCode; usage: QrUsageSummary }>(`/qr/${id}/usage`, { method: "PUT", body: JSON.stringify(p) }),
  resetQuota: (id: string) => req<{ qr: QrCode; usage: QrUsageSummary }>(`/qr/${id}/quota-reset`, { method: "POST", body: "{}" }),

  setLifetime: (id: string, lifetimeMode: QrLifetimeMode, expiresAt: string | null) =>
    req<{ qr: QrCode }>(`/qr/${id}/lifetime`, { method: "POST", body: JSON.stringify({ lifetimeMode, expiresAt }) }),

  setState: (id: string, state: QrState) =>
    req<{ qr: QrCode }>(`/qr/${id}/state`, { method: "POST", body: JSON.stringify({ state }) }),

  publish: (id: string) => req<{ qr: QrCode }>(`/qr/${id}/publish`, { method: "POST", body: "{}" }),
  duplicate: (id: string) => req<{ qr: QrCode }>(`/qr/${id}/duplicate`, { method: "POST", body: "{}" }),
  restore: (id: string, versionId: string) => req<{ qr: QrCode }>(`/qr/${id}/restore`, { method: "POST", body: JSON.stringify({ versionId }) }),
  transfer: (id: string, ownerId: string) => req<{ qr: QrCode }>(`/qr/${id}/transfer`, { method: "POST", body: JSON.stringify({ ownerId }) }),
  suspend: (id: string) => req<{ qr: QrCode }>(`/qr/${id}/suspend`, { method: "POST", body: "{}" }),
  unsuspend: (id: string) => req<{ qr: QrCode }>(`/qr/${id}/unsuspend`, { method: "POST", body: "{}" }),

  analytics: (days = 30, team?: string) => {
    const q = new URLSearchParams({ days: String(days) }); if (team) q.set("team", team)
    return req<{ analytics: QrAnalytics }>(`/qr/analytics?${q.toString()}`)
  },
  qrAnalytics: (id: string) => req<{ byType: Record<string, number> }>(`/qr/${id}/analytics`),

  setAppearance: (id: string, style: QrStyle) =>
    req<{ qr: QrCode }>(`/qr/${id}/appearance`, { method: "PUT", body: JSON.stringify(style) }),

  /** Render a style without saving. Resolves to SVG text, or rejects with the server's reason. */
  previewSvg: async (id: string, style: QrStyle, signal?: AbortSignal): Promise<string> => {
    const res = await fetch(`${API_BASE_URL}/qr/${id}/preview.svg`, {
      method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(style), signal,
    });
    const text = await res.text();
    if (!res.ok) { let msg = `Preview failed (${res.status})`; try { msg = JSON.parse(text).message ?? msg } catch { /* not JSON */ } throw new Error(msg); }
    return text;
  },

  svgUrl: (id: string) => `${API_BASE_URL}/qr/${id}/export.svg`,
  printUrl: (id: string, mm = 40) => `${API_BASE_URL}/qr/${id}/print?mm=${mm}`,
  bulkTemplateUrl: () => `${API_BASE_URL}/qr/bulk/template`,

  bulk: async (file: File, mode: "validate" | "commit", op: "create" | "update" | "upsert" = "create") => {
    const fd = new FormData(); fd.append("file", file)
    const res = await fetch(`${API_BASE_URL}/qr/bulk?mode=${mode}&op=${op}`, { method: "POST", credentials: "same-origin", body: fd })
    const data = await res.json()
    if (!res.ok) throw new Error(data?.error || data?.message || `Upload failed (${res.status})`)
    return data as { mode: string; op: string; summary: BulkSummary; rows: BulkRow[]; manifest: string | null }
  },

  notices: () => req<{ notices: QrNotice[] }>("/qr/notices"),
};

export interface QrNotice { qr_id: string; title: string; kind: "expiring_soon" | "exhausted"; detail: string }

export interface BulkSummary { total: number; valid: number; created: number; errors: number }
export interface BulkRow { row: number; name: string; status: "valid" | "error" | "created"; errors?: string[]; qr_id?: string; public_url?: string }
