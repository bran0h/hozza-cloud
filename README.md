# hozza-cloud

Self-hosted file cloud: Nuxt 4 + Naive UI, Cloudflare R2 for objects, Supabase
(Postgres + Google SSO) for identity and metadata.

See [PLAN.md](./PLAN.md) for the full design. **Phases 0–2 are done** — auth,
the SSR/UI foundation, the database schema with RLS, and the R2 upload/download
pipeline.

## Setup

```bash
pnpm install
cp .env.example .env      # then fill it in
```

### Supabase

1. Create a project.
2. **Authentication → Providers → Google**: paste a Google OAuth client ID/secret.
   The authorized redirect URI on the Google side is
   `https://<project-ref>.supabase.co/auth/v1/callback`.
3. **Authentication → URL Configuration**: add `http://localhost:3000/confirm`
   (and the production equivalent) to the redirect allowlist.
4. Copy the project URL, publishable key and secret key into `.env`.
5. Copy a connection string into `DATABASE_URL`. If your machine has no IPv6,
   the **Direct connection** host will not resolve — Supabase serves it over
   IPv6 only. Use the **Session pooler** string instead
   (`aws-1-<region>.pooler.supabase.com:5432`, user `postgres.<project-ref>`).
   Never the transaction pooler on `:6543`, see below.

### Database

```bash
pnpm db:migrate     # apply all pending migrations as one batch
pnpm db:seed        # idempotent — safe on every deploy
pnpm db:status      # what is applied, what is pending
```

The two admin emails in `database/seeders/01_admin_emails.ts` are granted
`admin` automatically the first time they sign in with Google. Adding another
admin later is a line in that file plus `pnpm db:seed`.

### Cloudflare R2

Create a bucket and an API token, fill in the `NUXT_R2_*` values, then apply the
CORS policy — **browser uploads fail without it**, presigned URL or not:

```bash
npx wrangler r2 bucket cors set <bucket> --file r2-cors.json
```

Add your production origin to `r2-cors.json` before deploying.

## Development

```bash
pnpm dev            # http://localhost:3000
```

## Migrations

An Adonis-style runner over Kysely. `rollback` reverses the last *batch*, not
the last file.

| Command | Does |
|---|---|
| `pnpm db:make <name>` | scaffold a timestamped migration |
| `pnpm db:migrate` | run all pending as one batch |
| `pnpm db:rollback` | reverse the last batch (`--step=N`, `--batch=N`) |
| `pnpm db:status` | applied / pending table |
| `pnpm db:fresh --force` | drop schema public and re-migrate (dev only) |
| `pnpm db:seed` | run seeders |

Each migration runs in its own transaction. Postgres has transactional DDL, so a
migration that throws halfway leaves nothing behind. The runner also takes a
session advisory lock, which is why `DATABASE_URL` must be the direct connection
or session pooler — a transaction pooler will not hold it, and two concurrent
deploys could interleave DDL.

## Tests

`database/tests/rls.sql` is a regression suite for the RLS policies. RLS bugs are
silent — a too-permissive policy leaks rows and nothing errors — so run it after
touching any policy. Setup instructions: [database/tests/README.md](./database/tests/README.md).

## Layout

```
app/          Nuxt frontend (pages, layouts, plugins, composables)
server/       Nitro API routes and server utils
database/     migrations, seeders, the migration CLI, RLS tests
public/icons/filetypes/   default file-type SVGs
```
