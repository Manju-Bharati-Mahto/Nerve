# Connected AI applications (MCP) — Nerve Media Ops

Media Ops people can connect an AI assistant — Claude, ChatGPT, Claude Code — to their own Nerve account and ask it about their work or have it make changes for them. The assistant acts **as that person**: it sees and can do exactly what they can in Nerve, never more, and every change is recorded in their name.

This covers **Media Ops only**, including the Creator Network and SMC. Branding, Design, BrandOps, Outreach, the Knowledge Hub, settings and user administration are not reachable through a connection, by anyone.

- [Connecting an application](#connecting-an-application)
- [What an Admin controls](#what-an-admin-controls)
- [What a connection can and cannot do](#what-a-connection-can-and-cannot-do)
- [How a change is made](#how-a-change-is-made)
- [Setting it up on a server](#setting-it-up-on-a-server)
- [Running it locally](#running-it-locally)
- [Operating it](#operating-it)
- [How it is built](#how-it-is-built)
- [Tests](#tests)
- [Not built](#not-built)

## Connecting an application

The address to give the application is the MCP endpoint: `https://<your Nerve address>/mcp`. It is also shown, with a copy button, on the **Connected apps** page at `https://<your Nerve address>/api/oauth/apps`.

| Application | Where to add it |
|---|---|
| Claude (web, desktop, mobile) | Settings → Connectors → Add custom connector → paste the address |
| ChatGPT | Settings → Connectors (developer mode) → add a connector with the address, authentication "OAuth" |
| Claude Code | `claude mcp add --transport http nerve https://<your Nerve address>/mcp`, then `/mcp` inside Claude Code to sign in |

The application then opens Nerve in a browser. The person signs in with their Nerve email and password **on Nerve's own page**, sees which application is asking and what for, and allows or cancels. The application never sees the password.

The consent screen offers three permissions. Reading is always included; the other two can be unticked:

| Permission | What it lets the application do |
|---|---|
| Read your Media Ops work | Search and open projects, deliverables, your day, equipment, leave, requests, Creator Network, SMC |
| Create and update work for you | Create projects and deliverables, assign work, log tasks, request leave, book equipment |
| Record your decisions | Approve or send back work, decide leave, dispatch, change a project's or a request's status, check equipment in and out |

**The first time any application is connected, a Media Ops Admin must approve it.** If the person connecting is an Admin, the sign-in flow offers "Approve and continue". Otherwise it says the application is waiting for approval; an Admin opens Connected apps and approves it. Approval is once per application (by the address it sends people back to), not once per person.

## What an Admin controls

All on the Connected apps page (`/api/oauth/apps`), Admin section:

| Control | Effect |
|---|---|
| Connected apps for Media Ops: on / off | Off stops every connected application for everyone at once |
| Approve an application | Lets every Media Ops person connect it to their own account |
| Remove an approved return address | That application stops working for everyone on their next request |
| Revoke a person's connection | Ends one person's connection to one application |
| Allow "Archive a project" | Off by default. Archiving through an application is refused until this is on |
| Allow "Remove someone from a project's crew" | Off by default, same as above |
| Recent activity | Which tool was called, by whom, through which application, and how it ended |

Every person can see and disconnect their own connections on the same page.

What approving means, exactly. An application is approved by the address it sends people back to after sign-in, because that is the one thing about it Nerve can verify (its name is whatever it says it is):

- A web address such as `https://claude.ai/api/mcp/auth_callback` approves that service. Sign-in codes are only ever sent to that address.
- An address on the person's own computer, shown as `loopback:/callback`, approves **any desktop application using that path** on a person's own machine — Claude Code, for example. Each person still signs in and consents themselves, and the consent screen says the application is "on this computer".

A connection also ends by itself when the person is removed from Nerve, when their password changes, or when they are moved out of Media Ops.

## What a connection can and cannot do

Each person is offered only the tools Nerve would let them use. An employee is not offered review or leave-decision tools; the Coordinator is not offered assignment or review tools; and so on. The rules are Nerve's existing ones, enforced by the same code that enforces them in the browser.

| Area | Read | Create and update | Decide |
|---|---|---|---|
| Projects | search, open, history, dashboard | create, edit, add crew, add deliverable, assign work, schedule a shoot | change status, remove crew (Admin switch) |
| Deliverables | search, open, what is waiting for me | edit, schedule, set owner, submit a version, mark delivered | review a version, sign off delivered work |
| Daily report | my report, a report I have to review | log a task, remove a task, submit | approve, return or flag a report |
| Leave | my requests | request, cancel | approve or reject |
| People and teams | directory (no contact details), teams, workload | — | — |
| Equipment | search, availability, bookings, dashboard | book, cancel a booking | check out, return, report damage |
| Requests and dispatch | search requests, open a request, dispatch queue | create, edit, clarify | change a request's status, convert to a project, record a dispatch, archive |
| SMC | my coverage, overview, assignments, performance, members (no contact details) | create an assignment, accept / start / submit my own | review, reassign, cancel |
| Creator Network | the assistant's existing 18 read tools; submissions awaiting review | — | review a submission |

Who holds what follows Nerve, role by role. Two that are easy to assume wrong: requests and dispatch are the Operations Coordinator's and an Admin's only; and in the Creator Network a Team Lead can read their own teams' review queue but only a Creator Admin or a Nerve Admin passes a verdict, so a Team Lead is not offered `review_creator_submission`.

Never available through a connection, to anyone:

- Other departments (Branding, Design, BrandOps, Outreach, Knowledge Hub).
- Settings, module access, roles, duties, crew and team administration, the audit log.
- Deleting a project; any bulk action; any file upload or export.
- Creator Network points, payouts, rates and cycles (read-only, permanently).
- Sending email. `record_dispatch` records who a deliverable was sent to; it does not send it.
- Anyone's email address, phone number or password, in any result. This holds for the token itself and not only for the tools: Nerve drops those fields from every answer it gives a connected application (see [How it is built](#how-it-is-built)).
- Setting the points a Creator Network approval awards, using an equipment kiosk session, or naming an individual as lead when converting a request. The routes behind those tools accept such fields from a browser; from a connected application they are refused.

## How a change is made

No tool changes anything on its first call.

1. The assistant calls the tool. Nerve changes nothing and answers with a **proposal** — in plain words, with names rather than ids, exactly what would happen — and a confirmation token good for ten minutes.
2. The assistant shows the proposal to the person and asks.
3. Only if they agree does the assistant call the same tool again with the same arguments and the token. The change is then made, once.

The token is tied to that person, that application, that tool and those exact arguments. If any of them differ, or the thing being changed has itself changed in the meantime (a deliverable changed hands, a newer version was submitted, a project moved status), the change is refused and has to be proposed again. Sending the same confirmation twice makes the change once.

One thing to know: the token proves the second call matches the first. It cannot prove a human read the proposal. That is the job of the application's own "allow this tool?" prompt, which every changing tool is marked to trigger. If a person sets their application to always allow a Nerve tool, they are trusting the assistant to ask them first.

Text that people type into Nerve (descriptions, notes, comments, and requests submitted from outside the university) is returned to the assistant marked as untrusted, and the assistant is instructed to report it, not act on it. Even if it did act on it, it could not reach beyond what the signed-in person can do.

## Setting it up on a server

Three things: a secret, a second container, and three nginx routes.

**1. Environment** — add to the shared env file (`/srv/nerve/shared/env/.env`):

```bash
# required to turn the feature on; at least 32 characters; not the same as SESSION_SECRET
MCP_SIGNING_SECRET=$(openssl rand -base64 48)
```

`APP_BASE_URL` must already be the public **https** address of Nerve. `OAUTH_ISSUER` and `MCP_PUBLIC_URL` follow it and only need setting if the public addresses differ; if set, `MCP_PUBLIC_URL` must be identical for the API and the gateway.

**2. Deploy** — `deploy/scripts/deploy.sh` does the rest when it finds `MCP_SIGNING_SECRET` in the env file: it starts the `mcp` container (`docker compose --profile mcp up -d --build mcp`) and runs `deploy/scripts/add-mcp-routes.sh`, which adds the three nginx routes to the live vhost, validates, and rolls back if nginx rejects the result.

By hand:

```bash
docker compose --env-file /srv/nerve/shared/env/.env --profile mcp up -d --build mcp
sudo bash /srv/nerve/app/deploy/scripts/add-mcp-routes.sh
```

**3. Check**

```bash
curl -s https://<nerve>/.well-known/oauth-authorization-server | head -c 200   # JSON with "authorization_endpoint"
curl -s https://<nerve>/.well-known/oauth-protected-resource/mcp               # JSON with "authorization_servers"
curl -s -o /dev/null -w '%{http_code}\n' -X POST https://<nerve>/mcp           # 401
```

Then connect an application as an Admin and approve it.

The database tables are created by the API on its next start (`bootstrapMcpDatabase`, after the Media Ops bootstrap). Nothing existing is altered except two nullable columns added to `mo_audit_logs` (`via`, `client_id`).

To turn the feature off again: switch it off on the Connected apps page (immediate), or stop the `mcp` container.

## Running it locally

```bash
# .env.local
MCP_SIGNING_SECRET=any-local-value-at-least-32-characters-long

npm run dev:native     # or dev:local — starts the API, Vite and, because the secret is set, the gateway
```

Or one process at a time (each needs the variables from `.env.local` in its environment: `set -a; source .env.local; set +a`):

```bash
npm run dev:server     # API on :3001
npm run dev:mcp        # gateway on :3002
npm run dev            # Vite on :8080, which proxies /mcp and the two /.well-known paths
```

The MCP address is then `http://127.0.0.1:8080/mcp`:

```bash
claude mcp add --transport http nerve-local http://127.0.0.1:8080/mcp
```

`npm run dev:mcp` needs `APP_BASE_URL` (or `MCP_PUBLIC_URL` and `OAUTH_ISSUER`) and `MCP_SIGNING_SECRET` in its environment; it prints what is missing and exits if they are not.

## Operating it

| Question | Where to look |
|---|---|
| Who has connected what? | Connected apps → Admin → everyone's connections |
| What did an application do for someone? | Media Ops audit log filtered by channel: `GET /api/v1/media/audit?via=mcp` (optionally `&client_id=…`). The actor is always the person |
| Which tools are being called? | Connected apps → Admin → recent activity (`mcp_tool_calls`). Tool, person, application, status, duration. Never arguments, results or prompts |
| An application is misbehaving | Revoke the connection, remove the application's approval, or switch everything off |
| "This application is sending requests too quickly" | Per person per application: 120 requests and 30 changes a minute by default (`MCP_RATE_PER_MINUTE`, `MCP_WRITES_PER_MINUTE`). The browser has a separate budget and is never affected |
| A client says the token is not for this server | `MCP_PUBLIC_URL` differs between the API and the gateway. The gateway logs both values |
| Gateway health | `GET http://127.0.0.1:3002/healthz`; `docker logs nerve-mcp` |

Tokens: access tokens last one hour, refresh tokens thirty days and rotate on every use. Only their hashes are stored. Expired rows are removed hourly.

## How it is built

```
Claude / ChatGPT / Claude Code
        │  MCP over HTTP, Authorization: Bearer <the person's token>
        ▼
nginx  /mcp  ──►  nerve-mcp  (server/mcp/, port 3002)
                    no database, no session secret, no provider keys
                    checks the token by asking Nerve; offers tools; runs the confirm step
                    │  HTTP to Nerve's API with the SAME token
                    ▼
nginx  /api/ ──►  nerve-api  (existing Express, port 3001)
                    bearer gate → allow-list → scope → the existing handlers, unchanged
                    ▼
                  PostgreSQL
```

| File | What it is |
|---|---|
| `server/mcp-db.ts` | Tables and logic: applications, approvals, consents, tokens, idempotency, call log, policy |
| `server/mcp-oauth-routes.ts` | The sign-in server (OAuth 2.1 + PKCE), consent screens, Connected apps page and its API |
| `server/mcp-access.ts` | The bearer gate: token → person → eligibility → allow-list → scope → switch → allowed fields → rate → idempotency → what is sent back |
| `server/mcp-allowlist.ts` | **The list of API routes a token may reach**, and what each may carry and return. Adding a line is a security decision |
| `server/mediaops-mcp-*.ts` | Scoped read endpoints (`/api/v1/media/mcp/…`) with visibility applied in SQL |
| `server/mcp/gateway.ts`, `app.ts`, `server.ts` | The gateway process, its HTTP surface, and the rules every tool runs under |
| `server/mcp/tools/*.ts` | The tools. If it is not here, a connected application cannot do it |
| `server/mcp/confirm.ts` | Confirmation tokens |
| `deploy/scripts/add-mcp-routes.sh` | Adds the nginx routes to the live vhost |

Three design rules worth keeping when extending it:

1. **A tool only wraps a route that is on the allow-list, and a route goes on the allow-list only after its handler has been read.** Several existing routes are looser than they look (see below) and were deliberately left off.
2. **The gateway decides nothing about permission.** It offers tools by capability as a convenience; the API endpoint is the authority, and its refusal is passed to the person word for word.

3. **The token is the boundary, not the gateway.** A token can be used against Nerve's API without going through a tool, so anything a tool is trusted not to do has to be refused by the API as well. Most routes need nothing extra. Where a browser route takes or returns more than an application should have, its line in the allow-list says so:

   | On a rule | Meaning | Used for |
   |---|---|---|
   | `bodyFields` | The only fields a token may send. Anything else answers 403 `mcp_field_not_allowed`; no Admin switch opens it | Creator review (no points), equipment check-out and check-in (no kiosk session), request conversion (no named lead) |
   | `scopesFor` | The permission needed depends on what is asked | Editing a request needs "create and update"; changing its status needs "record your decisions" |
   | `answer` | What a token gets back instead of the route's whole row | The three request write routes, whose rows hold the requester's contact details |

   Separately, every answer to a token has fields named for a contact detail, a network address or a credential removed (`email`, `phone`, `mobile`, `contact`, `…_ip`, `…_hash`, `password`, `pin`), whatever route produced it. The browser's answers are unchanged.

Routes deliberately not reachable, because their own checks are not strict enough for an assistant: `GET /state` and `GET /projects` (department-wide, filtered in the browser), `GET /lookups` and `/api/users` (carry emails), `POST /comments` (no check on what is commented on), `GET /deliverables/:id/assignees` and `/assignable` (no project visibility check).

## Tests

```bash
npm run test:db:migrate                      # once, to add the MCP tables to the test database
npx vitest run server/mcp server/mcp-allowlist.test.ts
```

| Suite | What it proves |
|---|---|
| `server/mcp-allowlist.test.ts` | How the allow-list matches; about 80 named routes that must stay outside it; what a request may carry, which permission it needs, and what a token is never sent back |
| `server/mcp/tools/catalog.test.ts` | Every tool is narrow, allow-listed, correctly scoped and confirmed |
| `server/mcp/oauth-access.integration.test.ts` | Sign-in, approval, tokens, rotation, revocation, scope, **every unlisted route refused with an Admin token**, idempotency, audit channel, rate budgets, both protocol versions |
| `server/mcp/tools-core.integration.test.ts` | Tools through a real MCP client: offering by role, scoping, no contact details, injection text contained, the confirm step, review and leave authority, behaviour when Nerve is down |
| `server/mcp/{equipment,requests,smc,creator}.integration.test.ts` | The same for each area |

The integration suites run the real API, the real gateway and the official MCP client against the test database; only the browser session is stood in for.

## Not built

These need a product decision first and are deliberately absent:

- **Sending email or notifications to arbitrary people.** Nerve has no business email path; adding one to an assistant without a recipient allow-list would be an exfiltration channel.
- **Delivery acknowledgement** (recording that a recipient confirmed receipt). Nerve has no model for it.
- **Other departments.**
- **A link to Connected apps inside the Media Ops screens.** The page exists at `/api/oauth/apps`; adding a button to the Media Ops profile page changes its markup and therefore the committed desktop baselines.
