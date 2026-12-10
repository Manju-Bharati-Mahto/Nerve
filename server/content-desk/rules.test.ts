// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  checklistMissing, deadlineState, entryTypeFor, findClashes, isLate, personStats, reminderDue, reportDueAt,
  seriesComplete, trackerRow, transition, workOrder, TRACKER_HEADERS,
  LEAD_DEFAULT_PERMISSIONS, deskRoleOf, parseLeadPermissions, permissionsFor, blogTransition, buildBoard, stageCounts, canSeeBlog, buildHistory, type HistoryIn,
  type BoardBlogIn, type BoardLeadIn, type BoardReportIn,
} from "./rules.js";

const H = 3_600_000;
const at = (s: string) => new Date(s);

describe("report deadline", () => {
  it("is 48 h after the session ends", () => {
    expect(reportDueAt({ starts_at: "2026-12-10T04:30:00Z", ends_at: "2026-12-10T06:30:00Z" }, null).toISOString())
      .toBe("2026-12-12T06:30:00.000Z");
  });
  it("counts from the person's own slot when they covered only part of it", () => {
    expect(reportDueAt({ starts_at: "2026-12-10T04:30:00Z", ends_at: "2026-12-10T12:30:00Z" }, "2026-12-10T06:30:00Z", 48).toISOString())
      .toBe("2026-12-12T06:30:00.000Z");
  });
  it("takes a session with no end as two hours long", () => {
    expect(reportDueAt({ starts_at: "2026-12-10T04:30:00Z", ends_at: null }, null, 24).toISOString())
      .toBe("2026-12-11T06:30:00.000Z");
  });
  it("names how close it is", () => {
    const due = at("2026-12-12T06:30:00Z");
    expect(deadlineState(due, new Date(due.getTime() - 30 * H), false)).toBe("ok");
    expect(deadlineState(due, new Date(due.getTime() - 20 * H), false)).toBe("soon");
    expect(deadlineState(due, new Date(due.getTime() - 2 * H), false)).toBe("urgent");
    expect(deadlineState(due, new Date(due.getTime() + 1), false)).toBe("overdue");
    expect(deadlineState(due, new Date(due.getTime() + H), true)).toBe("done");
  });
  it("sends each reminder at its point, and escalates after a day overdue", () => {
    const due = at("2026-12-12T06:30:00Z");
    expect(reminderDue(due, new Date(due.getTime() - 30 * H))).toBeNull();
    expect(reminderDue(due, new Date(due.getTime() - 23 * H))).toBe("due_24h");
    expect(reminderDue(due, new Date(due.getTime() - 5 * H))).toBe("due_6h");
    expect(reminderDue(due, new Date(due.getTime() + H))).toBe("overdue");
    expect(reminderDue(due, new Date(due.getTime() + 25 * H))).toBe("overdue_escalate");
  });
  it("knows a late submission", () => {
    expect(isLate("2026-12-12T06:30:00Z", "2026-12-12T06:31:00Z", new Date())).toBe(true);
    expect(isLate("2026-12-12T06:30:00Z", "2026-12-12T06:00:00Z", new Date())).toBe(false);
  });
});

