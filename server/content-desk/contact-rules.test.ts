// @vitest-environment node
import { describe, expect, it } from "vitest";
import { contactNotice, ragDocument, ragFileName } from "./rules.js";

const NOW = new Date("2026-12-10T06:00:00Z");
const lead = (over: Partial<Parameters<typeof contactNotice>[0]> = {}) => ({
  title: "IPR lecture", starts_at: "2026-12-12T05:30:00Z", venue: "Seminar Hall", status: "assigned",
  contact_email: "a@example.org", contact_told_key: "",
  assignments: [{ user_name: "Asha", role: "reporter", slot_start: null }], ...over,
});

describe("contactNotice", () => {
  it("tells the contact who is coming, once", () => {
    const first = contactNotice(lead(), NOW);
    expect(first.kind).toBe("team");
    expect(contactNotice(lead({ contact_told_key: first.key }), NOW).kind).toBe("none");
  });
  it("says nothing without an email, before anyone is assigned, or once it has started", () => {
    expect(contactNotice(lead({ contact_email: "" }), NOW).kind).toBe("none");
    expect(contactNotice(lead({ assignments: [] }), NOW).kind).toBe("none");
    expect(contactNotice(lead({ starts_at: "2026-12-10T05:00:00Z" }), NOW).kind).toBe("none");
  });
  it("sends an update when the team, the time or the place changes", () => {
    const { key } = contactNotice(lead(), NOW);
    const told = { contact_told_key: key };
    expect(contactNotice(lead({ ...told, venue: "Auditorium" }), NOW).kind).toBe("update");
    expect(contactNotice(lead({ ...told, starts_at: "2026-12-13T05:30:00Z" }), NOW).kind).toBe("update");
    expect(contactNotice(lead({ ...told, assignments: [{ user_name: "Ravi", role: "photos", slot_start: null }] }), NOW).kind).toBe("update");
  });
  it("does not mistake a Date from the database, or a new order, for a change", () => {
    const two = [{ user_name: "Asha", role: "reporter", slot_start: null }, { user_name: "Ravi", role: "photos", slot_start: null }];
    const { key } = contactNotice(lead({ assignments: two }), NOW);
    expect(contactNotice(lead({ contact_told_key: key, starts_at: new Date("2026-12-12T05:30:00Z"), assignments: [...two].reverse() }), NOW).kind).toBe("none");
  });
  it("owns up when nobody is coming after all — but only to someone who was told", () => {
    const { key } = contactNotice(lead(), NOW);
    expect(contactNotice(lead({ contact_told_key: key, assignments: [] }), NOW).kind).toBe("withdrawn");
    expect(contactNotice(lead({ contact_told_key: key, status: "dropped" }), NOW).kind).toBe("withdrawn");
    expect(contactNotice(lead({ status: "dropped" }), NOW).kind).toBe("none");
  });
  it("starts afresh with a corrected address", () => {
    const { key } = contactNotice(lead(), NOW);
    expect(contactNotice(lead({ contact_told_key: key, contact_email: "b@example.org" }), NOW).kind).toBe("team");
  });
});

describe("a blog in Ask AI", () => {
  it("is named so it can be cited, and cannot collide or escape its path", () => {
    expect(ragFileName({ id: "cdblog-12345678", title: "PU & MIT: a ../new/ MoU!" })).toBe("Blog - PU MIT a new MoU - 12345678.txt");
    expect(ragFileName({ id: "cdblog-12345678", title: "ગુજરાતી" })).toBe("Blog - Untitled - 12345678.txt");
  });
  it("carries its date, topic and live link", () => {
    const t = ragDocument({ title: "A new MoU", lead_title: "MoU signing", domain: "MoU", starts_at: "2026-12-01T05:00:00Z", published_at: "2026-12-03T05:00:00Z", live_url: "https://example.org/mou", author_name: "Asha" }, "﻿First.\r\n\r\n\r\n\r\nSecond.");
    expect(t).toContain("Read it at: https://example.org/mou");
    expect(t).toContain("Event date: 2026-12-01. Published: 2026-12-03.");
    expect(t).toContain("First.\n\nSecond.");
  });
});
