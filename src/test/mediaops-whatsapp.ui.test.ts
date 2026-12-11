import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";

/* Admin → WhatsApp, as the page: who is offered it, what it says in each
   state, and that what people typed is shown as text. The rules behind it are
   the server's (server/mediaops-whatsapp.integration.test.ts). */
const HTML = readFileSync("public/media-ops/index.html", "utf8");
type Body = Record<string, unknown>;

const OVERVIEW = (o: Body = {}): Body => ({
  enabled: true, api_url: "https://nerve.example/api/v1/whatsapp",
  key: { set: true, hint: "wxyz", created_at: "2026-12-10T10:00:00Z", created_by: "Test Admin", last_used_at: null },
  console: { url: "https://console.example/send", secret_ok: true, last_sent_at: null, last_error: null, last_error_at: null },
  last_30_days: { messages_sent: 4, messages_waiting: 0, messages_problem: 1, forms_done: 2, forms_refused: 0 },
  crew: { total: 3, with_number: 2 }, ...o });
const EVIL = "<img src=x onerror=alert(1)>";
const MESSAGES = { total: 1, limit: 25, offset: 0, items: [{ id: 7, event: "work_assigned", to_name: EVIL, to_phone: "919800000001",
  body: `Hi, you are on *Garba* ${EVIL}`, status: "failed", error: "Not on WhatsApp", created_at: "2026-12-10T10:00:00Z",
  project_id: 3, project_code: "MC-1", project_name: EVIL }] };

async function boot(role: "admin" | "team_lead", overview: Body = OVERVIEW()) {
  const calls: Array<{ method: string; url: string; body: Body }> = [];
  const dom = new JSDOM(HTML, { url: "http://localhost/api/media-ops/#/media/home", runScripts: "dangerously", pretendToBeVisual: true });
  const window = dom.window as unknown as { fetch: unknown; eval: <T>(code: string) => T };
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input), method = init?.method ?? "GET";
    calls.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) as Body : {} });
    const answer = url.endsWith("/whatsapp/key") ? { ...overview, new_key: "nwa_SECRET" } : url.includes("/whatsapp/messages") ? MESSAGES
      : url.includes("/whatsapp/crew") ? { items: [] } : url.endsWith("/whatsapp") ? overview : {};
    return { ok: true, status: 200, json: async () => answer } as Response;
  };
  const wait = (ms = 30) => new Promise((r) => setTimeout(r, ms));
  await wait(300);
  const ev = <T,>(code: string) => window.eval<T>(code);
  ev(`DB.users.unshift({id:901,real_id:'t',role:'${role}',full_name:'Test Person',is_active:true}); S.me=901; window.__MO_LIVE__=true; location.hash='#/media/admin/whatsapp'; render()`);
  await wait();
  return { doc: dom.window.document, ev, calls, wait, text: () => dom.window.document.getElementById("wa-root")?.textContent ?? "" };
}

describe("Admin → WhatsApp", () => {
  it("is offered to a Media Ops Admin and nobody else", async () => {
    expect((await boot("admin")).doc.querySelector('a[href="#/media/admin/whatsapp"]')).toBeTruthy();
    const lead = await boot("team_lead");
    expect(lead.doc.getElementById("wa-root")).toBeNull();
    expect(lead.calls.some((c) => c.url.includes("/whatsapp"))).toBe(false);
  });

  it("opens on the messages once connected, with what was typed shown as text", async () => {
    const h = await boot("admin");
    expect(h.text()).toContain("Work assigned");
    expect(h.text()).toContain("Not on WhatsApp");
    expect(h.text()).toContain("+91 98000 00001");
    h.ev("ACTIONS.waMsg({id:'7'})");
    const bubble = h.doc.querySelector(".wa-bubble") as HTMLElement;
    expect(bubble.textContent).toBe(`Hi, you are on Garba ${EVIL}`);
    expect(bubble.querySelector("b")?.textContent).toBe("Garba");
    expect(h.doc.querySelector("img[src='x']")).toBeNull();
  });

  it("opens on Connection until it is connected, and says what is missing", async () => {
    const h = await boot("admin", OVERVIEW({ enabled: false, key: { set: false }, console: { url: null, secret_ok: false } }));
    expect(h.text()).toContain("WhatsApp is not connected yet.");
    expect(h.text()).toContain("https://nerve.example/api/v1/whatsapp");
    expect(h.calls.some((c) => c.url.includes("/whatsapp/messages"))).toBe(false);
  });

  it("asks before replacing the key, then shows the new one once", async () => {
    const h = await boot("admin");
    h.ev("ACTIONS.waKey()");
    expect(h.calls.some((c) => c.method === "POST")).toBe(false);
    (h.doc.getElementById("wa-go") as HTMLButtonElement).click();
    await h.wait();
    expect((h.doc.getElementById("wa-once") as HTMLInputElement).value).toBe("nwa_SECRET");
    (h.doc.getElementById("wa-once-done") as HTMLButtonElement).click();
    expect(h.doc.documentElement.innerHTML).not.toContain("nwa_SECRET");
  });

  it("sends a failed message again", async () => {
    const h = await boot("admin");
    (h.doc.querySelector("[data-act=waResend]") as HTMLButtonElement).click();
    await h.wait();
    expect(h.calls.filter((c) => c.method === "POST").map((c) => c.url)).toEqual(["/api/v1/media/whatsapp/messages/7/resend"]);
  });
});
