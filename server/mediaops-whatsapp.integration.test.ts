// @vitest-environment node
/* ═══════════════════════════════════════════════════════════════════════════
   INTEGRATION — WhatsApp: forms in, messages out, and the Admin page

     The key        nothing without it, nothing with an old one, off is off
     The sender     known by number; Admin, Team Lead or Coordinator only
     Four forms     new project, add work, reassign, change dates — each one
                    ends as the ordinary Nerve record, made by its sender
     Once           the same form sent twice is acted on once
     Messages       signed, retried, refused, reported on, never saved up
     Admin page     Media Ops Admin only; the key and the secret shown once

   The real routes on a throwaway express app, gated the way server/index.ts
   gates them, and a stand-in console on 127.0.0.1 that records what it is
   sent. Fixtures are `zwa-` and removed afterwards. The settings row is the
   one thing shared: no other suite uses it, and it is put back as it was.
   ═══════════════════════════════════════════════════════════════════════════ */
import { createHmac, randomUUID } from "node:crypto";
import http, { type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { resolveTestDatabaseUrl } from "./test-db.js";

const PX = "zwa";
let dbUp = false;
let pool: import("pg").Pool;
let outbox: typeof import("./mediaops-whatsapp-outbox.js");
let wdb: typeof import("./mediaops-whatsapp-db.js");
let server: Server, consoleServer: Server;
let base = "", consoleUrl = "", key = "", secret = "";
let before: Record<string, unknown> = {};

/* Numbers nobody has: 60000 000xx. Each is stored the way somebody might have typed it. */
const ACTORS = {
  admin:  { role: "admin",     mo: "admin",       name: "ZWA Admin",         mobile: "+91 60000 00001", phone: "916000000001" },
  lead:   { role: "sub_admin", mo: "team_lead",   name: "ZWA Lead",          mobile: "6000000002",      phone: "916000000002" },
  lead2:  { role: "sub_admin", mo: "team_lead",   name: "ZWA Leadtwo",       mobile: "06000000003",     phone: "916000000003" },
  coord:  { role: "user",      mo: "coordinator", name: "ZWA Coordinator",   mobile: "91 6000000004",   phone: "916000000004" },
  ana:    { role: "user",      mo: "employee",    name: "Ana ZWA",           mobile: "6000000005",      phone: "916000000005" },
  ben:    { role: "user",      mo: "employee",    name: "Ben ZWA",           mobile: "6000000006",      phone: "916000000006" },
  cal:    { role: "user",      mo: "employee",    name: "Cal ZWA",           mobile: null,              phone: "" },
  twinA:  { role: "sub_admin", mo: "team_lead",   name: "ZWA Twin A",        mobile: "6000000008",      phone: "916000000008" },
  twinB:  { role: "sub_admin", mo: "team_lead",   name: "ZWA Twin B",        mobile: "+916000000008",   phone: "916000000008" },
  gone:   { role: "sub_admin", mo: "team_lead",   name: "ZWA Gone",          mobile: "6000000009",      phone: "916000000009" },
} as const;
type Name = keyof typeof ACTORS;
const uid = (n: Name) => `${PX}-${n}`;

let teamA = 0, teamB = 0, ptype = 0, dtype = 0, dtypeName = "";

{
  const url = resolveTestDatabaseUrl();
  if (url) {
    process.env.DATABASE_URL = url;
    process.env.SESSION_SECRET ||= "integration-test-secret";
    process.env.SUPER_ADMIN_PASSWORD ||= "integration-test-password";
    const { pool: p } = await import("./db.js");
    pool = p;
    try { await pool.query("SELECT 1"); dbUp = true; } catch { dbUp = false; }
  }
}
const maybe = dbUp ? describe : describe.skip;

type Json = Record<string, any>;                                    // eslint-disable-line @typescript-eslint/no-explicit-any
const one = (sql: string, v: unknown[] = []): Promise<Json> => pool.query(sql, v).then((r) => r.rows[0]);
const all = (sql: string, v: unknown[] = []): Promise<Json[]> => pool.query(sql, v).then((r) => r.rows);

// ── The stand-in console ────────────────────────────────────────────────────
interface Got { headers: http.IncomingHttpHeaders; raw: string; body: Json }
let got: Got[] = [];
let consoleAnswers: () => { status: number; body?: unknown; location?: string } = () => ({ status: 200 });

async function boot() {
  const express = (await import("express")).default;
  const { registerMediaOpsApi } = await import("./mediaops-api.js");
  const { getUserById } = await import("./db.js");
  const app = express();
  app.use(express.json());
  app.use("/api", (req, res, next) => {
    if (req.path.startsWith("/v1/whatsapp/")) return next();
    void getUserById(`${PX}-${String(req.headers["x-actor"] ?? "")}`).then((u) => {
      if (!u) return res.status(401).json({ message: "Authentication required." });
      res.locals.currentUser = u;
      next();
    }).catch(next);
  });
  const noLimit = (_q: unknown, _s: unknown, n: () => void) => n();
  registerMediaOpsApi(app as never, {
    asyncHandler: (fn) => (req, res, next) => { void fn(req, res, next).catch(next); },
    sendError: (res, status, message) => { res.status(status).json({ message }); },
    getSingleParam: (v) => (Array.isArray(v) ? v[0] : v),
    otpSendLimiter: noLimit as never, otpVerifyLimiter: noLimit as never,
  });
  server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;

  consoleServer = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => { raw += c; });
    req.on("end", () => {
      got.push({ headers: req.headers, raw, body: JSON.parse(raw) });
      const a = consoleAnswers();
      res.writeHead(a.status, { "content-type": "application/json", ...(a.location ? { location: a.location } : {}) });
      res.end(JSON.stringify(a.body ?? {}));
    });
  }).listen(0, "127.0.0.1");
  await new Promise((r) => consoleServer.once("listening", r));
  consoleUrl = `http://127.0.0.1:${(consoleServer.address() as AddressInfo).port}/send`;
}

