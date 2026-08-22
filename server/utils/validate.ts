import type { H3Event } from 'h3'
import type { ZodError, ZodType } from 'zod'

/**
 * Validates a request body, turning a schema failure into a 400 the client can
 * show a person.
 *
 * A bare `Schema.parse()` throws a ZodError, which Nitro does not recognise as
 * an HTTPError — so every validation failure surfaced as an opaque
 * `500 Server Error`. A password two characters too short and a typo'd email
 * address both looked like the server had crashed.
 */
export async function parseBody<T>(event: H3Event, schema: ZodType<T>): Promise<T> {
  return runParse(schema, await readBody(event).catch(() => undefined))
}

export function parseQuery<T>(event: H3Event, schema: ZodType<T>): T {
  return runParse(schema, getQuery(event))
}

function runParse<T>(schema: ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input)
  if (result.success) return result.data

  throw createError({
    statusCode: 400,
    message: describe(result.error),
    data: {
      issues: result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    },
  })
}

/**
 * One sentence naming the field, because "Invalid input" tells the user
 * nothing about which of eight fields to fix.
 */
function describe(error: ZodError): string {
  const [first] = error.issues
  if (!first) return 'Invalid request'

  const field = first.path.filter((p) => typeof p !== 'number').join('.')
  const rest = error.issues.length - 1
  const suffix = rest > 0 ? ` (and ${rest} other problem${rest === 1 ? '' : 's'})` : ''

  return field
    ? `${field}: ${lowerFirst(first.message)}${suffix}`
    : `${lowerFirst(first.message)}${suffix}`
}

function lowerFirst(s: string): string {
  return s.charAt(0).toLowerCase() + s.slice(1)
}
