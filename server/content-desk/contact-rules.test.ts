// @vitest-environment node
import { describe, expect, it } from "vitest";
import { Document, Packer, Paragraph } from "docx";
import { docxText } from "./docx.js";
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
  const blog = { title: "A new MoU", doc_url: "https://docs.google.com/document/d/abc/edit", lead_title: "MoU signing", domain: "MoU", starts_at: "2026-12-01T05:00:00Z", published_at: "2026-12-03T05:00:00Z", live_url: "https://example.org/mou", author_name: "Asha" };
  it("carries the doc's link, the live link, the date and what is in the doc", () => {
    const t = ragDocument(blog, "\uFEFFFirst.\r\n\r\n\r\n\r\nSecond.");
    expect(t).toContain("Document: https://docs.google.com/document/d/abc/edit");
    expect(t).toContain("Live blog: https://example.org/mou");
    expect(t).toContain("Event date: 2026-12-01. Published: 2026-12-03.");
    expect(t).toContain("First.\n\nSecond.");
  });
  it("repeats the links through a long blog, between paragraphs, so every piece can cite them", () => {
    const paragraphs = Array.from({ length: 12 }, (_, i) => `Paragraph ${i} ${"word ".repeat(100)}`.trim());
    const t = ragDocument(blog, paragraphs.join("\n\n"));
    expect(t.split(blog.doc_url).length - 1).toBeGreaterThanOrEqual(3);
    for (const p of paragraphs) expect(t).toContain(p);
    expect(ragDocument({ ...blog, doc_url: "" }, "Short.")).not.toContain("Document:");
  });
});

describe("docxText", () => {
  it("reads the words out of a Word file", async () => {
    const d = new Document({ sections: [{ children: [new Paragraph("R&D at PU"), new Paragraph("Second <line>")] }] });
    expect(docxText(await Packer.toBuffer(d))).toBe("R&D at PU\nSecond <line>");
  });
  it("is null for anything else", () => {
    expect(docxText(Buffer.from("%PDF-1.4"))).toBeNull();
  });
});