/** The console calling Nerve. */
async function wa(method: string, path: string, body?: unknown, withKey: string | null = key) {
  const r = await fetch(`${base}/whatsapp${path}`, {
    method, headers: { "content-type": "application/json", ...(withKey ? { "x-nerve-key": withKey } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, body: (await r.json().catch(() => null)) as Json };
}
/** Somebody using Nerve in a browser. */
async function web(as: Name, method: string, path: string, body?: unknown) {
  const r = await fetch(`${base}/media${path}`, {
    method, headers: { "content-type": "application/json", "x-actor": as },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, body: (await r.json().catch(() => null)) as Json };
}
const form = (from: Name | null, extra: Json = {}): Json => ({
  submission_id: `${PX}-${randomUUID()}`, ...(from ? { sender_phone: ACTORS[from].phone } : {}), ...extra });
const named = (w = "Garba Night") => `${PX} ${w} ${Math.random().toString(36).slice(2, 9)}`;
const project = (from: Name, extra: Json = {}) => wa("POST", "/projects", form(from, {
  name: named(), project_type_id: String(ptype), start_date: "2027-01-10", end_date: "2027-01-12", ...extra }));
const pid = (r: { body: Json }) => Number(r.body.project.id);
/* The same project with work on it, and everything that was sent because of it let go. */
async function withWork(who: Name = "ana") {
  const r = await project("lead", { work: [{ deliverable_type_id: dtype, person_id: uid(who) }] });
  expect(r.status).toBe(201);
  const id = pid(r);
  const d = await one(`SELECT id FROM mo_deliverables WHERE project_id=$1`, [id]);
  await settled();
  got = [];
  return { id, did: Number(d.id) };
}
/** Until nothing of ours is still on its way: the send after a form is not waited for by it. */
async function settled() {
  for (let i = 0; i < 200; i++) {
    const n = await one(`SELECT count(*)::int c FROM mo_whatsapp_outbox WHERE user_id LIKE '${PX}-%'
                          AND (status='sending' OR (status='queued' AND next_attempt_at <= NOW()))`);
    if (!n.c) return;
    await outbox.deliverWhatsApp();
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error("messages never settled");
}
const messagesTo = (n: Name) => all(`SELECT * FROM mo_whatsapp_outbox WHERE user_id=$1 ORDER BY id DESC`, [uid(n)]);

async function seed() {
  const { seedActors } = await import("./mcp/__testkit__/harness.js");
  await seedActors(pool, Object.entries(ACTORS).map(([n, a]) => ({
    id: uid(n as Name), role: a.role, team: "media", name: a.name, coordinator: a.mo === "coordinator" })));
  for (const [n, a] of Object.entries(ACTORS)) {
    await pool.query(`UPDATE users SET mobile=$2, status=$3 WHERE id=$1`, [uid(n as Name), a.mobile, n === "gone" ? "inactive" : "active"]);
    await pool.query(`UPDATE mo_user_profiles SET mo_role=$2 WHERE user_id=$1`, [uid(n as Name), a.mo]);
  }
  const team = async (name: string, lead: string) => Number((await one(
    `INSERT INTO mo_teams (department_id, name, lead_user_id, is_active) VALUES (1,$1,$2,true) RETURNING id`, [`${PX} ${name}`, lead])).id);
  teamA = await team("Event Photo", uid("lead"));
  teamB = await team("Video", uid("lead2"));
  ptype = Number((await one(`SELECT id FROM mo_project_types WHERE is_active AND archived_at IS NULL ORDER BY sort_order, id LIMIT 1`)).id);
  const t = await one(`SELECT id, name FROM mo_deliverable_types WHERE is_active AND archived_at IS NULL ORDER BY sort_order, id LIMIT 1`);
  dtype = Number(t.id); dtypeName = String(t.name);
}

async function cleanup() {
  const pj = `(SELECT id FROM mo_projects WHERE name LIKE '${PX}%')`;
  await pool.query(`DELETE FROM mo_whatsapp_outbox WHERE user_id LIKE '${PX}-%'`);
  await pool.query(`DELETE FROM mo_whatsapp_forms WHERE submission_id LIKE '${PX}-%'`);
  await pool.query(`DELETE FROM mo_assignment_users WHERE assignment_id IN (SELECT id FROM mo_assignments WHERE project_id IN ${pj})`);
  await pool.query(`DELETE FROM mo_assignments WHERE project_id IN ${pj}`);
  await pool.query(`DELETE FROM mo_deliverables WHERE project_id IN ${pj}`);
  await pool.query(`DELETE FROM mo_project_assignments WHERE project_id IN ${pj}`);
  await pool.query(`DELETE FROM mo_audit_logs WHERE actor_id LIKE '${PX}-%'`);
  await pool.query(`DELETE FROM mo_projects WHERE name LIKE '${PX}%'`);
  await pool.query(`DELETE FROM mo_teams WHERE name LIKE '${PX} %'`);
  await pool.query(`DELETE FROM mo_user_profiles WHERE user_id LIKE '${PX}-%'`);
  await pool.query(`DELETE FROM users WHERE id LIKE '${PX}-%'`);
}

const SETTINGS = ["enabled", "key_hash", "key_hint", "key_created_at", "key_last_used_at", "console_url", "console_secret_sealed",
                  "last_sent_at", "last_error", "last_error_at"];

beforeAll(async () => {
  if (!dbUp) return;
  const { bootstrapMediaOpsDatabase } = await import("./mediaops-db.js");
  outbox = await import("./mediaops-whatsapp-outbox.js");
  wdb = await import("./mediaops-whatsapp-db.js");
  await bootstrapMediaOpsDatabase();
  await wdb.bootstrapWhatsAppDatabase();
  before = await wdb.getWhatsAppSettings() as unknown as Record<string, unknown>;
  await cleanup();
  await seed();
  await boot();
}, 60_000);

/* Connected and switched on, every time: a test that breaks the connection breaks only its own. */
beforeEach(async () => {
  if (!dbUp) return;
  await settled();
  consoleAnswers = () => ({ status: 200 });
  got = [];
  key = await wdb.rotateWhatsAppKey(uid("admin"));
  secret = (await wdb.saveConsole(consoleUrl, { newSecret: true })).secret as string;
  await pool.query(`UPDATE mo_whatsapp_settings SET enabled=true`);
});

afterAll(async () => {
  if (!dbUp) return;
  await settled().catch(() => {});
  for (const s of [server, consoleServer]) if (s) await new Promise((r) => s.close(r));
  await pool.query(`UPDATE mo_whatsapp_settings SET key_created_by=NULL, ${SETTINGS.map((c, i) => `${c}=$${i + 1}`).join(", ")}`,
    SETTINGS.map((c) => before[c]));
  await cleanup();
});

// ── The key ─────────────────────────────────────────────────────────────────

maybe("the console's key", () => {
  it("is needed for everything, and a wrong or replaced one is refused", async () => {
    for (const bad of [null, "nwa_wrong", `${key}x`, "nwa_" + "a".repeat(43)]) {
      const r = await wa("GET", "/ping", undefined, bad);
      expect(r.status, String(bad)).toBe(401);
      expect(r.body).toMatchObject({ ok: false, code: "bad_key" });
    }
    expect((await wa("GET", "/ping")).body).toMatchObject({ ok: true });
    const old = key;
    key = await wdb.rotateWhatsAppKey(uid("admin"));
    expect((await wa("GET", "/ping", undefined, old)).status).toBe(401);
    expect((await wa("GET", "/ping")).status).toBe(200);
  });

  it("opens nothing that is not on this list, whatever the method or spelling", async () => {
    for (const [m, p] of [["GET", "/projects"], ["DELETE", "/projects/1"], ["PATCH", "/projects/1"], ["GET", "/crew"],
                          ["POST", "/projects/1/status"], ["GET", "/../media/state"], ["GET", ""]] as const)
      expect((await wa(m, p, m === "GET" ? undefined : {})).status, `${m} ${p}`).toBeGreaterThanOrEqual(400);
    // A key is not a sign-in: the ordinary API does not know it.
    const r = await fetch(`${base}/media/state`, { headers: { "x-nerve-key": key } });
    expect(r.status).toBe(401);
  });

  it("does nothing while WhatsApp is switched off", async () => {
    await pool.query(`UPDATE mo_whatsapp_settings SET enabled=false`);
    const r = await project("lead");
    expect(r.status).toBe(503);
    expect(r.body.code).toBe("switched_off");
  });

  it("is stored only as a hash", async () => {
    const s = JSON.stringify(await wdb.getWhatsAppSettings());
    expect(s).not.toContain(key);
    expect(s).not.toContain(secret);
  });
});

// ── The sender ──────────────────────────────────────────────────────────────

maybe("who is sending", () => {
  it("is found however their number is written", async () => {
    for (const n of ["admin", "lead", "lead2", "coord"] as const) {
      const r = await wa("GET", `/options?sender_phone=${ACTORS[n].phone}`);
      expect(r.status, n).toBe(200);
      expect(r.body.sender.name).toBe(ACTORS[n].name);
    }
  });

  it.each([
    ["an ordinary crew member", ACTORS.ana.phone, 403, "sender_not_allowed"],
    ["a number nobody has", "916099999999", 403, "sender_unknown"],
    ["a number two people have", ACTORS.twinA.phone, 403, "sender_ambiguous"],
    ["somebody who has left", ACTORS.gone.phone, 403, "sender_unknown"],
    ["not a number", "hello", 400, "invalid_form"],
    ["nothing", "", 400, "invalid_form"],
  ])("%s is refused, and told why", async (_what, sender_phone, status, code) => {
    const name = named();
    const r = await wa("POST", "/projects", { ...form(null), sender_phone, name, project_type_id: ptype, start_date: "2027-01-10" });
    expect(r.status).toBe(status);
    expect(r.body).toMatchObject({ ok: false, code });
    expect(r.body.reply).toMatch(/Nothing was changed in Nerve/);
    expect(await one(`SELECT 1 FROM mo_projects WHERE name=$1`, [name])).toBeUndefined();
  });

  it("the form says who is who: a Coordinator picks a team, not people", async () => {
    const lead = (await wa("GET", `/options?sender_phone=${ACTORS.lead.phone}`)).body;
    expect(lead.sender).toMatchObject({ role: "team_lead", must_choose_team: false, can_assign_people: true });
    expect(lead.people.map((p: Json) => p.id)).toEqual(expect.arrayContaining([uid("ana"), uid("ben")]));
    expect(lead.teams.map((t: Json) => t.id)).toEqual([String(teamA)]);          // only the one they lead
    const coord = (await wa("GET", `/options?sender_phone=${ACTORS.coord.phone}`)).body;
    expect(coord.sender).toMatchObject({ role: "coordinator", must_choose_team: true, can_assign_people: false });
    expect(coord.people).toEqual([]);
    expect(coord.teams.map((t: Json) => t.id)).toEqual(expect.arrayContaining([String(teamA), String(teamB)]));
  });

  it("lists fit a WhatsApp dropdown, and give away no numbers", async () => {
    const r = (await wa("GET", `/options?sender_phone=${ACTORS.lead.phone}`)).body;
    for (const list of ["project_types", "deliverable_types", "people", "teams", "priorities", "times", "projects"]) {
      expect(Array.isArray(r[list]), list).toBe(true);
      expect(r[list].length, list).toBeLessThanOrEqual(200);
      for (const o of r[list]) {
        expect(typeof o.id).toBe("string");
        expect(o.title.length).toBeGreaterThan(0);
        expect(o.title.length).toBeLessThanOrEqual(30);
        expect((o.description ?? "").length).toBeLessThanOrEqual(300);
      }
    }
    const whole = JSON.stringify(r);
    for (const a of Object.values(ACTORS)) if (a.phone) expect(whole).not.toContain(a.phone.slice(2));
  });
});

// ── New project ─────────────────────────────────────────────────────────────

maybe("the New project form", () => {
  it("makes the project, the work and the assignments, as the person who sent it", async () => {
    const name = named();
    const r = await wa("POST", "/projects", form("lead", {
      name, project_type_id: String(ptype), start_date: "2027-01-10", end_date: "2027-01-12", start_time: "09:30", end_time: "17:00",
      venue: "Main Auditorium", notes: "Two cameras.\nArrive early.", priority: "high",
      work: [{ deliverable_type_id: String(dtype), person_id: uid("ana") },
             { deliverable_type_id: dtype, person_id: uid("ben"), due_date: "2027-01-15", title: "Highlights" },
             { deliverable_type_id: dtype }],
    }));
    expect(r.status).toBe(201);
    const p = await one(`SELECT *, start_date::text AS s, end_date::text AS e FROM mo_projects WHERE name=$1`, [name]);
    expect(p).toMatchObject({ s: "2027-01-10", e: "2027-01-12", start_time: "09:30", end_time: "17:00", venue: "Main Auditorium",
      priority: "high", created_by: uid("lead"), owner_id: uid("lead"), description: "Two cameras.\nArrive early." });
    expect(Number(p.team_id)).toBe(teamA);
    const ds = await all(`SELECT title, owner_id, due_date::text AS due FROM mo_deliverables WHERE project_id=$1 ORDER BY id`, [p.id]);
    expect(ds.map((d) => d.owner_id)).toEqual([uid("ana"), uid("ben"), null]);
    expect(ds.map((d) => d.due)).toEqual(["2027-01-12", "2027-01-15", "2027-01-12"]);       // the last day, unless said
    // On their My Day: the assignment a browser would have made, from the first day of the event.
    const work = await all(
      `SELECT au.user_id, a.start_date::text AS s FROM mo_assignments a JOIN mo_assignment_users au ON au.assignment_id=a.id
        WHERE a.project_id=$1 ORDER BY au.user_id`, [p.id]);
    expect(work).toEqual([{ user_id: uid("ana"), s: "2027-01-10" }, { user_id: uid("ben"), s: "2027-01-10" }]);
    // The bell, as for any assignment.
    expect(await one(`SELECT 1 FROM mo_notifications WHERE user_id=$1 AND kind LIKE '%assign%'`, [uid("ana")])).toBeTruthy();

    expect(r.body).toMatchObject({ ok: true, kind: "new_project",
      project: { code: p.code, name, when: "10 Jan 2027, 9:30 AM to 12 Jan 2027, 5:00 PM", venue: "Main Auditorium" },
      told: [{ name: "Ana ZWA", queued: true }, { name: "Ben ZWA", queued: true }] });
    expect(r.body.reply).toContain(p.code);
    expect(r.body.reply).toContain(`• Ana ZWA: `);
    expect(r.body.reply).toContain("• Not assigned yet: ");
    expect(r.body.reply).toContain("Being told on WhatsApp: Ana ZWA and Ben ZWA.");
  });

  it("is in the audit log as the sender's, through WhatsApp", async () => {
    const id = pid(await project("lead"));
    const log = await one(`SELECT * FROM mo_audit_logs WHERE entity_type='project' AND entity_id=$1 AND action='project.created'`, [id]);
    expect(log).toMatchObject({ actor_id: uid("lead"), via: "whatsapp" });
    // The same thing done in a browser says nothing about a channel.
    const name = named();
    await web("lead", "POST", "/projects", { name, project_type_id: ptype, priority: "normal", start_date: "2027-01-10", end_date: "2027-01-10", venue: "Hall 2" });
    const b = await one(`SELECT l.via, p.venue FROM mo_audit_logs l JOIN mo_projects p ON p.id=l.entity_id
                          WHERE p.name=$1 AND l.action='project.created'`, [name]);
    expect(b).toEqual({ via: null, venue: "Hall 2" });
  });

  it("with only what is required", async () => {
    const r = await wa("POST", "/projects", form("admin", { name: named(), project_type_id: ptype, start_date: "2027-02-01",
      end_date: "", start_time: null, venue: "", work: [{ deliverable_type_id: "", person_id: "", title: "" }] }));
    expect(r.status).toBe(201);
    expect(r.body.project.when).toBe("1 Feb 2027");
    expect((await all(`SELECT 1 FROM mo_deliverables WHERE project_id=$1`, [pid(r)])).length).toBe(0);
  });

  it("says everything that is wrong, at once, and makes nothing", async () => {
    const r = await wa("POST", "/projects", form("lead", { name: "x", project_type_id: "999999", start_date: "10/01/2027", end_date: "2027-13-40",
      start_time: "9am", priority: "asap", work: [{ deliverable_type_id: "0", person_id: "nobody", due_date: "soon" }] }));
    expect(r.status).toBe(400);
    expect(r.body.errors.map((e: Json) => e.field)).toEqual(["name", "project_type_id", "start_date", "end_date", "start_time", "priority",
      "work[0].deliverable_type_id", "work[0].person_id", "work[0].due_date"]);
    for (const e of r.body.errors) expect(e.message).toMatch(/^[A-Z].*\.$/);
  });

  it.each([
    ["ends before it starts", { start_date: "2027-01-10", end_date: "2027-01-09" }, "end_date"],
    ["ends before it starts, on one day", { start_date: "2027-01-10", end_date: "2027-01-10", start_time: "17:00", end_time: "09:00" }, "end_time"],
    ["a date that is not one", { start_date: "2027-02-30" }, "start_date"],
    ["too many rows", { work: Array.from({ length: 16 }, () => ({ deliverable_type_id: 1 })) }, "work"],
  ])("refuses one that %s", async (_w, extra, field) => {
    const r = await project("lead", extra as Json);
    expect(r.status).toBe(400);
    expect(r.body.errors.map((e: Json) => e.field)).toContain(field);
  });

  it("a Coordinator routes it to a team, whose lead is told; naming a person is refused", async () => {
    const none = await project("coord");
    expect(none.status).toBe(400);
    expect(none.body.errors).toEqual([{ field: "team_id", message: "Choose the team this project is for." }]);
    const person = await project("coord", { team_id: teamB, work: [{ deliverable_type_id: dtype, person_id: uid("ana") }] });
    expect(person.status).toBe(403);
    const r = await project("coord", { team_id: String(teamB), work: [{ deliverable_type_id: dtype }] });
    expect(r.status).toBe(201);
    expect(await one(`SELECT owner_id, created_by FROM mo_projects WHERE id=$1`, [pid(r)])).toEqual({ owner_id: uid("lead2"), created_by: uid("coord") });
    expect(r.body.told).toEqual([{ name: "ZWA Leadtwo", queued: true, reason: null }]);
    await settled();
    expect(got.map((g) => [g.body.event, g.body.to])).toEqual([["project_to_lead", ACTORS.lead2.phone]]);
  });

  it("Nerve's own rules still hold: another lead's team, a duplicate", async () => {
    const other = await project("lead", { team_id: teamB });
    expect(other.status).toBe(403);
    expect(other.body).toMatchObject({ code: "refused_by_nerve", message: "A Team Lead can only create projects for their own team." });
    const name = named();
    expect((await project("lead", { name })).status).toBe(201);
    const again = await project("lead", { name });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe("refused_by_nerve");
    expect((await all(`SELECT 1 FROM mo_projects WHERE name=$1`, [name])).length).toBe(1);
  });

  it("the person who sent it is not messaged about themselves", async () => {
    const r = await project("lead", { work: [{ deliverable_type_id: dtype, person_id: uid("lead") }] });
    expect(r.status).toBe(201);
    expect(r.body.told).toEqual([]);
  });
});

// ── Once ────────────────────────────────────────────────────────────────────

maybe("a form sent twice", () => {
  it("is acted on once, and answered the same both times", async () => {
    const f = form("lead", { name: named(), project_type_id: ptype, start_date: "2027-01-10", work: [{ deliverable_type_id: dtype, person_id: uid("ana") }] });
    const a = await wa("POST", "/projects", f), b = await wa("POST", "/projects", f);
    expect(a.status).toBe(201);
    expect(b.status).toBe(200);
    expect(b.body).toEqual({ ...a.body, replayed: true });
    expect((await all(`SELECT 1 FROM mo_projects WHERE name=$1`, [f.name])).length).toBe(1);
    expect((await all(`SELECT 1 FROM mo_whatsapp_outbox WHERE project_id=$1`, [pid(a)])).length).toBe(1);
  });

  it("even at the same moment", async () => {
    const f = form("lead", { name: named(), project_type_id: ptype, start_date: "2027-01-10" });
    const rs = await Promise.all(Array.from({ length: 6 }, () => wa("POST", "/projects", f)));
    expect(rs.filter((r) => r.status === 201).length).toBe(1);
    for (const r of rs) expect([200, 201, 409]).toContain(r.status);
    expect((await all(`SELECT 1 FROM mo_projects WHERE name=$1`, [f.name])).length).toBe(1);
  });

  it("may be put right and sent again after a refusal", async () => {
    const f = form("lead", { name: named(), project_type_id: ptype, start_date: "soon" });
    expect((await wa("POST", "/projects", f)).status).toBe(400);
    expect((await wa("POST", "/projects", { ...f, start_date: "2027-01-10" })).status).toBe(201);
  });

  it("with different contents under the same id is refused", async () => {
    const f = form("lead", { name: named(), project_type_id: ptype, start_date: "2027-01-10" });
    expect((await wa("POST", "/projects", f)).status).toBe(201);
    const r = await wa("POST", "/projects", { ...f, name: named() });
    expect(r.status).toBe(422);
    expect(r.body.code).toBe("submission_reused");
  });

  it("needs an id to be recognised by", async () => {
    const { submission_id: _gone, ...f } = form("lead", { name: named(), project_type_id: ptype, start_date: "2027-01-10" });
    expect((await wa("POST", "/projects", f)).body.errors[0].field).toBe("submission_id");
  });
});

// ── The other three forms ───────────────────────────────────────────────────

maybe("the Add work form", () => {
  it("adds a deliverable to a project and gives it to somebody", async () => {
    const id = pid(await project("lead"));
    const r = await wa("POST", `/projects/${id}/work`, form("lead", { deliverable_type_id: String(dtype), person_id: uid("ben"), due_date: "2027-01-11" }));
    expect(r.status).toBe(201);
    const d = await one(`SELECT id, owner_id, title, due_date::text AS due FROM mo_deliverables WHERE project_id=$1`, [id]);
    expect(d).toMatchObject({ owner_id: uid("ben"), title: dtypeName, due: "2027-01-11" });
    const a = await one(`SELECT a.start_date::text AS s FROM mo_assignments a JOIN mo_assignment_users au ON au.assignment_id=a.id
                          WHERE a.deliverable_id=$1 AND au.user_id=$2`, [d.id, uid("ben")]);
    expect(a).toEqual({ s: "2027-01-10" });
    expect(r.body.reply).toContain(`• Ben ZWA: ${dtypeName}, due 11 Jan 2027`);
    expect(r.body.told).toEqual([{ name: "Ben ZWA", queued: true, reason: null }]);
  });

  it("is a Team Lead's or an Admin's: the Coordinator is refused by Nerve itself", async () => {
    const id = pid(await project("lead"));
    const r = await wa("POST", `/projects/${id}/work`, form("coord", { deliverable_type_id: dtype, person_id: uid("ben") }));
    expect(r.status).toBe(403);
    expect((await all(`SELECT 1 FROM mo_deliverables WHERE project_id=$1`, [id])).length).toBe(0);
  });

  it("asks for what is missing, and knows when the project is not there or is over", async () => {
    const id = pid(await project("lead"));
    const r = await wa("POST", `/projects/${id}/work`, form("lead"));
    expect(r.body.errors.map((e: Json) => e.field)).toEqual(["deliverable_type_id", "person_id"]);
    expect((await wa("POST", "/projects/999999999/work", form("lead", { deliverable_type_id: dtype, person_id: uid("ben") }))).status).toBe(404);
    await pool.query(`UPDATE mo_projects SET status='cancelled' WHERE id=$1`, [id]);
    const shut = await wa("POST", `/projects/${id}/work`, form("lead", { deliverable_type_id: dtype, person_id: uid("ben") }));
    expect(shut.body.code).toBe("project_closed");
  });
});

maybe("the Reassign form", () => {
  it("moves the work, and tells both people", async () => {
    const { id, did } = await withWork("ana");
    const list = await wa("GET", `/projects/${id}?sender_phone=${ACTORS.lead.phone}`);
    expect(list.body.deliverables).toEqual([{ id: String(did), title: expect.any(String), description: "With Ana ZWA · due 12 Jan 2027" }]);
    const r = await wa("POST", `/deliverables/${did}/reassign`, form("lead", { person_id: uid("ben") }));
    expect(r.status).toBe(201);
    expect((await one(`SELECT owner_id FROM mo_deliverables WHERE id=$1`, [did])).owner_id).toBe(uid("ben"));
    const now = await all(`SELECT au.user_id FROM mo_assignments a JOIN mo_assignment_users au ON au.assignment_id=a.id
                            WHERE a.deliverable_id=$1 AND a.status NOT IN ('cancelled','done')`, [did]);
    expect(now.map((x) => x.user_id)).toEqual([uid("ben")]);
    expect(r.body.reply).toContain("Ana ZWA to Ben ZWA");
    await settled();
    expect(got.map((g) => [g.body.event, g.body.to]).sort()).toEqual([["work_assigned", ACTORS.ben.phone], ["work_moved", ACTORS.ana.phone]]);
  });

  it("to the person who has it already changes nothing and messages nobody", async () => {
    const { did } = await withWork("ana");
    const r = await wa("POST", `/deliverables/${did}/reassign`, form("lead", { person_id: uid("ana") }));
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ok: true, unchanged: true, told: [] });
  });
});

maybe("the Change dates form", () => {
  it("moves the project and the work that followed its dates, and tells everyone on it", async () => {
    const { id, did } = await withWork("ana");
    const r = await wa("POST", `/projects/${id}/dates`, form("lead", { start_date: "2027-01-20", start_time: "10:00", venue: "Open Air Theatre" }));
    expect(r.status).toBe(200);
    // Three days long before, three days long now.
    expect(await one(`SELECT start_date::text AS s, end_date::text AS e, start_time, venue FROM mo_projects WHERE id=$1`, [id]))
      .toEqual({ s: "2027-01-20", e: "2027-01-22", start_time: "10:00", venue: "Open Air Theatre" });
    expect(await one(`SELECT start_date::text AS s, due_date::text AS d FROM mo_assignments WHERE deliverable_id=$1`, [did])).toEqual({ s: "2027-01-20", d: "2027-01-22" });
    expect((await one(`SELECT due_date::text AS d FROM mo_deliverables WHERE id=$1`, [did])).d).toBe("2027-01-22");
    await settled();
    const mine = got.filter((g) => g.body.to === ACTORS.ana.phone);
    expect(mine).toHaveLength(1);
    expect(mine[0].body).toMatchObject({ event: "dates_changed", variables: { venue: "Open Air Theatre" } });
    expect(mine[0].body.variables.when).toContain("20 Jan 2027");
  });

  it("leaves a date somebody set on purpose", async () => {
    const { id, did } = await withWork("ana");
    await pool.query(`UPDATE mo_deliverables SET due_date='2027-03-01' WHERE id=$1`, [did]);
    await pool.query(`UPDATE mo_assignments SET due_date='2027-03-01', start_date='2027-01-05' WHERE deliverable_id=$1`, [did]);
    expect((await wa("POST", `/projects/${id}/dates`, form("lead", { start_date: "2027-01-20" }))).status).toBe(200);
    expect(await one(`SELECT start_date::text AS s, due_date::text AS d FROM mo_assignments WHERE deliverable_id=$1`, [did])).toEqual({ s: "2027-01-05", d: "2027-03-01" });
  });

  it("only the venue leaves the dates alone; nothing at all is refused", async () => {
    const { id } = await withWork("ana");
    expect((await wa("POST", `/projects/${id}/dates`, form("lead", { venue: "Hall 4" }))).status).toBe(200);
    expect(await one(`SELECT start_date::text AS s, end_date::text AS e, venue FROM mo_projects WHERE id=$1`, [id]))
      .toEqual({ s: "2027-01-10", e: "2027-01-12", venue: "Hall 4" });
    expect((await wa("POST", `/projects/${id}/dates`, form("lead"))).status).toBe(400);
  });

  it("the Coordinator may; another team's lead may not", async () => {
    const r = await project("coord", { team_id: teamA });
    expect((await wa("POST", `/projects/${pid(r)}/dates`, form("coord", { start_date: "2027-01-15" }))).status).toBe(200);
    const no = await wa("POST", `/projects/${pid(r)}/dates`, form("lead2", { start_date: "2027-01-16" }));
    expect(no.status).toBe(403);
    expect((await one(`SELECT start_date::text AS s FROM mo_projects WHERE id=$1`, [pid(r)])).s).toBe("2027-01-15");
  });
});

// ── Messages ────────────────────────────────────────────────────────────────

maybe("messages to the console", () => {
  it("carry everything a template needs, signed", async () => {
    consoleAnswers = () => ({ status: 200, body: { whatsapp_message_id: "wamid.TEST" } });
    const name = `${named()} *live*`;
    await project("lead", { name, venue: "Main\nHall", work: [{ deliverable_type_id: dtype, person_id: uid("ana") }] });
    await settled();
    expect(got).toHaveLength(1);
    const { headers, raw, body } = got[0];
    const ts = String(headers["x-nerve-timestamp"]);
    expect(Math.abs(Date.now() / 1000 - Number(ts))).toBeLessThan(60);
    expect(headers["x-nerve-signature"]).toBe(`sha256=${createHmac("sha256", secret).update(`${ts}.${raw}`).digest("hex")}`);
    expect(body).toMatchObject({ event: "work_assigned", template: "nerve_work_assigned", to: ACTORS.ana.phone, to_name: "Ana ZWA" });
    expect(body.parameters).toEqual(outbox.TEMPLATE_ORDER.work_assigned.map((k) => body.variables[k]));
    expect(body.variables).toMatchObject({ name: "Ana", assigned_by: "ZWA Lead", venue: "Main Hall" });
    for (const v of body.parameters) expect(v).toMatch(/^\S[^\n\t]*$/);          // never empty, never two lines
    expect(body.variables.project).not.toMatch(/[*_]/);                             // somebody's name is not formatting
    expect((await messagesTo("ana"))[0]).toMatchObject({ status: "sent", provider_id: "wamid.TEST", public_id: body.message_id, error: null });
  });

  it("no number: not sent, the sender is told, and it goes once there is one", async () => {
    const r = await project("lead", { work: [{ deliverable_type_id: dtype, person_id: uid("cal") }] });
    expect(r.status).toBe(201);
    expect(r.body.told).toEqual([{ name: "Cal ZWA", queued: false, reason: "No WhatsApp number in Nerve." }]);
    expect(r.body.reply).toContain("Not told on WhatsApp: Cal ZWA. No WhatsApp number in Nerve.");
    const m = (await messagesTo("cal"))[0];
    expect(m.status).toBe("not_sent");
    expect((await web("admin", "POST", `/whatsapp/messages/${m.id}/resend`)).status).toBe(409);
    expect((await web("admin", "PATCH", `/whatsapp/crew/${uid("cal")}`, { mobile: "60000 00007" })).status).toBe(200);
    // Adding a number releases nothing by itself…
    await settled();
    expect((await messagesTo("cal"))[0].status).toBe("not_sent");
    // …an Admin does.
    expect((await web("admin", "POST", `/whatsapp/messages/${m.id}/resend`)).status).toBe(200);
    await settled();
    expect((await messagesTo("cal"))[0]).toMatchObject({ status: "sent", to_phone: "916000000007" });
    expect((await web("admin", "POST", `/whatsapp/messages/${m.id}/resend`)).status).toBe(409);
    await web("admin", "PATCH", `/whatsapp/crew/${uid("cal")}`, { mobile: "" });
  });

  it("not connected: the form still works, and nothing is saved up", async () => {
    await wdb.disconnectConsole();
    const r = await project("lead", { work: [{ deliverable_type_id: dtype, person_id: uid("ana") }] });
    expect(r.status).toBe(201);
    expect(r.body.told[0]).toMatchObject({ queued: false, reason: "The WhatsApp console is not connected yet." });
    await wdb.saveConsole(consoleUrl, { newSecret: true });
    await settled();
    expect(got).toHaveLength(0);
  });

  it("a console that is down is tried again; one that refuses is not", async () => {
    consoleAnswers = () => ({ status: 500 });
    await project("lead", { work: [{ deliverable_type_id: dtype, person_id: uid("ana") }] });
    await settled();
    let m = (await messagesTo("ana"))[0];
    expect(m).toMatchObject({ status: "queued", attempts: 1, error: "The console answered 500." });
    expect(new Date(m.next_attempt_at).getTime()).toBeGreaterThan(Date.now() + 30_000);
    expect((await wdb.getWhatsAppSettings()).last_error).toBe("The console answered 500.");
    for (let i = 0; i < 4; i++) {
      await pool.query(`UPDATE mo_whatsapp_outbox SET next_attempt_at=NOW() WHERE id=$1`, [m.id]);
      await settled();
    }
    m = (await messagesTo("ana"))[0];
    expect(m).toMatchObject({ status: "failed", attempts: 5 });

    consoleAnswers = () => ({ status: 422 });
    await project("lead", { work: [{ deliverable_type_id: dtype, person_id: uid("ben") }] });
    await settled();
    expect((await messagesTo("ben"))[0]).toMatchObject({ status: "failed", attempts: 1 });
  });

  it("is not led elsewhere by a redirect", async () => {
    consoleAnswers = () => ({ status: 302, location: `${consoleUrl}/elsewhere` });
    await project("lead", { work: [{ deliverable_type_id: dtype, person_id: uid("ana") }] });
    await settled();
    expect(got).toHaveLength(1);
    expect((await messagesTo("ana"))[0].status).toBe("queued");
    await pool.query(`UPDATE mo_whatsapp_outbox SET status='failed' WHERE status='queued' AND user_id LIKE '${PX}-%'`);
  });

  it("goes once, however many are sending", async () => {
    await pool.query(`UPDATE mo_whatsapp_settings SET console_url=NULL`);
    await project("lead", { work: [{ deliverable_type_id: dtype, person_id: uid("ana") }] });
    await pool.query(`UPDATE mo_whatsapp_settings SET console_url=$1`, [consoleUrl]);
    await pool.query(`UPDATE mo_whatsapp_outbox SET status='queued' WHERE id=$1`, [(await messagesTo("ana"))[0].id]);
    await Promise.all(Array.from({ length: 8 }, () => outbox.deliverWhatsApp()));
    await settled();
    expect(got).toHaveLength(1);
  });

  it("the console reports back, and only ever forwards", async () => {
    await withWork("ana");
    const m = (await messagesTo("ana"))[0];
    const report = (status: string, error?: string) => wa("POST", `/messages/${m.public_id}/status`, { status, error });
    const now = async () => (await messagesTo("ana"))[0].status;
    expect((await report("delivered")).status).toBe(200);
    expect(await now()).toBe("delivered");
    await report("read"); expect(await now()).toBe("read");
    await report("sent"); await report("delivered"); await report("failed", "late");
    expect(await now()).toBe("read");
    expect((await report("exploded")).status).toBe(400);
    expect((await wa("POST", `/messages/${randomUUID()}/status`, { status: "read" })).status).toBe(404);
  });

  it("a failure WhatsApp reports is shown with its reason", async () => {
    await withWork("ana");
    const m = (await messagesTo("ana"))[0];
    await wa("POST", `/messages/${m.public_id}/status`, { status: "failed", error: "Not a WhatsApp user" });
    expect((await messagesTo("ana"))[0]).toMatchObject({ status: "failed", error: "Not a WhatsApp user" });
    // Sent again it is a new message to the console, which sends each id once.
    expect((await web("admin", "POST", `/whatsapp/messages/${m.id}/resend`)).status).toBe(200);
    await settled();
    expect(got).toHaveLength(1);
    expect(got[0].body.message_id).not.toBe(m.public_id);
    expect((await messagesTo("ana"))[0]).toMatchObject({ status: "sent", error: null });
  });
});

// ── The Admin page ──────────────────────────────────────────────────────────

maybe("the Admin page", () => {
  it("is a Media Ops Admin's alone, every part of it", async () => {
    for (const [m, p] of [["GET", ""], ["PATCH", ""], ["POST", "/key"], ["PUT", "/console"], ["DELETE", "/console"], ["POST", "/test"],
                          ["GET", "/forms"], ["GET", "/messages"], ["POST", "/messages/1/resend"], ["GET", "/crew"],
                          ["PATCH", `/crew/${uid("ana")}`]] as const)
      for (const who of ["lead", "coord", "ana"] as const)
        expect((await web(who, m, `/whatsapp${p}`, m === "GET" ? undefined : {})).status, `${who} ${m} ${p}`).toBe(403);
    const r = await web("admin", "GET", "/whatsapp");
    expect(r.status).toBe(200);
    expect(JSON.stringify(r.body)).not.toContain(key);
    expect(JSON.stringify(r.body)).not.toContain(secret);
    expect(r.body).toMatchObject({ enabled: true, key: { set: true, hint: key.slice(-4) }, console: { url: consoleUrl, secret_ok: true } });
  });

  it("makes a key that works and is shown once; the last one stops", async () => {
    const old = key;
    const r = await web("admin", "POST", "/whatsapp/key");
    expect(r.status).toBe(201);
    key = r.body.new_key;
    expect(key).toMatch(/^nwa_/);
    expect((await wa("GET", "/ping")).status).toBe(200);
    expect((await wa("GET", "/ping", undefined, old)).status).toBe(401);
    const log = await one(`SELECT after FROM mo_audit_logs WHERE actor_id=$1 AND action='whatsapp.key_created' ORDER BY id DESC LIMIT 1`, [uid("admin")]);
    expect(JSON.stringify(log)).not.toContain(key);
  });

  it("switches WhatsApp off and on", async () => {
    expect((await web("admin", "PATCH", "/whatsapp", { enabled: false })).body.enabled).toBe(false);
    expect((await wa("GET", "/ping")).status).toBe(503);
    expect((await web("admin", "PATCH", "/whatsapp", { enabled: true })).body.enabled).toBe(true);
    expect((await wa("GET", "/ping")).status).toBe(200);
    expect((await web("admin", "PATCH", "/whatsapp", { enabled: "yes" })).status).toBe(400);
  });

  it("saves the console's address, making a secret only when there is none or one is asked for", async () => {
    expect((await web("admin", "PUT", "/whatsapp/console", { url: "https://console.example.invalid/nerve" })).body.new_secret).toBeNull();
    const r = await web("admin", "PUT", "/whatsapp/console", { url: "https://console.example.invalid/nerve", new_secret: true });
    expect(r.body.new_secret).toMatch(/^nws_/);
    expect(r.body.console.url).toBe("https://console.example.invalid/nerve");
    for (const url of ["", "console", "http://console.example.invalid", "ftp://x.invalid", "https://me:pw@x.invalid", "javascript:alert(1)"])
      expect((await web("admin", "PUT", "/whatsapp/console", { url })).status, url).toBe(400);
    expect((await web("admin", "DELETE", "/whatsapp/console")).body.console).toMatchObject({ url: null, secret_ok: false });
    expect((await web("admin", "PUT", "/whatsapp/console", { url: consoleUrl })).body.new_secret).toMatch(/^nws_/);
  });

  it("sends a test message", async () => {
    expect((await web("admin", "POST", "/whatsapp/test", { user_id: uid("ana") })).status).toBe(201);
    await settled();
    expect(got.map((g) => [g.body.template, g.body.to])).toEqual([["nerve_test", ACTORS.ana.phone]]);
    const no = await web("admin", "POST", "/whatsapp/test", { user_id: uid("cal") });
    expect([no.status, no.body.message]).toEqual([409, "No WhatsApp number in Nerve."]);
  });

  it("shows what came in and what went out", async () => {
    const name = named();
    await project("lead", { name, work: [{ deliverable_type_id: dtype, person_id: uid("ana") }, { deliverable_type_id: dtype, person_id: uid("cal") }] });
    await project("ana", { name: named("Refused") });
    await settled();
    const forms = (await web("admin", "GET", "/whatsapp/forms")).body.items;
    expect(forms[0]).toMatchObject({ kind: "new_project", status: "refused", code: "sender_not_allowed", sender: "Ana ZWA", project_id: null });
    expect(forms[1]).toMatchObject({ kind: "new_project", status: "done", sender: "ZWA Lead", project_name: name });
    const msgs = (await web("admin", "GET", "/whatsapp/messages?limit=2")).body.items;
    expect(msgs.map((m: Json) => [m.to_name, m.status])).toEqual([["Cal ZWA", "not_sent"], ["Ana ZWA", "sent"]]);
    expect(msgs[1].body).toContain(name);
    const problems = (await web("admin", "GET", "/whatsapp/messages?show=problem&limit=100")).body.items;
    expect(new Set(problems.map((m: Json) => m.status))).not.toContain("sent");
  });

  it("keeps the crew's numbers: no duplicates, no nonsense, and a record of the change without the number", async () => {
    const crew = (await web("admin", "GET", "/whatsapp/crew")).body.items as Json[];
    const of = (n: Name) => crew.find((c) => c.id === uid(n));
    expect(of("lead")).toMatchObject({ role: "team_lead", usable: true, shared: false, can_send_forms: true });
    expect(of("coord")).toMatchObject({ role: "coordinator", can_send_forms: true });
    expect(of("ana")).toMatchObject({ role: "employee", can_send_forms: false });
    expect(of("cal")).toMatchObject({ usable: false });
    expect(of("twinA")).toMatchObject({ shared: true });
    expect(of("gone")).toBeUndefined();

    const set = (n: Name, mobile: string) => web("admin", "PATCH", `/whatsapp/crew/${uid(n)}`, { mobile });
    const dup = await set("cal", "+91 60000 00005");
    expect([dup.status, dup.body.message]).toEqual([409, "Ana ZWA already has that number."]);
    for (const bad of ["12345", "abc", "5000000000"]) expect((await set("cal", bad)).status, bad).toBe(400);
    expect((await set("gone", "6000000010")).status).toBe(404);
    expect((await set("cal", "060000-00010")).body.mobile).toBe("+916000000010");
    const log = await one(`SELECT after, entity_uid FROM mo_audit_logs WHERE actor_id=$1 AND action='crew.mobile_changed' ORDER BY id DESC LIMIT 1`, [uid("admin")]);
    expect(log.entity_uid).toBe(uid("cal"));
    expect(JSON.stringify(log.after)).not.toContain("6000000010");
    expect((await set("cal", "")).body.mobile).toBeNull();
  });
});

// ── Numbers ─────────────────────────────────────────────────────────────────

maybe("a phone number", () => {
  it.each([
    ["9876543210", "919876543210"], ["+91 98765 43210", "919876543210"], ["+91-98765-43210", "919876543210"], ["09876543210", "919876543210"],
    ["0091 9876543210", "919876543210"], ["919876543210", "919876543210"], ["(+91) 98765.43210", "919876543210"], ["+44 7700 900123", "447700900123"],
    ["", null], ["12345", null], ["5876543210", null], ["98765 4321", null], ["98765 43210 / 98765 43211", null], ["none", null],
  ])("%s → %s", (raw, want) => { expect(wdb.waPhone(raw)).toBe(want); });
});