describe("clashes", () => {
  const law = { lead_id: "law", title: "Law moot", domain: "Session / lecture", starts_at: "2026-12-10T04:30:00Z", ends_at: "2026-12-10T06:30:00Z" };
  it("flags overlapping times", () => {
    const c = findClashes({ ...law, lead_id: "x", title: "Talk", starts_at: "2026-12-10T05:30:00Z", ends_at: "2026-12-10T07:00:00Z" }, [law]);
    expect(c).toHaveLength(1);
    expect(c[0].overlap).toBe(true);
  });
  it("flags a second domain on the same day even without overlap (Law + NCIRR)", () => {
    const c = findClashes({ lead_id: "ncirr", title: "NCIRR", domain: "Research", starts_at: "2026-12-10T09:00:00Z", ends_at: "2026-12-10T10:00:00Z" }, [law]);
    expect(c[0]).toMatchObject({ overlap: false, otherDomain: true });
  });
  it("lets the same domain run later the same day", () => {
    expect(findClashes({ ...law, lead_id: "y", starts_at: "2026-12-10T09:00:00Z", ends_at: "2026-12-10T10:00:00Z" }, [law])).toHaveLength(0);
  });
  it("uses the IST day, not UTC (a 23:30 IST session is not the next UTC day's)", () => {
    const late = { lead_id: "late", title: "Late", domain: "Research", starts_at: "2026-12-10T18:00:00Z", ends_at: null };
    // 18:00Z on the 10th is 23:30 IST on the 10th — same IST day as `law`.
    expect(findClashes(late, [law])[0]?.otherDomain).toBe(true);
  });
});

describe("order of work", () => {
  it("puts sent-back reports first, then priority, then the nearest deadline", () => {
    const items = [
      { id: "a", priority: 2, due_at: "2026-12-11T00:00:00Z", status: "draft" as const },
      { id: "b", priority: 1, due_at: "2026-12-13T00:00:00Z", status: "draft" as const },
      { id: "c", priority: 3, due_at: "2026-12-10T00:00:00Z", status: "changes_requested" as const },
      { id: "d", priority: 1, due_at: "2026-12-12T00:00:00Z", status: "draft" as const },
      { id: "e", priority: 1, due_at: "2026-12-09T00:00:00Z", status: "approved" as const },
    ];
    expect(workOrder(items).map(i => i.id)).toEqual(["c", "d", "b", "a"]);
  });
});

describe("report states", () => {
  it("allows the path draft → submitted → approved → sent", () => {
    expect(transition("draft", "submit")).toEqual({ ok: true, to: "submitted" });
    expect(transition("submitted", "approve")).toEqual({ ok: true, to: "approved" });
    expect(transition("approved", "send")).toEqual({ ok: true, to: "sent" });
  });
  it("refuses a skip, with a reason a person can read", () => {
    const t = transition("draft", "send");
    expect(t.ok).toBe(false);
    if (!t.ok) expect(t.error).toMatch(/draft/);
  });
  it("lets a sent-back report be resubmitted", () => {
    expect(transition("changes_requested", "submit")).toEqual({ ok: true, to: "submitted" });
  });
  it("needs every review check", () => {
    expect(checklistMissing({ facts: true, website_ok: true, linkedin: true, sensitive_removed: true })).toEqual([]);
    expect(checklistMissing({ facts: true })).toHaveLength(3);
  });
  it("knows when a series has all its reports", () => {
    expect(seriesComplete([{ status: "submitted" }, { status: "draft" }])).toEqual({ submitted: 1, total: 2, complete: false });
    expect(seriesComplete([{ status: "submitted" }, { status: "approved" }]).complete).toBe(true);
    expect(seriesComplete([{ status: "submitted" }, { status: "changes_requested" }]).complete).toBe(false);
  });
});

describe("accountability", () => {
  it("counts on time, late and still-overdue", () => {
    const now = at("2026-12-20T00:00:00Z");
    const s = personStats("u", [
      { due_at: "2026-12-12T00:00:00Z", submitted_at: "2026-12-11T00:00:00Z", status: "sent", sent_back_count: 1, session_end: "2026-12-10T00:00:00Z" },
      { due_at: "2026-12-14T00:00:00Z", submitted_at: "2026-12-15T00:00:00Z", status: "approved", sent_back_count: 0, session_end: "2026-12-12T00:00:00Z" },
      { due_at: "2026-12-16T00:00:00Z", submitted_at: null, status: "draft", sent_back_count: 0, session_end: "2026-12-14T00:00:00Z" },
    ], now);
    expect(s).toMatchObject({ assigned: 3, submitted: 2, on_time: 1, late: 1, overdue_open: 1, sent_back: 1, on_time_rate: 0.5 });
    expect(s.avg_hours_to_submit).toBe(48);
  });
});

