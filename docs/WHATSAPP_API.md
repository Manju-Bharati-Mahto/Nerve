# Nerve WhatsApp forms: build guide for Digital Communication

The Media Crew wants to fill in one WhatsApp form when people are deputed, and have Nerve do the rest: create the project, assign the work, put it on each person's My Day, and have everyone told on WhatsApp.

Your team builds the bot and the forms. Nerve does the work behind them.

| Step | Who | What happens |
|---|---|---|
| 1 | Your bot | A Team Lead, Admin or the Coordinator opens a form. You ask Nerve for the dropdown lists. |
| 2 | Your bot | They submit. You send the answers to Nerve. |
| 3 | Nerve | Saves everything and answers with a sentence in `reply`. |
| 4 | Your bot | Sends `reply` back to the person who filled in the form. |
| 5 | Nerve | Asks you to send one personal message to each person who was given work. |
| 6 | Your bot | Sends it, and tells Nerve whether it was delivered. |

What we need from your team is listed at the end.

---

## Part 1. The forms

Four forms. *Label* is what people see, and every label fits WhatsApp's limit for its component. *Nerve name* is what you send us.

Every dropdown list comes from one call to Nerve, `GET /options`. Load the lists live each time a form opens: projects and people change every day. Each entry is already in WhatsApp's dropdown format (`id`, `title`, `description`). Send back the `id`.

### Form 1. New project

Open to Team Leads, Admins and the Coordinator.

**Screen 1: The event**

| Label | Component | Required | Nerve name | Notes |
|---|---|---|---|---|
| Project name | TextInput | Yes | `name` | 3 to 120 characters. Set `max-chars` to 120. |
| Project type | Dropdown | Yes | `project_type_id` | List: `project_types` |
| Start date | DatePicker | Yes | `start_date` | |
| End date | DatePicker | No | `end_date` | Left empty means a one-day event. |
| Start time | Dropdown | No | `start_time` | List: `times` (every half hour) |
| End time | Dropdown | No | `end_time` | List: `times` |
| Venue | TextInput | No | `venue` | Up to 160 characters. Set `max-chars` to 160. |

**Screen 2: The work**

| Label | Component | Required | Nerve name | Notes |
|---|---|---|---|---|
| Team | Dropdown | Coordinator only | `team_id` | List: `teams`. Show it when `sender.must_choose_team` is true. |
| Deliverable 1 | Dropdown | No | `work[0].deliverable_type_id` | List: `deliverable_types` |
| Person 1 | Dropdown | No | `work[0].person_id` | List: `people`. Hide it when `sender.can_assign_people` is false. |
| Deliverable 2, Person 2, and so on to 5 | Dropdown | No | `work[1]` to `work[4]` | Same lists. Nerve accepts up to 15 rows. |

A deliverable with no person is saved as "not assigned yet". A row left empty is ignored.

**Screen 3: Anything else**

| Label | Component | Required | Nerve name | Notes |
|---|---|---|---|---|
| Priority | RadioButtonsGroup | No | `priority` | List: `priorities`. Left empty means normal. |
| Notes | TextArea | No | `notes` | Up to 2,000 characters. |

### Form 2. Add work

For a project that already exists. Open to Team Leads and Admins.

| Label | Component | Required | Nerve name | Notes |
|---|---|---|---|---|
| Project | Dropdown | Yes | goes in the address | List: `projects` (the 100 latest open projects) |
| Deliverable | Dropdown | Yes | `deliverable_type_id` | List: `deliverable_types` |
| Person | Dropdown | Yes | `person_id` | List: `people` |
| Due date | DatePicker | No | `due_date` | Left empty means the project's last day. |
| Title | TextInput | No | `title` | Up to 160 characters. Left empty uses the deliverable's name. |

### Form 3. Reassign

Gives a person's work to somebody else. Open to Team Leads and Admins.

| Screen | Label | Component | Required | Nerve name | Notes |
|---|---|---|---|---|---|
| 1 | Project | Dropdown | Yes | used to load screen 2 | List: `projects` |
| 2 | Work | Dropdown | Yes | goes in the address | List: `deliverables`, from `GET /projects/{id}`. It shows who has it now. |
| 2 | Give it to | Dropdown | Yes | `person_id` | List: `people` |

### Form 4. Change dates

Open to Team Leads, Admins and the Coordinator. Ask people to fill in only what changes. At least one box is needed.

