# Environment Variables

## Shared Variables

Set these in `/srv/nerve/shared/env/.env` on the VPS.

| Variable | Required | Purpose | Example |
| --- | --- | --- | --- |
| `APP_BASE_URL` | Yes | Public URL used by the API and docs | `http://173.230.138.42` |
| `API_PORT` | Yes | Internal API port mapped to loopback | `3001` |
| `COOKIE_SECURE` | Yes | Use `false` on HTTP/IP, `true` after HTTPS | `false` |
| `SESSION_SECRET` | Yes | Session signing secret | long random string |
| `DATABASE_URL` | Yes | API connection string | `postgres://nerve_app:password@db:5432/nerve` |
| `POSTGRES_DB` | Yes | Database name for the db container | `nerve` |
| `POSTGRES_USER` | Yes | Database user | `nerve_app` |
| `POSTGRES_PASSWORD` | Yes | Database password | strong random password |
| `POSTGRES_DATA_DIR` | Yes | Host path for persistent PostgreSQL data | `/srv/nerve/data/postgres` |
| `SUPER_ADMIN_EMAIL` | Yes | Seeded super-admin login email | `super@parul.ac.in` |
| `SUPER_ADMIN_PASSWORD` | Yes | Seeded super-admin login password | strong temporary password |

## AI Provider Variables (optional)

The AI layer is **disabled unless configured**. With none of these set, the API
boots and every existing feature — including the current AI Assist page — behaves
exactly as before.

| Variable | Required | Purpose | Example |
| --- | --- | --- | --- |
| `AI_PROVIDER` | No | Adapter selecting the wire format. Defaults to `openai-compatible` | `openai-compatible` |
| `AI_BASE_URL` | No | API root of any OpenAI-compatible endpoint | `https://api.openai.com/v1` |
| `AI_API_KEY` | No | Provider credential. **Server-only** | `sk-...` |
| `AI_MODEL` | No | Model id as the provider names it | `gpt-4o-mini` |
| `AI_TIMEOUT_MS` | No | Request timeout, clamped to 1000–120000 | `30000` |
| `AI_MAX_OUTPUT_TOKENS` | No | Default output cap | `1024` |
| `AI_DAILY_REQUEST_LIMIT` | No | Per-user requests per Nerve calendar day | `50` |
| `AI_PRICING` | No | Per-model rates, JSON. Unset ⇒ cost is not estimated | see below |

### Production: OpenAI

```bash
AI_PROVIDER=openai
AI_BASE_URL=https://api.openai.com/v1
AI_MODEL=            # REQUIRED — set the exact model id; there is no default
AI_API_KEY=          # server-only secret, never VITE_-prefixed
```

`AI_MODEL` has no default deliberately. With it unset the layer reports itself
unconfigured and `/ai/ask` returns `AI_NOT_CONFIGURED`, rather than silently
choosing a model and its billing rate on someone's behalf.

Ask Nerve AI is **Admin-only**. Employees, Team Leads, SMC members and the
Operations Coordinator receive 403 from the endpoint regardless of the UI.

#### Cost estimation

No price is built in for any model. Supply rates from your own OpenAI billing
page and costs appear in `mo_ai_requests.estimated_cost`; leave it unset and the
column stays NULL:

```bash
AI_PRICING='{"<model-id>":{"inputPerMillion":0.00,"outputPerMillion":0.00,"currency":"USD"}}'
```

#### OpenAI data-handling notes

Deployment facts, not assurances — verify each against your organisation's own
OpenAI account settings and current terms before relying on it:

- This integration uses the **OpenAI API**, not consumer ChatGPT. OpenAI states
  that API business data is not used to train its models by default unless an
  organisation explicitly opts into data sharing. **Confirm the opt-in state on
  your own account.**
- **Do not assume zero data retention.** ZDR is a separate arrangement that must
  be granted to your organisation; absent it, assume standard API retention.
- **Do not assume India data residency.** Residency is a configured option where
  supported; verify it for your account and region.
