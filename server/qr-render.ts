/* ═══════════════════════════════════════════════════════════════════════════
   NERVE — DYNAMIC QR: public hosted pages (CT-02…06)

   Server-rendered, phone-first, dependency-free HTML for the destination types
   that resolve to a page rather than a redirect. Kept deliberately light (no
   analytics dependency, PR-05): the page renders even if everything optional is
   down. All user content is HTML-escaped.
   ═══════════════════════════════════════════════════════════════════════════ */

import type { QrCode, QrDestinationConfig, QrFormField } from "./qr-db.js";

export function esc(s: unknown): string {
  return String(s ?? "").replace(/[&<>"']/g, c =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
}

/** Only render links we would be willing to redirect to. */
function safeUrl(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try { const u = new URL(raw.trim()); return (u.protocol === "http:" || u.protocol === "https:") ? u.href : null; }
  catch { return null; }
}

const BASE_CSS = `
  :root{color-scheme:light}
  *{box-sizing:border-box}
  body{margin:0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#f4f1eb;color:#1a1713;
       display:flex;justify-content:center;padding:28px 16px;min-height:100vh}
  .wrap{width:100%;max-width:440px}
  .mark{font-size:11px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:#b06a34;text-align:center;margin-bottom:18px}
  .card{background:#fff;border-radius:20px;padding:26px;box-shadow:0 12px 40px rgba(20,16,10,.1)}
  .avatar{width:84px;height:84px;border-radius:50%;object-fit:cover;margin:0 auto 14px;display:block;background:#e7e2d8}
  h1{font-size:23px;margin:0;text-align:center}
  .headline{text-align:center;color:#8a8275;font-size:14px;margin:4px 0 0}
  .bio{color:#5c564c;font-size:14.5px;line-height:1.6;margin:16px 0 0;text-align:center}
  .links{display:flex;flex-direction:column;gap:10px;margin-top:20px}
  a.btn{display:flex;align-items:center;justify-content:center;gap:8px;text-decoration:none;font-weight:600;font-size:15px;
        padding:13px 16px;border-radius:12px;background:#17130f;color:#f4f1eb;transition:opacity .2s}
  a.btn:hover{opacity:.9}
  a.btn.alt{background:#fff;color:#17130f;border:1px solid #e3ddd1}
  .row{display:flex;gap:10px;font-size:14.5px;padding:10px 0;border-bottom:1px solid #efe9dd}
  .row:last-child{border-bottom:0}
  .row .k{color:#8a8275;min-width:84px}
  .row .v{color:#1a1713;word-break:break-word}
  .row .v a{color:#b06a34;text-decoration:none}
  label{display:block;font-size:13px;color:#5c564c;margin:14px 0 5px;font-weight:600}
  input,textarea{width:100%;padding:11px 12px;border:1px solid #ddd6c8;border-radius:10px;font-size:15px;font-family:inherit;background:#fdfbf7}
  textarea{min-height:92px;resize:vertical}
  .req{color:#c0493c}
  .meta{color:#8a8275;font-size:12px;text-align:center;margin-top:18px}
  .ok{text-align:center;padding:10px 0}
  .ok h1{color:#1f7a3d}
`;

function layout(title: string, body: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<title>${esc(title)} — Parul Nerve</title><style>${BASE_CSS}</style></head>
<body><div class="wrap"><div class="mark">Parul Nerve</div>${body}
<p class="meta">Hosted on Parul Nerve · paruluniversity.ac.in</p></div></body></html>`;
}

/* ─── Profile / link hub (CT-02/03) ──────────────────────────────────────── */
export function renderProfile(qr: QrCode, token: string): string {
  const c = qr.destination_config;
  const avatar = safeUrl(c.avatarUrl);
  const links = (c.links ?? []).map((l, i) => {
    const u = safeUrl(l.url);
    if (!u) return "";
    // Route clicks through the tracker so engagement is counted (section 7.2).
    return `<a class="btn alt" href="/q/${esc(token)}/go?i=${i}">${esc(l.label || l.platform || u)}</a>`;
  }).join("");
  const body = `<div class="card">
    ${avatar ? `<img class="avatar" src="${esc(avatar)}" alt="">` : ""}
    <h1>${esc(c.displayName || qr.title)}</h1>
    ${c.headline ? `<p class="headline">${esc(c.headline)}</p>` : ""}
    ${c.bio ? `<p class="bio">${esc(c.bio)}</p>` : ""}
    <div class="links">${links || `<p class="meta">No links yet.</p>`}</div>
  </div>`;
  return layout(c.displayName || qr.title, body);
}

/* ─── Contact card + vCard (CT-04) ───────────────────────────────────────── */
export function renderContact(qr: QrCode, token: string): string {
  const k = qr.destination_config.contact ?? {};
  const rows: string[] = [];
  if (k.title) rows.push(`<div class="row"><span class="k">Title</span><span class="v">${esc(k.title)}</span></div>`);
  if (k.org) rows.push(`<div class="row"><span class="k">Organisation</span><span class="v">${esc(k.org)}</span></div>`);
  if (k.email) rows.push(`<div class="row"><span class="k">Email</span><span class="v"><a href="mailto:${esc(k.email)}">${esc(k.email)}</a></span></div>`);
  if (k.phone) rows.push(`<div class="row"><span class="k">Phone</span><span class="v"><a href="tel:${esc(k.phone)}">${esc(k.phone)}</a></span></div>`);
  const web = safeUrl(k.website);
  if (web) rows.push(`<div class="row"><span class="k">Website</span><span class="v"><a href="${esc(web)}">${esc(web)}</a></span></div>`);
  if (k.address) rows.push(`<div class="row"><span class="k">Address</span><span class="v">${esc(k.address)}</span></div>`);
  const body = `<div class="card">
    <h1>${esc(k.name || qr.title)}</h1>
    ${k.title || k.org ? `<p class="headline">${esc([k.title, k.org].filter(Boolean).join(" · "))}</p>` : ""}
    <div style="margin-top:16px">${rows.join("")}</div>
    <div class="links"><a class="btn" href="/q/${esc(token)}/vcard">Save contact</a></div>
  </div>`;
  return layout(k.name || qr.title, body);
}

export function vcard(qr: QrCode): string {
  const k = qr.destination_config.contact ?? {};
  const lines = [
    "BEGIN:VCARD", "VERSION:3.0",
    `FN:${(k.name || qr.title).replace(/\n/g, " ")}`,
    k.org ? `ORG:${k.org}` : "",
    k.title ? `TITLE:${k.title}` : "",
    k.email ? `EMAIL:${k.email}` : "",
    k.phone ? `TEL:${k.phone}` : "",
    k.website ? `URL:${k.website}` : "",
    k.address ? `ADR:;;${k.address};;;;` : "",
    "END:VCARD",
  ].filter(Boolean);
  return lines.join("\r\n");
}

/* ─── File (CT-05) ───────────────────────────────────────────────────────── */
export function renderFile(qr: QrCode, token: string): string {
  const f = qr.destination_config.file ?? {};
  const u = safeUrl(f.url);
  const meta = [f.format, f.sizeLabel].filter(Boolean).join(" · ");
  const body = `<div class="card">
    <h1>${esc(f.title || qr.title)}</h1>
    ${meta ? `<p class="headline">${esc(meta)}</p>` : ""}
    <div class="links">
      ${u ? `<a class="btn" href="/q/${esc(token)}/download">Download</a>` : `<p class="meta">File unavailable.</p>`}
    </div>
  </div>`;
  return layout(f.title || qr.title, body);
}

/* ─── Form / lead capture (CT-06) ────────────────────────────────────────── */
export function renderForm(qr: QrCode, token: string, state?: { done?: boolean; error?: string }): string {
  const form = qr.destination_config.form ?? {};
  if (state?.done) {
    return layout(qr.title, `<div class="card"><div class="ok"><h1>Thank you</h1>
      <p class="bio">${esc(form.successMessage || "Your response has been recorded.")}</p></div></div>`);
  }
  const fields = (form.fields ?? []) as QrFormField[];
  const inputs = fields.map(f => {
    const req = f.required ? ' required aria-required="true"' : "";
    const star = f.required ? ' <span class="req">*</span>' : "";
    const field = f.type === "textarea"
      ? `<textarea name="${esc(f.key)}"${req}></textarea>`
      : `<input type="${f.type === "email" ? "email" : f.type === "tel" ? "tel" : "text"}" name="${esc(f.key)}"${req}>`;
    return `<label>${esc(f.label)}${star}</label>${field}`;
  }).join("");
  const body = `<div class="card">
    <h1>${esc(qr.title)}</h1>
    ${form.intro ? `<p class="bio">${esc(form.intro)}</p>` : ""}
    ${state?.error ? `<p class="req" style="text-align:center;margin-top:12px">${esc(state.error)}</p>` : ""}
    <form method="post" action="/q/${esc(token)}/submit">
      ${inputs || `<p class="meta">This form has no fields yet.</p>`}
      <div class="links">${fields.length ? `<button class="btn" type="submit" style="border:0;cursor:pointer;width:100%">Submit</button>` : ""}</div>
    </form>
  </div>`;
  return layout(qr.title, body);
}

/* ─── Confirmation gate + limit-reached (QR-12 / QR-17) ──────────────────── */

/**
 * A restricted code's GET renders this gate — it leaks no destination or
 * content (QR-12). Only the explicit POST (Continue) consumes an allowance.
 */
export function renderGate(qr: QrCode, token: string, nonce: string, remainingLabel: string): string {
  const body = `<div class="card">
    <h1>${esc(qr.title)}</h1>
    <p class="bio">This QR code has limited uses. Continue to open it${remainingLabel ? ` — ${esc(remainingLabel)}` : ""}.</p>
    <form method="post" action="/q/${esc(token)}/redeem">
      <input type="hidden" name="nonce" value="${esc(nonce)}">
      <div class="links"><button class="btn" type="submit" style="border:0;cursor:pointer;width:100%">Continue</button></div>
    </form>
  </div>`;
  return layout(qr.title, body);
}

export function renderLimit(qr: QrCode, usedRemaining: string): string {
  const body = `<div class="card"><div class="ok"><h1 style="color:#c0493c">Limit reached</h1>
    <p class="bio">This QR code has reached its usage limit.${usedRemaining ? ` ${esc(usedRemaining)}` : ""}</p></div></div>`;
  return layout(qr.title, body);
}

export type { QrDestinationConfig };