| Label | Component | Required | Nerve name | Notes |
|---|---|---|---|---|
| Project | Dropdown | Yes | goes in the address | List: `projects` |
| New start date | DatePicker | No | `start_date` | On its own, the event keeps its length. |
| New end date | DatePicker | No | `end_date` | |
| New start time | Dropdown | No | `start_time` | List: `times` |
| New end time | Dropdown | No | `end_time` | List: `times` |
| New venue | TextInput | No | `venue` | Up to 160 characters. |

### Who may open which form

Nerve decides by the sender's WhatsApp number and refuses anyone else, so nothing can go wrong here. `GET /options` tells you the sender's role, so the bot can offer only the forms that will work.

| `sender.role` | Forms to offer |
|---|---|
| `admin` | All four |
| `team_lead` | All four |
| `coordinator` | New project, Change dates |
| anyone else | None. Nerve answers `sender_not_allowed`. |

---

## Part 2. Message templates to get approved

Nerve starts these messages, so WhatsApp needs an approved template for each one. Please submit all five under the **Utility** category, in English, with exactly these names and this order of values. Nerve sends the values ready to use: never empty, never with a line break.

**`nerve_work_assigned`**: somebody has been given work

> Hi {{1}}, {{2}} has assigned you work on \*{{3}}\*.
> When: {{4}}
> Venue: {{5}}
> Your work: {{6}}
> Open Nerve to see it in My Day.

Sample: Ravi / Kiran Patel / Dance Night / 18 Dec 2026, 6:00 PM to 10:00 PM / Open Air Theatre / Photos (due 19 Dec 2026)

**`nerve_project_to_lead`**: the Coordinator has given a team a new project

> Hi {{1}}, {{2}} has given your team a new project: \*{{3}}\*.
> When: {{4}}
> Venue: {{5}}
> To deliver: {{6}}
> Open Nerve to assign it.

Sample: Kiran / Meera Shah / Dance Night / 18 Dec 2026 / Open Air Theatre / Photos; Aftermovie

**`nerve_work_moved`**: work was given to somebody else

> Hi {{1}}, {{2}} on \*{{3}}\* is now with {{4}}. You don't need to do it any more.

Sample: Ravi / Photos / Dance Night / Neha Rao

**`nerve_dates_changed`**: a project's dates, times or venue changed

> Hi {{1}}, {{2}} has changed \*{{3}}\*.
> When: {{4}}
> Venue: {{5}}
> Open Nerve to see it in My Day.

Sample: Ravi / Kiran Patel / Dance Night / 20 Dec 2026, 6:00 PM to 10:00 PM / Main Auditorium

**`nerve_test`**: a test from the Media Ops Admin

> Hi {{1}}, this is a test message from Nerve. WhatsApp is connected.

Sample: Ravi

A value with nothing to say arrives as `-`, for example the venue when none was given.

---

## Part 3. The API

### The basics

| | |
|---|---|
| Address | `https://nerve.paruluniversity.ac.in/api/v1/whatsapp` |
| Key | Header `X-Nerve-Key`, on every call. The Media Ops Admin gives it to you privately. |
| Format | JSON both ways, UTF-8 |
| Dates | `2026-12-18` |
| Times | `18:30` (24-hour) |
| Limit | 240 calls a minute |

Keep the key on your server. It must never reach a phone or a web page.

**The sender's number.** Every call about a person carries `sender_phone`, for example `919876543210`. Take it from WhatsApp itself (the `from` on their message). Never let people type it: Nerve records the work under that person's name.

**The submission id.** Every form carries `submission_id`, a value unique to that one submission: 8 to 200 characters, no spaces. The WhatsApp message id is ideal. If you did not get an answer, send the same form again with the same `submission_id`: Nerve acts on it once, however many times it arrives.

### Reading lists

**`GET /ping`** checks the key. Answers `{"ok": true, …}`.

**`GET /options?sender_phone=919876543210`** gives every dropdown list for that person.

```json
{
  "ok": true,
  "today": "2026-12-11",
  "sender": { "name": "Kiran Patel", "role": "team_lead", "must_choose_team": false, "can_assign_people": true },
  "project_types":     [{ "id": "3", "title": "Deputation" }],
  "deliverable_types": [{ "id": "1", "title": "Photos — Raw" }],
  "people":            [{ "id": "u-101", "title": "Ravi Mehta", "description": "Event Photography" }],
  "teams":             [{ "id": "2", "title": "Event Photography", "description": "Lead: Kiran Patel" }],
  "priorities":        [{ "id": "normal", "title": "Normal" }],
  "times":             [{ "id": "09:30", "title": "9:30 AM" }],
  "projects":          [{ "id": "142", "title": "Dance Night", "description": "MC-2627-142 · 18 Dec 2026" }]
}
```

