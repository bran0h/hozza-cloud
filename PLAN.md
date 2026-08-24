# hozza-cloud — Implementation Plan

A self-hosted file cloud: Nuxt 4 SSR frontend + Nitro API, Cloudflare R2 for object
storage, Supabase (Postgres + Auth) for identity and metadata, Naive UI for the
interface, and a project-local Adonis-style migration system for schema control.

- **Status:** planning. Repo currently holds an untouched Nuxt 4.5 minimal starter.
- **Package manager:** pnpm 10 / Node 24.
- **Last updated:** 2026-08-22

---

## 1. Goals

| #   | Requirement                                          | Where it is solved                              |
| --- | ---------------------------------------------------- | ----------------------------------------------- |
| 1   | Upload files to a personal cloud                     | §6 R2 storage, §7 upload pipeline               |
| 2   | Backed by Cloudflare R2                              | §6                                              |
| 3   | Login via Supabase Google SSO                        | §4                                              |
| 4   | Naive UI design system                               | §3                                              |
| 5   | Seed two admin emails                                | §5.4 `admin_emails` + `handle_new_user` trigger |
| 6   | Share folders publicly or to specific emails         | §8                                              |
| 7   | Per-share `read` / `upload` permission               | §8.3                                            |
| 8   | Image/video previews in grid, full file on detail    | §7.4                                            |
| 9   | Default SVG per unknown file type, admin-overridable | §9                                              |
| 10  | Supabase RLS                                         | §5.6                                            |
| 11  | Adonis-like migration system in-project              | §10                                             |

**Admins seeded:** `hozzova.lucka@gmail.com`, `brankohozza@gmail.com`

---

## 2. Architecture

```
┌────────────────┐   Google OAuth    ┌──────────────────┐
│  Browser       │◄─────────────────►│ Supabase Auth    │
│  Nuxt 4 SPA/SSR│                   └──────────────────┘
│  + Naive UI    │
└───┬────────┬───┘
    │        │  1. POST /api/folders/:id/uploads  (authorize, reserve row)
    │        │  2. presigned PUT  ─────────────────────────┐
    │        │  3. presigned GET  ◄────────────────────────┤
    │        ▼                                             ▼
    │   ┌─────────────────┐   S3 API (aws-sdk)   ┌──────────────────┐
    │   │  Nitro server   │─────────────────────►│  Cloudflare R2   │
    │   │  /server/api    │                      │  hozza-cloud     │
    │   └────────┬────────┘                      └──────────────────┘
    │            │ supabase-js (user JWT → RLS)
    │            │ supabase-js (secret key → admin ops, public shares)
    ▼            ▼
┌──────────────────────────────────┐
│  Supabase Postgres               │
│  profiles / folders / files /    │
│  folder_shares / file_type_icons │
│  + RLS policies                  │
└──────────────────────────────────┘
         ▲
         │ DATABASE_URL (direct session conn)
    ┌────┴─────────────┐
    │ pnpm db:migrate  │  Kysely-based Adonis-style runner (local + CI)
    └──────────────────┘
```

**Key principle — bytes never transit our server.** Uploads and downloads go
browser ⇄ R2 directly via presigned URLs. Nitro only authorizes and mints URLs.
This keeps the app deployable on any small Node host regardless of file size.

**Two authorization layers, deliberately redundant:**

1. Nitro checks permission before minting any presigned URL (the _only_ thing
   guarding R2, since R2 has no notion of our users).
2. Postgres RLS guards metadata (defense in depth; also lets the client query
   Supabase directly for listings without an API round-trip).

### 2.1 Deployment target

**Recommended: Node SSR** (Docker on Fly.io / Railway / a VPS, or Vercel).
Reasons: `@aws-sdk/client-s3` is heavy for Workers, and the optional server-side
thumbnail fallback (§7.5) needs `sharp` + `ffmpeg`.

