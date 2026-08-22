import { createDb } from './connection'
import { doctor } from './doctor'
import { fresh, make, rollback, run, seed, status } from './migrator'

function flag(name: string): string | undefined {
  const hit = process.argv.find(a => a.startsWith(`--${name}=`))
  if (hit) return hit.split('=')[1]
  return process.argv.includes(`--${name}`) ? 'true' : undefined
}

function num(name: string): number | undefined {
  const v = flag(name)
  if (v === undefined || v === 'true') return undefined
  const n = Number(v)
  if (!Number.isInteger(n) || n < 1) throw new Error(`--${name} must be a positive integer`)
  return n
}

const HELP = `
hozza-cloud database CLI

  pnpm db:make <name>                 scaffold a timestamped migration
  pnpm db:migrate                     run all pending migrations as one batch
  pnpm db:rollback [--step=N|--batch=N]  reverse the last batch (default)
  pnpm db:status                      show applied / pending
  pnpm db:fresh --force               drop schema public and re-migrate (dev only)
  pnpm db:seed                        run idempotent seeders
  pnpm db:doctor [--fix]              find file rows whose R2 object is missing
`

async function main() {
  const command = process.argv[2]

  // make:migration only touches the filesystem — no DB, no DATABASE_URL needed
  if (command === 'make:migration') {
    await make(process.argv[3] ?? '')
    return
  }

  if (!command || command === 'help' || command === '--help') {
    console.log(HELP)
    return
  }

  const db = createDb()
  try {
    switch (command) {
      case 'migration:run':
        await run(db)
        break
      case 'migration:rollback':
        await rollback(db, { step: num('step'), batch: num('batch') })
        break
      case 'migration:status':
        await status(db)
        break
      case 'migration:fresh':
        await fresh(db, flag('force') === 'true')
        break
      case 'db:seed':
        await seed(db)
        break
      case 'db:doctor':
        await doctor(db, flag('fix') === 'true')
        break
      default:
        console.error(`Unknown command: ${command}`)
        console.log(HELP)
        process.exitCode = 1
    }
  }
  finally {
    await db.destroy()
  }
}

main().catch((err) => {
  console.error(`\n\x1b[31m${err instanceof Error ? err.message : err}\x1b[0m`)
  if (err instanceof Error && err.stack && process.env.DEBUG) console.error(err.stack)
  process.exit(1)
})