describe("tracker row", () => {
  const base = {
    starts_at: "2026-12-10T04:30:00Z", title: "Law moot", headline: "", domain: "Session / lecture", venue: "Faculty of Law",
    reporters: ["Asha", "Ravi"], body: "Report text", people: [{ name: "Dr. Rao", designation: "Dean", linkedin: "https://www.linkedin.com/in/rao", quote: "Great work" }],
    links: ["https://www.linkedin.com/posts/x", "https://example.com"], photo_folder_url: "https://drive.google.com/drive/folders/abc",
    reviewer: "Lead", nerve_url: "https://nerve/x", sent_at: at("2026-12-11T06:00:00Z"),
  };
  it("fills one cell per tracker column", () => {
    const r = trackerRow(base);
    expect(r).toHaveLength(TRACKER_HEADERS.length);
    expect(r[0]).toBe("2026-12-10");
    expect(r[1]).toBe("Law moot");
    expect(r[4]).toBe("Asha, Ravi");
    expect(r[6]).toContain("Dr. Rao, Dean — “Great work”");
    expect(r[7].split("\n")).toEqual(["https://www.linkedin.com/in/rao", "https://www.linkedin.com/posts/x"]);
  });
  it("never lets report text become a spreadsheet formula", () => {
    expect(trackerRow({ ...base, body: "=HYPERLINK(\"http://evil\")" })[5]).toBe("'=HYPERLINK(\"http://evil\")");
  });
  it("puts the report's document link first in the Report column", () => {
    expect(trackerRow({ ...base, document: "https://docs.google.com/document/d/abc", body: "" })[5]).toBe("https://docs.google.com/document/d/abc");
    expect(trackerRow({ ...base, document: "https://docs.google.com/document/d/abc", body: "Short note" })[5]).toBe("https://docs.google.com/document/d/abc\n\nShort note");
  });
  it("files each domain under a knowledge-base type", () => {
    expect(entryTypeFor("Research")).toBe("Research");
    expect(entryTypeFor("Placement")).toBe("Student activity");
    expect(entryTypeFor("Whatever")).toBe("Program update");
  });
});

describe("desk permissions", () => {
  it("gives the Content Admin and super admins everything, whatever the lead settings say", () => {
    const lead = parseLeadPermissions({ board: false, settings: false });
    expect(Object.values(permissionsFor(deskRoleOf("admin", "content")!, lead)).every(Boolean)).toBe(true);
    expect(deskRoleOf("super_admin", null)).toBe("content_admin");
  });
  it("gives the Team Lead exactly the chosen set, with defaults for anything unset", () => {
    const lead = parseLeadPermissions(JSON.stringify({ approve: false }));
    const p = permissionsFor(deskRoleOf("sub_admin", "content")!, lead);
    expect(p.approve).toBe(false);
    expect(p.review).toBe(true);
    expect(p.settings).toBe(false);
  });
  it("ignores malformed stored values", () => {
    expect(parseLeadPermissions("{not json")).toEqual(LEAD_DEFAULT_PERMISSIONS);
    expect(parseLeadPermissions({ review: "yes" }).review).toBe(true);
  });
  it("gives members nothing and keeps other teams off the desk", () => {
    expect(Object.values(permissionsFor("member", LEAD_DEFAULT_PERMISSIONS)).some(Boolean)).toBe(false);
    expect(deskRoleOf("admin", "branding")).toBeNull();
  });
});

