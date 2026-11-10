# KAAI Course Platform

Course commerce and learning platform for the Kerala Academy for Artificial Intelligence (KAAI). Built with Next.js, TypeScript, PostgreSQL and Prisma.

- Requirements: `../docs/Product_Requirement_Doc_v2.txt`
- Architecture, decisions and phase plan: `../docs/Architecture_Audit_and_Build_Plan.md`

> **The live site is still the static page in [`legacy/`](legacy/).** GitHub Pages deploys that folder (see `.github/workflows/deploy-github-pages.yml`) until the new app is ready to take over the domain. See [`legacy/README.md`](legacy/README.md).

## Status

| Phase | State |
|---|---|
| 1 Audit | ✅ Done |
| 2 Foundation & database | ✅ Done |
| 3 Public site (home, catalog, course pages, programs, about, contact, SEO) | ✅ Done |
| 4 Student accounts (register, verify email, sign in, reset password, account, protected routes) | ✅ Done |
| 5 Razorpay checkout, verification, webhooks, enrollment, refunds, reconciliation | ✅ Done (live test-mode purchase pending Razorpay test keys) |
| 6 Learning portal (player, progress, dashboard, order history, protected video and downloads) | ✅ Done (real video needs Bunny keys) |
| 7 Admin dashboard (courses, curriculum, video, downloads, orders, refunds, students, metrics, audit log) | ✅ Done |
| 8 Policies (drafts for review), consent, refund requests, account deletion, retention, staff alerts | ✅ Done |
| 9 E2E tests (Playwright), security review, Docker/Caddy deployment, launch checklist | ✅ Done (Caddy/TLS to be verified on staging) |

## Requirements

- Node.js 22.12 or later
- Docker (for local PostgreSQL)

## Local setup

```bash
cp .env.example .env        # local defaults work as-is for development
npm install                 # also generates the Prisma client
npm run db:up               # starts Postgres on localhost:5433
npm run db:migrate          # applies migrations
npm run db:seed             # adds one published and one draft [DEMO] course
npm run dev                 # http://localhost:3000
```

Check that the app can reach the database at `http://localhost:3000/api/health`.

## Tests

```bash
npm run lint && npm run typecheck
npm test                    # unit + integration (needs the db container)
npm run test:e2e            # production build + Playwright in Chrome, database kaai_e2e
```

## Deployment

Production runs with Docker Compose on one VPS (`Dockerfile`, `deploy/`). See `docs/Deployment_Runbook.md` and `docs/Launch_Checklist.md` in the project docs folder.


Integration tests need a separate database, set in `TEST_DATABASE_URL` (already in `.env.example`). The test run creates it, migrates it and **empties every table in it**.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` / `build` / `start` | Next.js dev server, production build, production server |
| `npm run lint` | ESLint |
| `npm run typecheck` | TypeScript, no output |
| `npm test` | Unit tests and integration tests (needs Postgres running) |
| `npm run db:migrate` | Create or apply migrations in development |
| `npm run db:deploy` | Apply migrations in production (never creates new ones) |
| `npm run db:status` | Show migration status |
| `npm run db:seed` | Seed development data (refuses to run in production) |
| `npm run admin:create -- --email <address>` | Promote a registered, verified user to admin |

## Accounts and email in development

- Register at `/register`. With no `RESEND_API_KEY`, the dev server prints the verification email, including its link, to the terminal. Open the link to verify.
- Password-reset emails work the same way.
- To make yourself an admin, register and verify, then run `npm run admin:create -- --email you@example.com`. The change applies on your next page load.

## Database changes

1. Edit `prisma/schema.prisma`.
2. Run `npm run db:migrate -- --name <short_description>`.
3. Commit the new folder in `prisma/migrations/`.

Rules Prisma can't express (CHECK constraints, the case-insensitive email index) live in hand-written migrations, like `prisma/migrations/*_integrity_checks`. CI fails if the schema and migrations drift apart.

## Conventions

- **Money** is integer paise everywhere. Format it for display with `formatInr()` from `lib/money.ts`.
- **Prices** are always loaded on the server. The browser never sends an amount.
- **Access** to lessons is decided only by `canAccessLesson()` in `lib/enrollment/access.ts`.
- **Nothing that orders or enrollments refer to is hard-deleted.** Courses are archived instead, and the database enforces this.
- **Secrets** live only in `.env`, which is git-ignored. `.env.example` lists every variable with no secret values.

## Troubleshooting

- **The dev server keeps reloading the page.** This was seen once during development after a file was added and removed while `next dev` was running. Stop the server, delete `.next/dev`, and start it again. Production builds aren't affected.
- **Buy buttons are disabled.** `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET` aren't set. See `../docs/Phase5_Payments_Setup.md`.
