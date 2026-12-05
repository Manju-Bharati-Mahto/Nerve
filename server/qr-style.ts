/* ═══════════════════════════════════════════════════════════════════════════
   NERVE — DYNAMIC QR: styled artwork (UX-01 / PR-02)

   The encoder (qr.ts) decides WHICH modules are dark. This file decides how
   they LOOK: colours, gradients, module shapes, finder "eye" shapes, a centre
   logo and a caption frame.

   Everything is built as a flat list of primitive shapes by layoutQr(). The SVG
   is a serialisation of that list, and qr-style.test.ts rasterises the SAME list
   and decodes it with an independent decoder (jsQR) — so every style is proven
   to scan, not assumed to.
   ═══════════════════════════════════════════════════════════════════════════ */

import { alignmentCentres, qrMatrix } from "./qr.js";

export type ModuleStyle = "square" | "rounded" | "dots";
export type EyeStyle = "square" | "rounded" | "circle";

export interface QrGradient { type: "linear" | "radial"; from: string; to: string; angle: number }
export interface QrFrame { text: string; color: string }

export interface QrStyle {
  dark: string;
  light: string;
  gradient: QrGradient | null;
  moduleStyle: ModuleStyle;
  eyeStyle: EyeStyle;
  eyeColor: string | null;
  logo: string | null;      // data:image/… only — an external URL can't render inside an <img>-loaded SVG
  logoSize: number;         // fraction of the symbol width
  frame: QrFrame | null;
  scale: number;            // px per module
}

export const DEFAULT_STYLE: QrStyle = {
  dark: "#000000", light: "#ffffff", gradient: null, moduleStyle: "square", eyeStyle: "square",
  eyeColor: null, logo: null, logoSize: 0.2, frame: null, scale: 10,
};

/** Hard bounds. A logo bigger than LOGO_MAX erases more than level H can recover. */
export const LOGO_MIN = 0.12, LOGO_MAX = 0.22;
export const MAX_LOGO_CHARS = 95_000;   // the API's JSON body limit is 100 KB
const QUIET = 4;                         // the four-module quiet zone ISO requires

/* ─── colour maths ───────────────────────────────────────────────────────── */

