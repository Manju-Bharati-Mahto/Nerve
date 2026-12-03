// @vitest-environment node
/* ═══════════════════════════════════════════════════════════════════════════
   UNIT — the QR encoder, checked by an INDEPENDENT decoder (jsQR).

   qr.test.ts round-trips through a reader written alongside the encoder. That
   proves internal consistency, not correctness: until Dec 2026 both encoder and
   reader read the format string LSB-first, so every printed code (including
   Media Ops asset labels) was unreadable by phones while that suite stayed
   green. This file decodes with jsQR, which shares no code or assumptions with
   qr.ts, so a spec deviation fails here.
   ═══════════════════════════════════════════════════════════════════════════ */
import { describe, it, expect } from "vitest";
import jsQR from "jsqr";
import { qrMatrix, qrSvg } from "./qr.js";

function decode(m: boolean[][]): string | null {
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
  return jsQR(px, dim, dim, { inversionAttempts: "dontInvert" })?.data ?? null;
}

describe("an independent decoder reads every symbol we produce", () => {
  it("every version 1–10 decodes to its payload", () => {
    const seen = new Set<number>();
    for (let len = 1; len <= 210; len += 7) {
      const text = ("https://x.test/a/" + "abcdefghij0123456789_-".repeat(10)).slice(0, len);
      let m: boolean[][];
      try { m = qrMatrix(text); } catch { continue; } // beyond version 10
      seen.add((m.length - 17) / 4);
      expect(decode(m), `len ${len}`).toBe(text);
    }
    expect(seen.size).toBeGreaterThanOrEqual(9);
  });

  it("decodes multi-byte UTF-8 payloads", () => {
    const t = "Ünïcödé — पारुल — પારુલ";
    expect(decode(qrMatrix(t))).toBe(t);
  });

  it("a Media Ops asset-label token decodes", () => {
    const token = "AT-ABC123-x9QpR2";
    expect(decode(qrMatrix(token))).toBe(token);
    expect(qrSvg(token, { scale: 6, quiet: 4, title: "Asset AT-ABC123" }).startsWith("<svg")).toBe(true);
  });
});
