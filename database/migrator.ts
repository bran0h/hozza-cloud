import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { type Kysely, sql } from 'kysely'

const HERE = dirname(fileURLToPath(import.meta.url))
const MIGRATIONS_DIR = join(HERE, 'migrations')
const SEEDERS_DIR = join(HERE, 'seeders')
const STUB = join(HERE, 'stubs', 'migration.stub')

/** Any stable bigint. Guards against two deploys migrating at once. */
const LOCK_ID = 728194025

type MigrationFile = { name: string; path: string }
type Row = { name: string; batch: number; ran_at: Date }

const c = {
  dim: (s: string) => `\x1b[2m${s}\x1b[0m`,
  green: (s: string) => `\x1b[32m${s}\x1b[0m`,
  red: (s: string) => `\x1b[31m${s}\x1b[0m`,
  yellow: (s: string) => `\x1b[33m${s}\x1b[0m`,
  bold: (s: string) => `\x1b[1m${s}\x1b[0m`,
}

async function ensureLedger(db: Kysely<any>) {
  await sql`
    create table if not exists public._migrations (
      id          bigserial primary key,
      name        text not null unique,
      batch       integer not null,
      ran_at      timestamptz not null default now(),
      duration_ms integer
    )
  `.execute(db)
}

async function listFiles(): Promise<MigrationFile[]> {
  let entries: string[]
  try {
    entries = await readdir(MIGRATIONS_DIR)
  } catch {
    return []
  }
  return entries
    .filter((f) => /\.(ts|js)$/.test(f) && !f.endsWith('.d.ts'))
    .sort()
    .map((f) => ({ name: f.replace(/\.(ts|js)$/, ''), path: join(MIGRATIONS_DIR, f) }))
}

async function ledger(db: Kysely<any>): Promise<Row[]> {
  const { rows } = await sql<Row>`
    select name, batch, ran_at from public._migrations order by id asc
  `.execute(db)
  return rows
}

async function load(path: string) {
  const mod = await import(pathToFileURL(path).href)
  if (typeof mod.up !== 'function') {
    throw new Error(`${path} does not export an \`up\` function`)
  }
  return mod as {
    up: (db: Kysely<any>) => Promise<void>
    down?: (db: Kysely<any>) => Promise<void>
  }
}

async function withLock<T>(db: Kysely<any>, fn: () => Promise<T>): Promise<T> {
  await sql`select pg_advisory_lock(${LOCK_ID})`.execute(db)
  try {
    return await fn()
  } finally {
    await sql`select pg_advisory_unlock(${LOCK_ID})`.execute(db)
  }
}

/** `migration:run` — apply every pending migration as one new batch. */
export async function run(db: Kysely<any>) {
  await ensureLedger(db)
  await withLock(db, async () => {
    const done = new Set((await ledger(db)).map((r) => r.name))
    const pending = (await listFiles()).filter((f) => !done.has(f.name))

    if (!pending.length) {
      console.log(c.dim('Nothing to migrate.'))
      return
    }

    const { rows } = await sql<{ max: number | null }>`
      select max(batch) as max from public._migrations
    `.execute(db)
    const batch = (rows[0]?.max ?? 0) + 1

    console.log(c.bold(`Running ${pending.length} migration(s) — batch ${batch}\n`))

    for (const file of pending) {
      const mod = await load(file.path)
      const t0 = performance.now()
      try {
        // Postgres has transactional DDL: a throw mid-migration leaves nothing
        // behind, so there is never a half-applied schema to repair by hand.
        await db.transaction().execute(async (trx) => {
          await mod.up(trx)
          await sql`
            insert into public._migrations (name, batch, duration_ms)
            values (${file.name}, ${batch}, ${Math.round(performance.now() - t0)})
          `.execute(trx)
        })
        console.log(
          `  ${c.green('✔')} ${file.name} ${c.dim(`${Math.round(performance.now() - t0)}ms`)}`,
        )
      } catch (err) {
        console.log(`  ${c.red('✖')} ${file.name}`)
        throw err
      }
    }
    console.log(c.green('\nDone.'))
  })
}

/**
 * `migration:rollback` — reverse the last batch (Adonis semantics), or
 * `--step=N` files, or `--batch=N`.
 */