**`GET /projects/{id}?sender_phone=919876543210`** gives one project and its open work, for the Reassign form.

```json
{
  "ok": true,
  "project": { "id": "142", "code": "MC-2627-142", "name": "Dance Night", "status": "planning",
               "start_date": "2026-12-18", "end_date": "2026-12-18", "start_time": "18:00", "end_time": "22:00",
               "venue": "Open Air Theatre", "when": "18 Dec 2026, 6:00 PM to 10:00 PM", "url": "https://…" },
  "deliverables": [{ "id": "901", "title": "Photos — Raw", "description": "With Ravi Mehta · due 18 Dec 2026" }]
}
```

### Sending forms

| Form | Call |
|---|---|
| New project | `POST /projects` |
| Add work | `POST /projects/{project id}/work` |
| Reassign | `POST /deliverables/{work id}/reassign` |
| Change dates | `POST /projects/{project id}/dates` |

Empty boxes can be left out, or sent as `""` or `null`. Ids can be sent as text or numbers.

**New project**

```
POST https://nerve.paruluniversity.ac.in/api/v1/whatsapp/projects
X-Nerve-Key: nwa_…
Content-Type: application/json
```

```json
{
  "submission_id": "wamid.HBgMOTE5ODc2NTQzMjEw",
  "sender_phone": "919876543210",
  "name": "Dance Night",
  "project_type_id": "3",
  "start_date": "2026-12-18",
  "start_time": "18:00",
  "end_time": "22:00",
  "venue": "Open Air Theatre",
  "priority": "high",
  "notes": "Two cameras at the stage.",
  "work": [
    { "deliverable_type_id": "1", "person_id": "u-101" },
    { "deliverable_type_id": "3", "person_id": "u-102", "due_date": "2026-12-20" }
  ]
}
```

**Add work**

```json
{ "submission_id": "wamid.…", "sender_phone": "919876543210",
  "deliverable_type_id": "1", "person_id": "u-101", "due_date": "2026-12-20" }
```

**Reassign**

```json
{ "submission_id": "wamid.…", "sender_phone": "919876543210", "person_id": "u-103" }
```

**Change dates**

```json
{ "submission_id": "wamid.…", "sender_phone": "919876543210", "start_date": "2026-12-20", "venue": "Main Auditorium" }
```

### What Nerve answers

**When it worked** (status 200 or 201):

```json
{
  "ok": true,
  "form_id": 57,
  "kind": "new_project",
  "reply": "Project created in Nerve: *Dance Night* (MC-2627-142)\nWhen: 18 Dec 2026, 6:00 PM to 10:00 PM\n…",
  "project": { "id": "142", "code": "MC-2627-142", "name": "Dance Night", "when": "…", "venue": "…", "url": "https://…" },
  "told": [{ "name": "Ravi Mehta", "queued": true, "reason": null }]
}
```

**When it did not:**

```json
{
  "ok": false,
  "form_id": 58,
  "code": "invalid_form",
  "message": "Choose the project type.",
  "errors": [{ "field": "project_type_id", "message": "Choose the project type." }],
  "reply": "Nothing was changed in Nerve.\nChoose the project type."
}
```

**Either way, send `reply` to the person as an ordinary message.** It is written for them, and they have just messaged you, so it needs no template.

| Status | `code` | What it means | What to do |
|---|---|---|---|
| 400 | `invalid_form` | Something is missing or wrong. `errors` says which boxes. | Show `reply`. They can fix it and send again. |
| 401 | `bad_key` | The key is missing or old. | Ask the Media Ops Admin for the current key. |
| 403 | `sender_unknown` | That number is not in Nerve. | Show `reply`. |
| 403 | `sender_ambiguous` | That number is on two accounts. | Show `reply`. |
| 403 | `sender_not_allowed` | That person may not use the forms. | Show `reply`. |
| 404 | `not_found` | The project or work is gone. | Show `reply`. |
| 409 | `project_closed` | The project is finished or cancelled. | Show `reply`. |
| 409 | `in_progress` | The same form is being handled right now. | Wait a few seconds and send it again. |
| 409 | `check_nerve` | The form stopped half-way. | Show `reply`. Do not send it again. |
| 422 | `submission_reused` | That `submission_id` was used for a different form. | A fault in the bot: use a new id for each form. |
| 4xx | `refused_by_nerve` | A Nerve rule said no, such as a duplicate project. `message` says which. | Show `reply`. |
| 429 | `too_fast` | Too many calls. | Wait a minute and send it again. |
| 500 | `failed` | Nerve had a problem. | Show `reply`. Do not send it again. |
| 503 | `switched_off` | The Media Ops Admin has switched WhatsApp off. | Show `reply`. |

