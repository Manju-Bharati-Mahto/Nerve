# Content Desk — coverage workflow for the Content team

How the Content team's coverage work (leads → who attends → report in 48 h →
review → photos → PU internal tracker) runs inside Nerve instead of on WhatsApp.

## 1. The workflow today, and what breaks

| Step | Today (WhatsApp) | Pain |
|---|---|---|
| Lead | "Content research watcher" group; personal connections (club heads, faculty) | Leads scroll away; no single list of what is coming |
| Assign | Lead / ma'am tag people in the group by time slot and interest | No view of who is already booked; two domains collide on one day (Law + NCIRR) |
| Report | Due 48 h after the session | Nobody sees the clock; deadlines slip silently |
| Prioritise | Lead / ma'am say in the group which report comes first | A person with two reports has to ask |
| Review | Lead or ma'am check facts, website-suitability, LinkedIn, remove what shouldn't be there | Corrections happen in chat; no record of what changed |
| Multi-day events | Reports held until all are in | Nobody can see how many are still missing |
| Photos | Collected from interviewees, put in the Drive photo folder | Folder hunting; reports go to the tracker without photos |
| Hand-off | Row in the PU internal tracker (Google Sheet) for sir to write the article | Manual copy-paste |

## 2. The pipeline in Nerve

```
 LEAD ──► PLANNED ──► COVERED
  │          │
  │          └─ assignments (who, which slot, role) ── due = session end + 48 h
  │
 REPORT:  draft ─► submitted ─► in review ─► approved ─► photos ─► sent to tracker
                       ▲            │
                       └── changes requested (with the reviewer's note)

 SERIES (multi-day event): its reports wait in "Waiting for the series" until
 every assigned person has submitted, then enter review together.
```

Every state change is written to an activity log, and every person who has to
act next is notified in Nerve (bell) and by email. Nothing has to be said on
WhatsApp for the work to move.

## 3. Who does what