export async function rollback(db: Kysely<any>, opts: { step?: number; batch?: number } = {}) {
  await ensureLedger(db)
  await withLock(db, async () => {
    const applied = await ledger(db)
    if (!applied.length) {
      console.log(c.dim('Nothing to roll back.'))
      return
    }

    let target: Row[]
    if (opts.step) {
      target = applied.slice(-opts.step)
    } else {
      const batch = opts.batch ?? Math.max(...applied.map((r) => r.batch))
      target = applied.filter((r) => r.batch === batch)
    }

    if (!target.length) {
      console.log(c.dim('Nothing to roll back.'))
      return
    }

    const files = new Map((await listFiles()).map((f) => [f.name, f]))
    console.log(c.bold(`Rolling back ${target.length} migration(s)\n`))

    // newest first, so foreign keys unwind in the right order
    for (const row of [...target].reverse()) {
      const file = files.get(row.name)
      if (!file) throw new Error(`Migration file for "${row.name}" is missing — cannot roll back.`)

      const mod = await load(file.path)
      if (!mod.down) {
        console.log(`  ${c.yellow('–')} ${row.name} ${c.dim('(no down, skipped)')}`)
        continue
      }

      const t0 = performance.now()
      await db.transaction().execute(async (trx) => {
        await mod.down!(trx)
        await sql`delete from public._migrations where name = ${row.name}`.execute(trx)
      })
      console.log(
        `  ${c.green('✔')} ${row.name} ${c.dim(`${Math.round(performance.now() - t0)}ms`)}`,
      )
    }
    console.log(c.green('\nDone.'))
  })
}

/** `migration:status` */
export async function status(db: Kysely<any>) {
  await ensureLedger(db)
  const applied = new Map((await ledger(db)).map((r) => [r.name, r]))
  const files = await listFiles()

  if (!files.length) {
    console.log(c.dim('No migration files.'))
    return
  }

  const width = Math.max(...files.map((f) => f.name.length))
  console.log(c.bold(`${'MIGRATION'.padEnd(width)}  STATUS   BATCH  RAN AT`))
  for (const f of files) {
    const row = applied.get(f.name)
    console.log(
      `${f.name.padEnd(width)}  ` +
        (row
          ? `${c.green('done  ')}   ${String(row.batch).padEnd(5)}  ${c.dim(new Date(row.ran_at).toISOString())}`
          : `${c.yellow('pending')}  ${'-'.padEnd(5)}  ${c.dim('-')}`),
    )
  }

  // a file deleted after being applied is a real hazard: rollback can't undo it
  for (const name of applied.keys()) {
    if (!files.some((f) => f.name === name)) {
      console.log(c.red(`${name.padEnd(width)}  MISSING FILE (applied but not on disk)`))
    }
  }
}

/** `migration:fresh` — destructive, dev only. */
export async function fresh(db: Kysely<any>, force: boolean) {
  if (process.env.NODE_ENV === 'production' || !force) {
    throw new Error(
      'migration:fresh drops the entire public schema. Refusing without --force, and never in production.',
    )
  }
  console.log(c.yellow('Dropping schema public…'))
  await sql`drop schema public cascade`.execute(db)
  await sql`create schema public`.execute(db)
  await sql`grant usage on schema public to postgres, anon, authenticated, service_role`.execute(db)
  await sql`grant all on schema public to postgres, service_role`.execute(db)
  await run(db)
}

/** `db:seed` — seeders are idempotent and safe to re-run on every deploy. */
export async function seed(db: Kysely<any>) {
  let entries: string[]
  try {
    entries = await readdir(SEEDERS_DIR)
  } catch {
    console.log(c.dim('No seeders.'))
    return
  }

  const files = entries.filter((f) => /\.(ts|js)$/.test(f) && f !== 'index.ts').sort()
  if (!files.length) {
    console.log(c.dim('No seeders.'))
    return
  }

  console.log(c.bold(`Seeding ${files.length} file(s)\n`))
  for (const f of files) {
    const mod = await import(pathToFileURL(join(SEEDERS_DIR, f)).href)
    if (typeof mod.run !== 'function') {
      throw new Error(`Seeder ${f} does not export a \`run\` function`)
    }
    const t0 = performance.now()
    await mod.run(db)
    console.log(
      `  ${c.green('✔')} ${f.replace(/\.(ts|js)$/, '')} ${c.dim(`${Math.round(performance.now() - t0)}ms`)}`,
    )
  }
  console.log(c.green('\nDone.'))
}

/** `make:migration <name>` */
export async function make(name: string) {
  if (!name) throw new Error('Usage: pnpm db:make <snake_case_name>')

  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
  if (!slug) throw new Error('Migration name must contain letters or digits.')

  const d = new Date()
  const p = (n: number, w = 2) => String(n).padStart(w, '0')
  const ts =
    `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}` +
    `_${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}`

  const file = join(MIGRATIONS_DIR, `${ts}_${slug}.ts`)
  await writeFile(file, await readFile(STUB, 'utf8'), { flag: 'wx' })
  console.log(`${c.green('created')} database/migrations/${ts}_${slug}.ts`)
}
