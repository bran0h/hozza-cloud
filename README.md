# hozza-cloud

Self-hosted file cloud: Nuxt 4 + Naive UI, Cloudflare R2 for objects, Supabase
(Postgres + Google SSO) for identity and metadata.

See [PLAN.md](./PLAN.md) for the full design. **Phases 0–4 are done** — auth,
the SSR/UI foundation, the database schema with RLS, the R2 upload/download
pipeline, the folder browser, and client-generated previews.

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

`pnpm dev` and `pnpm build` read `.env` automatically. The **built** server does
not, which is why `pnpm start` is `node --env-file-if-exists=.env …` — in real
deployments the platform supplies the environment instead.

## Migrations

An Adonis-style runner over Kysely. `rollback` reverses the last _batch_, not
the last file.

| Command                 | Does                                             |
| ----------------------- | ------------------------------------------------ |
| `pnpm db:make <name>`   | scaffold a timestamped migration                 |
| `pnpm db:migrate`       | run all pending as one batch                     |
| `pnpm db:rollback`      | reverse the last batch (`--step=N`, `--batch=N`) |
| `pnpm db:status`        | applied / pending table                          |
| `pnpm db:fresh --force` | drop schema public and re-migrate (dev only)     |
| `pnpm db:seed`          | run seeders                                      |

Each migration runs in its own transaction. Postgres has transactional DDL, so a
migration that throws halfway leaves nothing behind. The runner also takes a
session advisory lock, which is why `DATABASE_URL` must be the direct connection
or session pooler — a transaction pooler will not hold it, and two concurrent
deploys could interleave DDL.

## Uploading

Files or whole folders, by picker or drag-and-drop. Dropping a folder needs a
recursive walk of `webkitGetAsEntry` — `dataTransfer.files` contains nothing for
a directory — and `readEntries` returns roughly 100 entries per call, so it has
to be read in a loop or large folders silently truncate.

The directory structure is created server-side in one `POST /api/folders/:id/tree`
call rather than a request per folder; a photo library is hundreds of
directories. Existing folders are reused, so re-uploading merges rather than
duplicating, and `../` segments are flattened into the target instead of
escaping it.

## Desktop app

`desktop/` is a Tauri app for macOS: the site in a window of its own, plus a menu
bar icon that opens a small uploader (`/tray`). Whatever is dropped there goes to
My Drive, or to a folder chosen in the uploader. It stays open until the icon is
clicked again, since picking up a file in Finder takes the focus away from it,
and it opens over other apps' full screen too. On a display with a notch it grows
out of that. Escape closes it as well.

```bash
cd desktop && pnpm install
pnpm dev      # against http://localhost:3000
pnpm test
pnpm build    # .app and .dmg in src-tauri/target/release/bundle
```

It is a thin shell. The pages come from cloud.hozza.dev, so most changes reach it
with a normal deploy. They draw the title bar themselves (`WindowControls.vue`) and
may only call the window commands that takes. Upload progress travels through the
page title.

Google refuses to sign in inside an embedded webview, so that happens in the
system browser, which returns to `/desktop/callback` and from there to the app
through a `hozzacloud://` link. If Supabase's Site URL is on another host, add
`https://cloud.hozza.dev/desktop/callback` to its redirect allowlist. The link
needs a bundled app; under `pnpm dev`, sign in with a password.

To publish a release with the installer, raise `version` in `desktop/package.json`
and merge it to `main`. GitHub Actions does the rest.

Releases are signed and notarized when the repository has the secrets
`APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY`,
`APPLE_TEAM_ID`, `APPLE_ID` and `APPLE_PASSWORD`, the same ones chamber-ui and
dataflare use. Without them, and in local builds, the app is signed ad hoc and
macOS blocks a downloaded copy until it is allowed in System Settings.

## Creating a folder

The New Folder dialog configures sharing up front, via three tabs that select
the mode: **Private**, **Share by link** (permission, expiry, password) or
**Share by invite** (email addresses). Creating with a link keeps the dialog
open showing it, so you leave with the link in hand rather than reopening a
second dialog.

Both dialogs build the share body from `app/utils/shareOptions.ts` and use the
same `ShareEmailInvites` input; encoding expiry, password or addresses
separately in each is how they would quietly drift.

Sharing is best-effort: the folder is created either way, and a malformed email
is reported rather than losing the whole operation.

## Details panel

Right-click a single file or folder → **Details…** for everything known about
it: uploader, full path, size in both human and exact bytes, dimensions,
duration, content type, checksum, preview state, and your own access level.

Served by dedicated `/details` endpoints rather than fattening every listing
row — checksums and paths are wanted one item at a time, not for two hundred
rows in a grid. A folder's share count is visible only to its owner; a
recipient seeing it would learn that other people have access.

## Sharing

Two kinds, both per-folder and inherited by everything beneath:

- **Public link** — `/s/<token>`, 32 random bytes. Optional expiry and optional
  password. Read-only or upload.
