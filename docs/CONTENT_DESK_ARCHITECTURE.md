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
| Settings | Desk managers | Google connection, tracker sheet, report hours, public lead link |

Public: `/lead/:token`, a no-login lead form for connections (rate-limited, honeypot).

## 8. API (`/api/content-desk/*`, session auth, content team only)

Leads (`GET/POST/PATCH/DELETE /leads`), assignments (`POST /leads/:id/assignments`,
`DELETE /assignments/:id`, `GET /clashes`), reports (`GET /reports`,
`PUT /reports/:id`, `POST /reports/:id/{submit,review,approve,send-back,release,send}`),
photos (`POST /reports/:id/photos`, `GET /photos/:id/raw`), series, notifications,
summary, stats, settings, Google connection (`/google/*`). Public:
`GET/POST /api/v1/public/content-leads/:token`.

## 9. Not in this release

- Reading WhatsApp automatically (needs WhatsApp Business API and group consent).
- Media Ops photographer booking from a lead (kept in Media Ops; link later).
- Sir's article status back from the sheet (the sheet stays the source for articles).