If there is **no answer at all** (a timeout or a dropped connection), send the same form again with the same `submission_id`.

---

## Part 4. Messages from Nerve to your console

When somebody has to be told something, Nerve calls an address on your server. You choose it and give it to the Media Ops Admin. It must start with `https://`.

```
POST https://your-console.example/nerve
Content-Type: application/json
X-Nerve-Timestamp: 1797000000
X-Nerve-Signature: sha256=…
```

```json
{
  "message_id": "0f8c2f0e-6a1d-4a55-9a0e-6a1b1f3f2c11",
  "event": "work_assigned",
  "template": "nerve_work_assigned",
  "to": "919812345678",
  "to_name": "Ravi Mehta",
  "parameters": ["Ravi", "Kiran Patel", "Dance Night", "18 Dec 2026, 6:00 PM to 10:00 PM", "Open Air Theatre", "Photos — Raw (due 18 Dec 2026)"],
  "variables": { "name": "Ravi", "assigned_by": "Kiran Patel", "project": "Dance Night", "when": "…", "venue": "…", "work": "…" },
  "text": "Hi Ravi, Kiran Patel has assigned you work on *Dance Night*.\n…",
  "created_at": "2026-12-11T08:30:00.000Z"
}
```

Send the template named in `template` to the number in `to`. `parameters` holds the values for {{1}}, {{2}} and so on, in order.

**Check it came from Nerve.** The Media Ops Admin gives you a signing secret with the key. Refuse a call whose signature does not match, or whose timestamp is more than five minutes old.

```js
const crypto = require("crypto");

// raw = the request body exactly as received, before any JSON parsing
function isFromNerve(headers, raw, secret) {
  const ts = headers["x-nerve-timestamp"] || "";
  const given = Buffer.from(headers["x-nerve-signature"] || "");
  const want = Buffer.from("sha256=" + crypto.createHmac("sha256", secret).update(ts + "." + raw).digest("hex"));
  return Math.abs(Date.now() / 1000 - Number(ts)) < 300 && given.length === want.length && crypto.timingSafeEqual(given, want);
}
```

**Answer within 10 seconds.**

| Your answer | What Nerve does |
|---|---|
| Any 2xx | Marks it Sent. You may return `{"whatsapp_message_id": "wamid.…"}`. |
| 400, 410 or 422 | Marks it Failed and does not try again. |
| Anything else, or no answer | Tries again after 1, 5, 15 and 60 minutes. |

Because Nerve tries again, the same `message_id` can arrive twice. Send each `message_id` once.

**Tell Nerve what happened next**, as WhatsApp reports it:

```
POST https://nerve.paruluniversity.ac.in/api/v1/whatsapp/messages/{message_id}/status
X-Nerve-Key: nwa_…
```

```json
{ "status": "delivered" }
```

`status` is `sent`, `delivered`, `read` or `failed`. With `failed`, add the reason: `{"status": "failed", "error": "Not on WhatsApp"}`. The Media Ops Admin sees it in Nerve and can send the message again.

---

## What we need from your team

1. **The console's address**: where Nerve sends messages (Part 4).
2. **The five templates approved** by WhatsApp (Part 2).
3. **The four forms built** (Part 1).
4. **A way for the crew to opt in.** WhatsApp requires people to agree before a business messages them. The simplest is to ask all the crew to message the bot once.

The Media Ops Admin will give you the key and the signing secret privately, and add the crew's numbers in Nerve.

**Two limits to plan around.** The bot cannot post in the main crew group: WhatsApp allows a business at most 8 people in a group, so Nerve sends personal messages instead. And a radio or checkbox list holds at most 20 entries, so the people list must be a dropdown.

**To test:** call `GET /ping` with the key, then `GET /options` with a Team Lead's number. When both work, send one New project form. The Media Ops Admin will see it in Nerve under Admin, WhatsApp.

WhatsApp's own documentation: [form components and limits](https://developers.facebook.com/docs/whatsapp/flows/reference/components), [loading lists live](https://developers.facebook.com/docs/whatsapp/flows/guides/implementingyourflowendpoint), [sending templates](https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/send-messages), [groups](https://developers.facebook.com/documentation/business-messaging/whatsapp/groups.md).