describe("blog flow", () => {
  it("goes writing → in review → reviewed → published", () => {
    expect(blogTransition("writing", "submit")).toEqual({ ok: true, to: "in_review" });
    expect(blogTransition("in_review", "approve")).toEqual({ ok: true, to: "reviewed" });
    expect(blogTransition("reviewed", "publish")).toEqual({ ok: true, to: "published" });
  });
  it("loops back to the writer and returns to review", () => {
    expect(blogTransition("in_review", "send_back")).toEqual({ ok: true, to: "changes_requested" });
    expect(blogTransition("reviewed", "send_back")).toEqual({ ok: true, to: "changes_requested" });
    expect(blogTransition("changes_requested", "submit")).toEqual({ ok: true, to: "in_review" });
  });
  it("refuses skipping review or touching a published blog", () => {
    expect(blogTransition("writing", "publish").ok).toBe(false);
    expect(blogTransition("in_review", "publish").ok).toBe(false);
    expect(blogTransition("published", "send_back").ok).toBe(false);
  });
});

describe("live board", () => {
  const now = new Date("2026-12-10T10:00:00Z");
  const lead = (id: string, starts: string, extra: Partial<BoardLeadIn> = {}): BoardLeadIn => ({
    id, title: id, domain: "Event", venue: "", starts_at: starts, priority: 2, status: "planned", source: "self",
    created_by_name: "Lead", created_at: "2026-12-01T00:00:00Z", series_name: null, assignments: [], ...extra,
  });
  const report = (id: string, leadId: string, status: BoardReportIn["status"], extra: Partial<BoardReportIn> = {}): BoardReportIn => ({
    id, lead_id: leadId, author_id: "u1", author_name: "Asha", role: "reporter", status, headline: "", due_at: "2026-12-09T00:00:00Z",
    submitted_at: null, first_submitted_at: null, doc_url: "", file_name: null, reviewer_id: null, reviewer_name: null,
    sent_back_count: 0, approved_at: null, photo_count: 0, no_photos: false, photo_folder_url: null, sent_at: null,
    updated_at: "2026-12-08T00:00:00Z", ...extra,
  });
  const blog = (id: string, reportId: string, status: BoardBlogIn["status"], created: string): BoardBlogIn => ({
    id, report_id: reportId, title: id, doc_url: "", status, writer_id: "a", writer_name: "Admin", reviewer_id: "r", reviewer_name: "Ravi",
    publisher_id: status === "published" ? "p" : null, publisher_name: status === "published" ? "Pia" : null,
    submitted_at: null, reviewed_at: null, published_at: status === "published" ? "2026-12-10T09:00:00Z" : null,
    live_url: "", medium_url: "", created_at: created, updated_at: created,
  });

  it("gives every lead, report and extra blog its own row, newest session first", () => {
    const rows = buildBoard(
      [lead("old", "2026-12-01T05:00:00Z"), lead("new", "2026-12-09T05:00:00Z")],
      [report("r1", "old", "approved"), report("r2", "old", "draft")],
      [blog("b1", "r1", "published", "2026-12-05T00:00:00Z"), blog("b2", "r1", "in_review", "2026-12-06T00:00:00Z")], now);
    expect(rows.map(r => r.key)).toEqual(["lead:new", "rep:r1", "blog:b2", "rep:r2"]);
    expect(rows.map(r => r.continuation)).toEqual([false, false, true, false]);
  });
  it("says where each piece of work is and who it waits on", () => {
    const rows = buildBoard(
      [lead("l1", "2026-12-09T05:00:00Z"), lead("l2", "2026-12-08T05:00:00Z"), lead("l3", "2026-12-07T05:00:00Z"), lead("l4", "2026-12-06T05:00:00Z", { status: "dropped" })],
      [report("r1", "l1", "submitted", { reviewer_name: null }), report("r2", "l2", "approved"), report("r3", "l3", "sent")],
      [blog("b3", "r3", "reviewed", "2026-12-08T00:00:00Z")], now);
    expect(rows.map(r => [r.stage, r.owner])).toEqual([
      ["lead_review", "Content Lead"], ["admin", "Content Admin"], ["publisher", "Publisher"], ["dropped", "—"],
    ]);
    expect(stageCounts(rows)).toMatchObject({ lead_review: 1, admin: 1, publisher: 1, dropped: 1, live: 0 });
  });
  it("marks a report late when it is past due and not in", () => {
    const [row] = buildBoard([lead("l", "2026-12-07T05:00:00Z")], [report("r", "l", "draft")], [], now);
    expect(row.stage).toBe("reporting");
    expect(row.owner).toBe("Asha");
    expect(row.report?.late).toBe(true);
  });
});

