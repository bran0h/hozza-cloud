# Tests

```bash
pnpm test        # unit / component tests (Vitest, Nuxt environment)
pnpm test:e2e    # full stack against a real Supabase project
```

## The suite never touches R2

`test/integration.mjs` holds no S3 client. It cannot upload, list or delete an
object, because it has nothing to do it with.

An earlier version did all three, and its cleanup step — list the bucket, filter
to the `files/` prefix, bulk delete — wiped real user files. That prefix is not
"objects this test made", it is every file every user has ever uploaded.

What is still covered:

- the presign endpoints, by inspecting the **signed URL** rather than using it:
  that the signature exists, and that it covers `content-length` and
  `content-type` so neither can be swapped after the fact
- everything either side of the transfer — permissions, quota, folder sizes,
  sharing, the complete handshake — by flipping the reserved row to `ready`
  through SQL instead of moving bytes

What is not: the actual presign → PUT → HEAD → GET round trip against R2.

To get that back, point the app at a disposable MinIO bucket and exercise it
there — never at a bucket holding real data:

```bash
docker run -d --name hz-minio -p 59000:9000 \
  -e MINIO_ROOT_USER=test -e MINIO_ROOT_PASSWORD=test1234 minio/minio server /data

NUXT_R2_ENDPOINT=http://localhost:59000 \
NUXT_R2_ACCESS_KEY_ID=test NUXT_R2_SECRET_ACCESS_KEY=test1234 \
NUXT_R2_BUCKET=scratch pnpm start
```

## Supabase

The suite creates throwaway accounts and deletes them via SQL against
`auth.users` — not `auth.admin.listUsers()`, which is rate limited and fails by
hanging rather than erroring. If a run stalls at the banner, check
`/auth/v1/health`; the auth service being down looks identical from here.
