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

/* ─── multilingual public UI (CT-09: EN / Gujarati / Hindi) ──────────────── */

export type Lang = "en" | "gu" | "hi";
const LANGS: Lang[] = ["en", "gu", "hi"];

export function langOf(raw: unknown): Lang {
  const v = String(raw ?? "").toLowerCase().slice(0, 2);
  return (LANGS as string[]).includes(v) ? v as Lang : "en";
}

type Key =
  | "save_contact" | "download" | "submit" | "thank_you" | "no_links" | "continue"
  | "limited_uses" | "limit_reached" | "limit_body" | "required" | "no_fields"
  | "hosted_on" | "privacy" | "file_unavailable" | "remaining";

const STRINGS: Record<Lang, Record<Key, string>> = {
  en: {
    save_contact: "Save contact", download: "Download", submit: "Submit", thank_you: "Thank you",
    no_links: "No links yet.", continue: "Continue", limited_uses: "This QR code has limited uses. Continue to open it",
    limit_reached: "Limit reached", limit_body: "This QR code has reached its usage limit.", required: "required",
    no_fields: "This form has no fields yet.", hosted_on: "Hosted on Parul Nerve",
    privacy: "This page records anonymous, cookie-free activity to help its owner. No personal tracking.",
    file_unavailable: "File unavailable.", remaining: "remaining",
  },
  gu: {
    save_contact: "સંપર્ક સાચવો", download: "ડાઉનલોડ કરો", submit: "સબમિટ કરો", thank_you: "આભાર",
    no_links: "હજી કોઈ લિંક નથી.", continue: "ચાલુ રાખો", limited_uses: "આ QR કોડનો મર્યાદિત ઉપયોગ છે. ખોલવા માટે ચાલુ રાખો",
    limit_reached: "મર્યાદા પૂરી થઈ", limit_body: "આ QR કોડની ઉપયોગ મર્યાદા પૂરી થઈ ગઈ છે.", required: "જરૂરી",
    no_fields: "આ ફોર્મમાં હજી કોઈ ફીલ્ડ નથી.", hosted_on: "Parul Nerve પર હોસ્ટ કરેલ",
    privacy: "આ પેજ માલિકને મદદ માટે અનામી, કૂકી-મુક્ત પ્રવૃત્તિ નોંધે છે. કોઈ વ્યક્તિગત ટ્રેકિંગ નથી.",
    file_unavailable: "ફાઇલ ઉપલબ્ધ નથી.", remaining: "બાકી",
  },
  hi: {
    save_contact: "संपर्क सहेजें", download: "डाउनलोड करें", submit: "सबमिट करें", thank_you: "धन्यवाद",
    no_links: "अभी कोई लिंक नहीं।", continue: "जारी रखें", limited_uses: "इस QR कोड का सीमित उपयोग है। खोलने के लिए जारी रखें",
    limit_reached: "सीमा समाप्त", limit_body: "इस QR कोड की उपयोग सीमा समाप्त हो गई है।", required: "आवश्यक",
    no_fields: "इस फ़ॉर्म में अभी कोई फ़ील्ड नहीं है।", hosted_on: "Parul Nerve पर होस्ट किया गया",
    privacy: "यह पेज मालिक की मदद के लिए गुमनाम, कुकी-रहित गतिविधि दर्ज करता है। कोई व्यक्तिगत ट्रैकिंग नहीं।",
    file_unavailable: "फ़ाइल उपलब्ध नहीं।", remaining: "शेष",
  },
};

const t = (lang: Lang, key: Key): string => STRINGS[lang][key];

