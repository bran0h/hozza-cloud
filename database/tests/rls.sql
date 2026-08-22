-- Repeatable RLS regression suite.
--
-- RLS bugs fail silently: a too-permissive policy leaks and nothing errors.
-- Run against a scratch Postgres with the auth shim (see database/tests/README.md),
-- never against production.
--
--   docker exec -i <container> psql -U postgres -v ON_ERROR_STOP=1 -f rls.sql
--
-- Every check raises on failure, so a clean exit means everything passed.

\set ON_ERROR_STOP on

create or replace function pg_temp.expect(p_label text, p_actual anyelement, p_expected anyelement)
returns void language plpgsql as $$
begin
  if p_actual is distinct from p_expected then
    raise exception 'FAIL % — expected %, got %', p_label, p_expected, p_actual;
  end if;
  raise notice 'ok  %', p_label;
end $$;

create or replace function pg_temp.act_as(p_id uuid, p_email text)
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', p_id::text, false);
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_id, 'email', p_email)::text, false);
end $$;

-- Raises if the statement was allowed; used for the negative cases.
create or replace function pg_temp.expect_denied(p_label text, p_sql text)
returns void language plpgsql as $$
begin
  execute p_sql;
  raise exception 'FAIL % — statement was allowed but should have been denied', p_label;
exception
  when insufficient_privilege or check_violation then
    raise notice 'ok  % (denied: %)', p_label, sqlerrm;
end $$;

do $$
declare
  v_owner uuid; v_friend uuid; v_nobody uuid; v_admin uuid;
  v_root uuid;  v_photos uuid; v_summer uuid;
  n int; perm text;
begin
  select id into v_owner  from public.profiles where email = 'owner@example.com';
  select id into v_friend from public.profiles where email = 'friend@example.com';
  select id into v_nobody from public.profiles where email = 'nobody@example.com';
  select id into v_admin  from public.profiles where email = 'brankohozza@gmail.com';

  select id into v_root   from public.folders where owner_id = v_owner and parent_id is null;
  select id into v_photos from public.folders where owner_id = v_owner and name = 'Photos';
  select id into v_summer from public.folders where owner_id = v_owner and name = 'Summer';

  -- ── seeded admins ───────────────────────────────────────────────────────
  perform pg_temp.expect('admin seeded from allowlist',
    (select role::text from public.profiles where email = 'brankohozza@gmail.com'), 'admin');
  perform pg_temp.expect('second admin seeded',
    (select role::text from public.profiles where email = 'hozzova.lucka@gmail.com'), 'admin');
  perform pg_temp.expect('non-listed user is not admin',
    (select role::text from public.profiles where email = 'owner@example.com'), 'user');

  -- ── permission resolution ───────────────────────────────────────────────
  perform pg_temp.act_as(v_owner, 'owner@example.com');
  perform pg_temp.expect('owner -> owner on own root',
    public.folder_permission(v_root), 'owner');

  perform pg_temp.act_as(v_friend, 'friend@example.com');
  perform pg_temp.expect('upload share -> upload on shared folder',
    public.folder_permission(v_photos), 'upload');
  perform pg_temp.expect('share inherits to descendant',
    public.folder_permission(v_summer), 'upload');
  perform pg_temp.expect('share does NOT climb to ancestor',
    public.folder_permission(v_root), null::text);

  perform pg_temp.act_as(v_nobody, 'nobody@example.com');
  perform pg_temp.expect('stranger -> no permission',
    public.folder_permission(v_photos), null::text);

  perform pg_temp.act_as(v_admin, 'brankohozza@gmail.com');
  perform pg_temp.expect('admin -> owner everywhere',
    public.folder_permission(v_photos), 'owner');

  -- ── revocation / expiry ─────────────────────────────────────────────────
  update public.folder_shares set revoked_at = now() where email = 'friend@example.com';
  perform pg_temp.act_as(v_friend, 'friend@example.com');
  perform pg_temp.expect('revoked share grants nothing',
    public.folder_permission(v_photos), null::text);

  update public.folder_shares
     set revoked_at = null, expires_at = now() - interval '1 day'
   where email = 'friend@example.com';
  perform pg_temp.expect('expired share grants nothing',
    public.folder_permission(v_photos), null::text);

  update public.folder_shares
     set expires_at = null where email = 'friend@example.com';

  raise notice '--- all permission checks passed ---';
end $$;
