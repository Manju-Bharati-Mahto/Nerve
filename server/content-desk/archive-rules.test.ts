// @vitest-environment node
import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import {
  driveFileOf, entrySummary, exportPlan, findHeader, parseTab, roleOfHeader, workbookGrid, type GridRow,
} from "./archive-rules.js";

const row = (...cells: (string | [string, string])[]): GridRow =>
  cells.map(c => Array.isArray(c) ? { text: c[0], links: [c[1]] } : { text: c, links: [] });

const DOC = (id: string) => `https://docs.google.com/document/d/${id}/edit?usp=sharing`;

describe("past work: reading the tracker", () => {
  it("knows the Homepage tab's columns", () => {
    expect(roleOfHeader("Raw information").role).toBe("raw");
    expect(roleOfHeader("Prepared by Plavanamee ")).toEqual({ role: "draft", by: "Plavanamee" });
    expect(roleOfHeader("Live Blog link").role).toBe("live");
    expect(roleOfHeader("Blog Live link").role).toBe("live");
    expect(roleOfHeader("Blog link").role).toBe("draft");
    expect(roleOfHeader("Photos").role).toBe("photos");
    expect(roleOfHeader("Medium").role).toBe("medium");
    expect(roleOfHeader("Content Status").role).toBe("status");
    expect(roleOfHeader("Content name").role).toBe("topic");
    expect(roleOfHeader("LinkedIn Reviews").role).toBe("other");
  });

  it("groups continuation rows under the topic above and keeps every link", () => {
    const rows: GridRow[] = [
      row("Topic", "Raw information", "Prepared by Mitali", "Prepared by Anjali", "Prepared by Plavanamee ", "Photos", "Live Blog link", "Status", "Medium"),
      [],
      row("UDYAM Management Fest 2026", ["udyam ", DOC("1T27F9Hv0F1OG9dS5a9Z3-YuWRf765wc3Vst1u6w0thg")], "", ["Final Udhyam- Anjali ", DOC("1vCDI300ESB8cOY9SZxxzFvK1i71M58js4SrgOC9NN44")], "",
        ["Udyam 2026", "https://drive.google.com/drive/folders/1GqN7g5lhUXEJv-XlSEvZRN6avimUSyc0"],
        ["Udyam Management Fest 2026 | 3-Day Recap", "https://paruluniversity.ac.in/events/udyam"], "Approved by Yash"),
      row("", "", "", "", "", "", ["7 Leadership Lessons from Udyam Fest 2026", "https://paruluniversity.ac.in/events/7-lessons"], "",
        "https://medium.com/@someone/seven-industry-leaders"),
      row("Parul University Website - Holistic Website Roadmap!\n ", "", ["PARUL UNIVERSITY WEBSITE – ROADMAP", DOC("1X9ynfUc4DZzFGwnWSPh1OkRJj6s7ELWtJTKf8R1R54k")], "", "", "No action needed"),
    ];
    const t = parseTab("Homepage", rows);
    expect(t.header_row).toBe(1);
    expect(t.entries).toHaveLength(2);
    const [udyam, roadmap] = t.entries;
    expect(udyam.topic).toBe("UDYAM Management Fest 2026");
    expect(udyam.row).toBe(3);
    expect(udyam.rows).toBe(2);
    expect(udyam.status).toBe("Approved by Yash");
    expect(udyam.cells.filter(c => c.role === "live").map(c => c.url)).toEqual([
      "https://paruluniversity.ac.in/events/udyam", "https://paruluniversity.ac.in/events/7-lessons",
    ]);
    // A bare URL typed into a cell counts as its link.
    expect(udyam.cells.find(c => c.role === "medium")?.url).toBe("https://medium.com/@someone/seven-industry-leaders");
    const s = entrySummary(udyam);
    expect(s.writers).toEqual(["Anjali"]);
    expect(s.raw_url).toContain("1T27F9Hv0F1OG9dS5a9Z3");
    expect(s.photos_url).toContain("/folders/");
    expect(roadmap.topic).toBe("Parul University Website - Holistic Website Roadmap!");
    expect(entrySummary(roadmap).writers).toEqual(["Mitali"]);
  });

  it("finds a header on the second row, and reads a tab without one by position", () => {
    const ls: GridRow[] = [
      row("Drive Link", "Parul University SEO & Content"),
      row("Topic", "Blog link", "Blog Live link", "", "Document Shared By Client"),
      row("", "", "", "Link "),
      row("MS Dhoni Felicitates Students", ["MS Dhoni - V1.docx", DOC("1aaaaaaaaaaaaaaaaaaaaaaaaaaaa")], "MS Dhoni Felicitates Students – A Spectacle", "B.Tech ECE", "-"),
    ];
    expect(findHeader(ls)).toBe(1);
    const t = parseTab("LS ", ls);
    expect(t.entries.map(e => e.topic)).toEqual(["MS Dhoni Felicitates Students"]);
    // "-" in "Document Shared By Client" means nothing was shared.
    expect(t.entries[0].cells.some(c => c.role === "raw")).toBe(false);
    // "Link " under the header is a second header line, not a topic: it has nothing else, so it is skipped.
    expect(t.skipped).toBe(1);

    const pid: GridRow[] = [
      row("Jhagada Janvi [ PID ]", "Intv. by Arman", ["Jhanvi Jhagada PID", DOC("1bbbbbbbbbbbbbbbbbbbbbbbbbbbb")], "", "", "Jhagada Janvi -PID", "Interior Design at Parul University"),
      [],
      row("Nandini Agrawal [ PID]", "intv. by Arman ", "", "Nandini Agrawal PineStudio"),
    ];
    const p = parseTab("PID", pid);
    expect(p.header_row).toBeNull();
    expect(p.entries.map(e => e.topic)).toEqual(["Jhagada Janvi [ PID ]", "Nandini Agrawal [ PID]"]);
  });

  it("gives a stable key, so importing again updates instead of duplicating", () => {
    const rows = [row("Topic", "Status"), row("Same talk", "Done"), row("Same talk", "Done"), row("Other", "")];
    const a = parseTab("Homepage", rows);
    const b = parseTab("Homepage", [row("Topic", "Status"), row("New first row", "x"), ...rows.slice(1)]);
    expect(new Set(a.entries.map(e => e.key)).size).toBe(2); // "Other" has only a title — skipped
    expect(a.skipped).toBe(1);
    expect(b.entries.filter(e => e.topic === "Same talk").map(e => e.key)).toEqual(a.entries.map(e => e.key));
  });

  it("reads links out of an uploaded .xlsx", () => {
    const ws = XLSX.utils.aoa_to_sheet([["Topic", "Raw information", "Live Blog link"], ["Convocation 2026", "convo raw", "Convocation recap"]]);
    ws["B2"].l = { Target: DOC("1ccccccccccccccccccccccccccc") };
    ws["C2"] = { t: "s", v: "Convocation recap", f: 'HYPERLINK("https://paruluniversity.ac.in/convocation","Convocation recap")' };
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Homepage");
    const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
    const grid = workbookGrid(buf, "PU Internal Content Tracker.xlsx");
    const t = parseTab(grid.tabs[0].title, grid.tabs[0].rows);
    const s = entrySummary(t.entries[0]);
    expect(s.raw_url).toContain("1ccccccccccccccccccccccccccc");
    expect(s.live_url).toBe("https://paruluniversity.ac.in/convocation");
  });
});