describe("blog access", () => {
  const who = (over: Partial<{ manager: boolean; write: boolean; review: boolean; publish: boolean }>) => ({
    id: "me", manager: !!over.manager, blogs: { write: !!over.write, review: !!over.review, publish: !!over.publish },
  });
  it("shows the publisher only finished blogs", () => {
    const pub = who({ publish: true });
    expect(canSeeBlog(pub, { status: "writing", reviewer_id: null })).toBe(false);
    expect(canSeeBlog(pub, { status: "in_review", reviewer_id: "x" })).toBe(false);
    expect(canSeeBlog(pub, { status: "reviewed", reviewer_id: "x" })).toBe(true);
    expect(canSeeBlog(pub, { status: "published", reviewer_id: "x" })).toBe(true);
  });
  it("shows a reviewer only the blogs given to them; the Content Admin everything", () => {
    expect(canSeeBlog(who({ review: true }), { status: "in_review", reviewer_id: "me" })).toBe(true);
    expect(canSeeBlog(who({ review: true }), { status: "in_review", reviewer_id: "other" })).toBe(false);
    expect(canSeeBlog(who({ write: true }), { status: "writing", reviewer_id: null })).toBe(true);
  });
  it("lets the Content Admin pass a blog straight to the publisher", () => {
    expect(blogTransition("writing", "pass")).toEqual({ ok: true, to: "reviewed" });
    expect(blogTransition("published", "pass").ok).toBe(false);
  });
});

describe("topic history", () => {
  const ev = (id: string, at: string, action: string, report_id: string | null = null, detail: Record<string, unknown> = {}): HistoryIn =>
    ({ id, kind: "activity", at, action, actor_name: "X", detail, report_id });
  const now = new Date("2026-12-10T12:00:00Z");
  const h = buildHistory([
    ev("1", "2026-12-10T00:00:00Z", "lead_created"),
    ev("2", "2026-12-10T01:00:00Z", "assigned", "r1"),
    ev("3", "2026-12-10T01:30:00Z", "assigned", "r2"),
    ev("4", "2026-12-10T05:00:00Z", "submitted", "r1"),
    ev("5", "2026-12-10T06:00:00Z", "approved", "r1"),
    ev("6", "2026-12-10T08:00:00Z", "blog_started", "r1", { blog_id: "b1" }),
    ev("7", "2026-12-10T09:00:00Z", "blog_published", "r1", { blog_id: "b1" }),
    { id: "c1", kind: "comment", at: "2026-12-10T07:00:00Z", action: "comment", actor_name: "A", detail: {}, report_id: null },
  ], now);
  const byId = (id: string) => h.find(e => e.id === id)!;
  it("says what followed each step on the same piece of work, and how long it took", () => {
    expect(byId("1").next?.action).toBe("assigned");
    expect(byId("2").next).toMatchObject({ action: "submitted", hours: 4 });
    expect(byId("5").next).toMatchObject({ action: "blog_started", hours: 2 });
    expect(byId("6").next?.action).toBe("blog_published");
  });
  it("flags a step nothing has followed yet, but not a finished one or a comment", () => {
    expect(byId("3").next).toBeNull();
    expect(byId("3").waiting_hours).toBe(10.5);
    expect(byId("7").waiting_hours).toBeNull();
    expect(byId("c1").next).toBeNull();
  });
  it("keeps the steps in order, comments in between", () => {
    expect(h.map(e => e.id)).toEqual(["1", "2", "3", "4", "5", "c1", "6", "7"]);
  });
});