- What Nerve sends is bounded by `server/ai/egress.ts`. Approved categories for
  this release are identity (name, designation, team, role), work (project,
  deliverable, deadline, priority, status), My Day and overdue-deliverable data.
  Credentials, tokens and personal contact details are stripped before egress
  and are never sent.
- Retention of Nerve's own AI telemetry (`mo_ai_requests`) is currently
  unbounded; a 13-month policy is recommended and not yet implemented.

All four of `AI_BASE_URL`, `AI_API_KEY` and `AI_MODEL` must be present together;
set only some and the layer stays off and reports which one is missing.

Because the provider is chosen by base URL, the same adapter serves OpenAI,
Azure-style deployments, Groq, Together, vLLM and Ollama:

```bash
AI_BASE_URL=https://api.groq.com/openai/v1     AI_MODEL=llama-3.1-8b-instant
AI_BASE_URL=http://127.0.0.1:11434/v1          AI_MODEL=llama3.1     # local Ollama
```

`AI_BASE_URL` must use `https` for any remote host. Plain `http` is accepted only
for a loopback address, so the key is never sent over the wire in plaintext.

Verify configuration as an Admin:

```
GET  /api/v1/media/ai/status           # never returns the key
POST /api/v1/media/ai/test-connection  # reachability + auth + model check
```

## Google Drive Variables (optional)

Two Media Ops workflows keep their media in Google Drive and talk to it from the
API with one set of credentials: the Outreach video workflow and casting
registration photos. With none of these set, both report themselves
unconfigured and everything else runs exactly as before. The casting form, in
particular, falls back to asking the applicant for a Drive link.

| Variable | Required | Purpose | Example |
| --- | --- | --- | --- |
| `GOOGLE_SA_CLIENT_EMAIL` | One auth shape | Service-account email. Needs a **Shared Drive**: a service account has no storage quota of its own | `nerve@project.iam.gserviceaccount.com` |
| `GOOGLE_SA_PRIVATE_KEY` | One auth shape | The key's PEM, with literal `\n` escapes | `-----BEGIN PRIVATE KEY-----\n...` |
| `GOOGLE_OAUTH_CLIENT_ID` | One auth shape | OAuth client acting as one Google account. Works with an ordinary My Drive folder | `1234-abc.apps.googleusercontent.com` |
| `GOOGLE_OAUTH_CLIENT_SECRET` | One auth shape | Its secret. **Server-only** | `GOCSPX-...` |
| `GOOGLE_OAUTH_REFRESH_TOKEN` | One auth shape | A refresh token for that account with the `https://www.googleapis.com/auth/drive` scope | `1//0g...` |
| `GOOGLE_DRIVE_ROOT_FOLDER_ID` | For Outreach video | The "Agency Video Workflow" folder id | `1AbC...` |
| `GOOGLE_DRIVE_CASTING_FOLDER_ID` | For casting photos | The folder applicants' photos go under, one sub-folder per request (`CR-00012/`) | `1XyZ...` |
| `DRIVE_LOCAL_ROOT` | Dev/test | A directory standing in for Drive. Ignored whenever real credentials are present | `/tmp/nerve-drive` |

### Setting up casting photo upload

The easy way is in the app. An **Admin** opens **Casting Management → Google
Drive**, and the dialog walks through it:

1. **Once, in [Google Cloud Console](https://console.cloud.google.com/apis/credentials)**
   (the dialog shows the exact redirect URI to paste): enable the **Google
   Drive API**; set the **OAuth consent screen** to user type **Internal**
   (the paruluniversity.ac.in Workspace — an *External* app left in Testing
   expires its tokens after seven days); create an **OAuth client ID** of type
   *Web application* with the authorised redirect URI
   `<APP_BASE_URL>/api/v1/media/casting-drive/callback`. Google accepts
   `http://` only for `localhost`, and never a bare IP address, so
   `APP_BASE_URL` must be an https domain in production.
2. Paste the client ID and secret into the dialog. They are stored encrypted
   (AES-256-GCM under a key derived from `SESSION_SECRET`). Alternatively set
   `GOOGLE_OAUTH_CLIENT_ID` / `GOOGLE_OAUTH_CLIENT_SECRET` in the environment
   and the dialog uses those.
3. Press **Sign in with Google and connect Drive**, sign in as the account
   whose Drive should hold the photos, and allow access. Nerve stores the
   refresh token (encrypted) and creates a **NERVE Casting Registrations**
   folder in that account's My Drive. Use a folder you already have by pasting
   its link, or create another one, from the same dialog.

From then on the public registration form shows **Upload photo**; each
submission creates `<folder>/CR-xxxxx/` with the photo inside, and Casting
Management and Casting Preview show the photo streamed from Drive. An
app connection takes precedence over the environment variables below.

#### Environment-only alternative

Without the dialog, set `GOOGLE_DRIVE_CASTING_FOLDER_ID` to a folder id plus
one credential shape. For the OAuth shape, obtain a refresh token with the
scope `https://www.googleapis.com/auth/drive` through
[developers.google.com/oauthplayground](https://developers.google.com/oauthplayground)
(gear icon → *Use your own OAuth credentials*) and set
`GOOGLE_OAUTH_REFRESH_TOKEN`. A **service account** (`GOOGLE_SA_CLIENT_EMAIL`
+ `GOOGLE_SA_PRIVATE_KEY`) also works, but the folder must then live in a
Shared Drive the service account has *Content manager* access to.

## Connected AI Applications (MCP) Variables (optional)

Lets Media Ops people connect Claude, ChatGPT or Claude Code to their own Nerve account. Media Ops only. Full guide: [docs/MCP.md](docs/MCP.md).

With `MCP_SIGNING_SECRET` unset the gateway is not started and nothing else in Nerve changes.

| Variable | Read by | Default | Meaning |
|---|---|---|---|
| `MCP_SIGNING_SECRET` | gateway | none (required to run it) | The gateway's own key for the confirmation step on every change. At least 32 characters. Must not equal `SESSION_SECRET`. Generate with `openssl rand -base64 48`. |
| `OAUTH_ISSUER` | API, gateway | `APP_BASE_URL` | The public origin people sign in to Nerve at (no path). |
| `MCP_PUBLIC_URL` | API, gateway | `APP_BASE_URL` + `/mcp` | The public address of the MCP endpoint. Tokens are issued for this address, so it must be identical for the API and the gateway. |
| `NERVE_API_BASE_URL` | gateway | `http://127.0.0.1:$API_PORT` | Where the gateway reaches the API. `http://api:3001` in Docker Compose (set there already). |
| `MCP_PORT`, `MCP_HOST` | gateway | `3002`, `127.0.0.1` | Where the gateway listens. nginx is its public face. |
| `MCP_RATE_PER_MINUTE` | API | `120` | Requests per minute, per person per connected application. Separate from the browser's budget. |
| `MCP_WRITES_PER_MINUTE` | API | `30` | Changes per minute, per person per connected application. |
| `MCP_REQUEST_TIMEOUT_MS` | gateway | `20000` | How long one call from the gateway to the API may take. |

The gateway is deliberately given no `DATABASE_URL`, `SESSION_SECRET`, SMTP, AI or Drive credential.

## Frontend Variables

Local development or build-time variables:

| Variable | Required | Purpose | Default |
| --- | --- | --- | --- |
| `VITE_API_BASE_URL` | Yes | Frontend API base URL | `/api` |

## Local Development

Copy `.env.local.example` to `.env.local` in the repo root for local feature work.

Recommended local values:

| Variable | Required | Purpose | Example |
| --- | --- | --- | --- |
| `APP_BASE_URL` | Yes | Browser URL used by the host API | `http://127.0.0.1:8080` |
| `API_PORT` | Yes | Host API port for `npm run dev:server` | `3001` |
| `DATABASE_URL` | Yes | Host connection string to the Docker PostgreSQL container | `postgres://nerve_app:password@127.0.0.1:5432/nerve` |
| `POSTGRES_DATA_DIR` | Yes | Local persistent PostgreSQL data path | `./.local/postgres-data` |
| `SUPER_ADMIN_EMAIL` | Yes | Seeded local super-admin login email | `super@parul.ac.in` |
| `SUPER_ADMIN_PASSWORD` | Yes | Seeded local super-admin login password | strong temporary password |

Local dev entrypoints — pick the one that matches your machine:

```bash
npm run dev:local     # PostgreSQL in Docker (the script starts and stops it)
npm run dev:native    # PostgreSQL already running natively (Homebrew, Postgres.app)
```

Both start the API on `API_PORT` and Vite on 8080, and stop both on Ctrl-C.
`dev:native` checks the things that actually go wrong first — database
reachable, ports free, engine present — and names the one that failed instead
of letting a process die three layers down.

With Homebrew PostgreSQL, `DATABASE_URL` points at your own server rather than
the container, and `POSTGRES_*` / `POSTGRES_DATA_DIR` are unused:

```bash
brew services start postgresql@17
createdb nerve      # once; Nerve creates its own tables on first boot
```

### Running a local AI model

The only adapter Nerve has speaks the OpenAI `/chat/completions` format, which
is also what Ollama, LM Studio and llama.cpp serve — so a model on your laptop
needs **no code change**, only these variables. `http://` is accepted here
because `127.0.0.1` is loopback; Nerve refuses plaintext to any remote host, so
an API key can never go over the wire in clear.

```bash
ollama serve
ollama pull llama3.1:8b        # supports tool calling — the assistant needs it
```

```dotenv
AI_PROVIDER=openai-compatible
AI_BASE_URL=http://127.0.0.1:11434/v1
AI_API_KEY=ollama-local        # Ollama ignores it; Nerve requires one to be set
AI_MODEL=llama3.1:8b
AI_DAILY_REQUEST_LIMIT=200     # local inference is free; the cap is just a guard
```

**Pick a model that supports tool calling.** The Creator assistant answers every
factual question by calling a tool; a model that cannot call one will either
refuse or make a number up. `llama3.1`, `llama3.2`, `qwen2.5`, `qwen3` and
`mistral-nemo` support tools in Ollama. Gemma does not.

A local model is slower and less reliable at following the structured-answer
format than a hosted one. That degrades gracefully: the orchestrator falls back
to plain prose and adds a warning rather than failing the request.

None of this is required. With no `AI_*` set, Nerve boots and runs identically —
the assistant reports "not configured", and every dashboard, brief and
automation still works, because none of them asks a model for a number.

### Demo data for the Creator Network

An empty Creator Network shows empty screens, which makes it impossible to see
how anything is maintained. This fills it with a small network that genuinely
happened:

```bash
npm run seed:creator           # create it
npm run seed:creator -- --clear   # remove it again
```

It refuses to run against anything but a loopback `DATABASE_URL`.

It does not insert rows. It mounts the real handlers and walks the real
lifecycle — roles opened, interest expressed, work assigned, submitted,
reviewed, points awarded by the approval path, a cycle closed, payouts priced
by the calculator, recognition decided by the evaluator. So the leaderboard
agrees with the ledger and every payout's gross equals points × rate, because
the same code produced both.

Sign in as `priya.desai@paruluniversity.ac.in` (Creator Admin). Every account
it creates shares the password `CreatorAdmin123!` — which is exactly why it is
local-only.

**Clear it before running the test suite.** Several Creator Network invariants
are network-wide singletons — one active cycle, non-overlapping payout rates —
and the demo legitimately occupies those slots. Measured on this machine: the
suite is 869/869 green with the demo cleared, and 19 tests across three files
fail with it present. Those failures are the guard rails working, not a
regression.

## Secret Handling

What changed
- Secrets are kept out of git and loaded from `/srv/nerve/shared/env/.env`
- `.env.example` documents the required keys without real secrets

How to verify
- `cat /srv/nerve/shared/env/.env`
- `docker compose --env-file /srv/nerve/shared/env/.env config`

Rollback steps
- Restore the previous `.env` from your password manager or server backup
- Re-run the deploy script