function langSwitcher(token: string, lang: Lang): string {
  const names: Record<Lang, string> = { en: "EN", gu: "ગુ", hi: "हि" };
  return `<div class="langs">${LANGS.map(l =>
    l === lang ? `<b>${names[l]}</b>` : `<a href="/q/${esc(token)}?lang=${l}">${names[l]}</a>`).join("")}</div>`;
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
  .langs{display:flex;gap:12px;justify-content:center;margin-top:14px;font-size:12px}
  .langs a{color:#8a8275;text-decoration:none}
  .langs b{color:#17130f}
  .privacy{color:#9a9488;font-size:11px;text-align:center;margin-top:8px;line-height:1.5}
`;

function layout(title: string, body: string, lang: Lang, token: string): string {
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<title>${esc(title)} — Parul Nerve</title><style>${BASE_CSS}</style></head>
<body><div class="wrap"><div class="mark">Parul Nerve</div>${body}
${langSwitcher(token, lang)}
<p class="meta">${t(lang, "hosted_on")} · paruluniversity.ac.in</p>
<p class="privacy">${t(lang, "privacy")}</p></div></body></html>`;
}

/* ─── Profile / link hub (CT-02/03) ──────────────────────────────────────── */
export function renderProfile(qr: QrCode, token: string, lang: Lang = "en"): string {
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
    <div class="links">${links || `<p class="meta">${t(lang, "no_links")}</p>`}</div>
  </div>`;
  return layout(c.displayName || qr.title, body, lang, token);
}

/* ─── Contact card + vCard (CT-04) ───────────────────────────────────────── */
export function renderContact(qr: QrCode, token: string, lang: Lang = "en"): string {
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
    <div class="links"><a class="btn" href="/q/${esc(token)}/vcard">${t(lang, "save_contact")}</a></div>
  </div>`;
  return layout(k.name || qr.title, body, lang, token);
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
export function renderFile(qr: QrCode, token: string, lang: Lang = "en"): string {
  const f = qr.destination_config.file ?? {};
  const u = safeUrl(f.url);
  const meta = [f.format, f.sizeLabel].filter(Boolean).join(" · ");
  const body = `<div class="card">
    <h1>${esc(f.title || qr.title)}</h1>
    ${meta ? `<p class="headline">${esc(meta)}</p>` : ""}
    <div class="links">
      ${u ? `<a class="btn" href="/q/${esc(token)}/download">${t(lang, "download")}</a>` : `<p class="meta">${t(lang, "file_unavailable")}</p>`}
    </div>
  </div>`;
  return layout(f.title || qr.title, body, lang, token);
}

/* ─── Form / lead capture (CT-06) ────────────────────────────────────────── */
export function renderForm(qr: QrCode, token: string, state?: { done?: boolean; error?: string }, lang: Lang = "en"): string {
  const form = qr.destination_config.form ?? {};
  if (state?.done) {
    return layout(qr.title, `<div class="card"><div class="ok"><h1>${t(lang, "thank_you")}</h1>
      <p class="bio">${esc(form.successMessage || "Your response has been recorded.")}</p></div></div>`, lang, token);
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
    <form method="post" action="/q/${esc(token)}/submit?lang=${lang}">
      ${inputs || `<p class="meta">${t(lang, "no_fields")}</p>`}
      <div class="links">${fields.length ? `<button class="btn" type="submit" style="border:0;cursor:pointer;width:100%">${t(lang, "submit")}</button>` : ""}</div>
    </form>
  </div>`;
  return layout(qr.title, body, lang, token);
}

/* ─── Confirmation gate + limit-reached (QR-12 / QR-17) ──────────────────── */

/**
 * A restricted code's GET renders this gate — it leaks no destination or
 * content (QR-12). Only the explicit POST (Continue) consumes an allowance.
 */
export function renderGate(qr: QrCode, token: string, nonce: string, remainingLabel: string, lang: Lang = "en"): string {
  const body = `<div class="card">
    <h1>${esc(qr.title)}</h1>
    <p class="bio">${t(lang, "limited_uses")}${remainingLabel ? ` — ${esc(remainingLabel)}` : ""}.</p>
    <form method="post" action="/q/${esc(token)}/redeem?lang=${lang}">
      <input type="hidden" name="nonce" value="${esc(nonce)}">
      <div class="links"><button class="btn" type="submit" style="border:0;cursor:pointer;width:100%">${t(lang, "continue")}</button></div>
    </form>
  </div>`;
  return layout(qr.title, body, lang, token);
}

export function renderLimit(qr: QrCode, token: string, usedRemaining: string, lang: Lang = "en"): string {
  const body = `<div class="card"><div class="ok"><h1 style="color:#c0493c">${t(lang, "limit_reached")}</h1>
    <p class="bio">${t(lang, "limit_body")}${usedRemaining ? ` ${esc(usedRemaining)}` : ""}</p></div></div>`;
  return layout(qr.title, body, lang, token);
}

export type { QrDestinationConfig };