| Nerve role (team `content`) | Desk role | Can |
|---|---|---|
| `super_admin`, `admin` (ma'am) | Desk manager | Everything, including settings and the Google connection |
| `sub_admin` (team lead) | Desk manager | Leads, assignments, priority, review, send to tracker |
| `user` (team members) | Reporter | Add leads, see their queue, write and submit reports, upload photos |
| Anyone outside Nerve (club heads, faculty) | Lead source | Submit a lead through the public lead link, no login |

Sir picks reports up from the Google Sheet tracker as today.

## 4. Data model (Postgres, `cd_` tables, created on boot)

| Table | Holds |
|---|---|
| `cd_series` | A multi-day event: name, domain, dates, `hold_reports` |
| `cd_leads` | Title, details, domain, venue, `starts_at`/`ends_at`, source (watcher group / connection / public link / self), source note, priority (1 top · 2 normal · 3 low), series, status (new / planned / covered / dropped) |
| `cd_assignments` | Lead × person, role (reporter / interviewer / photos), optional slot, `due_at`, status |
| `cd_reports` | One per assignment: headline, body, people met (name, designation, contact, LinkedIn), links, status, `submitted_body` (what the reporter sent) vs `body` (after review), reviewer, checklist, note, photo folder, tracker row, timestamps |
| `cd_photos` | Drive file per photo, credit, who uploaded |
| `cd_activity` | Who did what, when |
| `cd_notifications` | In-app notifications; `dedupe_key` so a reminder is sent once |
| `cd_google_connection` | The content team's own Google account (sealed refresh token), Drive folder, tracker sheet id + tab |
| `cd_report_files` | The reporter's uploaded PDF (BYTEA — never under the public `uploads/`) |
| `cd_member_roles` | Who is a blog reviewer / publisher (the Content Admin is both) |
| `cd_blogs` | Blogs written from an approved report: doc link, writer, reviewer, publisher, status (writing → in review → reviewed → published), live and Medium links |
| `cd_board_comments` | Comments pinned to a cell of the live board |
| `cd_documents` | A copy of the work at each hand-off — raw report (uploaded PDF, the report doc, the note), blog draft, reviewed blog, published blog, live/Medium links — tied to the history step (`activity_id`). Google files are exported as PDF + text |
| `cd_archive_imports` | Each import of the old tracker sheet: the uploaded file itself (or the sheet link), tabs, counts |
| `cd_archive` | Past work: one entry per topic of the old tracker (`entry_key` = tab + topic + occurrence, so a re-import updates), every filled cell with its link |
| `app_settings` | `content.report_hours` (48), `content.lead_link_token` |

## 5. Rules the system enforces

1. **Deadline.** `due_at = (slot end, else session end, else start + 2 h) + report_hours`.
   Reminders to the reporter at 24 h left, 6 h left, and when overdue; after
   24 h overdue the managers are told. A daily 9:00 IST digest goes to managers:
   due today, overdue, waiting for review.
2. **Clashes.** Assigning someone shows their other assignments that day and
   flags overlapping times or a second domain on the same day. The manager
   sets priority; the reporter's queue is numbered **Do first → later** by
   (priority, due time), so nobody has to ask which report comes first.
3. **Review.** A checklist must be ticked before approving: facts checked,
   suitable for the university website, LinkedIn attached (or not needed),
   nothing sensitive left in. Reviewer edits are kept beside the original.
   Sending back needs a note, and the reporter gets a fresh deadline
   (24 h).
4. **Series hold.** With `hold_reports` on, a series' reports wait until all
   its assignments are submitted; a manager can release them early.
5. **Photos before the tracker.** A report reaches the tracker only with at
   least one photo uploaded (or a manager marking "no photos needed").
6. **Accountability.** Per-person on-time rate, average hours to submit, and
   reports sent back, over the last 30/90 days.

## 6. Integrations

| With | How |
|---|---|
| **Google Drive** (photos) | The content team's own connection (not Outreach's or Casting's). One folder per report: `Content Desk / <YYYY-MM> / <date> <lead title> — <reporter>`. Photos upload through Nerve. |
| **Google Sheets** (PU internal tracker) | Same connection (scopes: Drive, Sheets). "Send to tracker" appends one row: Date · Title · Domain · Venue · Reporter(s) · Report · People / quotes · LinkedIn · Photos folder · Reviewed by · Nerve link. |
| **Nerve knowledge base** (`entries`) | Sending to the tracker also files the report as an entry (team content), so Browse, Ask AI and the newsletter include it. |
| **Email** | Existing `sendMail` (SMTP / TradAI). Reminders, assignments, send-backs. |
| **WhatsApp** | Not read by Nerve (no group API). Leads from the watcher group are pasted into **Paste from WhatsApp**, which pulls out the date, time and venue. |

## 7. Screens (`/content/desk/…`)

| Screen | For | Shows |
|---|---|---|
| Desk | Managers | Pipeline counts, today's sessions, overdue reports, clash warnings, the on-time board |
| Leads | Everyone (managers edit) | Upcoming / past leads, quick add, paste from WhatsApp, assign people |
| My work | Reporters | Numbered queue with countdowns; write / submit reports; photos |
| Review | Managers | Queue by priority and due time; series lane; checklist; approve / send back |
| Photos & tracker | Managers | Approved reports: photo status, send to tracker |
| Live board | Content Admin (+ leads with overview) | One row per lead / report / blog, stage, cell comments, topic history |
| Blogs | Content Admin, blog reviewers, publishers | Ready to write, in review, to publish, published; the copies kept at each hand-off |
| Past work | Content Admin, Content Leads | The imported PU Internal Content Tracker: search, filters by tab / writer / live, every link, copies of the linked docs; import (Content Admin) |
| Settings | Desk managers | Google connection, tracker sheet, report hours, public lead link, blog reviewers & publishers |

Public: `/lead/:token`, a no-login lead form for connections (rate-limited, honeypot). The
link Nerve hands out always points at the live site: `PUBLIC_APP_URL`, else `APP_BASE_URL`
when it is https, else `https://nerve.paruluniversity.ac.in` (`config.publicAppUrl`).

## 8. API (`/api/content-desk/*`, session auth, content team only)

Leads (`GET/POST/PATCH/DELETE /leads`), assignments (`POST /leads/:id/assignments`,
`DELETE /assignments/:id`, `GET /clashes`), reports (`GET /reports`,
`PUT /reports/:id`, `POST /reports/:id/{submit,review,approve,send-back,release,send}`),
photos (`POST /reports/:id/photos`, `GET /photos/:id/raw`), series, notifications,
summary, stats, settings, Google connection (`/google/*`). Public:
`GET/POST /api/v1/public/content-leads/:token`.

## 9. Records kept in Nerve

- **At every hand-off** (report submitted, blog sent for review, reviewed or passed,
  published) Nerve queues a copy of the document in `cd_documents`, inside the same
  transaction as the history step. Uploaded PDFs are copied at once; Google Docs / Sheets /
  Slides are exported (PDF + text) through the content team's Google connection, a moment
  after the hand-off and then on the shared 5-minute tick (`captureDocuments`, ≤ 40 a tick,
  backoff, 6 tries; a file the account cannot open is marked "not copied" with a retry).
  Other links are kept as links. Copies show in the topic history and on the blog.
- **Who sees copies:** managers all; a reporter their own report's; a blog reviewer the
  blogs they review; a publisher only reviewed and published versions.
- **Past work:** the Content Admin uploads the tracker (.xlsx/.csv) or has Nerve read it
  from Google Sheets (keeps smart-chip links an .xlsx can drop). Each tab finds its header
  row and column meanings (`archive-rules.ts`); a blank-topic row continues the topic above.
  Preview → choose tabs → import; optionally copies of every linked Google file. Undo
  removes the entries an import last wrote.

## 10. The people who tell us about events

1. **Send the form.** Leads → *Send the lead form* emails `/lead/:token`, or hands
   over a ready message for WhatsApp or SMS. The form needs no login.
2. **It becomes a lead.** Everyone who can assign is notified, and it sits under
   *Leads to assign* on the dashboard however far ahead it is. The contact gets
   an acknowledgement.
3. **They hear who is coming.** Three minutes after the last assignment the
   contact is emailed the team (names and roles, time, place, and the planner's
   address to reply to; never the internal note). They are emailed again if the
   team, time or place changes, and if nobody is coming after all. Nothing goes
   out once the event has started. *Send now* on the lead skips the wait.

`cd_leads.contact_told_key` holds what they were last told, so a save that
changes nothing relevant sends nothing; `contact_due_at` holds the wait, so a
restart does not lose it. See `contact.ts` and `contactNotice` in `rules.ts`.

## 11. Published blogs in Ask AI

Publishing a blog (or correcting its live link) queues it in `cd_rag_documents`.
Nerve opens the blog's doc from its link and uploads the doc's link and what is
in it to the RAG, with the title, date and live link. The links are repeated
through a long blog, because the RAG answers from pieces of a document. The
earlier version is deleted first, because the RAG keeps every chunk it is given.

A doc shared as "Anyone with the link" is fetched without signing in. A private
one is fetched through the content team's Google account, so it waits until that
account is connected and can open it. Google Docs, Word files, PDFs and text
files can be read. *Fetch the doc again* brings in later edits.
 It signs in with the publisher's own
Nerve session, as the Ask AI page does; only the session cookie is passed on and
the token stays in memory. The blog page shows whether it went in, with *Add to
Ask AI* to retry. See `rag.ts`.

The API reaches the RAG at `RAG_API_URL`, else `<APP_BASE_URL>/api/rag`. Without
an https address (local development) nothing is sent.

## 12. Not in this release

- Reading WhatsApp automatically (needs WhatsApp Business API and group consent).
- Media Ops photographer booking from a lead (kept in Media Ops; link later).
- Sir's article status back from the sheet (the sheet stays the source for articles).
