# Database tests

`rls.sql` is a regression suite for the row-level-security policies. RLS bugs are
silent — a policy that is too permissive leaks rows and nothing raises — so these
assertions are the only thing standing between a bad `using (...)` clause and a
data leak.

## Running

Spin up a scratch Postgres with a minimal Supabase `auth` shim:

```bash
docker run -d --name hz-pg-test \
  -e POSTGRES_PASSWORD=pw -p 55432:5432 postgres:17-alpine

docker exec -i hz-pg-test psql -U postgres <<'SQL'
create schema auth;
create table auth.users (
  id uuid primary key default gen_random_uuid(),
  email text unique,
  raw_user_meta_data jsonb default '{}'::jsonb
);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid; $$;
create function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb); $$;
create role anon; create role authenticated; create role service_role;
grant usage on schema public, auth to anon, authenticated, service_role;
SQL

DATABASE_URL=postgresql://postgres:pw@localhost:55432/postgres pnpm db:migrate
DATABASE_URL=postgresql://postgres:pw@localhost:55432/postgres pnpm db:seed
```

Insert `admin@example.com` and `admin2@example.com` into `public.admin_emails` and create
both accounts, insert the other fixtures (`owner@example.com`, `friend@example.com`, `nobody@example.com`,
a `Photos` folder with a `Summer` child, and an upload share to friend), then:

```bash
docker exec -i hz-pg-test psql -U postgres -v ON_ERROR_STOP=1 < database/tests/rls.sql
```

A clean exit means every assertion passed; any failure raises and aborts.

## What is covered

- both seeded emails become admins on first sign-in; others do not
- owner / upload-share / stranger / admin permission resolution
- shares inherit **down** the tree but never **up** to an ancestor
- revoked and expired shares grant nothing

## Known gaps

Column-level grant enforcement (self-promotion to admin, quota inflation,
forging `files.status`) is verified manually today — those raise
`insufficient_privilege` from the grants in migration `121400`. Worth folding
into this file when the suite moves to Vitest.