- **By email** — the recipient signs in with Google using that address; the
  folder then appears under "Shared with me" on their own drive. No invite to
  accept.

Anonymous access never touches RLS (it cannot see a token in a URL). Every
`/api/share/**` route runs with the service role behind one guard,
`server/utils/resolveShare.ts`, and every one of them asserts the target is
inside the shared subtree — without that check a valid token would be a
full-drive read.

Password gates are scoped per share: unlocking one link does not unlock another.

## Loading and performance

The drive listing is fetched **on the client** (`lazy: true, server: false`) and
stands behind a skeleton. Awaiting it in setup made Suspense hold the whole page
until the query finished:

|                      | before | after      |
| -------------------- | ------ | ---------- |
| `/drive` first paint | 675 ms | **8 ms**   |
| `/api/folders/root`  | 519 ms | **308 ms** |

The listing is private, so server-rendering it bought nothing and cost the
entire wait. Resolving "root" used to take four sequential round trips — admin
check, profile read, root-folder read, then the `folder_permission` RPC. The
admin flag and the root folder now come back together, and a folder found _by_
`owner_id = me` needs no permission lookup, because the query just proved
ownership.

`NavigationProgress` still drives naive-ui's top bar from Nuxt's
`page:start` / `page:finish` hooks for route changes, and the drive page drives
it from its own `pending` so refreshes after an upload or delete are covered.
During a refresh the existing content dims rather than being replaced.

## Toolbar and menus

The toolbar holds only what applies to the folder you are in: the grid/list
toggle, New folder and Upload. Everything that acts on a _selection_ —
open, download, details, share, rename, trash — is on the right-click menu, so
the toolbar does not grow a new button per capability.

Sorting is on the background right-click menu as well as the list view's column
headers, because grid view has no headers to click.

## Selecting things

Standard file-manager conventions: click replaces the selection, Cmd/Ctrl-click
toggles, Shift-click extends from the last anchor, Cmd/Ctrl-A selects all, Escape
clears. Shift ranges follow the **displayed** order, so they behave correctly
after re-sorting.

Bulk delete goes through `POST /api/items/delete` rather than a client-side loop
— a 200-item selection would otherwise be 200 round trips, and a partial failure
would leave no way to tell what actually happened. The endpoint authorises
everything up front and reports exactly what it skipped.

## Folder sizes

Folders report the recursive size of their whole subtree, computed in Postgres by
`public.folder_child_sizes` — one aggregate for every child of a folder rather
than a query per row, leaning on the `folders_ancestors_gin` index. Only `ready`
files count: a reserved-but-never-uploaded row has no bytes behind it in R2.

## Styling

Tailwind v4, wired in through `@tailwindcss/vite` with `app/assets/css/main.css`.

Two integration points matter:

**Dark mode follows the `color-mode` cookie, not the OS.** naive-ui is already
driven by that cookie, and a second independent notion of "dark" would drift the
moment someone toggles the theme without changing their system setting. The
`dark` class is set on `<html>` during SSR, so there is no flash before
hydration.

**naive-ui's palette is exposed as Tailwind tokens.** It is CSS-in-JS: its
colours live in `--n-*` variables that change with the active theme. `bg-surface`
and `border-line` map onto them, so utilities follow the naive-ui theme instead
of drifting from it.

Repeated multi-property patterns (`.browser-card`, `.browser-kebab`,
`.browser-grid`, `.shimmer`) live in a components layer rather than as long
class strings copied across files — a folder card and a file card are meant to
read as the same object, and sharing one definition is what guarantees it.

A little scoped CSS remains on purpose: the list grid tracks (a test asserts the
header and rows declare byte-identical `grid-template-columns`) and Vue
transition hooks, which have no utility equivalent.

## Quality gates

```bash
pnpm format        # Prettier, --check to verify without writing
pnpm lint          # ESLint (correctness only), eslint . --fix to autofix
pnpm typecheck     # vue-tsc across app, server and shared
pnpm db:types      # regenerate types/database.types.ts from the live schema
```

`pnpm db:types` needs Docker (the Supabase CLI runs postgres-meta in a container)
and reads `DATABASE_URL` from `.env`. **Re-run it after any migration that
changes the schema** — without the generated types every Supabase query resolves
to `never` and typecheck reports errors across every endpoint.

**Prettier owns formatting; ESLint owns correctness.** `@nuxt/eslint`'s
stylistic rules are switched off (`eslint.config.stylistic: false`) — with both
enabled, `eslint --fix` and format-on-save rewrite each other's output on every
save. Format-on-save is configured in `.vscode/settings.json`, and a husky
pre-commit hook runs `lint-staged` (Prettier then ESLint) over staged files.

TypeScript is pinned to 6.x via a `pnpm.overrides` entry: typescript-eslint does
not support TS 7 yet, and a stray transitive copy is enough to make ESLint refuse
to start.

