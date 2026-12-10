# LendLoop

> Borrow what you need. Lend what you don't.

A neighborhood tool-lending board. Neighbors list tools, request to borrow them for a date
range, approve or decline requests on their own tools, and mark loans returned. Loan events
and daily overdue reminders are handled by n8n over HMAC-signed webhooks.

**Stack:** Next.js 16 (App Router) · Clerk · Convex · n8n (Docker) · TypeScript · Tailwind CSS 4

- [Features](#features)
- [Local setup](#local-setup)
- [Environment variables](#environment-variables)
- [Architecture](#architecture)
- [n8n integration](#n8n-integration)
- [Security decisions](#security-decisions)
- [Data minimization](#data-minimization)
- [Tests](#tests)
- [What I would change for production](#what-i-would-change-for-production)

## Features

| Who | Can |
| --- | --- |
| Anyone | See the landing page and a read-only list of tools (name and category only, no owner details) |
| Signed-in user | List tools (name, category, condition, description); edit or delete **own** listings; browse all tools with availability, filter by category; request a tool for a date range; cancel own pending requests; approve / decline requests on **own** tools; mark own lent tools returned |
| Admin | Everything above, plus remove any listing, view all loans, mark a lender as **Trusted Lender**, see failed automations |

Views: **All tools** (`/tools`), **My listings** (`/listings`), **My requests** (`/requests`),
**Incoming requests** (`/incoming`), **Admin** (`/admin`). Every loan card shows its recent
automation activity, for example "Borrower notified of approval · 3 minutes ago" or
"Reminder sent · 2 days ago".

Booking rules enforced on the server: start date not in the past, at most 30 days per loan and
180 days ahead, no overlap with an approved loan, no duplicate pending request by the same
borrower. Approving a request auto-declines other pending requests that overlap it.

## Local setup

Prerequisites: Node.js 20+, Docker (for n8n), a free [Clerk](https://clerk.com) account.
Convex can run fully locally without an account, or on a free Convex cloud deployment.

### 1. Install

```bash
npm install
cp .env.example .env.local
```

### 2. Clerk

1. Create an application in the Clerk dashboard.
2. Copy the **Publishable key** and **Secret key** into `.env.local`.
3. Open **Integrations → Convex** (or *Configure → JWT templates → New → Convex*) and activate
   it. This creates a JWT template named `convex`. Copy the **Frontend API URL**
   (`https://<something>.clerk.accounts.dev`); it is the `CLERK_JWT_ISSUER_DOMAIN` below.
4. Make sure the `convex` JWT template's claims include the user's first name and email, which
   LendLoop stores as the display name and notification address:
   `"given_name": "{{user.first_name}}", "email": "{{user.primary_email_address}}"`.

### 3. Convex

```bash
npx convex dev
```

Choose a cloud deployment (log in) or a local deployment without an account. The CLI writes
`CONVEX_DEPLOYMENT` and `NEXT_PUBLIC_CONVEX_URL` to `.env.local` and keeps running, pushing
functions on every change. In a second terminal set the deployment's environment:

```bash
npx convex env set CLERK_JWT_ISSUER_DOMAIN https://<your-app>.clerk.accounts.dev
```

> **Which Convex for n8n?** The *local* Convex backend runs on your machine, so it can call n8n
> at `http://localhost:5678`. A *cloud* deployment cannot reach your localhost; expose n8n with a
> tunnel (for example `cloudflared tunnel --url http://localhost:5678`) and use that URL for
> `N8N_REQUEST_WEBHOOK_URL`. n8n → Convex works either way.

### 4. Run the app

```bash
npm run dev
```

Open http://localhost:3000, sign in, and list a tool. Without n8n configured the app is fully
usable; notifications show as "skipped (automation not configured)".

To make yourself an admin (roles are deliberately not changeable from the client):

```bash
npx convex run users:setRole '{"email":"you@example.com","role":"admin"}'
```

### 5. n8n

```bash
cd n8n
cp .env.example .env        # fill in the secrets, see comments in the file
docker compose up -d
node setup.mjs              # imports 2 encrypted credentials + 3 workflows
```

Then open http://localhost:5678, create the n8n owner account, and **activate**
*LendLoop – Request notification* and *LendLoop – Overdue reminders*. The error handler is
linked from both workflows' settings (Settings → Error workflow) and does not need activating.

Point Convex at n8n, using the same secrets as `n8n/.env`:

```bash
npx convex env set N8N_REQUEST_WEBHOOK_URL http://localhost:5678/webhook/lendloop-loan-events
npx convex env set CONVEX_TO_N8N_HMAC_SECRET <value from n8n/.env>
npx convex env set N8N_TO_CONVEX_HMAC_SECRET <value from n8n/.env>
```

To try the reminder flow without waiting a day: create and approve a loan, backdate it with
the internal helper below (copy the loan id from the dashboard's Data → loans), then click
**Execute workflow** on *Overdue reminders* (it has a manual trigger next to the schedule).

```bash
npx convex run devtools:backdateLoan '{"loanId":"<loan id>","daysOverdue":2}'
```

Run it twice: the second run finds nothing, because today's reminder is already recorded. Set
`simulateReminderFailure: true` in that workflow's **Config** node to see the failure path: the loan shows "Overdue reminder – failed", the run is marked failed, and the
error workflow records it in the admin view.

## Environment variables

| Variable | Where | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_CONVEX_URL` | `.env.local` | Convex client URL (written by `npx convex dev`) |
| `CONVEX_DEPLOYMENT` | `.env.local` | Deployment the Convex CLI targets |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | `.env.local` | Clerk frontend key |
| `CLERK_SECRET_KEY` | `.env.local` | Clerk server key (used by `proxy.ts`) |
| `CLERK_JWT_ISSUER_DOMAIN` | Convex env | Clerk Frontend API URL; Convex validates Clerk JWTs against it |
| `N8N_REQUEST_WEBHOOK_URL` | Convex env | n8n webhook for loan events (optional) |
| `CONVEX_TO_N8N_HMAC_SECRET` | Convex env + `n8n/.env` | Convex signs loan events, n8n verifies |
| `N8N_TO_CONVEX_HMAC_SECRET` | Convex env + `n8n/.env` | n8n signs calls to Convex, Convex verifies |
| `LENDLOOP_CONVEX_SITE_URL` | `n8n/.env` | Convex HTTP actions URL (`…convex.site`, or `http://host.docker.internal:3211` for local Convex); `setup.mjs` writes it into the workflows' Config nodes |
| `N8N_ENCRYPTION_KEY` | `n8n/.env` | Encrypts n8n's stored credentials |

The two HMAC secrets in `n8n/.env` are only read by `n8n/setup.mjs`, which pipes them into
`n8n import:credentials`. Inside n8n they exist only as encrypted **Crypto** credentials used by
the signing nodes; they are not in the container's environment, and `$env` access from
workflows stays blocked (`N8N_BLOCK_ENV_ACCESS_IN_NODE=true`).

Convex variables are declared in `convex/convex.config.ts`, so a deploy fails early if
`CLERK_JWT_ISSUER_DOMAIN` is missing. No secret is committed: `.env*` files are git-ignored
except the two `.env.example` templates, and the exported workflows reference credentials by id
only.

## Architecture

```
               Clerk (sign-in, JWT "convex")
                 │
 Browser ── Next.js App Router ──(Convex client, Clerk JWT)──► Convex
   │          proxy.ts: redirect signed-out users             ├─ queries / mutations (RBAC in every function)
   │                                                          ├─ automationEvents (outbox + activity log)
   │                                                          ├─ scheduler ─► deliverNotification (action)
   │                                                          │                  │ POST, HMAC-signed
   │                                                          │                  ▼
   │                                                          │          n8n: Request notification
   │                                                          │
   │                                                          └─ HTTP actions /n8n/* ◄── n8n: Overdue reminders (daily)
   │                                                                     ▲             ◄── n8n: Error handler
   └──────────────────────────── live updates (useQuery) ◄──────────────┘
```

```
app/                 Next.js routes: public landing page, (app)/ signed-in views
components/          UI: AppShell (nav, user bootstrap), LoanCard, Activity, primitives
lib/                 formatting and a small mutation-state hook
proxy.ts             Clerk route guard (UX only, not the security boundary)
convex/
  schema.ts          users, tools, loans, automationEvents
  lib/auth.ts        getViewer / requireViewer / requireAdmin, typed ConvexError codes
  lib/hmac.ts        signing scheme shared by both directions (Web Crypto)
  tools.ts loans.ts users.ts   public API, each function checks identity and ownership
  automation.ts      outbox, delivery with retries, n8n-facing internal functions
  http.ts            signed HTTP endpoints for n8n
  *.test.ts          convex-test suites
n8n/
  docker-compose.yml, .env.example
  setup.mjs          imports credentials (encrypted by n8n) and workflows
  workflows/*.json   exported workflows (no secrets, credentials referenced by id)
```

**Data model.** `users` (Clerk subject, display name, email, role, trustedLender), `tools`
(owner, fields, soft-delete marker), `loans` (tool, owner, borrower, ISO dates, status
`pending → approved → returned` or `declined` / `cancelled`), `automationEvents` (one row per
notification, reminder or workflow error, keyed by a unique `idempotencyKey`).

**Why the frontend is client-rendered.** All data comes from Convex reactive queries, so every
view updates live when a neighbor approves a request or n8n writes back a reminder. Server
components are used for the shell and the public page.

## n8n integration

### Workflows (`n8n/workflows/`)

1. **LendLoop – Request notification** — Webhook → verify timestamp and HMAC → drop duplicates
   → send (mock: logged to the execution and stdout) → remember event id → respond 200.
   Invalid signatures get a 401 and the payload is discarded.
2. **LendLoop – Overdue reminders** — daily at 09:00 (Europe/Warsaw) or manual → signed
   `POST /n8n/overdue-loans` → one item per loan → send reminder (mock) → signed
   `POST /n8n/reminder-status` per loan → fail the run if any reminder failed.
3. **LendLoop – Error handler** — Error Trigger → log → signed `POST /n8n/workflow-error`, which
   records the failure in Convex so it appears in the admin view (and on the loan when known).

### Signing (both directions)

```
X-LendLoop-Timestamp: <unix seconds>
X-LendLoop-Signature: v1=<hex HMAC-SHA256(secret, "<timestamp>.<raw body>")>
```

- Separate secret per direction, so a leaked key only lets an attacker forge traffic one way.
- Receivers reject timestamps more than 5 minutes off (replay window) and compare signatures in
  constant time.
- Every n8n → Convex body carries an `action` (`overdue.list`, `reminder.status`,
  `workflow.error`) that must match the endpoint, so a captured request cannot be replayed
  against a different endpoint. Bodies over 16 KB are rejected.
- Convex → n8n also sends `X-LendLoop-Event-Id`, which must match `eventId` in the signed body.
- n8n verifies against `JSON.stringify` of the parsed body. Convex sends exactly
  `JSON.stringify(payload)` and the payload has only string values and non-numeric keys, so
  the round trip is byte-identical. (A raw-body check would be more general; see production
  notes.)

### Reliability and idempotency

- **Outbox in the same transaction.** A mutation that changes a loan inserts its
  `automationEvents` row and schedules delivery atomically, so an event is never lost if the
  process dies, and never sent for a change that rolled back.
- **Retries with backoff.** Delivery runs in a Convex action with a 10 s timeout. On a non-2xx
  or network error it is retried after 30 s, 2 min, 8 min and 32 min (5 attempts), then marked
  `failed` and logged. The loan card shows `queued` / `retrying (attempt n)` / `failed`.
- **Idempotent on both sides.** Each loan event has the key `notify:<loanId>:<eventType>` and
  is enqueued once. n8n keeps the last 1000 delivered event ids in workflow static data and
  acknowledges redeliveries without notifying twice. Reminder write-backs are keyed
  `overdue:<loanId>:<YYYY-MM-DD>`: a retried write-back returns `duplicate: true` instead of
  inserting, the key must belong to the given loan, and loans already reminded today are left
  out of the next fetch. Workflow errors are keyed by execution id.
- **Retries in n8n.** HTTP nodes retry 3× with 5 s waits; the send nodes retry too.
- **Nothing fails silently.** Failed deliveries, failed reminders and workflow errors all land
  in `automationEvents`, appear in **Admin → Failed automations** and on the affected loan,
  and are logged in Convex and in n8n's execution list and container logs.

## Security decisions

- **Authorization lives in Convex.** Every public query and mutation resolves the caller from
  the Clerk JWT (`requireViewer` / `requireAdmin`) and checks ownership on the loaded document
  (owner for edit/approve/return, borrower for cancel). The UI hides buttons, and `proxy.ts`
  redirects signed-out users, but neither is relied on. `convex/rbac.test.ts` calls the
  functions directly as other users to prove it.
- **Roles are server-side data.** `role` lives in the Convex `users` table, defaults to `user`,
  and can only be changed with an internal mutation from the CLI or dashboard. No client code
  path can grant admin. Trusted Lender is an admin-only mutation.
- **n8n endpoints are internal functions behind a signature check.** HTTP actions only call
  `internal.*` functions, which clients cannot reach. A missing secret returns 503 instead of
  accepting unsigned traffic.
- **Input validation on the server.** Convex validators for every argument, length limits,
  ISO date parsing, date-range rules; enums for category, condition and status.
- **Soft delete** keeps loan history consistent and auditable when listings are removed.
- **Errors.** User-facing errors are typed `ConvexError`s with a code and message. Delivery
  error details (status codes, network errors) are only returned to admins.
- **Headers.** `X-Frame-Options: DENY`, `nosniff`, strict referrer policy, restrictive
  permissions policy, no `X-Powered-By`.
- **Secrets.** Only in `.env.local`, Convex environment variables and n8n's encrypted
  credential store. Exported workflows reference credentials by id; workflow expressions cannot
  read environment variables. n8n binds to `127.0.0.1` only.

## Data minimization

- **Stored:** Clerk subject id, first name only, email (needed to address notifications), role,
  Trusted Lender flag. No phone, address or profile photo.
- **Public page:** tool name and category only. The query returns no ids and no owner fields.
- **Signed-in views:** neighbors see each other's first name and Trusted Lender badge, never
  emails. Admins see emails in the user list to manage the community.
- **Outbox rows hold ids, not personal data.** The notification payload is built at send time,
  so a queued or failed event does not keep a copy of anyone's email.
- **Payload to n8n:** event id and type, tool name, loan dates and the recipient's id, first
  name and email. No description, condition, the other party's identity, or role data.
- **Overdue list:** loan id, reminder key, tool name, end date, days overdue, borrower id, first
  name and email; nothing about the owner.
- **Retention in n8n:** execution data is pruned after 14 days (`EXECUTIONS_DATA_MAX_AGE=336`).

## Tests

```bash
npm test          # convex-test: RBAC, booking rules, HMAC, endpoints, retries, idempotency
npm run typecheck
npm run lint
npm run build
```

`convex/rbac.test.ts` covers the public/private data split, ownership checks on every write,
admin-only functions, overlap and date rules. `convex/automation.test.ts` covers the signature
scheme, rejection of unsigned, forged and cross-endpoint requests, the overdue payload shape,
idempotent write-backs, the signed minimal notification payload, retry-then-fail, and the
"not configured" path.

## What I would change for production

- **Hosting.** Deploy the app to Vercel with a Convex production deployment and a Clerk
  production instance on a custom domain; n8n on a managed instance or a container behind
  HTTPS with Postgres instead of SQLite, queue mode with workers, and backups.
- **Secrets and rotation.** Back n8n credentials with an external secrets store (n8n external
  secrets, Vault or AWS Secrets Manager) and add a key id to the signature header so each
  secret can be rotated with an overlap window. Limit who can edit workflows, since an editor
  can use a credential even without seeing it.
- **Raw-body verification in n8n** (Webhook "Raw body" option) instead of re-serializing JSON,
  so the check holds for any payload shape. Use Convex's Workpool / Action Retrier components
  for delivery once volume grows, and a durable dedupe store (Redis or Postgres) in place of
  workflow static data.
- **Real channels.** Email via Resend or SES with templates and unsubscribe handling, in-app
  notifications, and user notification preferences. Send reminders in the borrower's time
  zone instead of UTC dates.
- **Abuse controls.** Rate-limit listing and request creation per user, content moderation and
  reporting, and an audit log of admin actions (who removed what, who granted Trusted Lender).
- **Data lifecycle.** Clerk webhooks (`user.updated`, `user.deleted`) to keep profiles in sync
  and erase or anonymize data on account deletion; retention for `automationEvents`; a
  privacy notice explaining what is shared with n8n and why.
- **Observability.** Log streams from Convex to Datadog or Axiom, alerting on `failed`
  automation events and on n8n error-workflow runs, uptime checks on the webhook.
- **Operations.** CI running typecheck, lint, tests and `convex deploy --dry-run` on every PR;
  a strict Content-Security-Policy with Clerk's nonce support; pagination for the tool and
  loan lists; end-to-end tests with Playwright and Clerk test users.