If you later want Cloudflare Workers: swap `@aws-sdk/client-s3` for
[`aws4fetch`](https://github.com/mhart/aws4fetch) (~5 kB, signs R2 requests fine),
bind the R2 bucket natively instead of via S3 API, and move thumbnail fallback to
Cloudflare Images / Media Transformations. Migrations run from CI either way, so
`pg` never ships to the edge.

---

## 3. UI — Naive UI

**Install:** `pnpm add naive-ui @css-render/vue3-ssr`

No Nuxt module. We use plain `naive-ui` plus a ~15-line server plugin. The only
thing a module would do for us is SSR style collection and two build config
blocks, both of which are written out below and **verified working against Nuxt
4.5.2 / naive-ui 2.45.2** (see §3.4). Avoiding `nuxtjs-naive-ui` drops a
dependency that has not been published since May 2024 and predates Nuxt 4.

### 3.1 Why a plugin is needed at all

naive-ui is CSS-in-JS (`css-render`). On the client it injects `<style>` tags
into `document.head` on demand. During SSR there is no `document`, so without
help the server sends **unstyled HTML** and the page restyles itself on
hydration — a full-page flash on every cold load.

`@css-render/vue3-ssr`'s `setup(app)` swaps in an adapter that pushes rendered
CSS into an array instead, and returns a `collect()` that drains it.

Two details that determine the implementation:

- `collect()` returns a **string of complete `<style cssr-id="…">…</style>`
  tags**, not raw CSS.
- On hydration, css-render skips any style it can already find via
  `document.head.querySelector('style[cssr-id="<id>"]')`
  (`css-render/esm/utils.js:13`). **So the `cssr-id` attribute must survive into
  the SSR HTML.** Dumping `collect()` into a single `innerHTML` loses the
  attributes and makes the client re-inject every style on hydration.

So the plugin parses `collect()` back into structured tags and hands unhead the
`cssr-id` as a real attribute.

### 3.2 The plugin

```ts
// app/plugins/naive-ui.server.ts
import { setup } from '@css-render/vue3-ssr'

const STYLE_RE = /<style cssr-id="([^"]+)">([\s\S]*?)<\/style>/g

export default defineNuxtPlugin((nuxtApp) => {
  const { collect } = setup(nuxtApp.vueApp)

  nuxtApp.hook('app:rendered', (ctx) => {
    const raw = collect()
    if (!raw) return
    const style = [...raw.matchAll(STYLE_RE)].map(([, id, css]) => ({
      'cssr-id': id,
      innerHTML: css.trim(),
    }))
    if (style.length) ctx.ssrContext!.head.push({ style })
  })
})
```

`.server.ts` matters — `setup()` must never run on the client.

**Why `app:rendered`:** in `@nuxt/nitro-server`'s renderer, `app:rendered` fires
at line 127 and `renderSSRHead(ssrContext.head)` at line 222. Anything pushed
into `ssrContext.head` from that hook is still picked up. Styles only exist
_after_ the component tree renders, so this is the earliest hook that can see them.

Do **not** copy the widely-circulated `ssrContext.renderMeta` plugin from the
2022 `naive-ui-nuxt-demo` — `renderMeta` no longer exists anywhere in Nuxt 4.5.

### 3.3 Build config

```ts
// nuxt.config.ts
export default defineNuxtConfig({
  build: {
    transpile: import.meta.env.PROD
      ? ['naive-ui', 'vueuc', '@css-render/vue3-ssr', '@juggle/resize-observer']
      : ['@juggle/resize-observer'],
  },
  vite: {
    optimizeDeps: { include: import.meta.dev ? ['naive-ui', 'vueuc'] : [] },
  },
})
```

Also pin a single `css-render` resolution — duplicate copies each keep their own
`cssr-id` registry, which silently double-injects styles:

```jsonc
// package.json
"pnpm": { "overrides": { "css-render": "^0.15.14" } }
```

### 3.4 Verification (already done)

A throwaway Nuxt 4.5.2 app with the above config, `NODE_ENV=production nuxt build`,
served from `.output/server/index.mjs`, rendering `NConfigProvider > NCard > NButton`:

- production build succeeded, no transpile errors
- **6 `<style cssr-id="…">` tags present in `<head>`** of the SSR response
  (`n-card`, `n-global`, `__card-m`, `n-button`, …)
- tags contain real CSS (`.n-button { margin: 0; font-weight: var(--n-font-weight); … }`)
- `cssr-id` attributes intact, so hydration dedupes rather than re-injecting

**One caveat:** this holds for the standard SSR path. On the **streaming** render
path the shell head is flushed (`renderShell`, line 320) _before_ `app:rendered`
(line 432), so late-pushed styles would miss the initial chunk and flash. Keep
streaming SSR off — it is off by default; just do not turn it on without
re-verifying.

### 3.5 Imports

Import components explicitly from `naive-ui` in each SFC. It is the most
predictable option and tree-shakes cleanly:

```ts
import { NButton, NDataTable, NModal } from 'naive-ui'
```

If the explicit imports get tedious, add auto-import via a small
`components:extend`-style resolver later — but do not reach for
`unplugin-vue-components` casually here: its naive-ui resolver and Nuxt's own
auto-import can double-register components.

The discrete API (`createDiscreteApi`) is the one thing that needs care outside
components — it creates its own Vue app, so instantiate it **client-side only**
in `app/composables/useFeedback.ts` behind an `import.meta.client` guard.

### 3.6 App shell

`app/app.vue` wraps everything in providers so `useMessage()` / `useDialog()`
work anywhere:

```
<n-config-provider :theme :theme-overrides inline-theme-disabled>
  <n-loading-bar-provider>
   <n-dialog-provider>
    <n-notification-provider>
     <n-message-provider>
      <NuxtLayout><NuxtPage /></NuxtLayout>
```

`inline-theme-disabled` keeps SSR HTML small — worth it for a file grid with
hundreds of nodes.

- Dark mode: `darkTheme` from naive-ui, toggled by a `color-mode` cookie so SSR
  and client agree on first paint (no flash).
- Discrete API (`createDiscreteApi`) exposed from `app/composables/useFeedback.ts`
  for use inside stores / interceptors where there is no component instance.
- Theme overrides live in `app/theme.ts` — brand color, border radius, font.

### 3.7 Components used per screen

| Screen         | Naive UI components                                                                                                                            |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Folder browser | `n-breadcrumb`, `n-grid`/`n-data-table` (grid & list toggle), `n-upload` (dragger), `n-dropdown` (context menu), `n-checkbox` for multi-select |
| File detail    | `n-modal` (route-driven), `n-image` (with `n-image-preview`), custom `<video>` player                                                          |
| Share dialog   | `n-modal`, `n-tabs` (Public link / People), `n-dynamic-input` for emails, `n-radio-group` for read/upload, `n-date-picker` for expiry          |
| Admin          | `n-layout-sider` + `n-menu`, `n-data-table` with pagination, `n-form`, `n-upload` for icon files                                               |
| Auth           | `n-card`, `n-button` with Google logo                                                                                                          |

---

## 4. Auth — Supabase Google SSO

**Install:** `pnpm add @nuxtjs/supabase @supabase/supabase-js`

```ts
// nuxt.config.ts
supabase: {
  redirect: true,
  redirectOptions: {
    login: '/login',
    callback: '/confirm',
    exclude: ['/login', '/confirm', '/s/**'],   // public share routes must be open
    cookieRedirect: true,
  },
  types: '~/types/database.types.ts',
  cookieOptions: { sameSite: 'lax', secure: true },
}
```

Env names the module reads (v2.x):

| Var                   | Scope       | Notes                                         |
| --------------------- | ----------- | --------------------------------------------- |
| `SUPABASE_URL`        | public      | project URL                                   |
| `SUPABASE_KEY`        | public      | **publishable** key                           |
| `SUPABASE_SECRET_KEY` | server only | bypasses RLS — never import outside `server/` |

### 4.1 Google provider setup (one-time, manual)

1. Google Cloud Console → OAuth consent screen (External, publish it).
2. Create OAuth 2.0 Client (Web). Authorized redirect URI:
   `https://<project-ref>.supabase.co/auth/v1/callback`
3. Supabase Dashboard → Authentication → Providers → Google → paste Client ID/Secret.
4. Supabase → Authentication → URL Configuration → Site URL + additional redirect
   URLs for `http://localhost:3000/confirm` and the production `/confirm`.
5. Request the `email` and `profile` scopes (default) — we need `email` for
   email-based folder shares.

### 4.2 Login flow

```ts
// app/pages/login.vue
const supabase = useSupabaseClient()
const redirect = useSupabaseCookieRedirect()
async function signIn() {
  await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: `${useRuntimeConfig().public.siteUrl}/confirm` },
  })
}
```

`app/pages/confirm.vue` waits for `useSupabaseUser()` to populate, then
`navigateTo(redirect.pluck() ?? '/drive')`.

### 4.3 Identity → profile

A Postgres trigger on `auth.users` insert creates the `profiles` row and assigns
`role = 'admin'` when the email is in `admin_emails` (§5.4). This means the two
seeded admins get admin the first time they sign in — no manual step, and the
seed is idempotent and re-runnable.

---

## 5. Database schema

Everything lives in schema `public`. Extensions: `pgcrypto` (gen_random_uuid),
`citext` (case-insensitive email/extension matching).

### 5.1 Enums

```sql
create type user_role       as enum ('user', 'admin');
create type share_audience  as enum ('public', 'email');
create type share_permission as enum ('read', 'upload');
create type file_status     as enum ('pending', 'ready', 'failed');
create type preview_status  as enum ('none', 'pending', 'ready', 'unsupported', 'failed');
create type icon_match_type as enum ('extension', 'mime', 'mime_prefix');
```

### 5.2 Tables

**`profiles`**

| column                      | type                                | notes                               |
| --------------------------- | ----------------------------------- | ----------------------------------- |
| `id`                        | uuid PK                             | → `auth.users.id` on delete cascade |
| `email`                     | citext unique not null              |                                     |
| `full_name`                 | text                                | from Google                         |
| `avatar_url`                | text                                |                                     |
| `role`                      | user_role not null default `'user'` |                                     |
| `quota_bytes`               | bigint not null default 21474836480 | 20 GiB                              |
| `used_bytes`                | bigint not null default 0           | maintained by trigger on `files`    |
| `created_at` / `updated_at` | timestamptz                         |                                     |

**`folders`**

| column                                     | type                                      | notes                       |
| ------------------------------------------ | ----------------------------------------- | --------------------------- |
| `id`                                       | uuid PK default gen_random_uuid()         |                             |
| `parent_id`                                | uuid null → folders(id) on delete cascade | null = user root            |
| `owner_id`                                 | uuid not null → profiles(id)              |                             |
| `name`                                     | text not null                             |                             |
| `ancestor_ids`                             | uuid[] not null default '{}'              | maintained by trigger, §5.3 |
| `depth`                                    | int not null default 0                    |                             |
| `created_at` / `updated_at` / `deleted_at` | timestamptz                               | soft delete                 |

- `unique (parent_id, lower(name)) where deleted_at is null`
- `unique (owner_id) where parent_id is null and deleted_at is null` — one root per user
- indexes: `(parent_id)`, `(owner_id)`, `gin (ancestor_ids)`

**`files`**

| column                                     | type                                          | notes                                 |
| ------------------------------------------ | --------------------------------------------- | ------------------------------------- |
| `id`                                       | uuid PK                                       | also the R2 key prefix                |
| `folder_id`                                | uuid not null → folders(id) on delete cascade |                                       |
| `owner_id`                                 | uuid not null → profiles(id)                  | uploader                              |
| `name`                                     | text not null                                 | display name; rename never touches R2 |
| `extension`                                | citext                                        | lowercased, no dot                    |
| `mime_type`                                | text not null                                 | server-validated                      |
| `size_bytes`                               | bigint not null                               |                                       |
| `checksum`                                 | text                                          | optional client SHA-256               |
| `status`                                   | file_status not null default `'pending'`      |                                       |
| `width` / `height`                         | int                                           | images & video                        |
| `duration_seconds`                         | numeric(10,3)                                 | video/audio                           |
| `preview_status`                           | preview_status not null default `'none'`      |                                       |
| `preview_updated_at`                       | timestamptz                                   |                                       |
| `created_at` / `updated_at` / `deleted_at` | timestamptz                                   |                                       |

- `unique (folder_id, lower(name)) where deleted_at is null`
- indexes: `(folder_id) where deleted_at is null`, `(owner_id)`, `(status)`,
  `(preview_status) where preview_status = 'pending'`

R2 keys are **derived, not stored**: `files/{id}/original`, `files/{id}/thumb.webp`.
Deriving them means a rename or move is a pure metadata update, and there is no
way for the key column to drift out of sync with the row.

**`folder_shares`**

| column             | type                                          | notes                                                       |
| ------------------ | --------------------------------------------- | ----------------------------------------------------------- |
| `id`               | uuid PK                                       |                                                             |
| `folder_id`        | uuid not null → folders(id) on delete cascade |                                                             |
| `created_by`       | uuid not null → profiles(id)                  |                                                             |
| `audience`         | share_audience not null                       |                                                             |
| `email`            | citext null                                   | required iff audience = 'email'                             |
| `token`            | text null unique                              | required iff audience = 'public'; 32 random bytes base64url |
| `password_hash`    | text null                                     | optional gate on public links                               |
| `permission`       | share_permission not null default `'read'`    |                                                             |
| `expires_at`       | timestamptz null                              |                                                             |
| `revoked_at`       | timestamptz null                              |                                                             |
| `last_accessed_at` | timestamptz null                              |                                                             |
| `created_at`       | timestamptz                                   |                                                             |

```sql
check ((audience = 'email'  and email is not null and token is null)
    or (audience = 'public' and token is not null and email is null))
```

- `unique (folder_id, email) where audience = 'email' and revoked_at is null`
- index `(lower(email)) where audience = 'email'`

**`file_type_icons`** — admin-managed icon overrides

| column                      | type                     | notes                                                  |
| --------------------------- | ------------------------ | ------------------------------------------------------ |
| `id`                        | uuid PK                  |                                                        |
| `match_type`                | icon_match_type not null |                                                        |
| `match_value`               | citext not null          | e.g. `'pdf'`, `'application/pdf'`, `'video'`           |
| `icon_key`                  | text not null            | R2 key `icons/{id}.svg`, or a `/icons/...` static path |
| `label`                     | text                     | shown in admin list                                    |
| `updated_by`                | uuid → profiles(id)      |                                                        |
| `created_at` / `updated_at` | timestamptz              |                                                        |

- `unique (match_type, match_value)`

**`app_settings`** — `key text PK`, `value jsonb`, `updated_by`, `updated_at`.
Holds max upload size, default quota, allowed mime list, feature flags.

**`audit_events`** — `id`, `actor_id`, `actor_email`, `action` (text), `subject_type`,
`subject_id`, `metadata jsonb`, `ip inet`, `created_at`. Append-only; index on
`(created_at desc)` and `(actor_id, created_at desc)`.

**`admin_emails`** — `email citext PK`, `created_at`. Seeded, see §5.4.

**`_migrations`** — migration ledger, see §10.

### 5.3 Folder ancestry

`ancestor_ids` is a materialized ancestor chain, maintained by trigger. It exists
so RLS can answer _"does any share on this folder or any of its parents apply to
me?"_ with one indexed array containment check instead of a recursive CTE inside
a policy — recursive CTEs in RLS predicates are the single easiest way to make a
Supabase project unusably slow.

```sql
create or replace function public.folders_set_ancestors()
returns trigger language plpgsql as $$
begin
  if new.parent_id is null then
    new.ancestor_ids := '{}'::uuid[];
    new.depth := 0;
  else
    select p.ancestor_ids || p.id, p.depth + 1
      into new.ancestor_ids, new.depth
      from public.folders p where p.id = new.parent_id;
    if new.ancestor_ids is null then
      raise exception 'parent folder % not found', new.parent_id;
    end if;
    if new.id = any(new.ancestor_ids) then
      raise exception 'cannot move a folder into its own descendant';
    end if;
  end if;
  return new;
end $$;

create trigger folders_ancestors_biu
  before insert or update of parent_id on public.folders
  for each row execute function public.folders_set_ancestors();
```

Moving a folder must also rewrite its whole subtree:

```sql
create or replace function public.folders_reparent_subtree()
returns trigger language plpgsql as $$
begin
  with recursive sub as (
    select id, ancestor_ids, depth from public.folders where id = new.id
    union all
    select f.id, s.ancestor_ids || s.id, s.depth + 1
      from public.folders f join sub s on f.parent_id = s.id
  )
  update public.folders f
     set ancestor_ids = sub.ancestor_ids, depth = sub.depth
    from sub where f.id = sub.id and f.id <> new.id;
  return null;
end $$;

create trigger folders_reparent_aiu
  after update of parent_id on public.folders
  for each row when (old.parent_id is distinct from new.parent_id)
  execute function public.folders_reparent_subtree();
```

### 5.4 Admin seeding

```sql
insert into public.admin_emails (email) values
  ('hozzova.lucka@gmail.com'),
  ('brankohozza@gmail.com')
on conflict (email) do nothing;
```

```sql
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare v_role user_role := 'user';
begin
  if exists (select 1 from public.admin_emails a where a.email = new.email) then
    v_role := 'admin';
  end if;

  insert into public.profiles (id, email, full_name, avatar_url, role)
  values (new.id, new.email,
          new.raw_user_meta_data ->> 'full_name',
          new.raw_user_meta_data ->> 'avatar_url',
          v_role)
  on conflict (id) do update set
    email = excluded.email,
    full_name = coalesce(excluded.full_name, public.profiles.full_name),
    avatar_url = coalesce(excluded.avatar_url, public.profiles.avatar_url);

  -- every user gets a root folder
  insert into public.folders (owner_id, name, parent_id)
  values (new.id, 'My Drive', null)
  on conflict do nothing;

  return new;
end $$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();
```

The seeder also promotes anyone who _already_ signed up before being added to
`admin_emails`, so adding a third admin later is just a row + re-run:

```sql
update public.profiles p set role = 'admin'
 from public.admin_emails a where a.email = p.email and p.role <> 'admin';
```

### 5.5 Permission model

Effective permission on a folder for the current user, highest wins:

| Level    | Granted when                                                                              | Can                                                                   |
| -------- | ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `owner`  | `folders.owner_id = auth.uid()`, or caller is admin                                       | everything: rename, move, delete, share, delete others' files         |
| `upload` | an active `folder_shares` row with `permission = 'upload'` on this folder or any ancestor | read + create subfolders + upload files + rename/delete **own** files |
| `read`   | same, with `permission = 'read'`                                                          | list + download only                                                  |
| _(none)_ | otherwise                                                                                 | row is invisible                                                      |

Shares **inherit downward**. Sharing `/Photos` with upload access also grants
upload on `/Photos/2026/Summer`. There is no way to revoke on a subfolder — keep
it simple; if you need that, share the subfolder instead.

### 5.6 RLS

Enable on every table: `alter table public.X enable row level security;`
No table gets a blanket `to public` policy.

**Helper functions must be `security definer`.** A policy on `folders` that calls
a function which selects from `folders` will recurse infinitely under RLS unless
that function bypasses RLS. Every helper is `stable`, `security definer`, and
pins `set search_path = public, pg_temp`.

```sql
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.profiles
    where id = (select auth.uid()) and role = 'admin'
  );
$$;

create or replace function public.folder_permission(p_folder_id uuid)
returns text
language sql stable security definer set search_path = public, pg_temp as $$
  with me as (
    select (select auth.uid()) as uid,
           lower((select auth.jwt() ->> 'email')) as email
  ),
  target as (
    select f.owner_id, f.ancestor_ids || f.id as chain
      from public.folders f
     where f.id = p_folder_id and f.deleted_at is null
  ),
  shared as (
    select max(case when s.permission = 'upload' then 2 else 1 end) as lvl
      from public.folder_shares s, target t, me
     where s.folder_id = any (t.chain)
       and s.audience = 'email'
       and s.email = me.email
       and s.revoked_at is null
       and (s.expires_at is null or s.expires_at > now())
  )
  select case
    when not exists (select 1 from target) then null
    when (select uid from me) is null then null
    when (select owner_id from target) = (select uid from me) then 'owner'
    when public.is_admin() then 'owner'
    when (select lvl from shared) = 2 then 'upload'
    when (select lvl from shared) = 1 then 'read'
    else null
  end;
$$;
```

Note `(select auth.uid())` rather than bare `auth.uid()` — the subquery form is
evaluated once per statement instead of once per row, which is a large win on
folder listings.

Policies:

```sql
-- profiles
create policy profiles_select_self  on public.profiles for select to authenticated
  using (id = (select auth.uid()) or public.is_admin());
create policy profiles_update_self  on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()) and role = (select role from public.profiles where id = (select auth.uid())));
-- role changes go through the service role in /api/admin/users only

-- folders
create policy folders_select on public.folders for select to authenticated
  using (deleted_at is null and public.folder_permission(id) is not null);
create policy folders_insert on public.folders for insert to authenticated
  with check (owner_id = (select auth.uid())
              and (parent_id is null
                   or public.folder_permission(parent_id) in ('owner','upload')));
create policy folders_update on public.folders for update to authenticated
  using (public.folder_permission(id) = 'owner')
  with check (public.folder_permission(id) = 'owner');
create policy folders_delete on public.folders for delete to authenticated
  using (public.folder_permission(id) = 'owner');

-- files
create policy files_select on public.files for select to authenticated
  using (deleted_at is null and public.folder_permission(folder_id) is not null);
create policy files_insert on public.files for insert to authenticated
  with check (owner_id = (select auth.uid())
              and public.folder_permission(folder_id) in ('owner','upload'));
create policy files_update on public.files for update to authenticated
  using (public.folder_permission(folder_id) = 'owner'
         or (owner_id = (select auth.uid())
             and public.folder_permission(folder_id) = 'upload'));
create policy files_delete on public.files for delete to authenticated
  using (public.folder_permission(folder_id) = 'owner'
         or (owner_id = (select auth.uid())
             and public.folder_permission(folder_id) = 'upload'));

-- folder_shares: only a folder owner sees or manages shares
create policy shares_all on public.folder_shares for all to authenticated
  using (public.folder_permission(folder_id) = 'owner')
  with check (public.folder_permission(folder_id) = 'owner'
              and created_by = (select auth.uid()));

-- file_type_icons: everyone reads, admins write
create policy icons_select on public.file_type_icons for select to authenticated using (true);
create policy icons_write  on public.file_type_icons for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- admin_emails / app_settings / audit_events: admin-only read, service-role write
create policy admin_only_select on public.admin_emails for select to authenticated using (public.is_admin());
```

**RLS is not sufficient on its own — column-level grants do the rest.** RLS
decides _which rows_ you may touch; it cannot express "you may edit this row but
not its `role` column". Without column grants, `update profiles set role='admin'
where id = auth.uid()` passes every policy above. Migration `121400` revokes
everything from `anon` and `authenticated`, then grants back precisely:
`profiles` is updatable only on `(full_name, avatar_url)`, `files` only on
`(name, folder_id, deleted_at)` — `size_bytes`, `status` and `owner_id` are
server-owned, set during the presign/complete handshake that verifies the object
actually reached R2.

Do **not** enforce this with a `BEFORE UPDATE` trigger comparing `old.role` to
`new.role`. That was tried; it also fires on the quota-accounting trigger's own
writes to `used_bytes` and breaks every upload. Grants are declarative and
internal `security definer` triggers bypass them cleanly.

**`serverSupabaseUser` returns JWT claims, not a user row.** In
`@nuxtjs/supabase` 2.x it resolves `auth.getClaims()`, so the id is on `sub` and
there is no `.id`. Reading `.id` yields `undefined`, which reaches Postgres as
the _string_ `"undefined"` and fails as an invalid uuid — several endpoints deep
from where the mistake was made. `server/utils/auth.ts` normalises it once into
`{ id, email, claims }`; nothing else should call `serverSupabaseUser` directly.

**`$fetch` during SSR carries no cookies.** A bare `$fetch('/api/...')` in a
server-rendered `setup()` issues an internal request with none of the incoming
headers, so the Supabase session cookie is missing and the endpoint answers 401.
`useFetch` forwards them; plain `$fetch` does not. Use `useRequestFetch()` on the
server, or `useFetch`/`useAsyncData`. Calls inside event handlers are unaffected —
those only run in the browser, which attaches cookies itself.

This class of bug is invisible to tests that only exercise `/api/*`, so
`test/integration.mjs` also renders `/drive` server-side with a real session
cookie and asserts the HTML is error-free.

**Provisioning must be self-healing, not trigger-only.** `handle_new_user` fires
only for accounts created after it exists, so anyone who signed up during initial
setup has no profile and no root folder — and dead-ends on "no root folder"
forever. `/api/folders/root` therefore provisions on demand
(`server/utils/provision.ts`), and seeder `04_backfill_users` repairs existing
rows. Neither path can create a duplicate: `folders_one_root` is a unique index,
and both handle 23505 by re-reading.

**RPCs that read `auth.uid()` must go through the user client, not the service
role.** `serverSupabaseServiceRole` carries no user JWT, so `auth.uid()` is NULL
inside the function. A `security definer` function that gates on
`can_read_folder()` then returns _no rows_ rather than raising — the caller sees
a plausible-looking empty result and nothing indicates a problem. Use
`userDb(event)` (`serverSupabaseClient`) for those; keep `adminDb` for writes the
client is deliberately not trusted with.

**Child handlers must stop right-click propagation.** `@contextmenu.prevent`
suppresses the browser menu but still bubbles. With a page-level handler that
opens a background menu, a right-click on a card ran the card handler, then the
page handler with no id — clearing the selection and replacing the item menu
with "Upload files / New folder". Cards use `.prevent.stop`, and the page
handler additionally ignores events originating inside `[data-browser-item]`.

Three bugs of this shape (SSR `$fetch` cookies, an undefined `user` ref, this
one) were invisible to `test/integration.mjs`, which only drives `/api/*` and
SSR HTML. Client-side behaviour needs `test/unit/` (Vitest, Nuxt environment).

**Never derive a delete set from a listing.** The integration suite's cleanup
originally listed the bucket, filtered to the `files/` prefix and bulk-deleted
the result. That prefix is not "this test's objects" — it is every file every
user has ever uploaded, and running the suite destroyed real data. Cleanup must
delete _exactly_ the keys it recorded creating, one `DeleteObjectCommand` at a
time. `DeleteObjectsCommand` and `ListObjectsV2Command` should not appear in
test or maintenance code at all; a bug in prefix matching there fails silently
and catastrophically instead of loudly.

`pnpm db:doctor` reports rows whose R2 object has gone missing, and is
read-only unless given `--fix`.

**New functions inherit `PUBLIC EXECUTE`.** Migration 121400 revoked EXECUTE on
existing functions but only altered _default privileges for tables_, so every
function added afterwards (121600–121700) came back callable by `PUBLIC` and
`anon`. Not exploitable — each gates on `auth.uid()` — but "safe because of a
check inside" is weaker than "cannot be called". 121800 revokes and re-grants
explicitly and fixes the default. The `citext` functions still show as open;
they are extension internals owned by `supabase_admin` and must stay callable.

**Nuxt de-duplicates a component's directory prefix.**
`components/share/ShareModal.vue` registers as `ShareModal`, not
`ShareShareModal`. Getting this wrong fails only at render time — ESLint does
not check component resolution, `vue-tsc` does not either, and the build
succeeds — so it reached the browser as a Vue warning and a dead dialog.
`test/unit/component-names.test.ts` now walks every template and asserts each
PascalCase reference resolves to a real file or an explicit import.

**Anonymous public shares are deliberately _not_ handled by RLS.** RLS has no
access to the share token in the URL, and threading it in via `set_config` or
custom JWT claims is fragile. Instead `/s/{token}` is served by Nitro using the
service-role client after it validates token + expiry + revocation + password.
Every such route funnels through one guard, `server/utils/resolveShare.ts`, so
there is exactly one place to audit.

### 5.7 Testing RLS

RLS bugs fail silently — a too-permissive policy leaks and nothing errors. Add
`database/tests/rls.test.ts` (Vitest, direct `pg` connection) that impersonates
users and asserts visibility:

```ts
await sql`set local role authenticated`
await sql`select set_config('request.jwt.claims', ${JSON.stringify({ sub: userB, email: 'b@x.com' })}, true)`
expect(await rows`select id from folders`).not.toContainEqual({ id: userAPrivateFolder })
```

Minimum matrix: owner sees own / stranger sees nothing / email-share sees shared
subtree only / read-share cannot insert / upload-share cannot delete others'
files / admin sees all / revoked and expired shares grant nothing.

---

## 6. Cloudflare R2

**Install:** `pnpm add @aws-sdk/client-s3 @aws-sdk/s3-request-presigner`

One bucket, `hozza-cloud`. Client config:

```ts
// server/utils/r2.ts
import { S3Client } from '@aws-sdk/client-s3'

export const r2 = new S3Client({
  region: 'auto', // required by SDK, ignored by R2
  endpoint: `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
  credentials: {
    accessKeyId: process.env.R2_ACCESS_KEY_ID!,
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY!,
  },
})
```

### 6.1 Key layout

```
files/{fileId}/original          # exact bytes as uploaded
files/{fileId}/thumb.webp        # grid thumbnail, ≤480px longest edge
files/{fileId}/poster.webp       # video first-frame poster (same as thumb for now)
icons/{iconId}.svg               # admin-uploaded file-type icons
```

### 6.2 Presigned URLs — what R2 supports

- **GET, HEAD, PUT, DELETE** can be presigned. **POST (HTML form multipart) cannot.**
  So browser uploads are `PUT`, not a form post.
- Expiry range: 1 second – 7 days.
- Multipart upload _parts_ are presigned as `PUT` on `UploadPart` — supported.

### 6.3 CORS (required — presigned URLs alone are not enough)

`wrangler r2 bucket cors set hozza-cloud --file r2-cors.json`

```json
[
  {
    "AllowedOrigins": ["https://cloud.hozza.sk", "http://localhost:3000"],
    "AllowedMethods": ["GET", "PUT", "HEAD"],
    "AllowedHeaders": ["content-type", "content-length"],
    "ExposeHeaders": ["ETag", "Content-Length"],
    "MaxAgeSeconds": 86400
  }
]
```

Keep `r2-cors.json` committed at the repo root so the policy is reviewable.

### 6.4 Lifecycle

Add an R2 lifecycle rule to abort incomplete multipart uploads after 1 day.
Soft-deleted files are purged from R2 by a nightly Nitro task (§13) 30 days after
`deleted_at`, which also decrements `profiles.used_bytes`.

---

## 7. Upload & download pipeline

### 7.1 Init

`POST /api/folders/:folderId/uploads`

```jsonc
// request
{ "name": "holiday.mp4", "sizeBytes": 84213760, "mimeType": "video/mp4" }
// response
{ "fileId": "…", "uploadUrl": "https://…r2…?X-Amz-Signature=…",
  "headers": { "content-type": "video/mp4" }, "expiresIn": 900 }
```

Server steps:

1. Resolve caller (`serverSupabaseUser`) or share token.
2. `folder_permission(folderId) in ('owner','upload')` — else 403.
3. Validate `sizeBytes` ≤ `app_settings.max_upload_bytes` and ≤ remaining quota.
4. Sniff-check: `mimeType` must be consistent with the extension (reject
   `evil.exe` declared as `image/png`).
5. Insert `files` row, `status = 'pending'`, `preview_status` = `'pending'` for
   image/video else `'none'`.
6. `getSignedUrl(PutObjectCommand{ Key: files/{id}/original, ContentType, ContentLength })`,
   15 min TTL.

**`ContentType` and `ContentLength` must be forced into the signature.** Passing
them to `PutObjectCommand` is _not_ enough — verified against both MinIO and real
R2, the presigner emits `SignedHeaders=content-length;host` and the client can
store the object under any content type it likes. The fix is explicit:

```ts
getSignedUrl(r2(), cmd, {
  expiresIn,
  signableHeaders: new Set(['content-type', 'content-length']),
})
```

With that, `SignedHeaders=content-length;content-type;host` and R2 returns 403 on
either mismatch — which is what stops a client reserving a 1 MB image slot and
then pushing 5 GB of something else.

Independently, every presigned GET sets `ResponseContentType` from the database
row rather than trusting the stored type, so the inline/attachment decision in
§7.6 holds regardless of what is on the object.

### 7.2 Transfer

Browser `PUT`s the `File` straight to the signed URL. Use `XMLHttpRequest` (not
`fetch`) for the upload — `xhr.upload.onprogress` is still the only reliable
cross-browser progress signal. Wire it into a Pinia `uploadQueue` store with
concurrency 3, per-file progress, retry, and cancel via `AbortController`.

Files over **100 MB** switch to multipart (Phase 6):
`POST /api/uploads/:fileId/multipart` → `{ uploadId, parts: [{ partNumber, url }] }`,
client uploads parts in parallel collecting ETags, then
`POST /api/uploads/:fileId/multipart/complete` with the ETag list.

### 7.3 Complete

`POST /api/files/:fileId/complete` with `{ width?, height?, durationSeconds?, checksum?, hasPreview }`.

Server **verifies rather than trusts**: `HeadObject` on the key, compares
`ContentLength` to the reserved `size_bytes`, then flips `status = 'ready'` and
bumps `profiles.used_bytes`. If the head fails or sizes differ, mark `'failed'`.
A pending row older than 24h with no object is swept by the nightly task.

### 7.4 Previews

**Generated client-side, in the browser, before `complete` is called.** This
needs no server CPU, no queue, and no ffmpeg in the deployment image — the
browser already has decoders for everything it can display, which is exactly the
set of files that need a preview.

```ts
// app/utils/thumbnail.ts
const MAX_EDGE = 480

export async function imageThumb(file: File) {
  const bmp = await createImageBitmap(file)
  const scale = Math.min(1, MAX_EDGE / Math.max(bmp.width, bmp.height))
  const c = new OffscreenCanvas(Math.round(bmp.width * scale), Math.round(bmp.height * scale))
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height)
  return {
    blob: await c.convertToBlob({ type: 'image/webp', quality: 0.8 }),
    width: bmp.width,
    height: bmp.height,
  }
}

export async function videoThumb(file: File) {
  const url = URL.createObjectURL(file)
  const v = Object.assign(document.createElement('video'), {
    src: url,
    muted: true,
    playsInline: true,
    preload: 'metadata',
  })
  await new Promise((res, rej) => {
    v.onloadedmetadata = res
    v.onerror = rej
  })
  v.currentTime = Math.min(1, v.duration * 0.1) // avoid a black first frame
  await new Promise((res, rej) => {
    v.onseeked = res
    v.onerror = rej
  })
  const scale = Math.min(1, MAX_EDGE / Math.max(v.videoWidth, v.videoHeight))
  const c = new OffscreenCanvas(Math.round(v.videoWidth * scale), Math.round(v.videoHeight * scale))
  c.getContext('2d')!.drawImage(v, 0, 0, c.width, c.height)
  URL.revokeObjectURL(url)
  return {
    blob: await c.convertToBlob({ type: 'image/webp', quality: 0.8 }),
    width: v.videoWidth,
    height: v.videoHeight,
    duration: v.duration,
  }
}
```

Upload the resulting blob via a second presign:
`POST /api/files/:fileId/preview-url` → presigned PUT for `files/{id}/thumb.webp`.

Run generation inside a Web Worker so a 4K photo does not jank the grid.

Failure handling: wrap in try/catch. HEIC/HEIF and HEVC-in-MOV do not decode in
Chrome or Firefox — on failure set `preview_status = 'unsupported'` and the grid
falls back to the file-type icon (§9). Never block the upload on a failed thumbnail.

### 7.5 Server-side fallback (Phase 6, optional)

For files that arrive without a preview (`preview_status = 'pending'` older than
a few minutes — API uploads, unsupported codecs), a scheduled Nitro task pulls
the queue and renders with `sharp` (images, incl. HEIC via libvips) and
`fluent-ffmpeg` (video). Node deployments only. On Cloudflare, use
[Media Transformations](https://developers.cloudflare.com/images/) against the R2
bucket instead of running your own encoders.

### 7.6 Download

`GET /api/files/:fileId/url?variant=original|thumb`

Authorizes, then **302-redirects** to a presigned GET. The redirect matters: it
lets `<img :src="/api/files/x/url?variant=thumb">` work with no JS, and the
browser caches the R2 response normally.

- `thumb` — 1 hour TTL, `Cache-Control: private, max-age=3600` on the redirect.
- `original` — 5 minute TTL.
- **`ResponseContentDisposition: attachment` is forced** for `image/svg+xml`,
  `text/html`, `application/xhtml+xml` and anything not on an inline allowlist.
  Serving a user-uploaded SVG inline from a domain you control is stored XSS.
  Inline allowlist: `image/jpeg|png|gif|webp|avif`, `video/mp4|webm`,
  `audio/mpeg|ogg|wav`, `application/pdf`, `text/plain`.

Video detail view uses the presigned URL directly in `<video controls preload="metadata">`;
R2 honours HTTP range requests, so seeking works without extra work.

---

## 8. Sharing

### 8.1 Public links

Owner creates a share → `token = base64url(randomBytes(32))` → URL
`https://cloud.hozza.sk/s/{token}`. Optional expiry and optional password.

`/s/[token]/[[...path]]` renders the same folder-browser component in a
"share" mode. All its data comes from `/api/share/**` routes, which run
service-role queries after `resolveShare()`:

```ts
// server/utils/resolveShare.ts — the single trust boundary for anonymous access
export async function resolveShare(event, token: string) {
  const db = serverSupabaseServiceRole(event)
  const { data: share } = await db
    .from('folder_shares')
    .select('*')
    .eq('token', token)
    .eq('audience', 'public')
    .is('revoked_at', null)
    .maybeSingle()

  if (!share) throw createError({ statusCode: 404 })
  if (share.expires_at && new Date(share.expires_at) < new Date())
    throw createError({ statusCode: 410, message: 'This link has expired' })
  if (share.password_hash && !(await hasVerifiedCookie(event, share.id)))
    throw createError({ statusCode: 401, message: 'password_required' })

  return share
}
```

Password gate: `POST /api/share/:token/verify` compares with argon2 and sets a
signed, httpOnly, share-scoped cookie valid for the session.

Every `/api/share/**` handler must additionally assert the requested
folder/file is **inside** the shared subtree:
`folderId === share.folder_id || share.folder_id === ANY(folder.ancestor_ids)`.
Skipping that check turns any public link into a full-drive read.

### 8.2 Email shares

Owner enters one or more emails → a `folder_shares` row per email with
`audience = 'email'`. The recipient signs in with Google using that address and
the folder appears under `/shared-with-me`; RLS does the rest via
`folder_permission()`. No invite acceptance flow, no pending state — the match is
on the JWT email claim, so it works whether or not the recipient has an account yet.

Notification email (Resend or Supabase SMTP) is Phase 6; until then the owner
copies a link manually.

### 8.3 Permission toggle

The share dialog's `read` / `upload` radio maps directly to
`folder_shares.permission`. In `upload` mode the share view shows the dropzone
and a "New folder" button; in `read` mode it does not, and the server enforces it
regardless of what the UI renders.

### 8.4 `/shared-with-me`

```sql
select f.* from folders f
 join folder_shares s on s.folder_id = f.id
where s.audience = 'email'
  and s.email = lower(auth.jwt() ->> 'email')
  and s.revoked_at is null
  and (s.expires_at is null or s.expires_at > now())
```

Only top-level shared folders are listed; descendants are reached by navigating in.

### 8.4b Tailwind utilities lose to naive-ui

Tailwind v4 puts everything in `@layer utilities`. naive-ui injects its
component CSS at runtime, **unlayered** — and an unlayered rule beats every
layered rule regardless of specificity. A utility on a naive-ui component root
therefore loses to anything that component declares about itself, silently.

Two live bugs came from this:

- `<NCard class="fixed right-5 bottom-5 w-[330px]">` on the upload queue —
  `.n-card` declares `position: relative; width: 100%`, so the queue rendered in
  page flow at full width. It looked correct before the Tailwind conversion only
  because scoped CSS is unlayered.
- `[&_.n-tabs-nav]:hidden` to hide a one-tab strip — `.n-tabs-nav { display: flex }`
  won, so the tab stayed visible.

Then twice more in the mobile header:

- `class="hidden max-[720px]:inline-flex"` on an `NButton` and
  `max-[720px]:hidden` on an `NSpace` — `.n-button` declares `display:
inline-flex` unlayered and `NSpace` sets `display` as an **inline style**, so
  neither toggle hid anything and the hamburger sat beside the full row of
  desktop icons.
- `justify-start` on a drawer `NButton` — `.n-button` centres its own content,
  so every item stayed centred.

And `NSpace justify="space-between"` wraps each child in an item of its own, so a
`display: none` child still holds a slot: the hamburger landed mid-row instead of
against the edge. A plain flex row collapses hidden children properly.

**Rule: layout goes on a plain wrapper element, never on an `<N*>` root.** Where
the component declares nothing (`max-width` on a card, `block` on `NText`)
utilities still work. `test/unit/naive-layout.test.ts` enforces it for
positioning, `NCard` width, text colour, and — for the components verified to
declare `display` themselves (`NButton`, `NSpace`, `NCard`, `NInputGroup`,
`NButtonGroup`) — display and justify utilities too.

### 8.4b-2 Reading a link is anonymous; writing to one is not

`files.owner_id` is NOT NULL and an anonymous visitor has no profile, so an
upload through a link had to be credited to whoever _created_ it. The folder's
owner then opened File details on a file a friend had just added and was told
they owned it.

Every write path through `/api/share/**` — `uploads`, `folders`, `complete`,
`preview-url` — now calls `requireUser()`. Reads stay open, which is the point of
a public link.

- **The uploader owns what they upload**, wherever it lands. The folder belongs
  to someone else; that is a different thing. This is how Drive behaves too.
- **Quota follows ownership**, because the `used_bytes` trigger keys on
  `owner_id` — any other choice here would disagree with the database.
- **The page says so before it fails.** The Upload button reads "Sign in to
  upload" and carries `next` back to the folder being viewed, rather than
  letting a drop fail with a 401 per file.
- `visitor_hash` stays as the fallback for rows created before this: they are
  owned by the link's creator, so ownership alone would lock the person who
  actually added them out of removing them.

### 8.4c What a visitor may remove

An upload link lets a stranger add files, so it has to let them undo that —
without letting them touch anyone else's.

`owner_id` cannot answer "is this yours?": uploads through a link are attributed
to the link's creator (§8.1), because `files.owner_id` is NOT NULL and a visitor
has no profile. So `files.visitor_hash` / `folders.visitor_hash` record who
actually added the row — the SHA-256 of a random `share-visitor` cookie, never
the cookie itself, since the cookie is the credential.

- delete is offered only where `mine` is true in the listing, and re-checked
  server-side on every call
- a folder delete is refused outright if anything inside belongs to someone
  else — creating a folder is not permission to remove what others put in it
- the shared folder itself can never be deleted through its own link
- `share_id` is recorded alongside, for provenance. **Deliberately not a foreign
  key**: a second FK between `folders` and `folder_shares` makes PostgREST
  embeds ambiguous, and `folders!inner(...)` in `sharedWithMe` then returns
  nothing at all rather than erroring — four green tests went red on exactly
  this

### 8.5 Revocation while someone is watching

A listing is only true at the instant it was fetched, and the drive view fetches
once. Revoke a share and the recipient's open tab keeps browsing a folder they
no longer hold, discovering it only when an action fails.

Two probes, one contract:

| Endpoint                       | Used by                    |
| ------------------------------ | -------------------------- |
| `GET /api/folders/:id/access`  | signed-in drive view       |
| `GET /api/share/:token/access` | anonymous `/s/:token` view |

Both answer **200 with `{ ok, permission }`**, never an error status. The client
cannot otherwise tell "you were removed" from "the server did not answer" — and
a probe that 404'd during a deploy would evict every open tab at once.

`useAccessWatch` polls every 10s, biased hard towards silence:

- only an explicit `ok: false` shows the modal; timeouts, 5xx and offline are
  ignored, and `retry: false` keeps a struggling server from being hit twice
- a hidden tab is not polled at all, and probes once on becoming visible again
- a permission that changed but survived (`read` ↔ `upload`) silently refreshes
  the listing instead
- folders you own are never probed — nobody can revoke those from under you

---

## 9. File-type icons

**Resolution order** for a file with no usable preview:

1. `preview_status = 'ready'` → the thumbnail.
2. `file_type_icons` where `match_type = 'extension'` and `match_value = files.extension`.
3. `file_type_icons` where `match_type = 'mime'` and `match_value = files.mime_type`.
4. `file_type_icons` where `match_type = 'mime_prefix'` and `match_value = split_part(mime_type,'/',1)`.
5. Built-in default SVG.

Implemented as a SQL function `public.resolve_file_icon(p_mime text, p_ext citext)`
returning `icon_key`, so the browser needs no extra round-trips — the folder
listing query selects it alongside each file.

**Shipped defaults** in `public/icons/filetypes/`, one flat two-tone SVG each,
sized 96×96 with `currentColor` accents so they adapt to the naive-ui theme:

```
generic.svg  folder.svg  image.svg  video.svg  audio.svg  archive.svg
pdf.svg  doc.svg  sheet.svg  slides.svg  code.svg  text.svg  font.svg
```

Seeded into `file_type_icons` as `mime_prefix` and common-extension rows, with
`icon_key` = a `/icons/filetypes/x.svg` static path (no R2 round-trip for defaults).

**Admin override:** `/admin/file-icons` lists all rows, lets an admin add a rule
(match type + value) and upload a replacement SVG/PNG. The upload goes to
`icons/{iconId}.svg` in R2 via presigned PUT; `icon_key` is updated to that key
and served through `/api/icons/:id` (a 302 to a long-TTL presigned GET, since
icons are not secret and change rarely).

Uploaded SVGs are **sanitized server-side** with `DOMPurify` in
`{ USE_PROFILES: { svg: true, svgFilters: true } }` mode before being written —
these are the one class of file we do render inline, so they cannot be trusted raw.

The resolved icon map is cached in Nitro's `useStorage('cache')` under a version
key that bumps on every write, so the lookup is not a per-request query.

---

## 10. Migration system (Adonis-style)

**Install:** `pnpm add -D kysely pg tsx @types/pg`

Kysely gives a typed schema builder that reads very close to Adonis'
`this.schema`, plus a raw `sql` tag for the things a builder cannot express
(policies, triggers, functions, enums). The runner on top is ours, so we get
Adonis' batch semantics — `rollback` undoes the **last batch**, not the last file.

### 10.1 Layout

```
database/
├── cli.ts                 # command dispatch
├── connection.ts          # Kysely instance from DATABASE_URL
├── migrator.ts            # runner: run / rollback / status / fresh / reset
├── stubs/migration.stub   # template for make:migration
├── migrations/
│   ├── 20260822_120000_create_extensions.ts
│   ├── 20260822_120100_create_enums.ts
│   └── …
└── seeders/
    ├── index.ts
    ├── 01_admin_emails.ts
    └── 02_file_type_icons.ts
```

### 10.2 Commands

```jsonc
// package.json
"scripts": {
  "db:make":     "tsx database/cli.ts make:migration",
  "db:migrate":  "tsx database/cli.ts migration:run",
  "db:rollback": "tsx database/cli.ts migration:rollback",
  "db:status":   "tsx database/cli.ts migration:status",
  "db:fresh":    "tsx database/cli.ts migration:fresh",
  "db:seed":     "tsx database/cli.ts db:seed",
  "db:types":    "tsx database/cli.ts db:types"
}
```

| Command                     | Behaviour                                                                                                             |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `pnpm db:make create_files` | writes `database/migrations/<UTC timestamp>_create_files.ts` from the stub                                            |
| `pnpm db:migrate`           | runs all pending files in filename order, one transaction each, all tagged with the next batch number                 |
| `pnpm db:rollback`          | reverses every migration in the highest batch, newest first. `--step=N` for N files, `--batch=N` for a specific batch |
| `pnpm db:status`            | table of file / batch / ran-at / pending                                                                              |
| `pnpm db:fresh`             | drop schema public cascade + re-run + seed. **Refuses unless `NODE_ENV !== 'production'` and `--force`**              |
| `pnpm db:seed`              | runs idempotent seeders (safe to re-run in prod)                                                                      |
| `pnpm db:types`             | regenerates `types/database.types.ts` via `supabase gen types typescript`                                             |

### 10.3 Ledger table

```sql
create table if not exists public._migrations (
  id         bigserial primary key,
  name       text not null unique,
  batch      int  not null,
  ran_at     timestamptz not null default now(),
  duration_ms int
);
```

### 10.4 Runner essentials

```ts
// database/migrator.ts (shape)
const LOCK_ID = 728194025 // any stable bigint

export async function run(db: Kysely<any>) {
  await sql`select pg_advisory_lock(${LOCK_ID})`.execute(db) // no concurrent deploys
  try {
    await ensureLedger(db)
    const done = new Set(await ranNames(db))
    const pending = (await listFiles()).filter((f) => !done.has(f.name))
    if (!pending.length) return log('Nothing to migrate.')

    const batch = (await maxBatch(db)) + 1
    for (const file of pending) {
      const mod = await import(file.path)
      const t0 = performance.now()
      await db.transaction().execute(async (trx) => {
        // DDL is transactional in PG
        await mod.up(trx)
        await trx
          .insertInto('_migrations')
          .values({ name: file.name, batch, duration_ms: Math.round(performance.now() - t0) })
          .execute()
      })
      log(`✔ ${file.name} (${Math.round(performance.now() - t0)}ms)`)
    }
  } finally {
    await sql`select pg_advisory_unlock(${LOCK_ID})`.execute(db)
  }
}
```

Two things this buys that matter: Postgres has transactional DDL, so a migration
that throws halfway leaves _nothing_ behind — no half-applied schema to hand-fix.
And the advisory lock means two CI jobs deploying at once cannot interleave.

### 10.5 Migration file shape

```ts
// database/migrations/20260822_120400_create_folders.ts
import { type Kysely, sql } from 'kysely'

export async function up(db: Kysely<any>) {
  await db.schema
    .createTable('folders')
    .addColumn('id', 'uuid', (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('parent_id', 'uuid', (c) => c.references('folders.id').onDelete('cascade'))
    .addColumn('owner_id', 'uuid', (c) => c.notNull().references('profiles.id').onDelete('cascade'))
    .addColumn('name', 'text', (c) => c.notNull())
    .addColumn('ancestor_ids', sql`uuid[]`, (c) => c.notNull().defaultTo(sql`'{}'::uuid[]`))
    .addColumn('depth', 'integer', (c) => c.notNull().defaultTo(0))
    .addColumn('created_at', 'timestamptz', (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn('deleted_at', 'timestamptz')
    .execute()

  await sql`
    create unique index folders_unique_name
      on public.folders (parent_id, lower(name)) where deleted_at is null;
    create unique index folders_one_root
      on public.folders (owner_id) where parent_id is null and deleted_at is null;
    create index folders_ancestors_gin on public.folders using gin (ancestor_ids);
    alter table public.folders enable row level security;
  `.execute(db)
}

export async function down(db: Kysely<any>) {
  await db.schema.dropTable('folders').execute()
}
```

### 10.6 Connection string — important

Migrations need the **Direct connection** or **Session pooler** URI from
Supabase → Project Settings → Database. Do **not** use the transaction pooler
(port 6543): it does not support session-scoped advisory locks or prepared
statements, and DDL behaves unpredictably through it. Keep it as `DATABASE_URL`
in `.env` and as a CI secret; the running app never uses it (the app talks to
Supabase over HTTPS via `supabase-js`).

**`db.<ref>.supabase.co` is IPv6-only.** On a host without IPv6 it fails to
resolve entirely (`ENOTFOUND`), which looks like a wrong password but is not.
Use the **Session pooler** hostname instead — `aws-1-<region>.pooler.supabase.com:5432`
with the user `postgres.<project-ref>`. Note the `aws-1` prefix: newer projects
are not on `aws-0`, and a wrong region or prefix reports `Tenant or user not
found`, which also reads like a credentials problem. Still port 5432, never 6543.

The `db:*` scripts load `.env` via `tsx --env-file-if-exists=.env`; Nuxt loads it
by itself but the CLI does not.

### 10.7 Planned migration order

```
120000 create_extensions            pgcrypto, citext
120100 create_enums                 all six enums
120200 create_admin_emails
120300 create_profiles              + updated_at trigger
120400 create_folders               + ancestry triggers
120500 create_files                 + used_bytes trigger
120600 create_folder_shares
120700 create_file_type_icons
120800 create_app_settings
120900 create_audit_events
121000 create_migrations_ledger_grants
121100 create_rls_helpers           is_admin, folder_permission, resolve_file_icon
121200 enable_rls_policies          every policy from §5.6
121300 create_auth_user_trigger     handle_new_user on auth.users
121400 grants                       explicit privileges; column-level UPDATE grants
```

Splitting helpers (121100) from policies (121200) is intentional — policy
iteration is frequent, and you want to re-run just that file's down/up while
developing.

### 10.8 CI

```yaml
# .github/workflows/deploy.yml (excerpt)
- run: pnpm db:migrate
  env: { DATABASE_URL: ${{ secrets.SUPABASE_DB_URL }} }
- run: pnpm db:seed
  env: { DATABASE_URL: ${{ secrets.SUPABASE_DB_URL }} }
```

Seeders are idempotent (`on conflict do nothing` / `do update`), so running them
on every deploy is safe and keeps the admin list in sync with the repo.

---

## 11. Repo layout

```
hozza-cloud/
├── PLAN.md
├── nuxt.config.ts
├── r2-cors.json
├── .env.example
├── app/
│   ├── app.vue                       # naive-ui providers + layout
│   ├── theme.ts
│   ├── plugins/naive-ui.server.ts     # SSR style collection (§3.2)
│   ├── layouts/{default,admin,share}.vue
│   ├── pages/
│   │   ├── login.vue
│   │   ├── confirm.vue
│   │   ├── index.vue                 # → /drive
│   │   ├── drive/[[...path]].vue
│   │   ├── shared-with-me.vue
│   │   ├── trash.vue
│   │   ├── s/[token]/[[...path]].vue
│   │   └── admin/{index,users,file-icons,settings,audit}.vue
│   ├── components/
│   │   ├── browser/{FolderBrowser,FileGrid,FileList,FileCard,Breadcrumbs,
│   │   │            UploadDropzone,UploadQueue,ContextMenu,NewFolderModal}.vue
│   │   ├── viewer/{FileViewerModal,ImageViewer,VideoViewer,PdfViewer,UnknownViewer}.vue
│   │   ├── share/{ShareModal,PublicLinkPanel,PeoplePanel,SharePasswordGate}.vue
│   │   └── admin/{IconRuleTable,IconUploadModal,UserTable}.vue
│   ├── composables/{useDrive,useUploader,useShare,useFileIcon,useFeedback}.ts
│   ├── stores/{uploads,selection,preferences}.ts
│   ├── utils/{thumbnail.ts,formatBytes.ts,mime.ts}
│   └── workers/thumbnail.worker.ts
├── server/
│   ├── api/
│   │   ├── folders/…            index.post, [id].get/patch/delete, [id]/uploads.post
│   │   ├── files/…              [id].patch/delete, [id]/complete.post,
│   │   │                        [id]/url.get, [id]/preview-url.post
│   │   ├── shares/…             [id].delete
│   │   ├── share/[token]/…      index.get, verify.post, folders/[id].get, uploads.post
│   │   ├── icons/…              index.get, [id].get
│   │   └── admin/…              users.get, users/[id].patch, icons.post/delete,
│   │                            settings.patch, audit.get
│   ├── utils/{r2.ts,auth.ts,resolveShare.ts,permissions.ts,audit.ts,validate.ts}
│   └── tasks/{purgeTrash.ts,sweepPendingUploads.ts,backfillPreviews.ts}
├── shared/{types.ts,constants.ts}     # shared between app/ and server/
├── types/database.types.ts            # generated
├── database/                          # §10.1
└── public/icons/filetypes/*.svg
```

---

## 12. Environment variables

```bash
# .env.example
# ── Supabase ────────────────────────────────────────────────
SUPABASE_URL=https://xxxxxxxx.supabase.co
SUPABASE_KEY=sb_publishable_…              # safe in the browser
SUPABASE_SECRET_KEY=sb_secret_…            # server only — bypasses RLS
DATABASE_URL=postgresql://postgres:…@db.xxxxxxxx.supabase.co:5432/postgres  # migrations only

# ── Cloudflare R2 ───────────────────────────────────────────
R2_ACCOUNT_ID=
R2_ACCESS_KEY_ID=
R2_SECRET_ACCESS_KEY=
R2_BUCKET=hozza-cloud

# ── App ─────────────────────────────────────────────────────
NUXT_PUBLIC_SITE_URL=http://localhost:3000
NUXT_SHARE_COOKIE_SECRET=                  # signs the share-password cookie
```

`SUPABASE_SECRET_KEY`, `R2_SECRET_ACCESS_KEY`, `DATABASE_URL` and
`NUXT_SHARE_COOKIE_SECRET` must **never** appear under `runtimeConfig.public`.
Add a Vitest assertion that `nuxt.config.ts`'s public config contains none of them.

---

## 13. Background tasks

Nitro scheduled tasks (`nitro.experimental.tasks` + `scheduledTasks`), or a
GitHub Actions cron hitting a token-protected endpoint if the host has no
persistent process.

| Task                  | Cadence | Does                                                                                  |
| --------------------- | ------- | ------------------------------------------------------------------------------------- |
| `sweepPendingUploads` | hourly  | deletes `files` rows stuck in `pending` >24h with no R2 object                        |
| `purgeTrash`          | daily   | deletes R2 objects + rows for `deleted_at < now() - 30 days`, decrements `used_bytes` |
| `backfillPreviews`    | 15 min  | (Phase 6) server-side thumbnails for `preview_status = 'pending'`                     |
| `expireShares`        | daily   | marks expired shares, writes an audit event                                           |

---

## 14. Security checklist

- [ ] Service-role key only imported under `server/`; lint rule to enforce.
- [ ] Every API route authorizes **before** minting a presigned URL — R2 has no
      other gate.
- [x] Presigned PUT signs `ContentType` **and** `ContentLength` — requires the
      explicit `signableHeaders` set, not just the command input (§7.1).
- [x] Presigned GET overrides `ResponseContentType` from the DB row rather than
      trusting the stored (client-supplied) content type.
- [x] `files` INSERT/DELETE revoked from `authenticated` (migration `121500`) so
      the quota check and the R2 `HeadObject` verification cannot be bypassed.
- [ ] Presigned GET forces `Content-Disposition: attachment` for SVG/HTML and
      anything off the inline allowlist (stored-XSS prevention).
- [ ] Admin-uploaded SVG icons sanitized with DOMPurify before write.
- [ ] Share tokens: 32 crypto-random bytes, base64url, unique index, revocable.
- [ ] Every `/api/share/**` route asserts the target is inside the shared subtree.
- [ ] Share passwords hashed with argon2id; verification cookie is signed,
      httpOnly, `sameSite=lax`, scoped to the share id.
- [ ] Zod schema on every request body and query.
- [ ] Rate limit presign + share-verify endpoints (`nuxt-security` or a Nitro
      middleware keyed on IP + user).
- [ ] Per-user quota enforced at init time, not just at complete.
- [ ] All RLS helper functions `security definer` with pinned `search_path`.
- [ ] `nuxt-security` for CSP, HSTS, `X-Content-Type-Options`, frame-ancestors.
- [ ] Audit events for: role change, share create/revoke, file delete, icon change.

---

## 15. Delivery phases

| Phase                 | Scope                                                                                                                                                  | Done when                                                              |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------- |
| **0 — Foundation** ✅ | Naive UI (plain lib + SSR plugin, §3.2), `@nuxtjs/supabase`, Google login end-to-end, migration runner with `make/run/rollback/status`, `.env.example` | you can log in with Google and `pnpm db:status` prints an empty table  |
| **1 — Schema** ✅     | All migrations from §10.7, RLS policies, seeders, `db:types`, RLS test suite                                                                           | both admin emails get `role = 'admin'` on first login; RLS tests green |
| **2 — Storage** ✅    | R2 client, CORS, presign init/complete, upload queue store, download redirect                                                                          | a file can be uploaded and downloaded again                            |
| **3 — Browser** ✅    | Folder CRUD, breadcrumbs, grid/list views, drag-drop upload, rename, move, delete, trash with restore and purge                                        | usable as a personal drive                                             |
| **4 — Previews** ✅   | Client thumbnail generation, grid thumbnails, in-app viewer (image/video/audio/pdf/text, arrow-key navigation)                                         | grid shows real thumbnails; detail loads originals                     |
| **5 — Icons** ✅      | Default SVG set ✅, `resolve_file_icon` ✅, `/admin/icons` with upload + sanitize ✅                                                                   | unknown types show the right icon; admin can replace one               |
| **6 — Sharing** ✅    | Public links (expiry + password), email shares, `/s/[token]`, `/shared-with-me`, read vs upload enforcement                                            | a public upload link works for a logged-out visitor                    |
| **7 — Admin** ✅      | Users + roles, quotas, settings, audit log, file icons                                                                                                 | admins can promote a user and see the audit trail                      |
| **8 — Polish** ✅     | bulk ops, mobile layout, share emails, scheduled purge/sweep, name search, move + drag-drop, multipart >100 MB, server-side preview fallback (images)  | —                                                                      |

---

## 14b. In-app viewer and search

**Viewer** (`app/components/viewer/FileViewer.vue`). One component, used by the
drive, the share view and the search results; only the URL base differs, passed
in as `srcFor`.

- `viewerKindFor(mime)` in `shared/constants.ts` decides the element. It is
  deliberately narrower than "what the browser might manage": `image/tiff` is an
  image by MIME and a broken-image icon in practice, and **SVG is never inlined**
  — the sanitizer exists for icons we control, not for user uploads.
- **`viewerKindFor` and `INLINE_SAFE_MIME` must agree.** `.mov` was viewable but
  absent from the inline set, so `/url` answered `Content-Disposition:
attachment` and the `<video>` element downloaded the file instead of streaming
  it. Nothing errored; it just did not play. A test now asserts every viewable
  type is inline-safe.
- Container formats are a guess (a `.mov` of H.264 plays in Chrome and Safari,
  often not in Firefox), so an `error` on the element falls back to the download
  card rather than leaving a black rectangle.
- A plain overlay, not `NModal`, and plain buttons, not `NButton`: layout and
  colour utilities on a naive-ui root lose to its unlayered CSS (§8.4b) — which
  is exactly how Close and Download first shipped grey-on-black.

**Search** (`GET /api/search`). Names only, files and folders, shown in an
overlay (⌘K, or Ctrl+K off a Mac) rather than a page — the results are a way to
get somewhere, not a destination, and an overlay keeps the drive behind it.
Folder hits navigate; file hits open in the viewer on top of the overlay, so
closing it returns to the results.

- Runs through the **RLS client**. "What can this person see?" is already
  defined once in the policies; a search endpoint with its own joins would be a
  second definition free to drift, and a drift shows up as someone else's files
  in your results.
- The parent-folder name shown as _"in X"_ is also fetched through RLS, not the
  admin client — someone with a share on a subfolder must not learn the name of
  the folder above it (§8.5's rule, same reasoning as breadcrumbs).
- `%` and `_` in the query are escaped. Unescaped, a search for `%` returns the
  entire drive.
- A late reply cannot overwrite a newer one: each request records the query it
  belongs to and drops itself if the term has moved on.

**`--n-*` variables only exist inside a naive-ui component.** Anything
teleported to `<body>` — the overlay, the viewer — falls back to the plain
value, and `--color-surface`'s fallback was a flat `#fff`: a white panel under
light text in dark mode, with the file names invisible. The fallbacks are now
themed at `:root` / `:root.dark`.

## 15b. Admin panel (Phase 7)

`/admin`, guarded by `middleware/admin.ts` (a 404, not a 403 — whether this app
has an admin area is not something an ordinary account needs confirmed) and by
`requireAdmin()` on every endpoint independently.

| Tab        | What it does                                                              |
| ---------- | ------------------------------------------------------------------------- |
| Users      | role and quota per account, usage bar                                     |
| Settings   | the five keys in `server/utils/settings.ts`, validated per key            |
| File icons | rules by extension / MIME / MIME prefix, plus sanitised SVG upload        |
| Audit log  | keyset-paginated `audit_events`, filterable by action prefix and by actor |

Load-bearing details:

- **Lockout guards.** An admin cannot demote themselves, and the last admin
  cannot be demoted at all. Both leave an app nobody can administer.
- **Seeded admins** (`admin_emails`) are shown as such and have no role control:
  the login trigger re-promotes them, so the control would silently undo itself.
- **Settings are validated per key**, not stored as free-form JSON. These values
  gate uploads and purging; a retention of `0` or a quota saved as a string
  fails far from here. Writing one calls `invalidateSettings()`, or the 60s
  cache makes the change look ignored.
- **Uploaded SVGs are sanitised server-side** (`server/utils/svgSanitize.ts`),
  never presigned. An icon is served from our own origin on every page that
  lists a file, so the bytes must pass the allowlist _before_ they are stored —
  presigning would put the raw file in the bucket first, and stored things get
  served. Case is preserved on rebuild (`linearGradient`, `viewBox`): served as
  `image/svg+xml` it is parsed as XML, where lowercasing silently kills the
  element.
- **`/api/icons` needs no session.** The rule set is a public map of file types
  to decorative SVGs, and requiring one meant every anonymous `/s/:token`
  visitor fell back to the generic icon for every file.

## 15c. Admins browsing an account

`folder_permission()` already resolves an admin to `'owner'` on **every** folder
(§5.5), so browsing someone's drive is not a new privilege — the root folder id
was simply undiscoverable. The Users tab now carries it and links to `/drive/:id`.

Because the capability was always there, two things make it honest:

- **The listing writes an `admin.browse` audit row** whenever the caller is
  `owner` on a folder they do not own. Reading someone's private files is
  exactly what a trail is for.
- **The page says whose drive it is.** `folder.belongsTo` is set only in that
  case, and drives a banner — otherwise an admin renames a stranger's files
  believing they are in their own drive. The first breadcrumb follows suit: it
  used to link to `/drive` unconditionally, which threw an admin three folders
  deep back into their own drive with no way back to the account.

Non-admins have no personal root at all, so `root_folder_id` is null for them
and the Users tab says "no drive" rather than offering a dead link.

## 15d. Loading feedback

- **No progress bar.** The skeleton in the content area already reports the
  wait; a second indicator across the top made every folder click read as a full
  page load.
- **Nothing dims.** The toolbar and breadcrumb stay solid — only the grid is
  replaced by a skeleton, and only on a first load.
- **The breadcrumb survives navigation.** The listing is cached per folder, so
  `data` is null for the whole first render after a click and a trail built from
  it collapsed to "My Drive" every time. `useFolderTrail()` remembers the name
  and parent of every folder each listing mentions — the folder, its ancestors
  and its children — which is exactly enough to draw the trail for wherever the
  user can click next. It returns null rather than half a trail.

## 15e. Move

Three ways in — the context menu's "Move to…" picker, "Move up one folder", and
dragging onto a folder — all landing on `POST /api/items/move`, which mirrors
`items/delete` (authorise up front, two statements, report what it skipped).

**An in-app drag must be distinguishable from a desktop one.** They reach the
same handler and look identical, so dropping a file you already had uploaded a
second copy of it. Internal drags carry `application/x-hozza-items`;
`DataTransfer.types` is readable during `dragover` (the payload is not), which is
what lets a folder decide whether to highlight before the drop lands. The upload
handler returns early whenever that type is present, and folder drops call
`stopPropagation()`.

**A folder may not move into its own subtree.** `folders.ancestor_ids` is
maintained by a trigger that walks the parent chain; a folder inside its own
subtree makes that walk never terminate, and every query built on the chain —
permissions, sizes, breadcrumbs, share scoping — is silently wrong from then on.
Both PATCH endpoints rejected `dest === self` but not `dest inside self`;
`assertMoveIsAcyclic()` now covers both, and is shared by the batch and
single-item paths.

Other rules, all with a reason:

- **Skip, don't fail.** Thirty files onto a folder where one name collides moves
  twenty-nine and says so.
- **Folders skip on a name collision; files get renamed.** Two folders of one
  name in a parent is a state the UI cannot represent; `photo (2).png` is what
  every file manager does. Names claimed during a batch, so two same-named
  folders in one selection cannot both land.
- **Only the owner moves a folder.** Upload rights let you add to a folder, not
  rearrange someone else's. An upload-share member may move their own files.
- **No "move up" at a drive root** — there is no parent, so the entry is absent
  rather than present and broken.
- Dragging an item inside a multi-selection moves the whole selection; dragging
  one outside it clears the selection first, so the highlight cannot disagree
  with what is about to move.
- **Breadcrumbs are drop targets.** Moving something _up_ otherwise meant
  navigating away first, which loses the selection on the way. The crumb for the
  folder already open is not offered — the server would only answer "already
  there".

**In the share view** (`POST /api/share/:token/move`), the same `moveItems()`
rules with two differences:

- **both ends are checked against the shared subtree.** Without that, a link is
  a way to move files anywhere in the owner's drive.
- **you may only move what you added.** The folder's owner rearranges their own
  drive from the drive; a link is not an invitation to reorganise it. The shared
  folder itself is the boundary and can never be relocated.

A drag that would be refused never starts: `dragstart` calls `preventDefault()`
for an item that is not yours, rather than implying a move and failing on drop.

## 15f. Multipart uploads

Above `multipart_threshold_bytes` (100 MB by default) a single PUT is a single
point of failure: one dropped connection at 90% means starting over, with no
granularity to resume from.

**The server decides which path an upload takes.** The threshold is a setting an
admin can change; a client that chose for itself would keep using whichever it
shipped with. `/uploads` answers with either `uploadUrl` or a `multipart` plan
(`uploadId`, `partSize`, a presigned URL per part) and the client does as it is
told.

- **64 MB parts.** 80 of them covers the 5 GB ceiling, S3 allows 10,000, and
  every part but the last must be ≥5 MB. A part count near the ceiling would
  also make the plan itself a very large response.
- **Sequential, not parallel.** Parallel parts compete for the same bandwidth and
  make progress a guess; the value here is that a failure costs one part.
- **Assembly is a separate step.** `/multipart/complete` turns parts into an
  object; only then does the usual `/complete` HEAD the result and mark the row
  ready. Collapsing them would flip a row to `ready` on the client's word about
  the parts. Owner-only, and only while the row is still `pending`.
- **A failed or cancelled upload is abandoned**, both in the endpoint and from
  the client's cancel button — parts already stored are billable until someone
  says otherwise. The lifecycle rule (§6.4) is the backstop for what neither
  catches.
- **`patch()` on the upload queue is immutable** — it rebuilds the array with a
  new object — so an `item` a function already holds never gains fields patched
  after it was captured. `uploadInParts` read `item.fileId`, which was still
  null, and posted to `/api/files/null/multipart/complete`: all the parts had
  uploaded and only the assembly failed. Ids are passed in, not read back.
- **`ETag` must be in the bucket's CORS ExposeHeaders** (§6.3, and
  `r2-cors.json` at the repo root, which a test asserts). Without it the browser
  hides the part identifier and _every_ large upload fails at the last step with
  nothing obviously wrong.

Share links still use the single-PUT path: it works to 5 GB, and the multipart
endpoints are owner-scoped.

## 15g. Server-side preview fallback

The client makes thumbnails for what the browser can decode (§7.4). What was
left over is the output people actually have: an iPhone HEIC or a scanned TIFF
arrived with no preview and sat in the grid as a generic icon.

`sharp` fills that gap, for **images only**.

- **Not SVG.** Rasterising one means parsing untrusted markup with librsvg,
  which can fetch and recurse. It is already displayed safely as an `<img>`.
- **Not video.** A frame grab needs ffmpeg, which the serverless bundle cannot
  carry.
- **Bounded at 40 MB.** The original is read into memory and resized inside an
  invocation with a time limit; anything larger keeps its icon.
- **Runs before the response.** A serverless invocation is killed the moment it
  replies, so "after responding" does not exist — the attempt happens inside
  `/complete`.
- **Never fails the upload.** It returns an outcome rather than throwing: the
  bytes already landed, and a decoration must not undo that.
- **`preview_updated_at` is the "already tried" marker**, stamped on failure as
  well as success, so a file libvips genuinely cannot read is attempted once
  instead of every night forever. `backfillPreviews()` in the maintenance task
  picks up whatever predates this, keyed on that column being null.
- **HEIF decode is not guaranteed by sharp's prebuilt binary.** It is present in
  the build used here and a test asserts it, so a deployment target whose binary
  omits it fails loudly rather than silently stopping at phone photos.

## 15h. Zip download

"Download 12 files" opened twelve popups and warned that the browser might block
them. A folder now comes down as one archive: `GET /api/folders/:id/zip`, and
`GET /api/share/:token/folders/:id/zip` for a link.

- **Per folder, and a GET.** The browser has to navigate to it for a download to
  happen; a POST would mean assembling the archive in JavaScript memory first,
  which defeats streaming it. A folder id also keeps the URL short whatever the
  folder holds — a selection of 500 ids would not fit in one.
- **Nothing is buffered.** Each object is piped from R2 into the archive and out
  to the client as it goes.
- **Capped at 1 GB and 2,000 files.** Memory is not the constraint, wall clock
  is: an archive killed at the function timeout hands the browser a truncated
  zip with _no error at all_, so it refuses up front and says why.
- **Media is stored, not deflated.** Compressing a JPEG spends the CPU this has
  least of to save almost nothing.
- **A file missing from storage is skipped**, not fatal — one absent object
  should not cost someone the other nine hundred.
- **Read access is enough**, since this copies rather than changes; and through a
  link it needs no account, like every other read. `assertFolderInShare` keeps a
  token to its own subtree.

`archiver` 8 publishes its formats as classes (`new ZipArchive(...)`), not the
factory every example shows — a test builds a real archive and checks the `PK`
signature and the paths, because that difference is easy to get wrong silently.

## 16. Open decisions

Defaults below are assumed unless you say otherwise; none block starting Phase 0.

| #   | Question                          | Assumed default                                                                                                                                         |
| --- | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Deployment host                   | Node SSR in Docker (Fly.io / VPS). Affects §2.1 and §7.5 only                                                                                           |
| 2   | Domain                            | `cloud.hozza.sk` — used in CORS and OAuth redirect config                                                                                               |
| 3   | Max single upload                 | 5 GB, multipart above 100 MB                                                                                                                            |
| 4   | Default per-user quota            | 20 GiB, admin-editable per user                                                                                                                         |
| 5   | Non-admin signup                  | **Closed** — only `admin_emails` and people with an active email share can sign in. Anyone else gets signed out with "not invited". Easy to relax later |
| 6   | Password-protected public links   | Ship in Phase 6                                                                                                                                         |
| 7   | Share notification emails         | Phase 8, via Resend                                                                                                                                     |
| 8   | Original file retention on delete | Soft delete, purged from R2 after 30 days                                                                                                               |

Decision 5 is the one worth confirming early — an open-signup drive backed by
your R2 bill is a different product than an invite-only family drive, and it
changes the `handle_new_user` trigger.