export function normHex(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim();
  if (/^#[0-9a-f]{6}$/i.test(s)) return s.toLowerCase();
  if (/^#[0-9a-f]{3}$/i.test(s)) return ("#" + s.slice(1).split("").map(c => c + c).join("")).toLowerCase();
  return null;
}

export function luminance(hex: string): number {
  const h = normHex(hex) ?? "#000000";
  const n = parseInt(h.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(v => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}

export function contrast(a: string, b: string): number {
  const l1 = luminance(a), l2 = luminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

/* ─── validation — one place for every rule ─────────────────────────────── */

/**
 * Turn an untrusted request body into a QrStyle, or explain what is wrong.
 * Scannability rules: every "ink" colour (dark, both gradient stops, eye colour)
 * must be ≥ 3:1 against the background AND darker than it — phone scanners
 * expect dark-on-light; inverted codes fail on many of them.
 */
export function sanitizeStyle(body: unknown): { ok: true; style: QrStyle } | { ok: false; error: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  const dark = normHex(b.dark) ?? DEFAULT_STYLE.dark;
  const light = normHex(b.light) ?? DEFAULT_STYLE.light;

  let gradient: QrGradient | null = null;
  const g = b.gradient as Record<string, unknown> | null | undefined;
  if (g && typeof g === "object") {
    const from = normHex(g.from), to = normHex(g.to);
    if (!from || !to) return { ok: false, error: "A gradient needs two colours." };
    const angle = Number.isFinite(Number(g.angle)) ? ((Number(g.angle) % 360) + 360) % 360 : 45;
    gradient = { type: g.type === "radial" ? "radial" : "linear", from, to, angle };
  }

  const moduleStyle: ModuleStyle = (["square", "rounded", "dots"] as const).includes(b.moduleStyle as ModuleStyle)
    ? b.moduleStyle as ModuleStyle : "square";
  const eyeStyle: EyeStyle = (["square", "rounded", "circle"] as const).includes(b.eyeStyle as EyeStyle)
    ? b.eyeStyle as EyeStyle : "square";
  const eyeColor = b.eyeColor ? normHex(b.eyeColor) : null;
  if (b.eyeColor && !eyeColor) return { ok: false, error: "The eye colour must be a hex colour like #1a2b3c." };

  let logo: string | null = null;
  if (typeof b.logo === "string" && b.logo.trim()) {
    const l = b.logo.trim();
    if (!/^data:image\/(png|jpeg|webp|svg\+xml);base64,[a-z0-9+/=]+$/i.test(l)) {
      return { ok: false, error: "Upload the logo as an image file (PNG, JPG, WebP or SVG). Web links can't be shown inside a QR image." };
    }
    if (l.length > MAX_LOGO_CHARS) return { ok: false, error: "That logo is too large — use a smaller image (it is resized before upload)." };
    logo = l;
  }
  const ls = Number(b.logoSize);
  const logoSize = Number.isFinite(ls) ? Math.min(LOGO_MAX, Math.max(LOGO_MIN, ls)) : DEFAULT_STYLE.logoSize;

  let frame: QrFrame | null = null;
  const f = b.frame as Record<string, unknown> | null | undefined;
  if (f && typeof f === "object" && typeof f.text === "string" && f.text.trim()) {
    const color = normHex(f.color) ?? "#111827";
    if (contrast(color, "#ffffff") < 3) return { ok: false, error: "The frame colour is too light for its white caption text." };
    frame = { text: f.text.trim().slice(0, 24), color };
  }

  const scale = Math.min(20, Math.max(4, Number(b.scale) || DEFAULT_STYLE.scale));

  // Scannability.
  const inks = gradient ? [gradient.from, gradient.to] : [dark];
  if (eyeColor) inks.push(eyeColor);
  for (const ink of inks) {
    if (contrast(ink, light) < 3) {
      return { ok: false, error: `${ink} is too close to the background ${light} to scan reliably — pick a darker colour or a lighter background.` };
    }
    if (luminance(ink) >= luminance(light)) {
      return { ok: false, error: "QR codes must be dark on a light background — many phone scanners can't read inverted codes." };
    }
  }

  return { ok: true, style: { dark, light, gradient, moduleStyle, eyeStyle, eyeColor, logo, logoSize, frame, scale } };
}

/** Read a stored appearance (older rows may hold only dark/light/scale). Never throws. */
export function styleFromStored(a: unknown): QrStyle {
  const r = sanitizeStyle(a);
  if (r.ok) return r.style;
  // A stored style that no longer validates (e.g. an old https:// logo) degrades
  // to the plain colours rather than failing the export.
  const s = (a ?? {}) as Record<string, unknown>;
  const plain = sanitizeStyle({ dark: s.dark, light: s.light, scale: s.scale });
  return plain.ok ? plain.style : DEFAULT_STYLE;
}

/* ─── geometry ───────────────────────────────────────────────────────────── */

/** "ink" paints with the module colour/gradient; "eye" with the eye colour; "bg" with the background. */
export type Paint = "ink" | "eye" | "bg";
export type Shape =
  | { k: "rect"; x: number; y: number; w: number; h: number; r: number; p: Paint }
  | { k: "circle"; cx: number; cy: number; r: number; p: Paint };

export interface QrLayout {
  size: number;   // symbol incl. quiet zone, px
  shapes: Shape[];
  logoBox: { x: number; y: number; w: number; h: number; pad: number } | null;
  level: "M" | "H";
  modules: number;
}

/** The three 7×7 finder patterns. */
function eyeOrigins(n: number): [number, number][] {
  return [[0, 0], [0, n - 7], [n - 7, 0]];
}

export function layoutQr(text: string, style: QrStyle): QrLayout {
  const level = style.logo ? "H" : "M";
  const m = qrMatrix(text, level);
  const n = m.length, s = style.scale;
  const size = (n + QUIET * 2) * s;
  const shapes: Shape[] = [];

  let logoBox: QrLayout["logoBox"] = null;
  if (style.logo) {
    const sz = Math.round(size * style.logoSize);
    const pos = Math.round((size - sz) / 2);
    logoBox = { x: pos, y: pos, w: sz, h: sz, pad: Math.round(sz * 0.12) };
  }
  const underLogo = (cx: number, cy: number) => !!logoBox
    && cx >= logoBox.x - logoBox.pad && cx <= logoBox.x + logoBox.w + logoBox.pad
    && cy >= logoBox.y - logoBox.pad && cy <= logoBox.y + logoBox.h + logoBox.pad;

  const inEye = (r: number, c: number) =>
    eyeOrigins(n).some(([er, ec]) => r >= er && r < er + 7 && c >= ec && c < ec + 7);

  // Alignment patterns stay SOLID squares whatever the module style: drawn as
  // separate dots they stop reading as a pattern and decoders can't correct
  // perspective (proven with jsQR — dots failed until this).
  const centres = alignmentCentres((n - 17) / 4);
  const inAlign = (r: number, c: number) => centres.some(ar => centres.some(ac =>
    !inEye(ar, ac) && Math.abs(r - ar) <= 2 && Math.abs(c - ac) <= 2));

  // Data modules.
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (!m[r][c] || inEye(r, c)) continue;
      const x = (c + QUIET) * s, y = (r + QUIET) * s;
      if (underLogo(x + s / 2, y + s / 2)) continue;
      if (inAlign(r, c)) shapes.push({ k: "rect", x, y, w: s, h: s, r: 0, p: "ink" });
      else if (style.moduleStyle === "dots") shapes.push({ k: "circle", cx: x + s / 2, cy: y + s / 2, r: s * 0.45, p: "ink" });
      else shapes.push({ k: "rect", x, y, w: s, h: s, r: style.moduleStyle === "rounded" ? s * 0.35 : 0, p: "ink" });
    }
  }

  // Finder eyes — ring, gap, centre, keeping the 1:1:3:1:1 ratio on the centre lines.
  for (const [er, ec] of eyeOrigins(n)) {
    const x0 = (ec + QUIET) * s, y0 = (er + QUIET) * s;
    if (style.eyeStyle === "circle") {
      const cx = x0 + 3.5 * s, cy = y0 + 3.5 * s;
      shapes.push({ k: "circle", cx, cy, r: 3.5 * s, p: "eye" });
      shapes.push({ k: "circle", cx, cy, r: 2.5 * s, p: "bg" });
      shapes.push({ k: "circle", cx, cy, r: 1.5 * s, p: "eye" });
    } else {
      const rd = style.eyeStyle === "rounded";
      shapes.push({ k: "rect", x: x0, y: y0, w: 7 * s, h: 7 * s, r: rd ? 2 * s : 0, p: "eye" });
      shapes.push({ k: "rect", x: x0 + s, y: y0 + s, w: 5 * s, h: 5 * s, r: rd ? 1.4 * s : 0, p: "bg" });
      shapes.push({ k: "rect", x: x0 + 2 * s, y: y0 + 2 * s, w: 3 * s, h: 3 * s, r: rd ? 0.9 * s : 0, p: "eye" });
    }
  }

  if (logoBox) {
    shapes.push({ k: "rect", x: logoBox.x - logoBox.pad, y: logoBox.y - logoBox.pad,
      w: logoBox.w + logoBox.pad * 2, h: logoBox.h + logoBox.pad * 2, r: s, p: "bg" });
  }

  return { size, shapes, logoBox, level, modules: n };
}

/* ─── SVG serialisation ──────────────────────────────────────────────────── */

const fmt = (v: number) => (Math.round(v * 100) / 100).toString();
const attr = (v: string) => v.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

export function renderStyledSvg(text: string, style: QrStyle, opts: { title?: string } = {}): string {
  const L = layoutQr(text, style);
  const s = style.scale;
  const fp = style.frame ? 2 * s : 0;            // frame padding around the light card
  const capH = style.frame ? 8 * s : 0;          // caption band
  const W = L.size + fp * 2, H = L.size + fp * 2 + capH;

  const inkFill = style.gradient ? "url(#qrInk)" : style.dark;
  const eyeFill = style.eyeColor ?? inkFill;
  const paint = (p: Paint) => (p === "ink" ? inkFill : p === "eye" ? eyeFill : style.light);

  let defs = "";
  if (style.gradient) {
    const g = style.gradient;
    const stops = `<stop offset="0" stop-color="${g.from}"/><stop offset="1" stop-color="${g.to}"/>`;
    defs = g.type === "radial"
      ? `<radialGradient id="qrInk" gradientUnits="userSpaceOnUse" cx="${fmt(L.size / 2)}" cy="${fmt(L.size / 2)}" r="${fmt(L.size * 0.7)}">${stops}</radialGradient>`
      : `<linearGradient id="qrInk" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="${fmt(L.size)}" y2="0" gradientTransform="rotate(${fmt(g.angle)} ${fmt(L.size / 2)} ${fmt(L.size / 2)})">${stops}</linearGradient>`;
  }

  // Square modules merge into one path per paint; everything else is a primitive.
  const squarePaths: Record<Paint, string> = { ink: "", eye: "", bg: "" };
  let prims = "";
  for (const sh of L.shapes) {
    if (sh.k === "rect" && sh.r === 0) {
      squarePaths[sh.p] += `M${fmt(sh.x)} ${fmt(sh.y)}h${fmt(sh.w)}v${fmt(sh.h)}h${fmt(-sh.w)}z`;
    } else {
      // Flush squares first so painter's order (eye ring → gap → centre) holds.
      for (const p of ["ink", "eye", "bg"] as Paint[]) {
        if (squarePaths[p]) { prims += `<path d="${squarePaths[p]}" fill="${paint(p)}"/>`; squarePaths[p] = ""; }
      }
      prims += sh.k === "rect"
        ? `<rect x="${fmt(sh.x)}" y="${fmt(sh.y)}" width="${fmt(sh.w)}" height="${fmt(sh.h)}" rx="${fmt(sh.r)}" fill="${paint(sh.p)}"/>`
        : `<circle cx="${fmt(sh.cx)}" cy="${fmt(sh.cy)}" r="${fmt(sh.r)}" fill="${paint(sh.p)}"/>`;
    }
  }
  for (const p of ["ink", "eye", "bg"] as Paint[]) {
    if (squarePaths[p]) prims += `<path d="${squarePaths[p]}" fill="${paint(p)}"/>`;
  }

  let logo = "";
  if (L.logoBox && style.logo) {
    const b = L.logoBox;
    logo = `<image x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" preserveAspectRatio="xMidYMid meet" href="${attr(style.logo)}"/>`;
  }

  const qr = `<g transform="translate(${fp} ${fp})"><rect width="${L.size}" height="${L.size}" rx="${style.frame ? s : 0}" fill="${style.light}"/>${prims}${logo}</g>`;

  let frame = "", caption = "";
  if (style.frame) {
    frame = `<rect width="${W}" height="${H}" rx="${fmt(s * 2.5)}" fill="${style.frame.color}"/>`;
    caption = `<text x="${fmt(W / 2)}" y="${fmt(L.size + fp * 2 + capH * 0.62)}" text-anchor="middle" `
      + `font-family="system-ui,-apple-system,Segoe UI,Roboto,sans-serif" font-size="${fmt(s * 3.4)}" font-weight="700" `
      + `letter-spacing="${fmt(s * 0.25)}" fill="#ffffff">${attr(style.frame.text.toUpperCase())}</text>`;
  }

  const label = opts.title ? ` aria-label="${attr(opts.title)}"` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img"${label}>`
    + (defs ? `<defs>${defs}</defs>` : "") + frame + qr + caption + `</svg>`;
}
