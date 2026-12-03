// @vitest-environment node
/* ═══════════════════════════════════════════════════════════════════════════
   UNIT — the QR encoder, checked by an INDEPENDENT decoder (jsQR).

   qr.test.ts round-trips through a reader written alongside the encoder. That
   proves internal consistency, not correctness: until Dec 2026 both encoder and
   reader read the format string LSB-first, so every printed code was unreadable
   by phones while that suite stayed green. This file decodes with jsQR, which
   shares no code or assumptions with qr.ts, so a spec deviation fails here.
   ═══════════════════════════════════════════════════════════════════════════ */
import { describe, it, expect } from "vitest";
import jsQR from "jsqr";
import { qrMatrix } from "./qr.js";

/** Rasterise a module matrix to RGBA (dark = black), optionally blanking a centre logo box. */
function decode(m: boolean[][], logo = false): string | null {
  const n = m.length, q = 4, s = 6, dim = (n + q * 2) * s;
  const px = new Uint8ClampedArray(dim * dim * 4).fill(255);
  for (let r = 0; r < n; r++)
    for (let c = 0; c < n; c++)
      if (m[r][c])
        for (let y = 0; y < s; y++)
          for (let x = 0; x < s; x++) {
            const i = (((r + q) * s + y) * dim + (c + q) * s + x) * 4;
            px[i] = px[i + 1] = px[i + 2] = 0;
          }
  if (logo) {
    // Same geometry as qrSvg's overlay: 20% of the full symbol plus 12% padding.
    const sz = Math.round(dim * 0.2), pos = Math.round((dim - sz) / 2), pad = Math.round(sz * 0.12);
    for (let y = pos - pad; y < pos + sz + pad; y++)
      for (let x = pos - pad; x < pos + sz + pad; x++) {
        const i = (y * dim + x) * 4;
        px[i] = px[i + 1] = px[i + 2] = 255;
      }
  }
  return jsQR(px, dim, dim, { inversionAttempts: "dontInvert" })?.data ?? null;
}

const URL = "https://nerve.paruluniversity.ac.in/q/w9coLt4rX9tT3-P7pOk0AA";

describe("an independent decoder reads every symbol we produce", () => {
  for (const level of ["M", "H"] as const) {
    it(`level ${level}: every version 1–10 decodes to its payload`, () => {
      const seen = new Set<number>();
      for (let len = 1; len <= 200; len += 7) {
        const text = ("https://x.test/q/" + "abcdefghij0123456789_-".repeat(10)).slice(0, len);
        let m: boolean[][];
        try { m = qrMatrix(text, level); } catch { continue; } // beyond version 10 at this level
        seen.add((m.length - 17) / 4);
        expect(decode(m), `${level} len ${len}`).toBe(text);
      }
      expect(seen.size).toBeGreaterThanOrEqual(level === "M" ? 9 : 8);
    });
  }

  it("decodes multi-byte UTF-8 payloads", () => {
    const t = "Ünïcödé — पारुल — પારુલ";
    expect(decode(qrMatrix(t, "M"))).toBe(t);
  });

  it("a real resolver URL decodes at both levels", () => {
    expect(decode(qrMatrix(URL, "M"))).toBe(URL);
    expect(decode(qrMatrix(URL, "H"))).toBe(URL);
  });
});

describe("a centre logo needs level H", () => {
  it("level H still decodes with the logo area blanked", () => {
    expect(decode(qrMatrix(URL, "H"), true)).toBe(URL);
  });
  it("level M does not — which is why qrSvg raises the level when a logo is set", () => {
    expect(decode(qrMatrix(URL, "M"), true)).toBeNull();
  });
});
