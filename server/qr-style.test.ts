// @vitest-environment node
/* ═══════════════════════════════════════════════════════════════════════════
   UNIT — styled QR artwork must still scan.

   layoutQr() returns the exact shapes the SVG is drawn from. This file paints
   those same shapes into pixels and decodes them with jsQR (an independent
   decoder). The logo area is painted with high-contrast noise — the worst case
   for an arbitrary uploaded image — so the level-H claim is genuinely tested.
   ═══════════════════════════════════════════════════════════════════════════ */
import { describe, it, expect } from "vitest";
import jsQR from "jsqr";
import { layoutQr, sanitizeStyle, renderStyledSvg, DEFAULT_STYLE, LOGO_MAX, type QrStyle, type Shape } from "./qr-style.js";

const URL = "https://nerve.paruluniversity.ac.in/q/w9coLt4rX9tT3-P7pOk0AA";
const LOGO = "data:image/png;base64,iVBORw0KGgo=";

const hex = (h: string) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));

/** Paint the layout's shapes in order. Gradients are sampled at their darker stop's worst case (the lighter stop). */
function rasterise(style: QrStyle) {
  const L = layoutQr(URL, style);
  const dim = L.size;
  const ink = style.gradient
    ? [style.gradient.from, style.gradient.to].sort((a, b) => hex(b).reduce((x, y) => x + y) - hex(a).reduce((x, y) => x + y))[0] // lighter stop = worst case
    : style.dark;
  const col = (p: Shape["p"]) => hex(p === "bg" ? style.light : p === "eye" ? (style.eyeColor ?? ink) : ink);
  const px = new Uint8ClampedArray(dim * dim * 4);
  const [lr, lg, lb] = hex(style.light);
  for (let i = 0; i < dim * dim; i++) { px[i * 4] = lr; px[i * 4 + 1] = lg; px[i * 4 + 2] = lb; px[i * 4 + 3] = 255; }
  const inside = (sh: Shape, x: number, y: number) => {
    if (sh.k === "circle") return (x - sh.cx) ** 2 + (y - sh.cy) ** 2 <= sh.r ** 2;
    if (x < sh.x || x > sh.x + sh.w || y < sh.y || y > sh.y + sh.h) return false;
    const r = Math.min(sh.r, sh.w / 2, sh.h / 2);
    const nx = Math.min(Math.max(x, sh.x + r), sh.x + sh.w - r), ny = Math.min(Math.max(y, sh.y + r), sh.y + sh.h - r);
    return (x - nx) ** 2 + (y - ny) ** 2 <= r * r;
  };
  for (const sh of L.shapes) {
    const [x0, y0, x1, y1] = sh.k === "circle" ? [sh.cx - sh.r, sh.cy - sh.r, sh.cx + sh.r, sh.cy + sh.r] : [sh.x, sh.y, sh.x + sh.w, sh.y + sh.h];
    const [r, g, b] = col(sh.p);
    for (let y = Math.max(0, Math.floor(y0)); y < Math.min(dim, Math.ceil(y1)); y++)
      for (let x = Math.max(0, Math.floor(x0)); x < Math.min(dim, Math.ceil(x1)); x++)
        if (inside(sh, x + 0.5, y + 0.5)) { const i = (y * dim + x) * 4; px[i] = r; px[i + 1] = g; px[i + 2] = b; }
  }
  if (L.logoBox) {  // an arbitrary logo: worst-case noise
    const bx = L.logoBox;
    for (let y = bx.y; y < bx.y + bx.h; y++) for (let x = bx.x; x < bx.x + bx.w; x++) {
      const v = ((x >> 2) + (y >> 2)) % 2 ? 0 : 255; const i = (y * dim + x) * 4; px[i] = px[i + 1] = px[i + 2] = v;
    }
  }
  return jsQR(px, dim, dim, { inversionAttempts: "dontInvert" })?.data ?? null;
}

const style = (over: Record<string, unknown>): QrStyle => {
  const r = sanitizeStyle({ ...DEFAULT_STYLE, ...over });
  if (!r.ok) throw new Error(r.error);
  return r.style;
};

describe("every style combination still scans (decoded by jsQR)", () => {
  for (const moduleStyle of ["square", "rounded", "dots"])
    for (const eyeStyle of ["square", "rounded", "circle"])
      it(`${moduleStyle} modules + ${eyeStyle} eyes`, () => {
        expect(rasterise(style({ moduleStyle, eyeStyle }))).toBe(URL);
      });

  it("a linear gradient, judged at its lighter stop", () => {
    expect(rasterise(style({ gradient: { type: "linear", from: "#1e3a8a", to: "#b91c1c", angle: 45 } }))).toBe(URL);
  });
  it("a radial gradient with dots and a contrasting eye colour", () => {
    expect(rasterise(style({ moduleStyle: "dots", eyeStyle: "circle", eyeColor: "#0f766e",
      gradient: { type: "radial", from: "#312e81", to: "#7c3aed", angle: 0 } }))).toBe(URL);
  });
  it("the largest allowed logo, filled with noise, at level H", () => {
    const st = style({ logo: LOGO, logoSize: LOGO_MAX, moduleStyle: "rounded", eyeStyle: "rounded" });
    expect(layoutQr(URL, st).level).toBe("H");
    expect(rasterise(st)).toBe(URL);
  });
});

describe("sanitizeStyle refuses what would not scan", () => {
  it("rejects a low-contrast colour", () => {
    expect(sanitizeStyle({ dark: "#ffd84d", light: "#ffffff" }).ok).toBe(false);
  });
  it("rejects a gradient whose lighter stop is too pale", () => {
    expect(sanitizeStyle({ gradient: { type: "linear", from: "#000000", to: "#fde68a", angle: 0 } }).ok).toBe(false);
  });
  it("rejects an inverted (light-on-dark) code", () => {
    expect(sanitizeStyle({ dark: "#ffffff", light: "#000000" }).ok).toBe(false);
  });
  it("rejects a web-link logo — it cannot render inside an <img>-loaded SVG", () => {
    const r = sanitizeStyle({ logo: "https://example.com/logo.png" });
    expect(r.ok).toBe(false);
  });
  it("clamps the logo size to what level H can recover", () => {
    const r = sanitizeStyle({ logo: LOGO, logoSize: 0.9 });
    expect(r.ok && r.style.logoSize).toBe(LOGO_MAX);
  });
  it("rejects a frame colour too light for white caption text", () => {
    expect(sanitizeStyle({ frame: { text: "Scan me", color: "#fef08a" } }).ok).toBe(false);
  });
});

describe("renderStyledSvg", () => {
  it("embeds the gradient, logo and caption, and escapes the caption", () => {
    const svg = renderStyledSvg(URL, style({
      gradient: { type: "linear", from: "#1e3a8a", to: "#7c3aed", angle: 30 }, logo: LOGO,
      frame: { text: "Scan <me>", color: "#1e3a8a" },
    }));
    expect(svg).toContain("linearGradient");
    expect(svg).toContain(`href="${LOGO}"`);
    expect(svg).toContain("SCAN &lt;ME>");
    expect(svg).not.toContain("<me>");
  });
});
