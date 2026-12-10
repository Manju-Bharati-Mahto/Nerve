// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  checklistMissing, deadlineState, entryTypeFor, findClashes, isLate, personStats, reminderDue, reportDueAt,
  seriesComplete, trackerRow, transition, workOrder, TRACKER_HEADERS,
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
  it("files each domain under a knowledge-base type", () => {
    expect(entryTypeFor("Research")).toBe("Research");
    expect(entryTypeFor("Placement")).toBe("Student activity");
    expect(entryTypeFor("Whatever")).toBe("Program update");
  });
});