## Maintenance

```bash
pnpm db:doctor          # report file rows whose R2 object is missing
pnpm db:doctor --fix    # remove them
```

Read-only unless you pass `--fix`.

### Trash and storage upkeep

Deleting moves things to `/trash`, where they can be restored or removed for
good. Restoring a file also restores the folders above it — otherwise it comes
back somewhere unreachable.

Soft delete on its own makes every deletion a permanent storage cost: the row is
hidden but the R2 object stays and the quota is never given back. Two routines
fix that, both in `server/utils/maintenance.ts`:

- **purge trash** — hard-deletes files past `trash_retention_days` (30 by
  default), objects included
- **sweep uploads** — clears rows reserved by an upload that never happened,
  each checked against R2 first rather than assumed dead

How they get scheduled depends on the host.

**On a long-lived server** a Nitro scheduled task runs them nightly at 03:00.
Nitro derives a task's name from its **file path**, not from `meta.name`:
`server/tasks/storage/maintenance.ts` registers as `storage:maintenance`. Get
that wrong and the build warns `Scheduled task … is not defined` and 03:00
passes in silence.

**On Vercel** it does not run at all — there is no process to hold a timer.
`vercel.json` uses the platform's own cron instead, which sends a **GET** with
`Authorization: Bearer $CRON_SECRET`. The endpoint answers GET as well as POST
and accepts Vercel's `CRON_SECRET` alongside `NUXT_CRON_SECRET`, so set either.

`vercel.json` holds only the cron. Two things do _not_ belong there: it is JSON,
so it takes no comments and the schema rejects unknown keys outright; and the
timeout goes in `nitro.vercel.functions.maxDuration`, because Nuxt compiles to a
single `__nitro` function rather than one file per route — a per-path entry in
`functions` would match nothing.

Batches are deliberately small (100 files) and R2 deletes run 8 at a time: a
serverless invocation has one shared timeout, and a batch that cannot finish
inside it repeats from the start forever. `hasMore` in the response says the
batch filled up — run it again, or wait for the next tick.

Any scheduler can call it directly:

```bash
curl -X POST https://your-host/api/admin/maintenance \
  -H "Authorization: Bearer $NUXT_CRON_SECRET" \
  -H 'content-type: application/json' -d '{"dryRun":true}'
```

`dryRun` reports what would go without touching anything. Without a valid
`NUXT_CRON_SECRET` the endpoint is admin-only.

## Tests

```bash
pnpm test        # unit / component tests (Vitest, Nuxt environment)
pnpm test:e2e    # full stack against real Supabase + R2 (see below)
```

`test/unit/` covers client-side behaviour the end-to-end suite structurally
cannot reach — it drives `/api/*` and server-rendered HTML, so DOM event
handling, reactivity and user interaction are invisible to it. Component
regressions belong here.

> **`pnpm test:e2e` writes to whatever `.env` points at.** It creates a
> throwaway user and uploads real objects to your R2 bucket. It removes only the
> keys it created — never a prefix, never a listing — but point it at a scratch
> project if you would rather it not touch anything you care about.

> Supabase's **Auth admin API is rate limited**. A suite that creates several
> throwaway accounts per run can exhaust it, after which `createUser` and
> `listUsers` stop responding and the suite hangs before its first assertion.
> Leftover cleanup uses SQL against `auth.users` for that reason; if a run hangs
> at the banner, the limit is the cause and it clears on its own.

`test/integration.mjs` drives the whole stack against a **real** Supabase project
and R2 bucket: it creates a throwaway user, mints a genuine session cookie, then
exercises folder CRUD, the presign → PUT → complete handshake, downloads, rename
and soft delete. It deletes the user and its R2 objects afterwards.

```bash
pnpm build
pnpm start &        # the built server needs .env in its environment
pnpm test:e2e
```

Assertions that inspect SSR HTML must match rendered **class attributes**, not
bare substrings — Vue inlines each component's scoped `<style>` block into the
response, so testing for `/list-head/` matches the stylesheet in every view and
passes when it should not.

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

## Access

Who may use hozza-cloud is decided by roles managed at **auth.hozza.dev** (one list for
every app). An account needs the `cloud` role, or `admin`, which opens everything; the
rule is the database function `has_role()`, so it is asked, never re-implemented.

- Every route of the app requires it (`requireCloud`), except the ones behind a public
  link: writing through a link needs an account but not membership.
- An account without it gets `/no-access` instead of a wall of failed requests.
- Sharing a folder with an email gives that person the `cloud` role (now, or at their
  first sign-in), since they could not open the app otherwise.
- The admin panel shows roles but does not edit them; quotas are still edited here.
- `admin_emails` only decides who becomes an admin when an account is _created_.
  Seeders no longer re-promote on every deploy.

Until the roles migration (in the auth project) has been applied, `has_role()` does not
exist and the old rule applies, so deploying before migrating changes nothing.