describe("copies of Google files", () => {
  it("finds the Drive file behind a link", () => {
    expect(driveFileOf("https://docs.google.com/document/d/1eyz8fpCwcbG-PSqjO9gb4alPrj-9cQ_dnTzoUPMRd8s/edit?tab=t.np89")).toEqual({ id: "1eyz8fpCwcbG-PSqjO9gb4alPrj-9cQ_dnTzoUPMRd8s", folder: false });
    expect(driveFileOf("https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/view")).toEqual({ id: "1AbCdEfGhIjKlMnOpQrStUvWxYz", folder: false });
    expect(driveFileOf("https://drive.google.com/open?id=1AbCdEfGhIjKlMnOpQrStUvWxYz")).toEqual({ id: "1AbCdEfGhIjKlMnOpQrStUvWxYz", folder: false });
    expect(driveFileOf("https://drive.google.com/drive/folders/1GqN7g5lhUXEJv-XlSEvZRN6avimUSyc0")?.folder).toBe(true);
    // A "published to the web" link has no file id in it.
    expect(driveFileOf("https://docs.google.com/document/d/e/2PACX-1vQabcdefghijklmnopqrstuvwxyz/pub")).toBeNull();
    expect(driveFileOf("https://medium.com/@a/b")).toBeNull();
  });

  it("exports Google files as PDF and text, and downloads other files", () => {
    expect(exportPlan("application/vnd.google-apps.document")).toEqual({ pdf: "application/pdf", text: "text/plain", download: false });
    expect(exportPlan("application/pdf")).toEqual({ pdf: null, text: null, download: true });
    expect(exportPlan("application/vnd.google-apps.form")).toEqual({ pdf: null, text: null, download: false });
  });
});
